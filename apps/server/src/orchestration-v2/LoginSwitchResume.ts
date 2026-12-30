/**
 * T3 Zip: continues threads stopped at a usage limit once their provider is on an account with
 * room, and tells ZipSwap about each limit. Each stopped run is resumed at most once; at the old
 * account's reset, UsageLimitRecoveryWorker still resumes what no account had room for.
 */
import { CommandId, MessageId, type RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2DomainEvent } from "@t3tools/contracts/orchestrationV2";
import type { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import { exhaustedUsageWindow } from "@t3tools/shared/usageLimits";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import { forkParked } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ZipSwapLink from "../zipswap/ZipSwapLink.ts";
import { loginChanged } from "./DelegateLaunches.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProviderSessionManager from "./ProviderSessionManager.ts";

export const CHANGE_LIFETIME = Duration.minutes(30);
export const MAX_EARLY_RESUMES = 3;
export const EARLY_RESUME_WINDOW = Duration.hours(6);
/** While stopped threads wait for a reading or for the old process to go idle. */
const WAITING_INTERVAL = Duration.seconds(5);
/** While nothing waits; a new limit wakes the loop itself. */
const QUIET_INTERVAL = Duration.minutes(1);
/** ZipSwap confirms a switch a little after the provider can already show it. */
const SAME_SWITCH_MS = Duration.toMillis(Duration.minutes(5));
/** Between resumed threads, so a switch does not start them all in one moment. */
const RESUME_STAGGER = Duration.seconds(2);

export interface LoginChange {
  /** When the provider moved to the new sign-in. */
  readonly at: number;
  /** A usage reading taken by then can still be the old account's. */
  readonly readingAfter: number;
}

type Candidate = Effect.Success<
  ReturnType<ProjectionStore.ProjectionStoreV2["Service"]["getLimitRecoveryCandidates"]>
>[number];

const millis = (value: DateTime.Utc | null | undefined) =>
  value == null ? null : DateTime.toEpochMillis(value);

const readingTime = (provider: Pick<ServerProvider, "usageLimits"> | undefined) =>
  Date.parse(provider?.usageLimits?.checkedAt ?? "") || 0;

const signedIn = (provider: ServerProvider) =>
  provider.enabled && provider.installed && provider.auth.status === "authenticated";

/** Threads a limit stopped and nothing has continued since. */
export function waitingOnLimit(
  threads: ReadonlyArray<Candidate>,
  instanceId: ProviderInstanceId,
  nowMs: number,
): ReadonlyArray<Candidate & { readonly latestRunId: RunId }> {
  return threads.flatMap((thread) => {
    const { latestRunId, usageLimitResetAt } = thread;
    if (thread.providerInstanceId !== instanceId || !latestRunId || !usageLimitResetAt) return [];
    // Past its reset, UsageLimitRecoveryWorker resumes it.
    if (!(Date.parse(usageLimitResetAt) > nowMs)) return [];
    // The limit snooze ends at the reset; any other one is the user's.
    const snoozedUntil = millis(thread.snoozedUntil);
    if (
      snoozedUntil !== null &&
      snoozedUntil > nowMs &&
      snoozedUntil !== Date.parse(usageLimitResetAt)
    ) {
      return [];
    }
    return [{ ...thread, latestRunId }];
  });
}

/** Whether the current sign-in can run `model` now. False also while no reading shows it. */
export function loginHasRoom(input: {
  readonly provider: ServerProvider;
  readonly change: LoginChange;
  readonly zipSwap: ZipSwapLink.ZipSwapAccount | undefined;
  readonly model: string;
  readonly nowMs: number;
}): boolean {
  const { provider, change, zipSwap, nowMs } = input;
  if (!signedIn(provider)) return false;
  const limits = provider.usageLimits;
  const read =
    limits !== undefined &&
    limits.unavailable === undefined &&
    limits.windows.length > 0 &&
    readingTime(provider) > change.readingAfter;
  if (read && exhaustedUsageWindow(provider, nowMs, input.model) !== undefined) return false;
  const zipSwapRead = zipSwap?.active === true && zipSwap.trusted;
  if (zipSwapRead && zipSwap.blocked) return false;
  return read || zipSwapRead;
}

const isUsageLimitError = (event: OrchestrationV2DomainEvent) =>
  event.type === "turn-item.updated" &&
  event.payload.type === "error" &&
  event.payload.status === "failed" &&
  event.payload.failure?.class === "usage_limit";

export const make = Effect.gen(function* () {
  const engine = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const registry = yield* ProviderRegistry.ProviderRegistry;
  const sessions = yield* ProviderSessionManager.ProviderSessionManagerV2;
  const settings = yield* ServerSettings.ServerSettingsService;
  const link = yield* ZipSwapLink.ZipSwapLink;

  const logins = new Map<
    ProviderInstanceId,
    { readonly auth: ServerProvider["auth"]; readonly readAt: number }
  >();
  const changes = new Map<ProviderInstanceId, LoginChange>();
  /** The shared process each change found running, which stays on the previous sign-in. */
  const staleProcesses = new Map<
    ProviderInstanceId,
    ProviderAdapter.ProviderAdapterSessionRuntime
  >();
  /** When the process holding a change's previous sign-in was seen gone. */
  const releasedAt = new Map<ProviderInstanceId, number>();
  /** The ZipSwap switch each instance was last checked against. */
  const checkedSwitches = new Map<ProviderInstanceId, string>();
  const attempted = new Set<RunId>();
  const resumedAt = new Map<ThreadId, ReadonlyArray<number>>();
  const wake = yield* Queue.sliding<void>(1);

  const sharedProcess = (instanceId: ProviderInstanceId) =>
    sessions
      .get(IdAllocator.derive.providerSession({ providerInstanceId: instanceId }), {
        touchActivity: false,
      })
      .pipe(
        Effect.map(Option.getOrUndefined),
        Effect.orElseSucceed(() => undefined),
      );

  const recordChange = Effect.fnUntraced(function* (
    instanceId: ProviderInstanceId,
    change: LoginChange,
  ) {
    const running = yield* sharedProcess(instanceId);
    changes.set(instanceId, change);
    releasedAt.delete(instanceId);
    if (running === undefined) staleProcesses.delete(instanceId);
    else staleProcesses.set(instanceId, running);
    yield* Queue.offer(wake, undefined);
  });

  const noteLogins = Effect.fnUntraced(function* (providers: ReadonlyArray<ServerProvider>) {
    const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
    for (const provider of providers) {
      // A failed or signed-out check says nothing about who signs in next.
      if (provider.auth.status !== "authenticated") continue;
      const previous = logins.get(provider.instanceId);
      const changed = previous !== undefined && loginChanged(previous.auth, provider.auth);
      logins.set(provider.instanceId, {
        auth: changed ? provider.auth : { ...previous?.auth, ...provider.auth },
        readAt: readingTime(provider),
      });
      if (changed) {
        yield* recordChange(provider.instanceId, { at: nowMs, readingAfter: previous.readAt });
      }
    }
  });

  /** ZipSwap knows of a switch before a provider check does, and after T3 Zip was closed. */
  const noteZipSwap = Effect.fnUntraced(function* (status: ZipSwapLink.ZipSwapStatus | null) {
    if (status === null) return;
    const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
    for (const provider of yield* registry.getProviders) {
      if (!provider.enabled) continue;
      const linked = ZipSwapLink.zipSwapProvider(status, provider.driver);
      const active = linked?.accounts.find((account) => account.active);
      const switchedAt = linked?.switchedAt;
      if (switchedAt === undefined || active === undefined) continue;
      const at = Date.parse(switchedAt);
      if (!(nowMs - at < Duration.toMillis(CHANGE_LIFETIME))) continue;
      const matches =
        ZipSwapLink.zipSwapAccount(status, provider.driver, provider.auth.email) === active;
      const key = `${switchedAt}:${matches}`;
      if (checkedSwitches.get(provider.instanceId) === key) continue;
      checkedSwitches.set(provider.instanceId, key);
      if (!matches) {
        // The instance may use another account on purpose, so it is asked once per switch.
        yield* registry.refreshInstance(provider.instanceId).pipe(Effect.forkScoped);
      } else if ((changes.get(provider.instanceId)?.at ?? 0) < at - SAME_SWITCH_MS) {
        yield* recordChange(provider.instanceId, { at, readingAfter: at });
      }
    }
  });

  /**
   * Codex threads share one process, which keeps the sign-in it started with. Succeeds once that
   * process is gone; one that still works for another thread is left to finish.
   */
  const releaseStaleProcess = Effect.fnUntraced(function* (instanceId: ProviderInstanceId) {
    const stale = staleProcesses.get(instanceId);
    if (stale === undefined) return true;
    const providerSessionId = IdAllocator.derive.providerSession({
      providerInstanceId: instanceId,
    });
    // A process opened since then has the new sign-in.
    if ((yield* sharedProcess(instanceId)) === stale) {
      const working = yield* sessions.otherWorkingThreads({
        providerSessionId,
        // Every thread on it counts.
        threadId: ThreadId.make("login-switch-resume"),
      });
      if (working.length > 0) return false;
      const released = yield* sessions.releaseUnlessBusy({
        providerSessionId,
        ownProviderThreadIds: [],
        throughRunOrdinal: 0,
        reason: "manual_shutdown",
        detail: "The provider is signed in to another account.",
      });
      if (!released) return false;
    }
    staleProcesses.delete(instanceId);
    releasedAt.set(instanceId, DateTime.toEpochMillis(yield* DateTime.now));
    return true;
  });

  /**
   * Whether the run used the previous sign-in; a later one hit the new sign-in's own limit. Runs
   * asked for after the change still use the previous one while its shared process lives.
   */
  const ranBefore = Effect.fnUntraced(function* (
    threadId: ThreadId,
    runId: RunId | undefined,
    instanceId: ProviderInstanceId,
    change: LoginChange,
  ) {
    if (staleProcesses.has(instanceId)) return true;
    const until = Math.max(change.at, releasedAt.get(instanceId) ?? 0);
    const { runs } = yield* projections.getThreadRecords(threadId, ["runs"]);
    const stopped = runs.find((entry) => entry.id === runId);
    return stopped !== undefined && DateTime.toEpochMillis(stopped.requestedAt) <= until;
  });

  const resume = Effect.fnUntraced(function* (thread: Candidate & { readonly latestRunId: RunId }) {
    const id = `login-switch-resume:${thread.id}:${thread.latestRunId}`;
    yield* engine.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make(id),
      messageId: MessageId.make(id),
      threadId: thread.id,
      manualContinuationOfRunId: thread.latestRunId,
      text: "",
      attachments: [],
      dispatchMode: { type: "start_immediately" },
      createdBy: "agent",
      creationSource: "server",
    });
    yield* Effect.logInfo("resumed a limited thread on the new sign-in", { threadId: thread.id });
  });

  /** Succeeds with whether stopped threads still wait for the new sign-in. */
  const sweep = Effect.fn("LoginSwitchResume.sweep")(function* () {
    const now = yield* DateTime.now;
    const nowMs = DateTime.toEpochMillis(now);
    for (const [instanceId, change] of changes) {
      // Threads can work on the previous sign-in long after the change, so its lifetime starts
      // once their process is gone.
      if (staleProcesses.has(instanceId)) continue;
      const since = Math.max(change.at, releasedAt.get(instanceId) ?? 0);
      if (nowMs - since < Duration.toMillis(CHANGE_LIFETIME)) continue;
      changes.delete(instanceId);
      releasedAt.delete(instanceId);
    }
    if (changes.size === 0) return false;
    const { autoResumeLimitedThreads } = yield* settings.getSettings;
    const candidates = yield* projections.getLimitRecoveryCandidates({
      now,
      autoResume: autoResumeLimitedThreads,
      snooze: false,
      includePendingResumes: true,
    });
    const providers = yield* registry.getProviders;
    const status = yield* link.current;
    let waiting = false;
    for (const [instanceId, change] of changes) {
      const provider = providers.find((entry) => entry.instanceId === instanceId);
      if (provider === undefined) continue;
      const released = yield* releaseStaleProcess(instanceId);
      const stopped = yield* Effect.filter(
        waitingOnLimit(candidates, instanceId, nowMs).filter(
          (thread) =>
            !attempted.has(thread.latestRunId) &&
            recentResumes(thread.id, nowMs).length < MAX_EARLY_RESUMES,
        ),
        (thread) => ranBefore(thread.id, thread.latestRunId, instanceId, change),
      );
      if (!released) {
        waiting ||= stopped.length > 0;
        continue;
      }
      const zipSwap = ZipSwapLink.zipSwapAccount(status, provider.driver, provider.auth.email);
      for (const thread of stopped) {
        const model = thread.latestRunModel;
        if (!loginHasRoom({ provider, change, zipSwap, model, nowMs })) {
          waiting = true;
          continue;
        }
        attempted.add(thread.latestRunId);
        resumedAt.set(thread.id, [...recentResumes(thread.id, nowMs), nowMs]);
        yield* resume(thread).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("resuming a limited thread on the new sign-in failed", {
              threadId: thread.id,
              cause,
            }),
          ),
        );
        yield* Effect.sleep(RESUME_STAGGER);
      }
    }
    return waiting;
  });

  function recentResumes(threadId: ThreadId, nowMs: number) {
    return (resumedAt.get(threadId) ?? []).filter(
      (at) => nowMs - at < Duration.toMillis(EARLY_RESUME_WINDOW),
    );
  }

  const run = Effect.gen(function* () {
    yield* Queue.take(wake);
    while (changes.size > 0) {
      const waiting = yield* sweep().pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("looking for threads to resume on the new sign-in failed", {
            cause,
          }).pipe(Effect.as(true)),
        ),
      );
      if (changes.size === 0) return;
      yield* Queue.take(wake).pipe(
        Effect.timeoutOption(waiting ? WAITING_INTERVAL : QUIET_INTERVAL),
      );
    }
  }).pipe(Effect.forever);

  const onLimit = Effect.fnUntraced(function* (event: OrchestrationV2DomainEvent) {
    if (!isUsageLimitError(event)) return;
    const shell = yield* projections.getThreadShell(event.threadId);
    const instanceId = event.providerInstanceId ?? shell?.providerInstanceId;
    if (shell === null || instanceId === undefined) return;
    const change = changes.get(instanceId);
    if (
      change !== undefined &&
      (yield* ranBefore(event.threadId, event.runId, instanceId, change))
    ) {
      // The previous sign-in's limit: the thread can continue now, and the new one is not spent.
      yield* Queue.offer(wake, undefined);
      return;
    }
    const provider = (yield* registry.getProviders).find(
      (entry) => entry.instanceId === instanceId,
    );
    const email = provider?.auth.email;
    if (provider === undefined || email === undefined) return;
    yield* link.reportLimit({ driver: provider.driver as ProviderDriverKind, email });
  });

  yield* noteLogins(yield* registry.getProviders);
  yield* forkParked(run);
  yield* forkParked(
    Stream.runForEach(registry.streamChanges, (providers) =>
      noteLogins(providers).pipe(Effect.andThen(Effect.flatMap(link.current, noteZipSwap))),
    ),
  );
  yield* forkParked(Stream.runForEach(link.changes, noteZipSwap));
  yield* forkParked(
    Stream.runForEach(engine.streamReactorEvents("withTurnItems"), (event) =>
      onLimit(event).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("handling a usage limit failed", { threadId: event.threadId, cause }),
        ),
      ),
    ),
  );
});

export const layer = Layer.effectDiscard(make);
