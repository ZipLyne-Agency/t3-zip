import type { MenuAction } from "@react-native-menu/menu";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import {
  resolveThreadListSnoozePresets as resolveSharedThreadListSnoozePresets,
  THREAD_LIST_SETTLED_PAGE_COUNT,
  threadListRowsAreEqual as sharedThreadListRowsAreEqual,
  type ThreadListRowItem as SharedThreadListRowItem,
  type ThreadListVariant,
} from "@t3tools/client-runtime/state/thread-list";
import { threadSearchSubject } from "@t3tools/client-runtime/state/thread-search";
import {
  resolveSnoozePresets,
  type SnoozePreset,
} from "@t3tools/client-runtime/state/thread-settled";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { SnoozePresetSetting } from "@t3tools/contracts/settings";
import { rankSearchItems, scoreThreadSearch } from "@t3tools/shared/paletteSearch";
import { mSource, msg, part as gtPart, plural } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";
import type { PendingNewTask } from "../../state/use-pending-new-tasks";

/** A heading in the Done filter: New (not opened yet) or Opened (not cleared yet). */
export interface ThreadListStatusSectionListItem {
  readonly type: "list-status-section";
  readonly key: string;
  readonly section: "new" | "opened";
  readonly count: number;
  /** The first heading carries Clear All for every thread Done lists. */
  readonly clearAllCount: number;
}

/**
 * A project's name over its threads inside a Done heading, when every project is listed.
 * No project means the thread's project is not known on this device.
 */
export interface ThreadListStatusProjectListItem {
  readonly type: "list-status-project";
  readonly key: string;
  readonly title: string | null;
  readonly project: EnvironmentProject | null;
  readonly scratch: boolean;
  readonly count: number;
}

export type ThreadListRowItem =
  | SharedThreadListRowItem<PendingNewTask>
  | ThreadListStatusSectionListItem
  | ThreadListStatusProjectListItem;

export function isThreadListRowItem(value: { readonly type: string }): value is ThreadListRowItem {
  return (
    value.type === "list-thread" ||
    value.type === "list-group" ||
    value.type === "list-pending" ||
    value.type === "list-project-folder" ||
    value.type === "list-project-folder-more" ||
    value.type === "list-working-shelf" ||
    value.type === "list-later-shelf" ||
    value.type === "list-snoozed-shelf" ||
    value.type === "list-settled-shelf" ||
    value.type === "list-status-section" ||
    value.type === "list-status-project"
  );
}

/** The shared row comparison, plus the Done filter's headings. */
export function threadListRowsAreEqual(
  previous: ThreadListRowItem,
  item: ThreadListRowItem,
): boolean {
  if (item.type === "list-status-section") {
    return (
      previous.type === "list-status-section" &&
      previous.key === item.key &&
      previous.count === item.count &&
      previous.clearAllCount === item.clearAllCount
    );
  }
  if (item.type === "list-status-project") {
    return (
      previous.type === "list-status-project" &&
      previous.key === item.key &&
      previous.title === item.title &&
      previous.project === item.project &&
      previous.scratch === item.scratch &&
      previous.count === item.count
    );
  }
  if (previous.type === "list-status-section" || previous.type === "list-status-project") {
    return false;
  }
  return sharedThreadListRowsAreEqual(previous, item);
}

/** The server refuses to settle, archive or delete a locked thread. */
export function isThreadLocked(thread: Pick<EnvironmentThreadShell, "lockedAt">): boolean {
  return thread.lockedAt != null;
}

/**
 * A locked thread's menu keeps Settle, Archive and Delete in place, turned off with the reason,
 * so the menu does not change shape and the way back (Unlock) is named.
 */
export function lockThreadListMenuActions(
  actions: ReadonlyArray<MenuAction>,
  locked: boolean,
  resolve: MessageResolver = mSource,
): MenuAction[] {
  if (!locked) return [...actions];
  return actions.map((action) =>
    action.id === "settle" || action.id === "archive" || action.id === "delete"
      ? {
          ...action,
          subtitle:
            action.id === "settle"
              ? resolve(msg("Unlock to settle"))
              : action.id === "archive"
                ? resolve(msg("Unlock to archive"))
                : resolve(msg("Unlock to delete")),
          attributes: { ...action.attributes, disabled: true },
        }
      : action,
  );
}

const UPSTREAM_INDEFINITE_SNOOZE_ID = "indefinite";

/**
 * Upstream ends the shared list with "Indefinitely", which duplicates T3 Zip's "Until I Wake
 * It". Keeps its wake value and id (so a pick still resolves) under T3 Zip's name, first.
 */
function withUntilWoken(
  shared: ReadonlyArray<SnoozePreset>,
  resolve: MessageResolver,
): ReadonlyArray<SnoozePreset> {
  const openEnded = shared.find((preset) => preset.id === UPSTREAM_INDEFINITE_SNOOZE_ID);
  const timed = shared.filter((preset) => preset.id !== UPSTREAM_INDEFINITE_SNOOZE_ID);
  return openEnded ? [{ ...openEnded, label: resolve(msg("Until I Wake It")) }, ...timed] : timed;
}

/** The shared snooze times, with T3 Zip's open-ended choice where the menu asks for it. */
export function resolveThreadListSnoozePresets(
  input: Parameters<typeof resolveSharedThreadListSnoozePresets>[0] & {
    /**
     * Lead with "Until I Wake It" (the thread snooze menu). Mute and the project menu have
     * their own open-ended choice, so they leave it out.
     */
    readonly untilWoken?: boolean;
  },
  resolve: MessageResolver = mSource,
): ReadonlyArray<SnoozePreset> {
  const shared = resolveSharedThreadListSnoozePresets(input, resolve);
  return input.untilWoken
    ? withUntilWoken(shared, resolve)
    : shared.filter((preset) => preset.id !== UPSTREAM_INDEFINITE_SNOOZE_ID);
}

export function resolveThreadListSnoozePresetsByEnvironment(
  presetsByEnvironment: ReadonlyMap<EnvironmentId, ReadonlyArray<SnoozePresetSetting> | undefined>,
  now: string,
  resolve: MessageResolver,
  // Keep the memo keyed to the catalog even if its resolver retains its identity.
  _locale: string,
): ReadonlyMap<EnvironmentId, ReadonlyArray<SnoozePreset>> {
  // By content: each machine decodes its own copy of settings that are mostly the same.
  const bySettings = new Map<string, ReadonlyArray<SnoozePreset>>();
  const date = new Date(now);
  return new Map(
    Array.from(presetsByEnvironment, ([environmentId, settings]) => {
      const key = JSON.stringify(settings ?? null);
      let presets = bySettings.get(key);
      if (!presets) {
        presets = withUntilWoken(
          resolveSnoozePresets(date, settings ? { presets: settings } : {}, resolve),
          resolve,
        );
        bySettings.set(key, presets);
      }
      return [environmentId, presets];
    }),
  );
}

/**
 * The latest timed mute end at or before `now`. A mute ends without a thread event, so the
 * Working shelf re-observes when this changes instead of on every clock tick.
 */
export function lastMuteEndAtOrBefore(
  threads: ReadonlyArray<{ readonly mutedUntil?: string | null }>,
  now: string,
): number {
  const nowMs = Date.parse(now);
  let last = 0;
  for (const thread of threads) {
    if (thread.mutedUntil == null) continue;
    const endMs = Date.parse(thread.mutedUntil);
    if (endMs <= nowMs && endMs > last) last = endMs;
  }
  return last;
}

/**
 * Threads whose titles match a folded query, best first: the command palette's matches,
 * typo fallback included. Rank one list at once, since an exact match turns typos off.
 */
export function rankThreadTitleMatches(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  foldedQuery: string,
  nowMs: number,
): EnvironmentThreadShell[] {
  return rankSearchItems(threads, (thread, options) =>
    scoreThreadSearch(foldedQuery, threadSearchSubject(thread, null), nowMs, {
      ...options,
      picks: false,
    }),
  ).map(({ item }) => item);
}

export function threadListShowMoreAccessibilityLabel(
  hiddenCount: number,
  resolve: MessageResolver = mSource,
): string {
  return resolve(
    msg`${plural(
      { count: Math.min(hiddenCount, THREAD_LIST_SETTLED_PAGE_COUNT) },
      {
        one: gtPart`Show ${{ count: Math.min(hiddenCount, THREAD_LIST_SETTLED_PAGE_COUNT) }} more settled thread`,
        other: gtPart`Show ${{ count: Math.min(hiddenCount, THREAD_LIST_SETTLED_PAGE_COUNT) }} more settled threads`,
      },
    )}`,
  );
}

export function threadListRowAccessibilityLabel(
  input: {
    readonly title: string;
    readonly variant: ThreadListVariant;
    readonly woke: boolean;
    readonly statusLabel: string | undefined;
    readonly timeLabel: string;
    readonly snoozeWakeLabel: string | undefined;
    readonly providerNameLabel: string | null;
    readonly hasQueuedMessages: boolean;
    readonly hasUnsentDraft?: boolean;
    readonly regeneratingTitle: boolean;
    readonly locked?: boolean;
  },
  resolve: MessageResolver = mSource,
): string {
  // Mirrors the row's meta line: a card shows Woke, else its status, else the time.
  const meta =
    input.variant === "slim"
      ? (input.snoozeWakeLabel ?? input.timeLabel)
      : input.woke
        ? resolve(msg({ context: "thread came back from snooze" })`Woke`)
        : (input.statusLabel ?? input.timeLabel);
  // Leaves out empty parts, such as a ready row's time label while its Done is hidden.
  return [
    input.title,
    meta,
    input.providerNameLabel,
    input.hasQueuedMessages ? resolve(msg("messages queued to send")) : null,
    input.hasUnsentDraft ? resolve(msg("Unsent draft")) : null,
    input.regeneratingTitle ? resolve(msg("regenerating title")) : null,
    input.locked ? resolve(msg({ context: "thread cannot be settled or archived" })`locked`) : null,
  ]
    .filter(Boolean)
    .join(", ");
}
