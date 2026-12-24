/**
 * T3 Zip: tells a project's manager thread when another thread there finishes, fails, needs the
 * user, or goes quiet while working. Each note starts a model run: one at a time, gathered over
 * `NOTE_DELAY`, and capped until the user writes. The manager's messages are the record of what
 * was told, so a restart neither loses nor repeats a note.
 */
import {
  CommandId,
  EnvironmentId,
  MessageId,
  type ProjectId,
} from "@t3tools/contracts/baseSchemas";
import {
  isListedThreadLineage,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import type { ProjectManagerSettings, ServerSettingsError } from "@t3tools/contracts/settings";
import { projectThreadAwarenessV2 } from "@t3tools/shared/agentAwareness";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import {
  managerErrorExcerpt,
  managerReplyExcerpt,
  noteReportsStall,
  PROJECT_MANAGER_BRIEF,
  PROJECT_MANAGER_NOTE_ITEMS,
  projectManagerNoteText,
  type ProjectManagerNewsItem,
} from "@t3tools/shared/projectManager";
import { finishedBeforeMuteEnd, isThreadMuted } from "@t3tools/shared/threadMute";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import { forkParked } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import { isSnoozed } from "./ThreadSettlementService.ts";

export const NOTE_DELAY = Duration.seconds(30);
export const MAX_UNANSWERED_MANAGER_NOTES = 6;
/** A stalled thread sends no event, so managed projects are also looked at on a clock. */
export const STALL_CHECK_INTERVAL = Duration.minutes(5);
/** Working this long with no activity counts as a stall. */
export const STALL_AFTER = Duration.minutes(30);
/** The same for a thread waiting on a subagent or a background command, which can take hours. */
export const WAITING_STALL_AFTER = Duration.hours(2);

const noteIdPrefix = (managerId: string) => `message:manager-note:${managerId}:`;

// Phases only need a project title and an environment to build a link nothing here reads.
const AWARENESS = { environmentId: EnvironmentId.make("local"), project: { title: "" } };

const BUSY_STATUSES: ReadonlySet<string> = new Set([
  "queued",
  "preparing",
  "starting",
  "running",
  "waiting",
]);

const millis = (value: DateTime.Utc | null | undefined) =>
  value == null ? null : DateTime.toEpochMillis(value);

/** When a working thread counts as stalled, or null when it is not working or waits on purpose. */
function stalledAt(
  thread: OrchestrationV2ThreadShell,
  phase: string | undefined,
  activeAtMs: number,
): number | null {
  const working = phase === "starting" || phase === "running" || thread.status === "queued";
  if (!working || thread.blockedOnThreadWait === true || thread.limitRecovery != null) return null;
  // Its turn is over or paused, and only work it started holds it. A dev server left running
  // beside a live turn does not count.
  const waiting =
    ["waiting", "completed"].includes(thread.activityRunStatus ?? thread.status) ||
    (thread.runningSubagentCount ?? 0) > 0 ||
    backgroundWorkHoldsCompletion(thread.pendingBackgroundTasks ?? []);
  return activeAtMs + Duration.toMillis(waiting ? WAITING_STALL_AFTER : STALL_AFTER);
}

/** A subagent's parent watches it, and is reported itself when it stalls. */
const isManagedElsewhere = (thread: OrchestrationV2ThreadShell) =>
  !isListedThreadLineage(thread.lineage);

/** When each thread, or a subagent anywhere under it, last did something. */
function lastActivity(threads: ReadonlyArray<OrchestrationV2ThreadShell>) {
  const byId = new Map(threads.map((thread) => [thread.id, thread]));
  const activeAt = new Map(
    threads.map((thread) => [thread.id, DateTime.toEpochMillis(thread.updatedAt)]),
  );
  for (const thread of threads) {
    const at = DateTime.toEpochMillis(thread.updatedAt);
    const seen = new Set([thread.id]);
    let child: OrchestrationV2ThreadShell | undefined = thread;
    while (child?.lineage.relationshipToParent === "subagent") {
      const parentId = child.lineage.parentThreadId;
      if (parentId === null || seen.has(parentId)) break;
      seen.add(parentId);
      activeAt.set(parentId, Math.max(at, activeAt.get(parentId) ?? 0));
      child = byId.get(parentId);
    }
  }
  return activeAt;
}

/** Why the thread's latest run failed. */
function failureOf(
  thread: OrchestrationV2ThreadShell,
): Pick<ProjectManagerNewsItem, "lastError" | "usageLimitResetAt"> {
  const lastError = managerErrorExcerpt(thread.lastError ?? "");
  return {
    ...(lastError === undefined ? {} : { lastError }),
    ...(thread.usageLimitResetAt == null ? {} : { usageLimitResetAt: thread.usageLimitResetAt }),
  };
}

/** What `thread` has for its manager that happened after `cutoffMs` and the user has not opened. */
function newsFrom(
  thread: OrchestrationV2ThreadShell,
  cutoffMs: number,
  nowMs: number,
  stall: {
    readonly watchingSinceMs: number;
    readonly activeAtMs: number;
    /** The manager was told of this stall, and nothing happened on the thread since. */
    readonly told: boolean;
  },
): ProjectManagerNewsItem | null {
  if (thread.archivedAt !== null || thread.deletedAt !== null) return null;
  if (thread.laterAt != null || thread.delegatedFrom != null) return null;
  if (isThreadMuted(thread, nowMs) || isSnoozed(thread, nowMs)) return null;
  const phase = projectThreadAwarenessV2({ ...AWARENESS, thread })?.phase;
  let kind: ProjectManagerNewsItem["kind"];
  let at: number | null;
  if (phase === "completed" || phase === "failed") {
    if (finishedBeforeMuteEnd(thread, thread.latestRunCompletedAt)) return null;
    kind = phase === "completed" ? "finished" : "failed";
    at = millis(thread.latestRunCompletedAt);
  } else if (phase === "waiting_for_input" || phase === "waiting_for_approval") {
    kind = "needs you";
    const marked = (thread.pendingBackgroundTasks ?? []).flatMap((task) =>
      task.needsUserAction === true && task.needsUserActionAt != null
        ? [Date.parse(task.needsUserActionAt)]
        : [],
    );
    at = millis(thread.pendingRuntimeRequest?.createdAt) ?? (Math.max(0, ...marked) || null);
  } else {
    // Opening a thread does not show that it hangs, so an opened one is still reported.
    const dueAt = stalledAt(thread, phase, Math.max(stall.watchingSinceMs, stall.activeAtMs));
    if (dueAt === null || dueAt > nowMs || stall.told || isManagedElsewhere(thread)) return null;
    return {
      threadId: thread.id,
      title: thread.title,
      kind: "may be stuck",
      quietMinutes: Math.max(0, Math.floor((nowMs - stall.activeAtMs) / 60_000)),
    };
  }
  if (at === null || at <= cutoffMs) return null;
  const visitedAt = millis(thread.lastVisitedAt);
  if (visitedAt !== null && visitedAt >= at) return null;
  return {
    threadId: thread.id,
    title: thread.title,
    kind,
    ...(kind === "failed" ? failureOf(thread) : {}),
  };
}

export interface ProjectManagerNote {
  readonly managerId: OrchestrationV2ThreadShell["id"];
  readonly items: ReadonlyArray<ProjectManagerNewsItem>;
  /** The manager works from an older brief, so the note carries the current one. */
  readonly brief: boolean;
}

/** The note a project's manager is owed now, or null when there is none to send. */
export function planProjectManagerNote(input: {
  readonly entry: ProjectManagerSettings | undefined;
  /** The project's threads, the manager among them. */
  readonly threads: ReadonlyArray<OrchestrationV2ThreadShell>;
  /** The manager's messages. */
  readonly messages: ReadonlyArray<
    Pick<OrchestrationV2ConversationMessage, "id" | "createdBy" | "createdAt" | "text">
  >;
  readonly nowMs: number;
  /** When this server last started or woke. Quiet time before that is not a stall. */
  readonly watchingSinceMs: number;
}): ProjectManagerNote | null {
  const { entry, nowMs } = input;
  if (entry === undefined || !entry.enabled || entry.threadId === null) return null;
  const manager = input.threads.find((thread) => thread.id === entry.threadId);
  if (manager === undefined || manager.archivedAt !== null || manager.deletedAt !== null) {
    return null;
  }
  // Its own run ending looks again, so news gathered meanwhile goes in one note.
  if (
    manager.pendingRuntimeRequest !== null ||
    BUSY_STATUSES.has(manager.activityRunStatus ?? manager.status)
  ) {
    return null;
  }
  const prefix = noteIdPrefix(manager.id);
  const noted = input.messages.flatMap((message) =>
    message.id.startsWith(prefix) ? [Number(message.id.slice(prefix.length))] : [],
  );
  const userWroteAt = Math.max(
    0,
    ...input.messages.flatMap((message) =>
      message.createdBy === "user" ? [DateTime.toEpochMillis(message.createdAt)] : [],
    ),
  );
  if (noted.filter((at) => at > userWroteAt).length >= MAX_UNANSWERED_MANAGER_NOTES) return null;
  const since = Date.parse(entry.since);
  const cutoffMs = Math.max(Number.isNaN(since) ? nowMs : since, ...noted);
  const activeAt = lastActivity(input.threads);
  const items = input.threads.flatMap((thread) => {
    if (thread.id === manager.id) return [];
    const activeAtMs = activeAt.get(thread.id) ?? 0;
    const told = input.messages.some(
      (message) =>
        message.id.startsWith(prefix) &&
        Number(message.id.slice(prefix.length)) >= activeAtMs &&
        noteReportsStall(message.text, thread.id),
    );
    const stall = { watchingSinceMs: input.watchingSinceMs, activeAtMs, told };
    return newsFrom(thread, cutoffMs, nowMs, stall) ?? [];
  });
  const brief =
    input.messages.length > 0 &&
    !input.messages.some((message) => message.text.includes(PROJECT_MANAGER_BRIEF));
  return items.length === 0 && !brief ? null : { managerId: manager.id, items, brief };
}

export class ProjectManagerReactor extends Context.Service<
  ProjectManagerReactor,
  {
    readonly start: () => Effect.Effect<void, never, Scope.Scope>;
    /** Sends the project's manager the note it is owed, if any. */
    readonly check: (
      projectId: ProjectId,
    ) => Effect.Effect<
      void,
      | Orchestrator.OrchestratorV2Error
      | ProjectionStore.ProjectionStoreV2Error
      | ServerSettingsError
    >;
  }
>()("t3/orchestration-v2/ProjectManagerReactor") {}

/** Events after which a project may have news, or its manager may have become free for it. */
function canBringNews(event: OrchestrationV2DomainEvent) {
  if (event.type === "runtime-request.updated") return true;
  return (
    event.type === "run.updated" &&
    ["completed", "failed", "cancelled", "interrupted", "waiting"].includes(event.payload.status)
  );
}

const make = Effect.gen(function* () {
  const engine = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const serverSettings = yield* ServerSettings.ServerSettingsService;

  // Managed projects are looked at every few minutes, so a longer gap means the machine slept.
  let lookedAtMs = Number.NEGATIVE_INFINITY;
  let watchingSinceMs = 0;
  const watchedSince = (nowMs: number) => {
    if (nowMs - lookedAtMs > 2 * Duration.toMillis(STALL_CHECK_INTERVAL)) watchingSinceMs = nowMs;
    lookedAtMs = nowMs;
    return watchingSinceMs;
  };

  /** A deleted manager is forgotten, so the next click sets up a new one. */
  const forget = (projectId: string, entry: ProjectManagerSettings) =>
    serverSettings.updateSettings({
      projectManagers: { [projectId]: { ...entry, threadId: null } },
    });

  /** Ends each listed item with what its thread last said, where a question to the user sits. */
  const withLastReplies = (
    items: ReadonlyArray<ProjectManagerNewsItem>,
    threads: ReadonlyArray<OrchestrationV2ThreadShell>,
  ) =>
    Effect.forEach(items, (item, index) => {
      const thread = threads.find(({ id }) => id === item.threadId);
      if (index >= PROJECT_MANAGER_NOTE_ITEMS || thread == null || thread.latestRunId === null) {
        return Effect.succeed(item);
      }
      return projections
        .getTurnItemTail(thread.id, {
          runIds: [thread.latestRunId],
          types: ["assistant_message"],
          limit: 1,
        })
        .pipe(
          Effect.map(([reply]) => {
            const lastReply =
              reply?.type === "assistant_message" ? managerReplyExcerpt(reply.text) : undefined;
            return lastReply === undefined ? item : { ...item, lastReply };
          }),
        );
    });

  const sendNote = Effect.fnUntraced(function* (projectId: ProjectId) {
    const entry = (yield* serverSettings.getSettings).projectManagers[projectId];
    if (entry === undefined || !entry.enabled || entry.threadId === null) return;
    // Read before the threads, so work that ends during the read is told next time, not missed.
    const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
    const watchingSince = watchedSince(nowMs);
    const { threads } = yield* projections.getShellSnapshot({ projectId });
    if (!threads.some((thread) => thread.id === entry.threadId)) {
      const manager = yield* projections.getThreadShell(entry.threadId);
      if (manager === null || manager.deletedAt !== null) yield* forget(projectId, entry);
      return;
    }
    const { messages } = yield* projections.getThreadRecords(entry.threadId, ["messages"]);
    const note = planProjectManagerNote({
      entry,
      threads,
      messages,
      nowMs,
      watchingSinceMs: watchingSince,
    });
    if (note === null) return;
    const items = yield* withLastReplies(note.items, threads);
    const count = items.length;
    yield* engine.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make(`server:manager-note:${note.managerId}:${nowMs}`),
      threadId: note.managerId,
      messageId: MessageId.make(`${noteIdPrefix(note.managerId)}${nowMs}`),
      text: projectManagerNoteText(items, { brief: note.brief }),
      notification: {
        source: { kind: "system" },
        outcome: items.some((item) => item.kind === "failed") ? "failed" : "updated",
        summary:
          count === 0
            ? "Manager updated"
            : count === 1
              ? "1 thread changed"
              : `${count} threads changed`,
      },
      attachments: [],
      dispatchMode: { type: "queue_after_active" },
      createdBy: "agent",
      creationSource: "server",
    });
  });

  const start: ProjectManagerReactor["Service"]["start"] = Effect.fn("ProjectManagerReactor.start")(
    function* () {
      const scope = yield* Effect.scope;
      const perProject = yield* KeyedLock.makeRunner<ProjectId>();
      const waiting = new Set<ProjectId>();

      const schedule = (projectId: ProjectId) =>
        Effect.suspend(() => {
          if (waiting.has(projectId)) return Effect.void;
          waiting.add(projectId);
          return Effect.sleep(NOTE_DELAY).pipe(
            Effect.andThen(Effect.sync(() => waiting.delete(projectId))),
            Effect.andThen(
              perProject.run(
                projectId,
                sendNote(projectId).pipe(
                  Effect.catchCause((cause) =>
                    Effect.logWarning("sending a project manager note failed", {
                      projectId,
                      cause,
                    }),
                  ),
                ),
              ),
            ),
            Effect.forkIn(scope),
            Effect.asVoid,
          );
        });

      const managedProjects = serverSettings.getSettings.pipe(
        Effect.map(
          (settings) =>
            new Set(
              Object.entries(settings.projectManagers)
                .filter(([, entry]) => entry.enabled && entry.threadId !== null)
                .map(([projectId]) => projectId as ProjectId),
            ),
        ),
      );

      const onEvent = Effect.fnUntraced(function* (event: OrchestrationV2DomainEvent) {
        if (event.type === "thread.deleted") {
          const { projectManagers } = yield* serverSettings.getSettings;
          for (const [projectId, entry] of Object.entries(projectManagers)) {
            if (entry.threadId === event.threadId) yield* forget(projectId, entry);
          }
          return;
        }
        if (!canBringNews(event)) return;
        const managed = yield* managedProjects;
        if (managed.size === 0) return;
        const shell = yield* projections.getThreadShell(event.threadId);
        if (shell !== null && managed.has(shell.projectId)) yield* schedule(shell.projectId);
      });

      // The first look also covers what happened while the server was down, which has no event
      // left to announce it.
      yield* forkParked(
        managedProjects.pipe(
          Effect.flatMap((projectIds) => Effect.forEach(projectIds, schedule, { discard: true })),
          Effect.catchCause((cause) =>
            Effect.logWarning("looking at managed projects failed", { cause }),
          ),
          Effect.repeat(Schedule.spaced(STALL_CHECK_INTERVAL)),
        ),
      );

      yield* forkParked(
        Stream.runForEach(engine.streamReactorEvents("lifecycle"), (event) =>
          onEvent(event).pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("reading an event for project managers failed", {
                threadId: event.threadId,
                cause,
              }),
            ),
          ),
        ).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("project manager event stream failed", { cause }),
          ),
        ),
      );
    },
  );

  return ProjectManagerReactor.of({ start, check: sendNote });
});

export const layer = Layer.effect(ProjectManagerReactor, make);
