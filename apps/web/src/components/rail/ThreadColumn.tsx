import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey, scopeProjectRef } from "@t3tools/client-runtime/environment";
import { threadGroups } from "@t3tools/client-runtime/state/thread-groups";
import {
  threadStatusFilters,
  type ThreadStatusFilter,
} from "@t3tools/client-runtime/state/thread-status-filter";
import { msg, useGT, useMessages, plural, part, type Msg } from "gt-react";
import { useShallow } from "zustand/react/shallow";
import * as Schema from "effect/Schema";
import {
  BellOffIcon,
  BookmarkIcon,
  CalendarClockIcon,
  ChevronDownIcon,
  LayoutGridIcon,
  LockIcon,
  PanelLeftCloseIcon,
  PinIcon,
  SquarePenIcon,
  SquareTerminalIcon,
  UserRoundCogIcon,
} from "lucide-react";
import { Fragment, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";

import { openCommandPalette } from "../../commandPaletteBus";
import { threadHasUnsentDraft, useComposerDraftStore } from "../../composerDraftStore";
import { isElectron } from "../../env";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { useScratchProject } from "../../hooks/useScratchProject";
import { shortcutLabelForCommand } from "../../keybindings";
import { readNewThreadProjectRef } from "../../lib/newThreadProject";
import { cn } from "../../lib/utils";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { ProjectFavicon, ThreadGroupIcon } from "../ProjectFavicon";
import { draftPenClassName, TopStatusIcon } from "../sidebar/SidebarThreadRow";
import { TabActionMenu, TabRenameInput, type MenuRequest } from "../tabs/ThreadTabStrip";
import { muteCopy } from "../tabs/threadMute.logic";
import { groupMemberKeys, orderGroupsByRail } from "../tabs/threadTabs.logic";
import { useThreadMuteActions } from "../tabs/useThreadMuteActions";
import {
  buildAutomationThreadTabEntries,
  buildLaterThreadTabEntries,
  buildThreadTabEntries,
  useDraftTabs,
  useOpenTab,
  useThreadTabsSource,
  type DraftTabEntry,
  type TabEntry,
  type ThreadTabEntry,
} from "../tabs/useThreadTabs";
import { Button } from "../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { ColumnBar } from "./ColumnBar";
import { ClearAllButton, RAIL_FILTER_EMPTY_COPY, RailFilterBar } from "./RailFilters";
import { NoProjectChip } from "./RailRows";
import { railQueueAge, railQueueSinceMs } from "./railQueue.logic";
import { useProjectRailStore } from "./railStore";
import { useUiStateStore } from "../../uiStateStore";
import {
  backgroundRunningCount,
  doneSectionForScope,
  resolveDoneSection,
  sortRailMutedThreads,
  type DoneSection,
  type OpenThreadStatus,
} from "./railStatus.logic";
import {
  ALL_PROJECTS_SCOPE,
  AUTOMATIONS_SCOPE,
  buildThreadColumnSections,
  buildWorkingDoneHalves,
  countThreadColumnFilters,
  groupThreadColumnItemsByProject,
  nextThreadAfterRemoval,
  resolveColumnDraftedKeys,
  resolveThreadColumnFilter,
  shownWorkingDoneSections,
  splitWorkingSection,
  THREAD_COLUMN_WIDTH,
  threadColumnAge,
  type ThreadColumnItem,
  type OpenThreadDraftLatch,
  type ThreadColumnSection,
} from "./threadColumn.logic";
import { RowHoverActions } from "./RowHoverActions";
import { SettledBar } from "./SettledBar";
import { useClearFromDone } from "./useClearFromDone";
import { useProjectManager } from "./useProjectManager";
import { useSettleFromList } from "./useSettleFromList";
import { useSnoozedProjectKeys } from "./useProjectSnooze";
import { useThreadColumnScope, useThreadColumnShown } from "./useThreadColumn";
import "./projectRailDepth.css";

type ColumnEntry = ThreadColumnItem & {
  readonly tab: TabEntry;
  /** The rail key of the thread's project; drafts share one key since they list on their own. */
  readonly projectKey: string;
  /** The project, used for its name and favicon when the column lists every project. */
  readonly group: SidebarProjectSnapshot | null;
  /** Shows the draft pen: unsent text in a thread other than the open one, as in the tabs. */
  readonly draftPen: boolean;
};

const DRAFT_PROJECT_KEY = "draft";

/** The combined tab's half headings. */
const WORKING_COLLAPSED_STORAGE_KEY = "t3zip:rail:working-collapsed:v1";
/** The Working bar under All, closed until opened. */
const WORKING_BAR_OPEN_STORAGE_KEY = "t3zip:rail:working-bar-open:v1";
const COLLAPSED_GROUPS_STORAGE_KEY = "t3zip:rail:collapsed-groups:v1";
const CollapsedGroups = Schema.Array(Schema.String);
const NO_COLLAPSED_GROUPS: typeof CollapsedGroups.Type = [];

const HALF_HEADING: Record<"working" | "done", string | Msg> = {
  working: msg({ context: "heading of the running threads in the combined tab" })`Working`,
  done: msg({ context: "heading of the finished threads in the combined tab" })`Done`,
};

function parseMs(value: string | null | undefined): number {
  if (!value) return 0;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? 0 : ms;
}

function threadEntry(
  tab: ThreadTabEntry,
  group: SidebarProjectSnapshot | null,
  hasDraft: boolean,
  status: OpenThreadStatus = tab.status,
  doneSection: DoneSection | null = null,
  draftPen = hasDraft,
): ColumnEntry {
  const updatedMs = parseMs(tab.thread.updatedAt);
  return {
    key: tab.key,
    kind: "thread",
    status,
    pinned: tab.pinned,
    updatedMs,
    sinceMs: status === "idle" ? updatedMs : railQueueSinceMs(tab.thread, status),
    hasDraft,
    doneSection,
    tab,
    projectKey: group?.projectKey ?? `${tab.thread.environmentId}:${tab.thread.projectId}`,
    group,
    draftPen,
  };
}

function draftEntry(tab: DraftTabEntry): ColumnEntry {
  return {
    key: tab.key,
    kind: "draft",
    status: "idle",
    pinned: false,
    updatedMs: 0,
    sinceMs: 0,
    hasDraft: false,
    doneSection: null,
    tab,
    projectKey: DRAFT_PROJECT_KEY,
    group: null,
    draftPen: false,
  };
}

/**
 * The thread at the top of a project's column under All: what needs you, then pinned, the newest,
 * and what is running last. Null when the project has no open thread.
 */
export function firstColumnThread(
  source: ReturnType<typeof useThreadTabsSource>,
  group: SidebarProjectSnapshot,
  rememberedKey: string | null = null,
): ThreadTabEntry | null {
  const projectKeys = new Set(groupMemberKeys(group));
  const open = buildThreadTabEntries(source, projectKeys).tabs;
  // A project whose only threads are automated opens one of those instead of starting a new one.
  const tabs = open.length > 0 ? open : buildAutomationThreadTabEntries(source, projectKeys);
  // T3 Zip: coming back to a project opens the thread you were last on, while it is still open.
  const remembered =
    rememberedKey === null ? undefined : tabs.find((tab) => tab.key === rememberedKey);
  if (remembered !== undefined) return remembered;
  const sections = buildThreadColumnSections(
    tabs.map((tab) => threadEntry(tab, group, false)),
    "all",
    source.nowMs,
  );
  const first = sections[0]?.items[0];
  return first?.tab.kind === "thread" ? first.tab : null;
}

function groupName(group: SidebarProjectSnapshot, gt: ReturnType<typeof useGT>): string {
  return group.isScratch ? gt`No Project` : group.displayName;
}

/** A project's heading inside a section when the column lists every project. */
function ProjectSubheader(props: {
  readonly group: SidebarProjectSnapshot | null;
  readonly count: number;
}) {
  const gt = useGT();
  const name = props.group === null ? gt`Unknown Project` : groupName(props.group, gt);
  return (
    <h4 className="flex items-center gap-1.5 px-2 pt-1.5 pb-0.5 text-2xs font-medium text-sidebar-muted-foreground">
      {props.group === null ? null : props.group.isScratch ? (
        <NoProjectChip className="size-3.5 text-3xs" />
      ) : (
        <ProjectFavicon project={props.group} className="size-3.5 shrink-0" />
      )}
      <span className="min-w-0 flex-1 truncate">{name}</span>
      <span className="tabular-nums">{props.count}</span>
    </h4>
  );
}

function ScopeMark(props: {
  readonly group: SidebarProjectSnapshot | null;
  readonly automations: boolean;
}) {
  if (props.group === null) {
    const Icon = props.automations ? CalendarClockIcon : LayoutGridIcon;
    return (
      <span
        aria-hidden
        className="inline-flex size-5 shrink-0 items-center justify-center rounded-md bg-sidebar-row-active text-sidebar-muted-foreground"
      >
        <Icon className="size-3" />
      </span>
    );
  }
  if (props.group.isScratch) return <NoProjectChip className="size-5 text-3xs" />;
  return <ProjectFavicon project={props.group} className="size-5 shrink-0" />;
}

function HeaderButton(props: {
  readonly label: string;
  readonly shortcut?: string | null;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost-muted"
            size="icon-xs"
            aria-label={props.label}
            className="shrink-0"
            onClick={props.onClick}
          />
        }
      >
        {props.children}
      </TooltipTrigger>
      <TooltipPopup side="bottom">
        <span className="flex items-center gap-2">
          {props.label}
          {props.shortcut ? (
            <kbd className="font-sans text-muted-foreground">{props.shortcut}</kbd>
          ) : null}
        </span>
      </TooltipPopup>
    </Tooltip>
  );
}

function ColumnRow(props: {
  readonly entry: ColumnEntry;
  readonly active: boolean;
  /** Whether the row names its project; off under a project heading. */
  readonly showProject: boolean;
  readonly nowMs: number;
  readonly muteLabel: string | null;
  readonly renaming: boolean;
  readonly onOpen: () => void;
  /** Settles the thread; undone with mod+z or the sidebar's Undo. Null for drafts. */
  readonly onSettle: (() => void) | null;
  /** Clears the thread from Done; Done rows offer it beside Settle. */
  readonly onClear: (() => void) | null;
  readonly onContextMenu: (event: ReactMouseEvent) => void;
  readonly onRenameDone: () => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const { entry, active } = props;
  const tab = entry.tab;
  const projectName = props.showProject && entry.group !== null ? groupName(entry.group, gt) : null;
  const icon = tab.kind === "thread" ? tab.icon : null;
  const locked = tab.kind === "thread" && tab.thread.lockedAt != null;
  const shortAge = railQueueAge(entry.sinceMs, props.nowMs);
  const age = threadColumnAge(shortAge, resolve);
  const status =
    tab.kind === "draft"
      ? gt({ context: "unsent thread" })`Draft`
      : icon
        ? gt`${{ label: icon.label }} ${{ age: age.toLowerCase() }}`
        : age;
  // Working already says the thread is busy; otherwise name what is still running.
  const running =
    tab.kind === "thread" && entry.status !== "working" ? backgroundRunningCount(tab.thread) : 0;
  const runningLabel = running > 0 ? gt`${{ count: running }} running in background` : null;
  const leading = (
    <span className="flex h-5 w-4 shrink-0 items-center justify-center">
      {tab.kind === "draft" ? (
        <SquarePenIcon aria-hidden className="size-3.5 text-sidebar-muted-foreground" />
      ) : icon ? (
        <TopStatusIcon icon={icon.icon} className={cn("size-3.5", icon.className)} />
      ) : null}
    </span>
  );
  const rowClassName = cn(
    "flex w-full items-start gap-2 rounded-md px-(--sidebar-row-content-inset) py-1.5 text-left",
    active
      ? "bg-sidebar-row-active text-sidebar-foreground light:ring-1 light:ring-inset light:ring-sidebar-border/70"
      : "text-sidebar-foreground hover:bg-sidebar-row-hover",
  );
  if (props.renaming && tab.kind === "thread") {
    return (
      <li className="list-none">
        <div className={rowClassName}>
          {leading}
          <TabRenameInput tab={tab} onDone={props.onRenameDone} />
        </div>
      </li>
    );
  }
  const detailParts: { readonly key: string; readonly node: ReactNode }[] = [];
  if (tab.kind === "draft") {
    detailParts.push({
      key: "draft",
      node: <span className="shrink-0">{gt({ context: "unsent thread" })`Draft`}</span>,
    });
  } else if (icon) {
    detailParts.push({ key: "status", node: <span className="shrink-0">{icon.label}</span> });
  }
  if (runningLabel !== null) {
    detailParts.push({
      key: "running",
      node: (
        <span className="flex shrink-0 items-center gap-1 text-info-foreground">
          <SquareTerminalIcon aria-hidden className="size-3" />
          {gt`${{ count: running }} running`}
        </span>
      ),
    });
  }
  if (projectName !== null) {
    detailParts.push({
      key: "project",
      node: <span className="min-w-0 truncate">{projectName}</span>,
    });
  }
  const accessibleName = [
    tab.title,
    status,
    runningLabel,
    projectName,
    entry.draftPen ? gt`Unsent draft` : null,
    entry.pinned ? gt`Pinned` : null,
    locked ? gt`Locked` : null,
    props.muteLabel,
  ]
    .filter((part) => part !== null)
    .join(", ");
  return (
    <li className="group/column-row relative list-none">
      <button
        type="button"
        aria-label={accessibleName}
        aria-current={active ? "page" : undefined}
        onClick={props.onOpen}
        onContextMenu={props.onContextMenu}
        className={cn(
          rowClassName,
          "cursor-pointer outline-none select-none transition-colors duration-100 ease-out focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring motion-reduce:transition-none",
        )}
      >
        {leading}
        <span className="flex min-w-0 flex-1 flex-col">
          {/* The title and its time share the first line, as in a mail list. */}
          <span className="flex min-w-0 items-start gap-2">
            <span
              className={cn(
                "min-w-0 flex-1 text-sm leading-5",
                // A draft's title is its prompt, rewritten on every keystroke, so it stays on one
                // line; wrapping would grow the row while typing and shift the list below it.
                tab.kind === "draft"
                  ? "truncate text-sidebar-muted-foreground italic"
                  : "break-words",
              )}
            >
              {tab.title}
            </span>
            <span
              className={cn(
                "flex h-5 shrink-0 items-center gap-1.5 text-xs text-sidebar-muted-foreground",
                // The row's buttons take this spot on hover; a draft has none.
                tab.kind === "thread" &&
                  "group-hover/column-row:invisible group-focus-within/column-row:invisible",
              )}
            >
              {entry.draftPen ? (
                <SquarePenIcon
                  role="img"
                  aria-label={gt`Unsent draft`}
                  className={draftPenClassName}
                />
              ) : null}
              {entry.pinned ? (
                <PinIcon role="img" aria-label={gt`Pinned`} className="size-3" />
              ) : null}
              {locked ? <LockIcon role="img" aria-label={gt`Locked`} className="size-3" /> : null}
              {props.muteLabel !== null ? (
                <BellOffIcon role="img" aria-label={props.muteLabel} className="size-3" />
              ) : null}
              {tab.kind === "thread" ? (
                <span className="tabular-nums">
                  {shortAge === "now"
                    ? gt({ context: "age of a thread that just finished" })`Now`
                    : shortAge}
                </span>
              ) : null}
            </span>
          </span>
          {/* A second line only when there is something to say beyond the time. */}
          {detailParts.length > 0 ? (
            <span className="flex min-w-0 items-center gap-1 text-xs leading-4 text-sidebar-muted-foreground">
              {detailParts.map((part, index) => (
                <Fragment key={part.key}>
                  {index > 0 ? <span aria-hidden>·</span> : null}
                  {part.node}
                </Fragment>
              ))}
            </span>
          ) : null}
        </span>
      </button>
      <RowHoverActions
        title={tab.title}
        active={active}
        threadRef={tab.kind === "thread" ? tab.ref : null}
        revealClassName="group-hover/column-row:opacity-100 group-focus-within/column-row:opacity-100"
        onClear={props.onClear}
        onSettle={props.onSettle}
      />
    </li>
  );
}

/**
 * The second column of the Project Rail layout: the threads of the project picked in the rail
 * (or of every project, or those with an automation turned on), grouped by what needs you and then by day. It sits between the rail
 * and the chat, so folding the rail keeps it, and it hides when the window has no room for it.
 */
export function ThreadColumn() {
  const shown = useThreadColumnShown();
  if (!shown) return null;
  return <ThreadColumnPanel />;
}

function ThreadColumnPanel() {
  const gt = useGT();
  const resolve = useMessages();
  const column = useThreadColumnScope();
  const source = useThreadTabsSource();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const openTab = useOpenTab();
  // A filter belongs to the project it was picked in; see `resolveThreadColumnFilter`.
  const [picked, setPicked] = useState<{
    readonly scope: string;
    readonly filter: ThreadStatusFilter;
  }>({ scope: column.scope, filter: "all" });
  const setFilter = (next: ThreadStatusFilter) => setPicked({ scope: column.scope, filter: next });
  const setThreadColumnOpen = useProjectRailStore((store) => store.setThreadColumnOpen);
  const railLayout = useProjectRailStore((store) => store.layout);
  const railSort = useProjectRailStore((store) => store.sort);
  const withoutFolders = useProjectRailStore((store) => store.withoutFolders);
  const noProjectPosition = useProjectRailStore((store) => store.noProjectPosition);
  const handleNewThread = useNewThreadHandler();
  const { scratchEnvironmentId, startScratchThread } = useScratchProject();
  const { formatTime } = useThreadMuteActions();
  const settleFromList = useSettleFromList();
  const [menuRequest, setMenuRequest] = useState<MenuRequest | null>(null);
  const [renamingKey, setRenamingKey] = useState<string | null>(null);
  // Remembered, so a Working half put away stays put away.
  const [workingCollapsed, setWorkingCollapsed] = useLocalStorage(
    WORKING_COLLAPSED_STORAGE_KEY,
    false,
    Schema.Boolean,
  );
  const [workingBarOpen, setWorkingBarOpen] = useLocalStorage(
    WORKING_BAR_OPEN_STORAGE_KEY,
    false,
    Schema.Boolean,
  );
  const [collapsedGroups, setCollapsedGroups] = useLocalStorage(
    COLLAPSED_GROUPS_STORAGE_KEY,
    NO_COLLAPSED_GROUPS,
    CollapsedGroups,
  );
  const clearedAtById = useUiStateStore((state) => state.threadDoneClearedAtById);
  const doneReviewSince = useUiStateStore((state) => state.doneReviewSince);
  const clearFromDone = useClearFromDone();
  const snoozedProjectKeys = useSnoozedProjectKeys();
  // Opening a Done thread from the column marks it seen, which would drop it from Done under
  // the cursor. The opened thread keeps the place it was clicked in while it stays open.
  const [held, setHeld] = useState<{ readonly key: string; readonly status: OpenThreadStatus }>();
  // Leaving the held thread lets it go, so coming back to it later shows where it really is.
  const [heldRoute, setHeldRoute] = useState(column.routeKey);
  if (heldRoute !== column.routeKey) {
    setHeldRoute(column.routeKey);
    if (held !== undefined && held.key !== column.routeKey) setHeld(undefined);
  }

  const allScope = column.scope === ALL_PROJECTS_SCOPE;
  const automationsScope = column.scope === AUTOMATIONS_SCOPE;
  // Both list threads from every project, so each section splits by project.
  const grouped = allScope || automationsScope;
  const group = grouped
    ? null
    : (column.groups.find((candidate) => candidate.projectKey === column.scope) ?? null);
  const memberKeys = new Set(
    (group === null ? column.groups : [group]).flatMap((member) => [...groupMemberKeys(member)]),
  );
  const manager = useProjectManager(group);
  // Every scope, All Projects and No Project too, combines Working and Done into one tab.
  const filter = resolveThreadColumnFilter({ picked, scope: column.scope });
  const filterTabs = threadStatusFilters(true).filter((value) => !allScope || value !== "all");
  // Every project's threads list under it in the rail's project order, so projects stay put.
  const projectOrder = orderGroupsByRail(column.groups, {
    layout: railLayout,
    sort: railSort,
    withoutFolders,
    noProjectPosition,
  }).map((member) => member.projectKey);
  const groupByMember = new Map<string, SidebarProjectSnapshot>();
  for (const member of column.groups) {
    for (const key of groupMemberKeys(member)) groupByMember.set(key, member);
  }
  const groupOf = (tab: ThreadTabEntry) =>
    groupByMember.get(`${tab.thread.environmentId}:${tab.thread.projectId}`) ?? null;
  // All Projects and Automations leave out snoozed projects until they wake.
  const awake = (tab: ThreadTabEntry) =>
    group !== null || !snoozedProjectKeys.has(groupOf(tab)?.projectKey ?? "");
  const scopeKeys = group === null ? null : memberKeys;
  // T3 Zip: threads with an automation turned on have their own list. Every other scope keeps its
  // own in a closed bar at the bottom.
  const automationTabs = buildAutomationThreadTabEntries(source, scopeKeys, resolve).filter(awake);
  // Muted threads stay off the lists; the Muted bar at the bottom lists the scope's own.
  const scopeTabs = automationsScope
    ? []
    : buildThreadTabEntries(source, scopeKeys, resolve).tabs.filter(awake);
  const threadTabs = automationsScope
    ? automationTabs
    : scopeTabs.filter((tab) => tab.mute === null);
  const automationEntries = automationsScope
    ? []
    : buildThreadColumnSections(
        automationTabs.map((tab) => threadEntry(tab, groupOf(tab), false)),
        "all",
        source.nowMs,
      ).flatMap((section) => section.items);
  // Soonest to come back first, as on the rail's Muted shelf.
  const mutedEntries = sortRailMutedThreads(
    scopeTabs
      .filter((tab) => tab.mute !== null)
      .map((tab) => ({ ...tab.thread, entry: threadEntry(tab, groupOf(tab), false) })),
    source.nowMs,
  ).map((thread) => thread.entry);
  // T3 Zip: threads set aside to finish later list only in the Later bar at the bottom.
  const laterEntries = buildLaterThreadTabEntries(source, scopeKeys, resolve)
    .filter((tab) => awake(tab) && (!automationsScope || source.automatedKeys.has(tab.key)))
    .map((tab) => threadEntry(tab, groupOf(tab), false));
  const projectDrafts = useDraftTabs(memberKeys, column.routeDraftId);
  // An unsent thread has no automation yet.
  const drafts = automationsScope ? [] : projectDrafts;
  const unsentKeys = new Set(
    useComposerDraftStore(
      useShallow((state) =>
        threadTabs.filter((tab) => threadHasUnsentDraft(state, tab.ref)).map((tab) => tab.key),
      ),
    ),
  );
  // Drafts lists every thread with unsent text, the open one included, so a row stays put when
  // clicked; the open thread keeps the place it was opened in (see `resolveColumnDraftedKeys`).
  const [draftLatch, setDraftLatch] = useState<OpenThreadDraftLatch | null>(null);
  const drafted = resolveColumnDraftedKeys(unsentKeys, column.routeKey, draftLatch);
  if (drafted.latch !== draftLatch) setDraftLatch(drafted.latch);
  const entries: ColumnEntry[] = [
    ...drafts.map(draftEntry),
    ...threadTabs.map((tab) => {
      const status =
        held !== undefined &&
        held.key === tab.key &&
        tab.key === column.routeKey &&
        tab.status === "idle" &&
        tab.mute === null
          ? held.status
          : tab.status;
      return threadEntry(
        tab,
        groupOf(tab),
        drafted.draftedKeys.has(tab.key),
        status,
        doneSectionForScope(
          resolveDoneSection(
            status,
            tab.mute !== null,
            tab.thread,
            clearedAtById[tab.key],
            doneReviewSince,
          ),
          allScope,
        ),
        // As in the sidebar and the tabs, the open thread does not flag its own draft.
        unsentKeys.has(tab.key) && tab.key !== column.routeKey,
      );
    }),
  ];
  // The combined tab shows Done over Working, each half with its own list.
  const isManager = (entry: ColumnEntry) =>
    manager.enabled &&
    entry.tab.kind === "thread" &&
    entry.tab.thread.id === manager.threadId &&
    entry.tab.thread.environmentId === group?.environmentId;
  const managerEntry = entries.find(isManager) ?? null;
  const listEntries = entries.filter((entry) => !isManager(entry));
  // Under All, one project's thread groups list together above its other threads.
  const groupBlocks =
    filter === "all" && group !== null
      ? [
          ...threadGroups(
            listEntries.flatMap((entry) =>
              entry.tab.kind === "thread" && entry.tab.thread.group && !entry.hasDraft
                ? [{ entry, group: entry.tab.thread.group }]
                : [],
            ),
          ).values(),
        ]
          .map((members) => ({
            group: members[0]!.group,
            items: buildThreadColumnSections(
              members.map((member) => member.entry),
              "all",
              source.nowMs,
            ).flatMap((section) => section.items),
          }))
          .sort((left, right) => left.group.name.localeCompare(right.group.name))
      : [];
  const groupedKeys = new Set(
    groupBlocks.flatMap((block) => block.items.map((entry) => entry.key)),
  );
  const sectionEntries = listEntries.filter((entry) => !groupedKeys.has(entry.key));
  let halves: ReturnType<typeof buildWorkingDoneHalves<ColumnEntry>> | null = null;
  let sections: ThreadColumnSection<ColumnEntry>[];
  // Under All, running threads wait in their own bar at the bottom, out of the way of the rest.
  let workingEntries: readonly ColumnEntry[] = [];
  if (filter === "workingDone") {
    halves = buildWorkingDoneHalves(listEntries, source.nowMs);
    // Top to bottom as it shows, so Settle and Clear move on to the right thread and never into
    // a folded Working half. The halves render from `halves`, and the counts from `entries`.
    sections = shownWorkingDoneSections(halves, workingCollapsed);
  } else {
    sections = buildThreadColumnSections(sectionEntries, filter, source.nowMs);
    if (filter === "all") {
      const split = splitWorkingSection(sections);
      sections = split.rest;
      workingEntries = grouped
        ? groupThreadColumnItemsByProject(split.working, projectOrder).flatMap(({ items }) => items)
        : split.working;
    }
  }
  const counts = countThreadColumnFilters(listEntries);
  const renderRow = (entry: ColumnEntry, showProject: boolean, settleable = true) => (
    <ColumnRow
      key={entry.key}
      entry={entry}
      active={entry.key === column.routeKey}
      showProject={showProject}
      nowMs={source.nowMs}
      muteLabel={
        entry.tab.kind === "thread" && entry.tab.mute !== null
          ? muteCopy(entry.tab.mute, source.nowMs, formatTime).title
          : null
      }
      renaming={renamingKey === entry.key}
      onOpen={() => open(entry)}
      onSettle={
        settleable && entry.tab.kind === "thread" && entry.tab.thread.lockedAt == null
          ? () => void settle(entry)
          : null
      }
      onClear={
        (filter === "done" || filter === "workingDone") && entry.doneSection !== null
          ? () => clear([entry])
          : null
      }
      onContextMenu={onContextMenu(entry)}
      onRenameDone={() => setRenamingKey(null)}
    />
  );
  const openCount = threadTabs.length;

  const title =
    group !== null ? groupName(group, gt) : automationsScope ? gt`Automations` : gt`All Projects`;
  const summary = [
    counts.waiting > 0
      ? gt`${plural({ count: counts.waiting }, { one: part`${{ count: counts.waiting }} needs you`, other: part`${{ count: counts.waiting }} need you` })}`
      : null,
    counts.working > 0 ? gt`${{ count: counts.working }} working` : null,
  ]
    .filter((part) => part !== null)
    .join(" · ");
  const detail =
    summary !== ""
      ? summary
      : openCount === 0
        ? gt`No open threads`
        : gt`${plural({ count: openCount }, { one: part`${{ count: openCount }} open thread`, other: part`${{ count: openCount }} open threads` })}`;

  const newThread = () => {
    if (group === null) {
      openCommandPalette({ open: "new-thread-in" });
      return;
    }
    const scratchEnvironment = group.isScratch ? scratchEnvironmentId(group.environmentId) : null;
    if (scratchEnvironment !== null) void startScratchThread(scratchEnvironment);
    else
      void handleNewThread(readNewThreadProjectRef(scopeProjectRef(group.environmentId, group.id)));
  };

  const open = (entry: ColumnEntry) => {
    // Opening a thread from the column keeps the column on the list it came from.
    column.keepWhileOpening(entry.key);
    setHeld({ key: entry.key, status: entry.status });
    void openTab(entry.tab);
  };

  // The list top to bottom as it shows: every project splits each section by project.
  const shownOrder = () =>
    [
      ...groupBlocks.flatMap((block) =>
        collapsedGroups.includes(block.group.id) ? [] : block.items,
      ),
      ...sections.flatMap((section) =>
        grouped && section.id !== "drafts"
          ? groupThreadColumnItemsByProject(section.items, projectOrder).flatMap(
              (projectGroup) => projectGroup.items,
            )
          : section.items,
      ),
      ...(workingBarOpen ? workingEntries : []),
    ].filter((item, index, all) => all.findIndex((other) => other.key === item.key) === index);

  const settle = async (entry: ColumnEntry) => {
    if (entry.tab.kind !== "thread") return;
    await settleFromList(entry.tab, {
      wasOpen: entry.key === column.routeKey,
      // Move to the next thread in the list, as closing a tab does.
      moveOn: () => {
        const next = nextThreadAfterRemoval(shownOrder(), new Set([entry.key]), column.routeKey);
        if (next !== null) open(next);
      },
    });
  };

  const clear = (cleared: readonly ColumnEntry[]) => {
    // A thread held in place after it was opened is let go, so clearing it takes effect now.
    if (held !== undefined && cleared.some((entry) => entry.key === held.key)) setHeld(undefined);
    // Clearing the open thread moves on to the next one in the list, as Settle does.
    const next = nextThreadAfterRemoval(
      shownOrder(),
      new Set(cleared.map((entry) => entry.key)),
      column.routeKey,
    );
    if (next !== null) open(next);
    clearFromDone(
      cleared.flatMap((entry) =>
        // The thread's own read state, not the status a held row shows.
        entry.tab.kind === "thread" && entry.doneSection !== null
          ? [{ tab: entry.tab, unread: entry.tab.status === "done" }]
          : [],
      ),
    );
  };

  const onContextMenu = (entry: ColumnEntry) => (event: ReactMouseEvent) => {
    if (entry.tab.kind !== "thread") return;
    event.preventDefault();
    const tab = entry.tab;
    setMenuRequest((current) => ({
      id: (current?.id ?? 0) + 1,
      tab,
      position: { x: event.clientX, y: event.clientY },
    }));
  };

  const emptyCopy =
    workingEntries.length > 0
      ? // Everything open is running, in the bar below.
        resolve(RAIL_FILTER_EMPTY_COPY.waiting)
      : filter === "all" || filter === "workingDone"
        ? automationsScope
          ? gt`No threads with automations.`
          : group === null
            ? gt`No open threads in any project.`
            : gt`No open threads in this project.`
        : resolve(RAIL_FILTER_EMPTY_COPY[filter]);

  /** One section's heading and rows; `showLabel` is off where the half's heading names it. */
  const renderSection = (section: ThreadColumnSection<ColumnEntry>, showLabel = true) => (
    <section key={section.id} aria-label={resolve(section.label)} className="pt-2">
      {showLabel ? (
        <h3 className="flex items-center justify-between gap-2 px-2 pb-1 text-xs font-medium text-sidebar-muted-foreground">
          <span>{resolve(section.label)}</span>
          <span className="flex items-center gap-2">
            {section.id === "new" || section.id === "opened" ? (
              <ClearAllButton
                section={resolve(section.label)}
                onClick={() => clear(section.items)}
              />
            ) : null}
            <span className="tabular-nums">{section.items.length}</span>
          </span>
        </h3>
      ) : null}
      {grouped && section.id !== "drafts" ? (
        // Every project is listed, so each section splits by project under its own heading.
        groupThreadColumnItemsByProject(section.items, projectOrder).map((projectGroup) => (
          <section
            key={projectGroup.projectKey}
            aria-label={
              projectGroup.items[0]?.group ? groupName(projectGroup.items[0].group, gt) : undefined
            }
          >
            <ProjectSubheader
              group={projectGroup.items[0]?.group ?? null}
              count={projectGroup.items.length}
            />
            <ul className="flex flex-col gap-px">
              {projectGroup.items.map((entry) => renderRow(entry, false))}
            </ul>
          </section>
        ))
      ) : (
        <ul className="flex flex-col gap-px">
          {section.items.map((entry) => renderRow(entry, grouped))}
        </ul>
      )}
    </section>
  );

  /** A thread group: its name folds its threads away. */
  const renderGroup = (block: (typeof groupBlocks)[number]) => {
    const collapsed = collapsedGroups.includes(block.group.id);
    const needs = block.items.some(
      (entry) => entry.status === "needs" || entry.status === "failed",
    );
    return (
      <section key={block.group.id} aria-label={block.group.name} className="pt-2">
        <h3>
          <button
            type="button"
            aria-expanded={!collapsed}
            onClick={() =>
              setCollapsedGroups(
                collapsed
                  ? collapsedGroups.filter((id) => id !== block.group.id)
                  : [...collapsedGroups, block.group.id].slice(-200),
              )
            }
            className="flex min-h-7 w-full cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-left text-xs font-semibold text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
          >
            <ThreadGroupIcon icon={block.group.icon} className="size-3.5 shrink-0" />
            <span className="min-w-0 flex-1 break-words">{block.group.name}</span>
            {collapsed && needs ? (
              <span
                role="img"
                aria-label={gt`Needs you`}
                className="size-1.5 shrink-0 rounded-full bg-warning"
              />
            ) : null}
            <span className="shrink-0 tabular-nums text-sidebar-muted-foreground">
              {block.items.length}
            </span>
            <ChevronDownIcon
              aria-hidden
              className={cn(
                "size-3 shrink-0 text-sidebar-muted-foreground transition-transform",
                collapsed && "-rotate-90",
              )}
            />
          </button>
        </h3>
        {collapsed ? null : (
          <ul className="flex flex-col gap-px pl-2">
            {block.items.map((entry) => renderRow(entry, false))}
          </ul>
        )}
      </section>
    );
  };

  /**
   * One half of the combined tab. Each takes half the column whatever it holds, so nothing moves
   * when a thread goes from Working to Done; its heading stays put and its list scrolls.
   */
  const renderHalf = (
    kind: "working" | "done",
    halfSections: readonly ThreadColumnSection<ColumnEntry>[],
  ) => {
    const label = resolve(HALF_HEADING[kind]);
    // Working folds away like Later and Muted; Done then takes the column.
    const collapsible = kind === "working";
    const collapsed = collapsible && workingCollapsed;
    return (
      <section aria-label={label} className="flex min-h-0 min-w-0 flex-col">
        {collapsible ? (
          // Folded, the heading is the column's last row, so it keeps the same space below it.
          <h3 className={cn("shrink-0 px-2 pt-1", collapsed && "pb-1")}>
            <button
              type="button"
              aria-expanded={!collapsed}
              onClick={() => setWorkingCollapsed(!collapsed)}
              className="flex h-7 w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2 text-xs font-semibold text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
            >
              <span>{label}</span>
              <span className="flex items-center gap-2 text-sidebar-muted-foreground">
                {/* Folded away, the heading still shows something is running in there. */}
                {collapsed && counts[kind] > 0 ? (
                  <TopStatusIcon
                    icon="working"
                    className="size-3.5 animate-spin text-info-foreground motion-reduce:animate-none"
                  />
                ) : null}
                <span className="tabular-nums">{counts[kind]}</span>
                <ChevronDownIcon
                  aria-hidden
                  className={cn("size-3 shrink-0 transition-transform", collapsed && "-rotate-90")}
                />
              </span>
            </button>
          </h3>
        ) : (
          <h3 className="flex h-7 shrink-0 items-center justify-between gap-2 px-4 pt-1 text-xs font-semibold text-sidebar-foreground">
            <span>{label}</span>
            <span className="tabular-nums text-sidebar-muted-foreground">{counts[kind]}</span>
          </h3>
        )}
        {collapsed ? null : (
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {halfSections.length === 0 ? (
              <p className="px-2 py-2 text-xs text-sidebar-muted-foreground">
                {resolve(RAIL_FILTER_EMPTY_COPY[kind])}
              </p>
            ) : (
              // The running threads sit under the half's own Working heading, not a second one.
              halfSections.map((section) => renderSection(section, section.id !== "working"))
            )}
          </div>
        )}
      </section>
    );
  };

  return (
    <aside
      {...workspaceAreaProps("thread-column", 1, gt`Thread List`)}
      data-thread-column=""
      style={{ width: THREAD_COLUMN_WIDTH }}
      className="flex h-dvh min-h-0 shrink-0 flex-col bg-sidebar surface-grain text-sidebar-foreground outline-none"
    >
      <header
        className={cn(
          "flex h-(--workspace-topbar-height) shrink-0 items-center gap-2 pr-2 pl-(--thread-column-header-left)",
          isElectron && "drag-region",
        )}
      >
        <ScopeMark group={group} automations={automationsScope} />
        <div className="flex min-w-0 flex-1 flex-col">
          <h2 className="truncate text-sm leading-5 font-semibold">{title}</h2>
          <p className="truncate text-2xs leading-4 text-sidebar-muted-foreground">{detail}</p>
        </div>
        <HeaderButton
          label={gt`New Thread`}
          shortcut={shortcutLabelForCommand(keybindings, "chat.new")}
          onClick={newThread}
        >
          <SquarePenIcon aria-hidden />
        </HeaderButton>
        <HeaderButton label={gt`Hide Thread List`} onClick={() => setThreadColumnOpen(false)}>
          <PanelLeftCloseIcon aria-hidden />
        </HeaderButton>
      </header>
      <div className="shrink-0 border-b border-(--rail-divider,var(--sidebar-border)) px-2 pb-2">
        <RailFilterBar filters={filterTabs} filter={filter} onChange={setFilter} counts={counts} />
      </div>
      {manager.enabled ? (
        <div className="shrink-0 border-b border-(--rail-divider,var(--sidebar-border)) px-2 py-1">
          {managerEntry !== null ? (
            <ul>{renderRow(managerEntry, false, false)}</ul>
          ) : (
            <button
              type="button"
              onClick={manager.open}
              className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-sm hover:bg-sidebar-row-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
            >
              <UserRoundCogIcon aria-hidden className="size-4 shrink-0" />
              <span className="min-w-0 flex-1 truncate text-left">{gt`Manager`}</span>
              {/* A thread already set up that the list does not show opens instead. */}
              <span className="shrink-0 text-xs text-sidebar-muted-foreground">
                {manager.threadId === null ? gt`Set Up` : gt`Open`}
              </span>
            </button>
          )}
        </div>
      ) : null}
      {halves !== null ? (
        <div
          className={cn(
            "grid min-h-0 flex-1 grid-cols-1 divide-y divide-(--rail-divider,var(--sidebar-border))",
            workingCollapsed ? "grid-rows-[minmax(0,1fr)_auto]" : "grid-rows-2",
          )}
        >
          {renderHalf("done", halves.done)}
          {renderHalf("working", halves.working)}
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pt-1 pb-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {groupBlocks.map(renderGroup)}
          {sections.length === 0 && groupBlocks.length === 0 ? (
            <div className="flex flex-col items-center gap-3 px-4 py-10 text-center">
              <p className="text-xs text-sidebar-muted-foreground">{emptyCopy}</p>
              {filter === "all" && workingEntries.length === 0 ? (
                <Button variant="outline" size="xs" onClick={newThread}>
                  <SquarePenIcon aria-hidden />
                  {gt`New Thread`}
                </Button>
              ) : null}
            </div>
          ) : (
            sections.map((section) => renderSection(section))
          )}
        </div>
      )}
      {workingEntries.length > 0 ? (
        <ColumnBar
          label={resolve(HALF_HEADING.working)}
          count={workingEntries.length}
          status={workingEntries[0]?.tab ?? null}
          open={workingBarOpen}
          onOpenChange={setWorkingBarOpen}
          tall
        >
          {workingEntries.map((entry) => renderRow(entry, grouped))}
        </ColumnBar>
      ) : null}
      {automationEntries.length > 0 ? (
        <ColumnBar
          label={gt`Automations`}
          icon={<CalendarClockIcon aria-hidden className="size-3" />}
          count={automationEntries.length}
          // Closed, the bar still shows when one of them needs you or failed.
          status={
            automationEntries.find((entry) => entry.status === "needs" || entry.status === "failed")
              ?.tab ?? null
          }
        >
          {automationEntries.map((entry) => renderRow(entry, allScope))}
        </ColumnBar>
      ) : null}
      {laterEntries.length > 0 ? (
        <ColumnBar
          label={gt({ context: "threads set aside to finish later" })`Later`}
          icon={<BookmarkIcon aria-hidden className="size-3" />}
          count={laterEntries.length}
        >
          {laterEntries.map((entry) => renderRow(entry, grouped))}
        </ColumnBar>
      ) : null}
      {mutedEntries.length > 0 ? (
        <ColumnBar
          label={gt`Muted`}
          icon={<BellOffIcon aria-hidden className="size-3" />}
          count={mutedEntries.length}
        >
          {mutedEntries.map((entry) => renderRow(entry, allScope))}
        </ColumnBar>
      ) : null}
      {group !== null ? (
        <SettledBar
          key={group.projectKey}
          group={group}
          nowMs={source.nowMs}
          activeKey={column.routeKey}
          onOpen={(ref) => {
            column.keepWhileOpening(scopedThreadKey(ref));
            void openTab({ kind: "thread", ref });
          }}
        />
      ) : null}
      {menuRequest ? (
        <TabActionMenu
          key={menuRequest.id}
          request={menuRequest}
          onStartRename={() => setRenamingKey(menuRequest.tab.key)}
        />
      ) : null}
    </aside>
  );
}
