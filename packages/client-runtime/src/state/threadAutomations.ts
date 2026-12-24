// oxlint-disable effecttsgo/global-timers -- Settle gates run in web and native event handlers, outside an Effect runtime.
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import {
  type ScheduledTask,
  type ScheduledTaskListResult,
  scheduledTaskThreadMode,
} from "@t3tools/contracts/scheduledTask";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { isThreadMuted, type ThreadMuteFields } from "@t3tools/shared/threadMute";
import { mSource, msg, part, plural } from "gt-i18n";
import type { M } from "gt-i18n";
import * as Option from "effect/Option";

import { formatConjunctionList } from "../listFormat.ts";
import type { EnvironmentThreadShell } from "./models.ts";

const NAMED_LIMIT = 3;
const TASKS_WAIT_MS = 2_000;

/**
 * An automation that will still run in its thread: enabled, not blocked by policy, posting into
 * the thread (a "new thread" task launches a fresh thread each run), and with a run ahead. A
 * webhook can fire at any time; a one-time task that already ran has no next run.
 */
function runsInItsThread(task: ScheduledTask): boolean {
  return (
    task.enabled &&
    task.blockedByPolicy === undefined &&
    scheduledTaskThreadMode(task) !== "new_thread" &&
    (task.schedule.type === "webhook" || task.nextRunAt !== null)
  );
}

/** The automations that will still run in `threadId`. */
export function connectedThreadAutomations(
  tasks: ReadonlyArray<ScheduledTask>,
  threadId: ThreadId,
): ScheduledTask[] {
  return tasks.filter((task) => task.threadId === threadId && runsInItsThread(task));
}

/** T3 Zip: the threads with an automation turned on, as `environmentId:threadId`, sorted. */
export function automatedThreadKeys(
  environmentId: EnvironmentId,
  tasks: ReadonlyArray<ScheduledTask>,
): string[] {
  const keys = new Set<string>();
  for (const task of tasks) {
    if (task.threadId && runsInItsThread(task)) keys.add(`${environmentId}:${task.threadId}`);
  }
  return [...keys].sort();
}

/**
 * T3 Zip: whether an automated thread lists under Automations. A muted or snoozed one does, since
 * its automation still runs; one that is archived, settled or set aside for later does not.
 */
export function listsUnderAutomations(
  thread: Pick<EnvironmentThreadShell, "archivedAt" | "laterAt" | "settledOverride">,
): boolean {
  return (
    thread.archivedAt === null && thread.laterAt == null && thread.settledOverride !== "settled"
  );
}

/** Where a client keeps the last known keys, so lists start separated before the tasks load. */
export interface AutomatedThreadKeysCache {
  readonly read: (environmentId: EnvironmentId) => string;
  readonly write: (environmentId: EnvironmentId, keys: string) => void;
}

/**
 * T3 Zip: the automated threads of several environments as one newline-separated string, keyed by
 * the newline-separated environment ids. A string, so a run that only moves a task's next run time
 * does not re-render the thread lists.
 */
export function createAutomatedThreadKeysAtom(options: {
  readonly label: string;
  readonly tasks: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<AsyncResult.AsyncResult<ScheduledTaskListResult, unknown>>;
  readonly cache?: AutomatedThreadKeysCache;
}): (environmentIds: string) => Atom.Atom<string> {
  const forEnvironment = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get) => {
      const loaded = AsyncResult.value(get(options.tasks(environmentId)));
      if (Option.isNone(loaded)) return options.cache?.read(environmentId) ?? "";
      const keys = automatedThreadKeys(environmentId, loaded.value.tasks).join("\n");
      options.cache?.write(environmentId, keys);
      return keys;
    }).pipe(Atom.withLabel(`${options.label}:${environmentId}`)),
  );
  return Atom.family((environmentIds: string) =>
    Atom.make((get) =>
      environmentIds === ""
        ? ""
        : (environmentIds.split("\n") as EnvironmentId[])
            .map((environmentId) => get(forEnvironment(environmentId)))
            .filter((keys) => keys !== "")
            .join("\n"),
    ).pipe(Atom.withLabel(`${options.label}:${environmentIds}`)),
  );
}

export interface AutomatedThread {
  readonly title: string;
  readonly muted: boolean;
  readonly automations: ReadonlyArray<string>;
}

interface SettleAutomationsWarning {
  readonly title: string;
  readonly message: string;
  readonly confirmLabel: string;
}

function namedList(names: ReadonlyArray<string>, locale: string, resolve: M): string {
  const quoted = names.map((name) => `“${name}”`);
  const shown =
    quoted.length > NAMED_LIMIT
      ? [
          ...quoted.slice(0, NAMED_LIMIT),
          resolve(
            msg({ context: "ends a list of names that was cut short" })`${{
              count: quoted.length - NAMED_LIMIT,
            }} more`,
          ),
        ]
      : quoted;
  return formatConjunctionList(shown, locale, resolve);
}

/**
 * Settling leaves automations running, and each run posts into its thread, which brings a settled
 * thread back to active unless the thread is muted.
 */
export function settleAutomationsWarning(
  input: { readonly threads: ReadonlyArray<AutomatedThread>; readonly settleCount: number },
  locale: string,
  resolve: M = mSource,
): SettleAutomationsWarning {
  const confirmLabel = resolve(msg({ context: "confirms settling a thread" })`Settle Anyway`);
  const only = input.threads.length === 1 && input.settleCount === 1 ? input.threads[0] : null;
  if (only) {
    const count = only.automations.length;
    const names = namedList(only.automations, locale, resolve);
    return {
      title: resolve(msg("Settle Thread?")),
      message: [
        resolve(
          msg`${plural(
            { count },
            {
              one: part`This thread has 1 automation: ${{ names }}.`,
              other: part`This thread has ${{ count }} automations: ${{ names }}.`,
            },
          )}`,
        ),
        only.muted
          ? resolve(
              msg`${plural(
                { count },
                {
                  one: part`Settling doesn't pause it. It still posts here, and the thread stays settled while muted.`,
                  other: part`Settling doesn't pause them. They still post here, and the thread stays settled while muted.`,
                },
              )}`,
            )
          : resolve(
              msg`${plural(
                { count },
                {
                  one: part`Settling doesn't pause it. Its next run posts here and makes the thread active again.`,
                  other: part`Settling doesn't pause them. Their next run posts here and makes the thread active again.`,
                },
              )}`,
            ),
      ].join("\n"),
      confirmLabel,
    };
  }
  const count = input.threads.length;
  const muted = input.threads.filter((thread) => thread.muted).length;
  const names = namedList(
    input.threads.map((thread) => thread.title),
    locale,
    resolve,
  );
  const consequence =
    muted === count
      ? resolve(
          msg`${plural(
            { count },
            {
              one: part`Settling doesn't pause them. Runs still post into that thread, and it stays settled while muted.`,
              other: part`Settling doesn't pause them. Runs still post into those threads, and they stay settled while muted.`,
            },
          )}`,
        )
      : resolve(
          msg`${plural(
            { count },
            {
              one: part`Settling doesn't pause them. The next run posts into that thread and makes it active again.`,
              other: part`Settling doesn't pause them. The next run in each thread posts there and makes it active again.`,
            },
          )}`,
        );
  return {
    title: resolve(
      msg`${plural(
        { count: input.settleCount },
        { one: part`Settle Thread?`, other: part`Settle ${{ count: input.settleCount }} Threads?` },
      )}`,
    ),
    message: [
      resolve(msg`Automations run in ${{ names }}.`),
      muted > 0 && muted < count
        ? `${consequence} ${resolve(msg("Muted threads stay settled."))}`
        : consequence,
    ].join("\n"),
    confirmLabel,
  };
}

/**
 * Reads an environment's scheduled tasks, waiting briefly for a cold subscription's first value.
 * Null when they cannot be read in time (an older server, no access, offline), so the caller
 * settles as it did before. The first read keeps the subscription open, so later settles answer
 * from the live list at once.
 */
export function createScheduledTasksReader(options: {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly atom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<AsyncResult.AsyncResult<ScheduledTaskListResult, unknown>>;
  readonly timeoutMs?: number;
}): (environmentId: EnvironmentId) => Promise<ReadonlyArray<ScheduledTask> | null> {
  const kept = new Set<EnvironmentId>();
  return (environmentId) => {
    const atom = options.atom(environmentId);
    if (!kept.has(environmentId)) {
      kept.add(environmentId);
      options.registry.mount(atom);
    }
    const settledTasks = (
      result: AsyncResult.AsyncResult<ScheduledTaskListResult, unknown>,
    ): ReadonlyArray<ScheduledTask> | null | undefined =>
      AsyncResult.isSuccess(result)
        ? result.value.tasks
        : AsyncResult.isFailure(result)
          ? null
          : undefined;
    const current = settledTasks(options.registry.get(atom));
    if (current !== undefined) return Promise.resolve(current);
    return new Promise((resolve) => {
      let done = false;
      const stops: Array<() => void> = [];
      const finish = (tasks: ReadonlyArray<ScheduledTask> | null) => {
        if (done) return;
        done = true;
        for (const stop of stops) stop();
        resolve(tasks);
      };
      const timer = setTimeout(() => finish(null), options.timeoutMs ?? TASKS_WAIT_MS);
      stops.push(() => clearTimeout(timer));
      stops.push(
        options.registry.subscribe(atom, (result) => {
          const tasks = settledTasks(result);
          if (tasks !== undefined) finish(tasks);
        }),
      );
      if (done) stops.at(-1)?.();
    });
  };
}

interface SettleGateTarget {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}

interface SettleGateThread extends ThreadMuteFields {
  readonly title: string;
}

/**
 * Asks once before settling threads that automations still post into. Requests made in the same
 * tick share one answer and one warning, so a bulk settle that calls per thread shows one dialog.
 * Threads without connected automations resolve true with no prompt.
 */
export function createSettleAutomationGate(options: {
  readonly readTasks: (
    environmentId: EnvironmentId,
  ) => Promise<ReadonlyArray<ScheduledTask> | null>;
  readonly readThread: (target: SettleGateTarget) => SettleGateThread | null;
  readonly confirm: (input: {
    readonly threads: ReadonlyArray<AutomatedThread>;
    readonly settleCount: number;
  }) => Promise<boolean>;
  readonly now?: () => number;
}): (targets: ReadonlyArray<SettleGateTarget>) => Promise<boolean> {
  let batch: { targets: Map<string, SettleGateTarget>; decision: Promise<boolean> } | null = null;

  const decide = async (targets: ReadonlyArray<SettleGateTarget>): Promise<boolean> => {
    const environmentIds = [...new Set(targets.map((target) => target.environmentId))];
    const tasksByEnvironment = new Map(
      await Promise.all(
        environmentIds.map(
          async (environmentId) =>
            [
              environmentId,
              await Promise.resolve()
                .then(() => options.readTasks(environmentId))
                .catch(() => null),
            ] as const,
        ),
      ),
    );
    const nowMs = (options.now ?? Date.now)();
    const threads: AutomatedThread[] = [];
    for (const target of targets) {
      const tasks = tasksByEnvironment.get(target.environmentId);
      if (!tasks) continue;
      const automations = connectedThreadAutomations(tasks, target.threadId);
      if (automations.length === 0) continue;
      const thread = options.readThread(target);
      threads.push({
        title: thread?.title ?? automations[0]!.title,
        muted: thread !== null && isThreadMuted(thread, nowMs),
        automations: automations.map((task) => task.title),
      });
    }
    if (threads.length === 0) return true;
    return options.confirm({ threads, settleCount: targets.length });
  };

  return (targets) => {
    if (targets.length === 0) return Promise.resolve(true);
    if (batch === null) {
      const pending = new Map<string, SettleGateTarget>();
      batch = {
        targets: pending,
        // Runs after the current tick, once every settle in a bulk action has joined.
        decision: Promise.resolve().then(() => {
          batch = null;
          return decide([...pending.values()]);
        }),
      };
    }
    for (const target of targets) {
      batch.targets.set(`${target.environmentId}:${target.threadId}`, target);
    }
    return batch.decision;
  };
}
