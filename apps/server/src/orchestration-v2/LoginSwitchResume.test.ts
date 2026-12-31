import { assert, describe, it } from "@effect/vitest";
import {
  CommandId,
  EnvironmentId,
  MessageId,
  ProjectId,
  RunId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { OrchestrationV2DomainEvent } from "@t3tools/contracts/orchestrationV2";
import type { ServerProvider } from "@t3tools/contracts/server";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import { checkpointWorkspace } from "@t3tools/provider-testing/replayWorkspace";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";

import * as McpToolkitSupport from "../../testkit/McpToolkitSupport.ts";
import { descriptorOf } from "../peer/PeerLinks.testkit.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ZipSwapLink from "../zipswap/ZipSwapLink.ts";
import { ClaudeProviderCapabilities } from "./Adapters/ClaudeAdapter.ts";
import * as EffectWorker from "./EffectWorker.ts";
import * as LoginSwitchResume from "./LoginSwitchResume.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ProviderSessionManager from "./ProviderSessionManager.ts";

const NOW = Date.parse("2026-12-23T10:00:00.000Z");
const iso = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));
const instanceId = ProviderInstanceId.make("claudeAgent");
const driver = ProviderDriverKind.make("claudeAgent");
const model = "claude-test";

const provider = (email: string, usedPercent: number, checkedAt: number): ServerProvider =>
  // The reactor reads only these fields.
  ({
    instanceId,
    driver,
    enabled: true,
    installed: true,
    auth: { status: "authenticated", email },
    usageLimits: {
      checkedAt: iso(checkedAt),
      windows: [
        { id: "five_hour", kind: "session", label: "Session", usedPercent, resetsAt: iso(4e12) },
      ],
    },
  }) as unknown as ServerProvider;

const status = (input: {
  readonly active: string;
  readonly switchedAt?: number;
  readonly blocked?: boolean;
}): ZipSwapLink.ZipSwapStatus => ({
  version: 1,
  updatedAt: iso(NOW),
  providers: [
    {
      provider: "claude",
      autoSwitch: true,
      ...(input.switchedAt === undefined ? {} : { switchedAt: iso(input.switchedAt) }),
      accounts: ["old@example.com", "new@example.com"].map((email) => ({
        id: email,
        email,
        name: email,
        plan: "Max",
        active: email === input.active,
        next: false,
        blocked: input.blocked === true,
        trusted: true,
        windows: [],
      })),
    },
  ],
  results: [],
});

describe("loginHasRoom", () => {
  const change = { at: NOW, readingAfter: NOW - 60_000 };
  const base = { change, model, nowMs: NOW, zipSwap: undefined };

  it("waits for a reading of the new account", () => {
    assert.isFalse(
      LoginSwitchResume.loginHasRoom({ ...base, provider: provider("new", 5, NOW - 60_000) }),
    );
    assert.isTrue(LoginSwitchResume.loginHasRoom({ ...base, provider: provider("new", 5, NOW) }));
  });

  it("takes ZipSwap's reading first, and either one saying no", () => {
    const [, account] = status({ active: "new@example.com" }).providers[0]!.accounts;
    const stale = provider("new@example.com", 100, NOW - 60_000);
    assert.isTrue(LoginSwitchResume.loginHasRoom({ ...base, provider: stale, zipSwap: account }));
    assert.isFalse(
      LoginSwitchResume.loginHasRoom({
        ...base,
        provider: provider("new@example.com", 5, NOW),
        zipSwap: { ...account!, blocked: true },
      }),
    );
    assert.isFalse(
      LoginSwitchResume.loginHasRoom({
        ...base,
        provider: provider("new@example.com", 100, NOW),
        zipSwap: account,
      }),
    );
  });
});

describe("waitingOnLimit", () => {
  const thread = {
    id: ThreadId.make("thread"),
    providerInstanceId: instanceId,
    status: "failed" as const,
    lastErrorClass: "usage_limit" as const,
    latestRunId: RunId.make("run"),
    latestRunModel: model,
    latestRunCompletedAt: DateTime.makeUnsafe(NOW + 1_000),
    usageLimitResetAt: iso(NOW + 3_600_000),
    updatedAt: DateTime.makeUnsafe(NOW),
    archivedAt: null,
    settledOverride: null,
    pendingRuntimeRequest: null,
    limitRecovery: null,
    snoozedUntil: null,
    lineage: {
      parentThreadId: null,
      relationshipToParent: null,
      rootThreadId: ThreadId.make("thread"),
    },
  };
  const stopped = (overrides: Partial<typeof thread> | Record<string, unknown>) =>
    LoginSwitchResume.waitingOnLimit([{ ...thread, ...overrides }], instanceId, NOW + 5_000)
      .length === 1;

  it("takes only the changed provider's threads", () => {
    assert.isTrue(stopped({}));
    assert.isFalse(stopped({ providerInstanceId: ProviderInstanceId.make("other") }));
  });

  it("leaves a passed reset to the reset resume, and the user's own snooze alone", () => {
    assert.isFalse(stopped({ usageLimitResetAt: iso(NOW) }));
    assert.isTrue(stopped({ snoozedUntil: DateTime.makeUnsafe(NOW + 3_600_000) }));
    assert.isFalse(stopped({ snoozedUntil: DateTime.makeUnsafe(NOW + 86_400_000) }));
  });
});

describe("LoginSwitchResume", () => {
  it.effect.each([
    { name: "resumes on an account with room", next: "login", room: true, resumes: true },
    { name: "stays stopped on another spent account", next: "login", room: false, resumes: false },
    { name: "resumes once ZipSwap switched", next: "zipswap", room: true, resumes: true },
    { name: "leaves the new account's own limit", next: "late", room: true, resumes: false },
    { name: "stays stopped with resuming off", next: "off", room: true, resumes: false },
    { name: "waits for a shared process to finish", next: "busy", room: true, resumes: true },
    { name: "resumes a run started on the old process", next: "stale", room: true, resumes: true },
    { name: "leaves a new process's own limit", next: "replaced", room: true, resumes: false },
  ] as const)("$name", ({ next, room, resumes }) =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW);
      const cwd = yield* checkpointWorkspace("login-switch-resume");
      const turns: Array<McpToolkitSupport.ScriptedStartedTurn> = [];
      const adapter = McpToolkitSupport.makeScriptedProviderAdapter({
        instanceId,
        driver,
        model,
        cwd,
        capabilities: ClaudeProviderCapabilities,
        turns,
      });
      const base = McpToolkitSupport.makeMcpTestBaseLayer({
        prefix: "t3-login-switch-resume-",
        name: "login-switch-resume",
        adapterRegistry: ProviderAdapterRegistry.layerSingle(adapter),
        settings: { autoResumeLimitedThreads: next !== "off" },
        environmentDescriptor: descriptorOf(EnvironmentId.make("environment:switch"), "Switch"),
      });

      let providers = [provider("old@example.com", 100, NOW)];
      const updates = yield* PubSub.unbounded<ReadonlyArray<ServerProvider>>();
      const signIn = (entry: ServerProvider) =>
        Effect.suspend(() => {
          providers = [entry];
          return PubSub.publish(updates, providers);
        });
      const layerRegistry = Layer.effect(
        ProviderRegistry.ProviderRegistry,
        Effect.map(ProviderRegistry.ProviderRegistry, (empty) =>
          ProviderRegistry.ProviderRegistry.of({
            ...empty,
            getProviders: Effect.sync(() => providers),
            refreshInstance: Effect.fn("test.refreshInstance")(function* () {
              if (next === "zipswap") yield* signIn(provider("new@example.com", 100, NOW));
              return providers;
            }),
            streamChanges: Stream.fromPubSub(updates),
          }),
        ),
      ).pipe(Layer.provide(ProviderRegistry.layerEmpty));

      const zipSwap = yield* SubscriptionRef.make<ZipSwapLink.ZipSwapStatus | null>(null);
      const reported: string[] = [];
      const layerLink = Layer.succeed(
        ZipSwapLink.ZipSwapLink,
        ZipSwapLink.ZipSwapLink.of({
          current: SubscriptionRef.get(zipSwap),
          changes: SubscriptionRef.changes(zipSwap),
          switchAccount: () => Effect.void,
          reportLimit: ({ email }) => Effect.sync(() => void reported.push(email)),
        }),
      );

      const startsLate = next === "late" || next === "stale" || next === "replaced";
      const sharesProcess = next === "busy" || next === "stale" || next === "replaced";
      let shared: "idle" | "busy" | "gone" = sharesProcess ? "busy" : "gone";
      // Compared by identity only.
      const openProcess = () => ({}) as unknown as ProviderAdapter.ProviderAdapterSessionRuntime;
      let sharedProcess = openProcess();
      const layerSessions = Layer.effect(
        ProviderSessionManager.ProviderSessionManagerV2,
        Effect.map(ProviderSessionManager.ProviderSessionManagerV2, (manager) =>
          ProviderSessionManager.ProviderSessionManagerV2.of({
            ...manager,
            get: () =>
              Effect.sync(() => (shared === "gone" ? Option.none() : Option.some(sharedProcess))),
            otherWorkingThreads: () =>
              Effect.sync(() => (shared === "busy" ? [ThreadId.make("other")] : [])),
            releaseUnlessBusy: () =>
              Effect.sync(() => {
                shared = "gone";
                return true;
              }),
          }),
        ),
      );

      const layer = LoginSwitchResume.layer.pipe(
        Layer.provide(Layer.mergeAll(layerRegistry, layerLink, layerSessions)),
        Layer.provideMerge(base),
      );

      yield* Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const threadId = ThreadId.make("thread:login-switch");
        const watch = (predicate: (event: OrchestrationV2DomainEvent) => boolean) =>
          orchestrator
            .streamDomainEventsFrom(0)
            .pipe(Stream.filter(predicate), Stream.take(1), Stream.runDrain, Effect.forkScoped);
        yield* orchestrator.dispatch({
          type: "thread.create",
          commandId: CommandId.make("create"),
          threadId,
          projectId: ProjectId.make("project:login-switch"),
          title: "Limited",
          modelSelection: { instanceId, model },
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: cwd,
          createdBy: "user",
          creationSource: "web",
        });
        if (startsLate) {
          yield* TestClock.adjust("1 second");
          yield* signIn(provider("new@example.com", 5, NOW + 1_000));
          yield* TestClock.adjust("1 second");
          if (next === "replaced") sharedProcess = openProcess();
          // Past the next look at the process.
          yield* TestClock.adjust("70 seconds");
        }
        const running = yield* watch(
          (event) => event.type === "provider-turn.updated" && event.payload.status === "running",
        );
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          commandId: CommandId.make("start"),
          threadId,
          messageId: MessageId.make("message:start"),
          text: "Work",
          attachments: [],
          dispatchMode: { type: "start_immediately" },
          createdBy: "user",
          creationSource: "web",
        });
        yield* worker.drain();
        yield* Fiber.join(running);
        const turn = turns[0]!;
        const providerTurn = (yield* orchestrator.getThreadProjection(threadId)).providerTurns[0]!;
        const failed = yield* watch(
          (event) => event.type === "run.updated" && event.payload.status === "failed",
        );
        yield* Effect.forEach(
          [
            {
              type: "provider_turn.updated",
              driver,
              providerTurn: {
                ...providerTurn,
                status: "failed",
                completedAt: yield* DateTime.now,
              },
            },
            {
              type: "turn.terminal",
              driver,
              providerThreadId: providerTurn.providerThreadId,
              providerTurnId: providerTurn.id,
              runOrdinal: turn.turn.runOrdinal,
              failureItemOrdinal: 1,
              status: "failed",
              failure: {
                class: "usage_limit",
                message: "Claude usage limit reached.",
                code: null,
                retryable: null,
                resetAt: iso(NOW + 4 * 3_600_000),
              },
              threadDisposition: "reusable",
            },
          ] satisfies ReadonlyArray<ProviderAdapter.ProviderAdapterEvent>,
          (event) => Queue.offer(turn.events, event),
          { discard: true },
        );
        yield* Fiber.join(failed);
        yield* worker.drain();
        const runs = () =>
          Effect.map(orchestrator.getThreadProjection(threadId), (projection) => projection.runs);
        const settle = Effect.andThen(TestClock.adjust("70 seconds"), worker.drain());

        yield* settle;
        assert.lengthOf(yield* runs(), 1);
        // A limit of the old process is not the new sign-in's.
        const limited = startsLate ? "new@example.com" : "old@example.com";
        assert.deepEqual(reported, next === "stale" ? [] : [limited]);

        if (next === "zipswap") {
          yield* SubscriptionRef.set(
            zipSwap,
            status({ active: "new@example.com", switchedAt: NOW + 70_000 }),
          );
        } else if (!startsLate) {
          yield* signIn(provider("new@example.com", room ? 5 : 100, NOW + 71_000));
        }
        yield* settle;
        if (next === "busy" || next === "stale") {
          // Longer than a change is kept once its process is gone.
          yield* TestClock.adjust("40 minutes");
          assert.lengthOf(yield* runs(), 1);
          shared = "idle";
          yield* settle;
          assert.equal(shared, "gone");
        }
        const [first, second, ...more] = yield* runs();
        assert.lengthOf(more, 0);
        assert.equal(second?.manualContinuationOfRunId, resumes ? first!.id : undefined);
        assert.equal(second === undefined, !resumes);
      }).pipe(Effect.scoped, Effect.provide(layer));
    }),
  );
});
