import { EnvironmentId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  createInboxReturnTracker,
  isThreadWorking,
  sortInboxThreadsByReturn,
} from "./threadInbox.ts";
import { resolveThreadListStatus } from "./threadStatus.ts";

const environmentId = EnvironmentId.make("environment-1");

function thread(id: string, working: boolean) {
  return {
    id: ThreadId.make(id),
    environmentId,
    createdAt: "2026-06-01T00:00:00.000Z",
    unsettledAt: null,
    latestRun: null,
    hasActionableProposedPlan: false,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    interactionMode: "default" as const,
    runtime: working
      ? {
          status: "running" as const,
          activeRunId: null,
          providerInstanceId: ProviderInstanceId.make("codex"),
          providerName: "Codex",
          lastError: null,
          updatedAt: "2026-06-01T00:00:00.000Z",
        }
      : null,
  };
}

describe("createInboxReturnTracker", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
  });
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });
  it("stamps a thread when it stops working, but never on the first observation", () => {
    const tracker = createInboxReturnTracker();
    const first = tracker.observe([thread("a", true), thread("b", false)]);
    expect(first.returnedAt(thread("a", true))).toBeUndefined();
    expect(first.returnedAt(thread("b", false))).toBeUndefined();

    const held = tracker.observe([thread("a", false), thread("b", false)]);
    vi.advanceTimersByTime(2_000);
    const second = tracker.observe([thread("a", false), thread("b", false)]);
    expect(second.returnedAt(thread("a", false))).toBeDefined();
    expect(second.returnedAt(thread("b", false))).toBeUndefined();
    expect(tracker.returnedAt(thread("a", false))).toBe(second.returnedAt(thread("a", false)));
    // An earlier observation keeps its answer, so lists built from it stay valid.
    expect(held.isWorking(thread("a", false))).toBe(true);
    expect(held.returnedAt(thread("a", false))).toBeUndefined();
  });

  it("holds only placement, then expires and notifies without another shell event", () => {
    const tracker = createInboxReturnTracker();
    const notify = vi.fn();
    const unsubscribe = tracker.subscribe(notify);
    tracker.observe([thread("a", true)]);
    tracker.observe([thread("a", false)]);
    expect(isThreadWorking(thread("a", false))).toBe(false);
    expect(tracker.isWorking(thread("a", false))).toBe(true);
    vi.advanceTimersByTime(1_999);
    tracker.observe([thread("a", false)]);
    expect(tracker.isWorking(thread("a", false))).toBe(true);
    expect(tracker.returnedAt(thread("a", false))).toBeUndefined();
    vi.advanceTimersByTime(1);
    expect(tracker.isWorking(thread("a", false))).toBe(false);
    expect(tracker.returnedAt(thread("a", false))).toBe(12_000);
    expect(notify).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it("moves a thread whose run ended long ago at once, as after a reconnect", () => {
    const tracker = createInboxReturnTracker();
    const finished = {
      ...thread("a", false),
      latestRun: {
        runId: RunId.make("ended-while-away"),
        status: "completed" as const,
        requestedAt: "1970-01-01T00:00:02.000Z",
        startedAt: "1970-01-01T00:00:02.000Z",
        completedAt: "1970-01-01T00:00:09.000Z",
        assistantMessageId: null,
      },
    };
    // Runs that finished inside a timed mute that ended before observation resumed.
    const mutedRun = (id: string, mutedAt: string, completedAt: string, mutedUntil: string) => ({
      ...thread(id, false),
      mutedAt: `1970-01-01T00:${mutedAt}.000Z`,
      mutedUntil: `1970-01-01T00:${mutedUntil}.000Z`,
      latestRun: {
        ...finished.latestRun,
        runId: RunId.make(`ended-while-muted-${id}`),
        completedAt: `1970-01-01T00:${completedAt}.000Z`,
      },
    });
    const mutedLongAgo = mutedRun("b", "00:04", "00:09", "00:14");
    const mutedRecently = mutedRun("c", "03:05", "03:10", "03:15");
    tracker.observe([thread("a", true), thread("b", true), thread("c", true)]);
    vi.setSystemTime(200_000);
    tracker.observe([finished, mutedLongAgo, mutedRecently]);
    expect(tracker.isWorking(finished)).toBe(false);
    // The return is stamped at the run's completion, so it sorts the same after a reload.
    expect(tracker.returnedAt(finished)).toBe(9_000);
    expect(tracker.isWorking(mutedLongAgo)).toBe(false);
    expect(tracker.returnedAt(mutedLongAgo)).toBeUndefined();
    expect(tracker.isWorking(mutedRecently)).toBe(false);
    vi.advanceTimersByTime(2_000);
    expect(tracker.returnedAt(mutedRecently)).toBeUndefined();
  });

  it("holds a thread whose background subagent finished long after its turn ended", () => {
    const tracker = createInboxReturnTracker();
    const latestRun = {
      runId: RunId.make("launched-subagent"),
      status: "completed" as const,
      requestedAt: "1970-01-01T00:00:02.000Z",
      startedAt: "1970-01-01T00:00:02.000Z",
      completedAt: "1970-01-01T00:00:09.000Z",
      assistantMessageId: null,
    };
    const runtime = thread("a", true).runtime!;
    const waitingOnSubagent = {
      ...thread("a", false),
      latestRun,
      runtime: { ...runtime, status: "idle" as const },
    };
    const subagentFinished = {
      ...waitingOnSubagent,
      runtime: { ...runtime, status: "completed" as const },
    };
    expect(isThreadWorking(waitingOnSubagent)).toBe(true);
    tracker.observe([waitingOnSubagent]);
    vi.setSystemTime(200_000);
    tracker.observe([waitingOnSubagent]);
    // The parent resumes about 300 ms after the subagent's notification.
    tracker.observe([subagentFinished]);
    expect(tracker.isWorking(subagentFinished)).toBe(true);
    expect(tracker.returnedAt(subagentFinished)).toBeUndefined();
  });

  it("cancels a transient return on resume and grants a fresh grace after the next finish", () => {
    const tracker = createInboxReturnTracker();
    tracker.observe([thread("a", false)]);
    expect(tracker.isWorking(thread("a", false))).toBe(false);
    tracker.observe([thread("a", true)]);
    expect(tracker.isWorking(thread("a", true))).toBe(true);
    tracker.observe([thread("a", false)]);
    vi.advanceTimersByTime(1_500);
    tracker.observe([thread("a", true)]);
    vi.advanceTimersByTime(1_000);
    expect(tracker.returnedAt(thread("a", true))).toBeUndefined();
    tracker.observe([thread("a", false)]);
    vi.advanceTimersByTime(1_999);
    expect(tracker.isWorking(thread("a", false))).toBe(true);
    vi.advanceTimersByTime(1);
    expect(tracker.returnedAt(thread("a", false))).toBe(14_500);
  });

  it.each([
    { hasPendingApprovals: true },
    { runtime: thread("a", true).runtime, pendingGuestMessageCount: 1 },
    { pinnedAt: "2026-06-01T00:00:01Z" },
  ])("ends a grace immediately for attention or manual placement: %j", (change) => {
    const tracker = createInboxReturnTracker();
    tracker.observe([thread("a", true)]);
    tracker.observe([thread("a", false)]);
    tracker.observe([{ ...thread("a", false), ...change }]);
    expect(tracker.isWorking(thread("a", false))).toBe(false);
    expect(tracker.returnedAt(thread("a", false))).toBe(10_000);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps manual placement until the next return, even above a thread moved to the top", () => {
    const moved = {
      ...thread("moved", false),
      activeOrderKey: "t",
      activeOrderAt: "2026-06-02T00:00:00Z",
    };
    const top = { ...moved, id: ThreadId.make("top"), activeOrderKey: "0n" };
    const middle = thread("middle", false);
    expect(sortInboxThreadsByReturn([moved, middle, top])).toEqual([top, middle, moved]);

    const returned = {
      ...moved,
      latestRun: {
        runId: RunId.make("next"),
        status: "completed" as const,
        assistantMessageId: null,
        requestedAt: "2026-06-02T01:00:00Z",
        startedAt: "2026-06-02T01:00:00Z",
        completedAt: "2026-06-02T01:00:01Z",
      },
    };
    expect(sortInboxThreadsByReturn([middle, top, returned])).toEqual([returned, top, middle]);

    const tracker = createInboxReturnTracker();
    vi.setSystemTime(Date.parse(returned.latestRun.completedAt) + 100);
    tracker.observe([{ ...moved, ...thread("moved", true) }]);
    tracker.observe([returned]);
    vi.advanceTimersByTime(2_000);
    expect(tracker.returnedAt(returned)).toBe(Date.parse(returned.latestRun.completedAt));

    // A move after the return wins, even when its server stamp reads older than the return.
    tracker.observe([{ ...returned, activeOrderAt: "2026-06-02T01:00:00Z" }]);
    expect(tracker.returnedAt(returned)).toBeUndefined();
  });

  it("stamps only stable returns and sorts them in their actual return order", () => {
    const tracker = createInboxReturnTracker();
    const a = { ...thread("a", false), createdAt: "1970-01-01T00:00:00Z" };
    const b = { ...thread("b", false), createdAt: "1970-01-01T00:00:00Z" };
    tracker.observe([thread("a", true), thread("b", true)]);
    tracker.observe([a, thread("b", true)]);
    vi.advanceTimersByTime(500);
    tracker.observe([a, b]);
    vi.advanceTimersByTime(1_500);
    expect(tracker.returnedAt(a)).toBe(12_000);
    expect(tracker.returnedAt(b)).toBeUndefined();
    vi.advanceTimersByTime(500);
    expect(sortInboxThreadsByReturn([a, b], tracker.returnedAt).map((entry) => entry.id)).toEqual([
      "b",
      "a",
    ]);
  });
});

describe("sortInboxThreadsByReturn", () => {
  const at = (hour: number) => `2026-06-01T${String(hour).padStart(2, "0")}:00:00.000Z`;
  const ran = (hour: number) => ({
    runId: RunId.make(`run-${hour}`),
    status: "completed" as const,
    assistantMessageId: null,
    requestedAt: at(hour),
    startedAt: at(hour),
    completedAt: at(hour),
  });
  const group = { id: "group", name: "Group" };

  it("holds a group at the place its origin had when the group formed", () => {
    // A move saved before the origin's last return no longer holds.
    const origin = {
      ...thread("origin", false),
      createdAt: at(9),
      latestRun: ran(11),
      activeOrderKey: "m",
      activeOrderAt: at(10),
      group,
    };
    const other = { ...thread("other", false), createdAt: at(10) };
    const child = { ...thread("child", false), createdAt: at(12), group };
    const order = (threads: (typeof origin | typeof other)[]) =>
      sortInboxThreadsByReturn(threads).map((entry) => entry.id);
    expect(order([origin, other, child])).toEqual(["origin", "child", "other"]);
    // The origin's next run neither lifts it above a newer row nor drops it to its creation.
    const newer = { ...thread("newer", false), createdAt: at(13) };
    expect(order([{ ...origin, latestRun: ran(14) }, other, child, newer])).toEqual([
      "newer",
      "origin",
      "child",
      "other",
    ]);
    const idle = { ...origin, id: ThreadId.make("idle"), latestRun: null, activeOrderKey: null };
    expect(order([idle, other, child])).toEqual(["other", "idle", "child"]);
  });

  it("keeps captains in place while their threads wake them", () => {
    const captain = { promotedAt: at(1) };
    const older = { ...thread("older", false), createdAt: at(9), captain };
    const newer = { ...thread("newer", false), createdAt: at(10), captain };
    const order = (threads: Parameters<typeof sortInboxThreadsByReturn>[0], returnedAt?: number) =>
      sortInboxThreadsByReturn(threads, (entry) =>
        entry.id === "older" ? returnedAt : undefined,
      ).map((entry) => entry.id);
    const woken = { ...older, latestRun: ran(12) };
    expect(order([woken, newer], Date.parse(at(13)))).toEqual(["newer", "older"]);
    expect(order([{ ...woken, group }, newer])).toEqual(["newer", "older"]);
    // A place the user gave it holds through later runs too.
    const moved = { ...woken, activeOrderKey: "0n", activeOrderAt: at(11) };
    expect(order([newer, moved], Date.parse(at(13)))).toEqual(["older", "newer"]);
  });
});

describe("resolveThreadListStatus", () => {
  const runtime = {
    status: "running" as const,
    activeRunId: null,
    providerInstanceId: ProviderInstanceId.make("codex"),
    providerName: "Codex",
    lastError: null,
    updatedAt: "2026-03-09T10:00:00.000Z",
  };
  const idle = { hasPendingApprovals: false, hasPendingUserInput: false, runtime: null };

  it("prioritizes awaiting input over a running runtime, below approval", () => {
    expect(
      resolveThreadListStatus({
        ...idle,
        hasPendingUserInput: true,
        runtime,
        blockedOnThreadWait: true,
      }),
    ).toBe("input");
    expect(
      resolveThreadListStatus({
        ...idle,
        hasPendingApprovals: true,
        hasPendingUserInput: true,
        blockedOnThreadWait: true,
        runtime,
      }),
    ).toBe("approval");
  });

  it("reports worktree setup as preparing, and failed only while the latest run failed", () => {
    expect(
      resolveThreadListStatus({
        ...idle,
        runtime: { ...runtime, status: "preparing" as const },
      }),
    ).toBe("preparing");
    expect(
      resolveThreadListStatus({
        ...idle,
        runtime: { ...runtime, status: "failed" as const, lastError: "boom" },
      }),
    ).toBe("failed");
    expect(
      resolveThreadListStatus({
        ...idle,
        runtime: { ...runtime, status: "completed" as const, lastError: "persisted" },
      }),
    ).toBe("ready");
    expect(
      resolveThreadListStatus({
        ...idle,
        runtime: { ...runtime, status: "idle" as const, lastError: "persisted" },
      }),
    ).toBe("waiting");
  });
});

describe("muted threads", () => {
  const mutedAt = "2026-06-01T00:30:00.000Z";
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse("2026-06-01T03:00:00.000Z"));
  });
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it("keeps a muted thread's scheduled run off the Working shelf without moving it", () => {
    const tracker = createInboxReturnTracker();
    const muted = { ...thread("muted", true), mutedAt };
    expect(isThreadWorking(muted)).toBe(false);
    expect(isThreadWorking({ ...muted, mutedUntil: "2026-06-01T02:00:00.000Z" })).toBe(true);
    // Muting a thread mid-run takes it off the shelf at once, with no return stamp.
    expect(tracker.observe([thread("muted", true)]).isWorking(muted)).toBe(true);
    const after = tracker.observe([muted]);
    expect(after.isWorking(muted)).toBe(false);
    vi.advanceTimersByTime(5_000);
    expect(tracker.observe([muted]).returnedAt(muted)).toBeUndefined();
  });

  it("does not move a thread up for runs started or finished while it is muted", () => {
    const run = (at: string) => ({
      runId: RunId.make(`run:${at}`),
      status: "completed" as const,
      requestedAt: at,
      startedAt: at,
      completedAt: at,
      assistantMessageId: null,
    });
    const quiet = {
      ...thread("quiet", false),
      createdAt: "2026-06-01T00:10:00.000Z",
      latestRun: run("2026-06-01T02:00:00.000Z"),
      mutedAt,
    };
    const other = {
      ...thread("other", false),
      latestRun: run("2026-06-01T01:00:00.000Z"),
    };
    expect(sortInboxThreadsByReturn([quiet, other]).map((entry) => entry.id)).toEqual([
      "other",
      "quiet",
    ]);
    // Without the mute, the later run puts it first.
    expect(
      sortInboxThreadsByReturn([{ ...quiet, mutedAt: null }, other]).map((entry) => entry.id),
    ).toEqual(["quiet", "other"]);
    // A finished at 00:50 and B at 00:30. Muting A at 01:00 records its 00:50, so a run
    // finishing while muted replaces its latest run without dropping it below B.
    const a = {
      ...thread("a", false),
      latestRun: run("2026-06-01T02:00:00.000Z"),
      mutedAt: "2026-06-01T01:00:00.000Z",
      unmutedRunAt: "2026-06-01T00:50:00.000Z",
    };
    const b = { ...thread("b", false), latestRun: run("2026-06-01T00:30:00.000Z") };
    expect(sortInboxThreadsByReturn([b, a]).map((entry) => entry.id)).toEqual(["a", "b"]);
  });
});
