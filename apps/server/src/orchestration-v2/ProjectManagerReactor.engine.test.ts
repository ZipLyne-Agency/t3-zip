import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it } from "@effect/vitest";
import {
  CommandId,
  EventId,
  MessageId,
  ProjectId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { PROJECT_MANAGER_BRIEF } from "@t3tools/shared/projectManager";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import { CodexProviderCapabilities } from "./Adapters/CodexAdapterSupport.ts";
import * as EventSink from "./EventSink.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProjectManagerReactor from "./ProjectManagerReactor.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";

const projectId = ProjectId.make("project:managed");
const managerId = ThreadId.make("thread:manager");
const instanceId = ProviderInstanceId.make("codex");
const modelSelection = { instanceId, model: "gpt-5.1-codex" };
const adapter = {
  instanceId,
  driver: ProviderDriverKind.make("codex"),
  getCapabilities: () => Effect.succeed(CodexProviderCapabilities),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
  openSession: () => Effect.die("No provider process needed for manager notes"),
} as ProviderAdapter.ProviderAdapter["Service"];

const layerDatabase = SqlitePersistence.layerMemory;
const layerEngine = Layer.mergeAll(
  layerDatabase,
  ProjectionStore.layer.pipe(Layer.provide(NodeCrypto.layerDigest), Layer.provide(layerDatabase)),
  ProviderReplayHarness.layerWithRegistry(
    { name: "project-manager" },
    ProviderAdapterRegistry.layerFromAdapters([adapter]),
    { databaseLayer: layerDatabase, runEffectWorker: false },
  ),
);
const layerTest = ProjectManagerReactor.layer.pipe(
  Layer.provideMerge(
    ServerSettings.layerTest({
      projectManagers: {
        [projectId]: { enabled: true, threadId: managerId, since: "1970-01-01T00:00:00.000Z" },
      },
    }),
  ),
  Layer.provideMerge(layerEngine),
);

const createThread = (threadId: ThreadId, title: string) =>
  Effect.flatMap(Orchestrator.OrchestratorV2, (orchestrator) =>
    orchestrator.dispatch({
      type: "thread.create",
      commandId: CommandId.make(`create:${threadId}`),
      threadId,
      projectId,
      title,
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      createdBy: "user",
      creationSource: "web",
    }),
  );

const userSends = (threadId: ThreadId, id: string) =>
  Effect.flatMap(Orchestrator.OrchestratorV2, (orchestrator) =>
    orchestrator.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make(`send:${id}`),
      threadId,
      messageId: MessageId.make(`message:${id}`),
      text: id === "brief" ? PROJECT_MANAGER_BRIEF : id,
      attachments: [],
      dispatchMode: { type: "start_immediately" },
      createdBy: "user",
      creationSource: "web",
    }),
  );

/** Ends every unfinished run on the thread, as its provider would. */
const completeRuns = Effect.fnUntraced(function* (threadId: ThreadId) {
  yield* TestClock.adjust("1 minute");
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const sink = yield* EventSink.EventSinkV2;
  const now = yield* DateTime.now;
  const { runs } = yield* projections.getThreadRecords(threadId, ["runs"]);
  yield* sink.write({
    events: runs
      .filter((run) => run.status !== "completed")
      .map((run) => ({
        id: EventId.make(`completed:${run.id}`),
        type: "run.updated" as const,
        threadId,
        runId: run.id,
        occurredAt: now,
        payload: { ...run, status: "completed" as const, completedAt: now },
      })),
  });
  yield* TestClock.adjust("1 second");
});

const finishThread = Effect.fnUntraced(function* (name: string) {
  const threadId = ThreadId.make(`thread:${name}`);
  yield* createThread(threadId, name);
  yield* userSends(threadId, name);
  yield* completeRuns(threadId);
});

const replies = Effect.fnUntraced(function* (threadId: ThreadId, text: string) {
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const sink = yield* EventSink.EventSinkV2;
  const now = yield* DateTime.now;
  const { runs } = yield* projections.getThreadRecords(threadId, ["runs"]);
  const run = runs.at(-1)!;
  yield* sink.write({
    events: [
      {
        id: EventId.make(`reply:${run.id}`),
        type: "turn-item.updated" as const,
        threadId,
        runId: run.id,
        occurredAt: now,
        payload: {
          id: TurnItemId.make(`reply:${run.id}`),
          type: "assistant_message" as const,
          threadId,
          runId: run.id,
          nodeId: null,
          providerThreadId: null,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: 1_000,
          status: "completed" as const,
          title: null,
          startedAt: now,
          completedAt: now,
          updatedAt: now,
          messageId: MessageId.make(`reply:${run.id}`),
          text,
          streaming: false,
        },
      },
    ],
  });
});

const notes = Effect.map(
  Effect.flatMap(ProjectionStore.ProjectionStoreV2, (projections) =>
    projections.getThreadRecords(managerId, ["messages"]),
  ),
  ({ messages }) => messages.filter((message) => message.notification !== undefined),
);

const startManager = Effect.gen(function* () {
  yield* TestClock.adjust("1 minute");
  yield* createThread(managerId, "Manager");
  yield* userSends(managerId, "brief");
  yield* completeRuns(managerId);
});

it.effect("tells the manager each thing once, and stops until the user writes to it", () =>
  Effect.gen(function* () {
    const reactor = yield* ProjectManagerReactor.ProjectManagerReactor;
    yield* startManager;
    yield* finishThread("first");
    yield* replies(ThreadId.make("thread:first"), "All tests pass.\n\nWant me to commit this?");
    yield* finishThread("second");

    yield* reactor.check(projectId);
    const [note] = yield* notes;
    assert.include(note?.text, '"first" finished');
    assert.include(note?.text, 'Last reply: "All tests pass. Want me to commit this?"');
    assert.include(note?.text, '"second" finished');
    assert.equal(note?.createdBy, "agent");
    // The manager is busy with the note, then free with nothing new.
    yield* reactor.check(projectId);
    yield* completeRuns(managerId);
    yield* reactor.check(projectId);
    assert.lengthOf(yield* notes, 1);

    for (let index = 2; index <= ProjectManagerReactor.MAX_UNANSWERED_MANAGER_NOTES; index += 1) {
      yield* finishThread(`worker-${index}`);
      yield* reactor.check(projectId);
      assert.lengthOf(yield* notes, index);
      yield* completeRuns(managerId);
    }
    yield* finishThread("over-the-cap");
    yield* reactor.check(projectId);
    assert.lengthOf(yield* notes, ProjectManagerReactor.MAX_UNANSWERED_MANAGER_NOTES);

    yield* userSends(managerId, "go-on");
    yield* completeRuns(managerId);
    yield* reactor.check(projectId);
    assert.lengthOf(yield* notes, ProjectManagerReactor.MAX_UNANSWERED_MANAGER_NOTES + 1);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("notes a finished thread on its own once started, and forgets a deleted manager", () =>
  Effect.gen(function* () {
    const reactor = yield* ProjectManagerReactor.ProjectManagerReactor;
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const settings = yield* ServerSettings.ServerSettingsService;
    yield* startManager;
    yield* reactor.start();
    yield* TestClock.adjust("1 minute");

    yield* finishThread("watched");
    yield* TestClock.adjust(ProjectManagerReactor.NOTE_DELAY);
    yield* TestClock.adjust("1 second");
    assert.lengthOf(yield* notes, 1);

    yield* completeRuns(managerId);
    yield* orchestrator.dispatch({
      type: "thread.delete",
      commandId: CommandId.make("delete-manager"),
      threadId: managerId,
    });
    yield* TestClock.adjust(ProjectManagerReactor.NOTE_DELAY);
    assert.isNull((yield* settings.getSettings).projectManagers[projectId]?.threadId);
  }).pipe(Effect.scoped, Effect.provide(layerTest)),
);

it.effect("notices on its own that a working thread went quiet, and says so once", () =>
  Effect.gen(function* () {
    const reactor = yield* ProjectManagerReactor.ProjectManagerReactor;
    yield* startManager;
    yield* reactor.start();
    yield* TestClock.adjust("1 minute");
    const threadId = ThreadId.make("thread:hung");
    yield* createThread(threadId, "hung");
    yield* userSends(threadId, "hung");

    yield* Effect.repeat(TestClock.adjust("1 minute"), { times: 25 });
    assert.lengthOf(yield* notes, 0);
    yield* Effect.repeat(TestClock.adjust("1 minute"), { times: 10 });
    const [note] = yield* notes;
    assert.include(note?.text, '"hung" may be stuck (no activity for 3');
    yield* completeRuns(managerId);
    yield* Effect.repeat(TestClock.adjust("1 minute"), { times: 60 });
    assert.lengthOf(yield* notes, 1);
  }).pipe(Effect.scoped, Effect.provide(layerTest)),
);
