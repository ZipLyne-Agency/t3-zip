import { describe, expect, it } from "@effect/vitest";
import { MessageId, RuntimeRequestId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import type { ProjectManagerSettings } from "@t3tools/contracts/settings";
import { PROJECT_MANAGER_BRIEF, projectManagerNoteText } from "@t3tools/shared/projectManager";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";

import {
  MAX_UNANSWERED_MANAGER_NOTES,
  planProjectManagerNote,
  STALL_AFTER,
  WAITING_STALL_AFTER,
} from "./ProjectManagerReactor.ts";

const START = Date.parse("2026-12-22T10:00:00.000Z");
const NOW = START + 60_000;
const at = (ms: number) => DateTime.makeUnsafe(ms);

const entry: ProjectManagerSettings = {
  enabled: true,
  threadId: ThreadId.make("manager"),
  since: DateTime.formatIso(DateTime.makeUnsafe(START)),
};

const shell = (
  id: string,
  overrides: Partial<OrchestrationV2ThreadShell> = {},
): OrchestrationV2ThreadShell =>
  // The planner reads only these fields of a shell.
  ({
    id: ThreadId.make(id),
    title: id,
    lineage: {
      rootThreadId: ThreadId.make(id),
      parentThreadId: null,
      relationshipToParent: null,
    },
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-6.3-astra" },
    status: "completed",
    pendingRuntimeRequest: null,
    pendingBackgroundTasks: [],
    settledOverride: null,
    latestRunCompletedAt: at(START + 1_000),
    updatedAt: at(START + 1_000),
    archivedAt: null,
    deletedAt: null,
    ...overrides,
  }) as OrchestrationV2ThreadShell;

const manager = (overrides: Partial<OrchestrationV2ThreadShell> = {}) =>
  shell("manager", overrides);

const message = (id: string, createdBy: "user" | "agent", ms: number) => ({
  id: MessageId.make(id),
  createdBy,
  createdAt: at(ms),
  text: id === "brief" ? PROJECT_MANAGER_BRIEF : id,
});
const brief = message("brief", "user", START - 1);
const note = (ms: number) => message(`message:manager-note:manager:${ms}`, "agent", ms);

const plan = (
  threads: ReadonlyArray<OrchestrationV2ThreadShell>,
  input: {
    readonly entry?: ProjectManagerSettings;
    readonly messages?: ReadonlyArray<ReturnType<typeof message>>;
    readonly nowMs?: number;
    readonly watchingSinceMs?: number;
  } = {},
) =>
  planProjectManagerNote({
    entry: input.entry ?? entry,
    threads,
    messages: [brief, ...(input.messages ?? [])],
    nowMs: input.nowMs ?? NOW,
    watchingSinceMs: input.watchingSinceMs ?? 0,
  });

describe("planProjectManagerNote", () => {
  it("gathers what finished, failed, and needs the user into one note", () => {
    const result = plan([
      manager(),
      shell("done"),
      shell("broke", { status: "failed" }),
      shell("asks", {
        status: "running",
        latestRunCompletedAt: null,
        pendingRuntimeRequest: {
          id: RuntimeRequestId.make("request"),
          kind: "user_input",
          createdAt: at(START + 2_000),
        },
      }),
      shell("busy", { status: "running", latestRunCompletedAt: null }),
    ]);
    expect(result?.items.map((item) => [item.threadId, item.kind])).toEqual([
      ["done", "finished"],
      ["broke", "failed"],
      ["asks", "needs you"],
    ]);
  });

  it("never reports the manager's own run to itself", () => {
    expect(plan([manager()])).toBeNull();
  });

  it("sends nothing while off, before setup, or to an archived manager", () => {
    const threads = [manager(), shell("done")];
    expect(plan(threads, { entry: { ...entry, enabled: false } })).toBeNull();
    expect(plan(threads, { entry: { ...entry, threadId: null } })).toBeNull();
    expect(plan([manager({ archivedAt: at(START) }), shell("done")])).toBeNull();
    expect(plan([shell("done")])).toBeNull();
  });

  it("holds news while the manager is working", () => {
    expect(plan([manager({ status: "running" }), shell("done")])).toBeNull();
    expect(plan([manager({ status: "queued" }), shell("done")])).toBeNull();
  });

  it("leaves out subagents, muted, set aside, opened, stopped, and quiet threads", () => {
    expect(
      plan([
        manager(),
        shell("child", {
          lineage: {
            rootThreadId: ThreadId.make("done"),
            parentThreadId: ThreadId.make("done"),
            relationshipToParent: "subagent",
          },
        }),
        shell("muted", { mutedAt: at(START) }),
        shell("later", { laterAt: at(START) }),
        shell("seen", { lastVisitedAt: at(START + 5_000) }),
        shell("stopped", { latestRunStopRequested: true }),
        shell("quiet", { latestRunQuiet: true }),
        shell("archived", { archivedAt: at(START) }),
      ]),
    ).toBeNull();
  });

  it("tells only what happened after it was turned on and after the last note", () => {
    const old = shell("old", { latestRunCompletedAt: at(START - 1) });
    expect(plan([manager(), old])).toBeNull();
    expect(plan([manager(), shell("done")], { messages: [note(START + 2_000)] })).toBeNull();
  });

  it("stops after unanswered notes until the user writes again", () => {
    const threads = [manager(), shell("done")];
    const notes = Array.from({ length: MAX_UNANSWERED_MANAGER_NOTES }, (_, index) =>
      note(START + index),
    );
    expect(plan(threads, { messages: notes })).toBeNull();
    expect(
      plan(threads, { messages: [...notes, message("user-says", "user", START + 500)] })?.items,
    ).toHaveLength(1);
  });

  it("says why a thread failed", () => {
    const [item] =
      plan([
        manager(),
        shell("limited", {
          status: "failed",
          lastError: "Usage limit\n reached",
          usageLimitResetAt: "2026-12-22T15:00:00.000Z",
        }),
      ])?.items ?? [];
    expect(item).toMatchObject({
      lastError: "Usage limit reached",
      usageLimitResetAt: "2026-12-22T15:00:00.000Z",
    });
  });

  describe("a working thread that goes quiet", () => {
    const stall = Duration.toMillis(STALL_AFTER);
    const working = (overrides: Partial<OrchestrationV2ThreadShell> = {}) =>
      shell("quiet", {
        status: "running",
        latestRunCompletedAt: null,
        updatedAt: at(START),
        ...overrides,
      });
    const late = START + stall + 60_000;

    it("is reported once per stall, opened or not", () => {
      const opened = working({ lastVisitedAt: at(late) });
      expect(plan([manager(), opened], { nowMs: START + stall - 1 })).toBeNull();
      expect(plan([manager(), opened], { nowMs: late })?.items).toEqual([
        { threadId: "quiet", title: "quiet", kind: "may be stuck", quietMinutes: 31 },
      ]);
      const items = plan([manager(), opened], { nowMs: late })?.items ?? [];
      const messages = [{ ...note(late), text: projectManagerNoteText(items) }];
      const later = late + 10 * stall;
      expect(plan([manager(), opened], { messages, nowMs: later })).toBeNull();
      // Nor again once the server restarted or the machine woke.
      const watchingSinceMs = late + stall;
      expect(plan([manager(), opened], { messages, nowMs: later, watchingSinceMs })).toBeNull();
      const again = working({ updatedAt: at(late + 1) });
      expect(plan([manager(), again], { messages, nowMs: later })?.items).toHaveLength(1);
    });

    it("is not stuck while a subagent under it works", () => {
      const under = (id: string, parentId: string, ms: number) =>
        shell(id, {
          status: "running",
          updatedAt: at(ms),
          lineage: {
            rootThreadId: ThreadId.make("quiet"),
            parentThreadId: ThreadId.make(parentId),
            relationshipToParent: "subagent",
          },
        });
      const nowMs = START + Duration.toMillis(WAITING_STALL_AFTER) + 60_000;
      const child = under("child", "quiet", START);
      const family = [manager(), working({ runningSubagentCount: 1 }), child];
      expect(plan([...family, under("grandchild", "child", nowMs - 1)], { nowMs })).toBeNull();
      // With the whole family quiet, only the thread the user sees is reported.
      expect(plan(family, { nowMs })?.items.map((item) => item.threadId)).toEqual(["quiet"]);
    });

    it("gets longer when it waits on a subagent or a background command", () => {
      const threads = [
        manager(),
        working({
          status: "completed",
          pendingBackgroundTasks: [{ taskId: "build", kind: "command", awaited: true }],
        } as Partial<OrchestrationV2ThreadShell>),
        { ...working({ runningSubagentCount: 1 }), id: ThreadId.make("parent") },
      ];
      expect(plan(threads, { nowMs: late })).toBeNull();
      // A dev server beside a live turn is not what the turn waits on.
      const besideServer = working({
        pendingBackgroundTasks: [{ taskId: "dev", kind: "command" }],
      });
      expect(plan([manager(), besideServer], { nowMs: late })?.items).toHaveLength(1);
      expect(
        plan(threads, { nowMs: START + Duration.toMillis(WAITING_STALL_AFTER) })?.items,
      ).toHaveLength(2);
    });

    it("is not stuck while it waits on another thread, a usage limit, or a sleeping machine", () => {
      const limitRecovery = { resetAt: "2026-12-22T15:00:00.000Z", autoResume: true };
      for (const thread of [
        working({ blockedOnThreadWait: true }),
        working({ limitRecovery } as Partial<OrchestrationV2ThreadShell>),
        working({ mutedAt: at(START) }),
      ]) {
        expect(plan([manager(), thread], { nowMs: late })).toBeNull();
      }
      expect(plan([manager(), working()], { nowMs: late, watchingSinceMs: late - 1 })).toBeNull();
    });
  });

  it("gives a manager with an older brief the current one, once", () => {
    const run = (messages: ReadonlyArray<ReturnType<typeof message>>) =>
      planProjectManagerNote({
        entry,
        threads: [manager()],
        messages,
        nowMs: NOW,
        watchingSinceMs: 0,
      });
    const old = message("an older brief", "user", START - 1);
    expect(run([old])).toMatchObject({ items: [], brief: true });
    expect(run([old, { ...note(START), text: PROJECT_MANAGER_BRIEF }])).toBeNull();
    // Its thread exists a moment before its first message does.
    expect(run([])).toBeNull();
  });
});
