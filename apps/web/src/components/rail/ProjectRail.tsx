import { useAtomValue } from "@effect/atom-react";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  pointerWithin,
  useSensor,
  useSensors,
  type DragMoveEvent,
} from "@dnd-kit/core";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  railProjectAway,
  railProjectKeysForMembers,
  type RailProjectAway,
  type RailSort,
} from "@t3tools/client-runtime/state/project-rail";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useRouter } from "@tanstack/react-router";
import { msg, T, useGT, useMessages, getMessages } from "gt-react";
import {
  ActivityIcon,
  ArrowDownAZIcon,
  ClockIcon,
  FolderPlusIcon,
  ListIcon,
  PanelLeftOpenIcon,
  PlusIcon,
  SquarePlusIcon,
  StarIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { randomUUID } from "~/lib/utils";
import { openCommandPalette } from "../../commandPaletteBus";
import { isElectron } from "../../env";
import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { useScratchProject } from "../../hooks/useScratchProject";
import { shortcutLabelForCommand } from "../../keybindings";
import { readNewThreadProjectRef } from "../../lib/newThreadProject";
import { cn } from "../../lib/utils";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { buildThreadRouteParams } from "../../threadRoutes";
import { SidebarChromeFooter, SidebarChromeHeader } from "../sidebar/SidebarChrome";
import { SidebarFolderDrop } from "../sidebar/SidebarFolderDrop";
import { useProjectGroupUpdate } from "../../hooks/useProjectGroupUpdate";
import { useRemoveProjectMembers } from "../../hooks/useRemoveProjectMembers";
import { SidebarHeaderIconButton, SidebarThreadHeader } from "../sidebar/SidebarThreadHeader";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { SidebarContent, SidebarGroup, useSidebar } from "../ui/sidebar";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { isIndefiniteSnooze } from "../indefiniteSnooze";
import { useClientSettings } from "../../hooks/useSettings";
import { useProjectSnoozeClock } from "./useProjectSnooze";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { RailCollapsed } from "./RailCollapsed";
import {
  RailEmptyFolderRow,
  RailFolderRow,
  RailNoProjectRow,
  RailViewRow,
  RailProjectRow,
  type RailRowActions,
} from "./RailRows";
import { RailFilterBar, RailQueueList } from "./RailFilters";
import { RailShelves, untilLabel } from "./RailShelves";
import { useRailThreadSearch } from "./RailThreadSearch";
import {
  applyRailDrop,
  buildRailEntries,
  createRailFolder,
  moveRailFolder,
  moveRailProject,
  railFolderEntry,
  railProjectEntry,
  railProjectOrder,
  railStepPlacement,
  removeRailFolder,
  renameRailFolder,
  resolveRailDrop,
  restoreRailFolder,
  setRailFolderCollapsed,
  snapshotRailFolder,
  flattenRailEntries,
  sortRailEntries,
  type RailDragItem,
  type RailDrop,
  type RailDropRow,
  type RailLayoutState,
  type RailRowEntry,
} from "./railLayout.logic";
import {
  addRailCounts,
  EMPTY_RAIL_COUNTS,
  hasActiveRailThreads,
  pickRailProjectThread,
} from "./railStatus.logic";
import { bringBackRailProject, RAIL_QUEUE_FILTERS, useProjectRailStore } from "./railStore";
import { railThreadKey, useRailModel, type RailProject } from "./useRailModel";
import { useOpenTab, useThreadTabsSource } from "../tabs/useThreadTabs";
import { firstColumnThread } from "./ThreadColumn";
import {
  ALL_PROJECTS_SCOPE,
  AUTOMATIONS_SCOPE,
  nextThreadAfterRemoval,
  threadColumnFits,
} from "./threadColumn.logic";
import { useThreadColumnScope, useThreadColumnShown, useViewportWidth } from "./useThreadColumn";
import { useClearFromDone } from "./useClearFromDone";
import { useSettleFromList } from "./useSettleFromList";
import { useRailQueue, type RailQueueItem } from "./useRailQueue";

const RAIL_DRAG_DISTANCE = 6;

const entryId = (entry: RailRowEntry) =>
  entry.kind === "project" ? railProjectEntry(entry.projectKey) : railFolderEntry(entry.folderId);

function folderCounts(projectKeys: readonly string[], projects: ReadonlyMap<string, RailProject>) {
  return projectKeys.reduce(
    (total, key) => addRailCounts(total, projects.get(key)?.counts ?? EMPTY_RAIL_COUNTS),
    EMPTY_RAIL_COUNTS,
  );
}

function ProjectsHeader(props: {
  onNewProject: () => void;
  onNewFolder: () => void;
  favoritesOnly: boolean;
  favoriteCount: number;
  onFavoritesOnlyChange: (favoritesOnly: boolean) => void;
  activeOnly: boolean;
  activeCount: number;
  onActiveOnlyChange: (activeOnly: boolean) => void;
  recentOnly: boolean;
  recentCount: number;
  onRecentOnlyChange: (recentOnly: boolean) => void;
  /** False with no folder to leave out, where the button would do nothing. */
  hasFolders: boolean;
  withoutFolders: boolean;
  onWithoutFoldersChange: (withoutFolders: boolean) => void;
  sort: RailSort;
  onSortChange: (sort: RailSort) => void;
  /** Set while the thread list is hidden and the window has room to show it. */
  onShowThreadList: (() => void) | null;
}) {
  const gt = useGT();
  const starLabel = props.favoritesOnly
    ? gt`Show All Projects`
    : gt`Show Favorites Only (${{ count: props.favoriteCount }})`;
  const activeLabel = props.activeOnly
    ? gt`Show Quiet Projects`
    : gt`Show Working or Waiting Only (${{ count: props.activeCount }})`;
  const recentLabel = props.recentOnly
    ? gt`Show Older Projects`
    : gt`Show Past 24 Hours Only (${{ count: props.recentCount }})`;
  const foldersLabel = props.withoutFolders ? gt`Show Folders` : gt`Show Without Folders`;
  const byName = props.sort === "name";
  const sortLabel = byName ? gt`Back to My Order` : gt`Sort A to Z`;
  return (
    // In a narrow sidebar the buttons drop below the heading instead of cutting it off.
    <div className="flex flex-wrap items-center gap-x-1 pt-3 pr-1 pb-1 pl-2">
      <h2 className="text-xs font-medium text-sidebar-muted-foreground">
        {props.favoritesOnly ? gt`Favorites` : gt`Projects`}
      </h2>
      <div className="ml-auto flex items-center">
        {props.onShowThreadList ? (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost-muted"
                  size="icon-xs"
                  aria-label={gt`Show Thread List`}
                  onClick={props.onShowThreadList}
                />
              }
            >
              <PanelLeftOpenIcon aria-hidden />
            </TooltipTrigger>
            <TooltipPopup side="bottom">{gt`Show Thread List`}</TooltipPopup>
          </Tooltip>
        ) : null}
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost-muted"
                size="icon-xs"
                aria-label={sortLabel}
                aria-pressed={byName}
                onClick={() => props.onSortChange(byName ? "manual" : "name")}
              />
            }
          >
            <ArrowDownAZIcon aria-hidden className={cn(byName && "text-primary")} />
          </TooltipTrigger>
          <TooltipPopup side="bottom">{sortLabel}</TooltipPopup>
        </Tooltip>
        {props.hasFolders ? (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost-muted"
                  size="icon-xs"
                  aria-label={foldersLabel}
                  aria-pressed={props.withoutFolders}
                  onClick={() => props.onWithoutFoldersChange(!props.withoutFolders)}
                />
              }
            >
              <ListIcon aria-hidden className={cn(props.withoutFolders && "text-primary")} />
            </TooltipTrigger>
            <TooltipPopup side="bottom">{foldersLabel}</TooltipPopup>
          </Tooltip>
        ) : null}
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost-muted"
                size="icon-xs"
                aria-label={activeLabel}
                aria-pressed={props.activeOnly}
                onClick={() => props.onActiveOnlyChange(!props.activeOnly)}
              />
            }
          >
            <ActivityIcon aria-hidden className={cn(props.activeOnly && "text-info-foreground")} />
          </TooltipTrigger>
          <TooltipPopup side="bottom">{activeLabel}</TooltipPopup>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost-muted"
                size="icon-xs"
                aria-label={recentLabel}
                aria-pressed={props.recentOnly}
                onClick={() => props.onRecentOnlyChange(!props.recentOnly)}
              />
            }
          >
            <ClockIcon aria-hidden className={cn(props.recentOnly && "text-primary")} />
          </TooltipTrigger>
          <TooltipPopup side="bottom">{recentLabel}</TooltipPopup>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost-muted"
                size="icon-xs"
                aria-label={starLabel}
                aria-pressed={props.favoritesOnly}
                onClick={() => props.onFavoritesOnlyChange(!props.favoritesOnly)}
              />
            }
          >
            <StarIcon
              aria-hidden
              className={cn(props.favoritesOnly && "fill-current text-warning-foreground")}
            />
          </TooltipTrigger>
          <TooltipPopup side="bottom">{starLabel}</TooltipPopup>
        </Tooltip>
        <Menu>
          <MenuTrigger
            render={
              <Button
                variant="ghost-muted"
                size="icon-xs"
                aria-label={gt`Add a project or folder`}
              />
            }
          >
            <PlusIcon aria-hidden />
          </MenuTrigger>
          <MenuPopup align="end" side="bottom">
            <MenuItem onClick={props.onNewProject}>
              <SquarePlusIcon />
              <T>New Project…</T>
            </MenuItem>
            <MenuItem onClick={props.onNewFolder}>
              <FolderPlusIcon />
              <T>New Folder</T>
            </MenuItem>
          </MenuPopup>
        </Menu>
      </div>
    </div>
  );
}

/**
 * The left rail in Project Rail layout: one row per project with what needs you, in an order
 * and folders the user sets, with No Project and the Snoozed, Muted and Settled lists. Folded,
 * it shows one badge per project.
 */
export function ProjectRail() {
  const m = useMessages();
  const { state, isMobile, setOpenMobile } = useSidebar();
  const gt = useGT();
  const router = useRouter();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const [settledOpen, setSettledOpen] = useState(false);
  const model = useRailModel({ settledOpen });
  const layout = useProjectRailStore((store) => store.layout);
  const noProjectPosition = useProjectRailStore((store) => store.noProjectPosition);
  const lastThreadByProject = useProjectRailStore((store) => store.lastThreadByProject);
  const hiddenProjects = useProjectRailStore((store) => store.hiddenProjects);
  const snoozedProjects = useProjectRailStore((store) => store.snoozedProjects);
  const { active: snoozedKeys, woken: wokenProjects, nowMs: snoozeNowMs } = useProjectSnoozeClock();
  // One string, so the effect below runs when the set of woken projects changes.
  const wokenKey = wokenProjects.join("\n");
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const favoriteProjects = useProjectRailStore((store) => store.favoriteProjects);
  const favoritesOnly = useProjectRailStore((store) => store.favoritesOnly);
  const setFavoritesOnly = useProjectRailStore((store) => store.setFavoritesOnly);
  const activeOnly = useProjectRailStore((store) => store.activeOnly);
  const setActiveOnly = useProjectRailStore((store) => store.setActiveOnly);
  const recentOnly = useProjectRailStore((store) => store.recentOnly);
  const setRecentOnly = useProjectRailStore((store) => store.setRecentOnly);
  const withoutFolders = useProjectRailStore((store) => store.withoutFolders);
  const setWithoutFolders = useProjectRailStore((store) => store.setWithoutFolders);
  const sort = useProjectRailStore((store) => store.sort);
  const setSort = useProjectRailStore((store) => store.setSort);
  const setProjectFavorite = useProjectRailStore((store) => store.setProjectFavorite);
  const filter = useProjectRailStore((store) => store.filter);
  const setFilter = useProjectRailStore((store) => store.setFilter);
  const queue = useRailQueue();
  const clearFromDone = useClearFromDone();
  const settleFromList = useSettleFromList();
  const column = useThreadColumnScope();
  const columnShown = useThreadColumnShown();
  const tabsSource = useThreadTabsSource();
  const openTab = useOpenTab();
  const threadColumnOpen = useProjectRailStore((store) => store.threadColumnOpen);
  const setThreadColumnOpen = useProjectRailStore((store) => store.setThreadColumnOpen);
  const viewportWidth = useViewportWidth();
  const interfaceFontSize = useClientSettings((settings) => settings.fontSizeInterface);
  const hideProject = useProjectRailStore((store) => store.hideProject);
  const showProject = useProjectRailStore((store) => store.showProject);
  const updateLayout = useProjectRailStore((store) => store.updateLayout);
  const setNoProjectPosition = useProjectRailStore((store) => store.setNoProjectPosition);
  const rememberThread = useProjectRailStore((store) => store.rememberThread);
  const handleNewThread = useNewThreadHandler();
  const { scratchEnvironmentId, startScratchThread } = useScratchProject();
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null);
  const [renamingProjectKey, setRenamingProjectKey] = useState<string | null>(null);
  const { updateProjectGroup } = useProjectGroupUpdate();
  const removeProject = useRemoveProjectMembers();
  // Read when a menu closes: a choice that opened a folder name keeps focus in the name.
  const renameFocusRef = useRef<string | null>(null);
  const suppressClickRef = useRef(false);
  const [drag, setDrag] = useState<RailDragItem | null>(null);
  const [drop, setDrop] = useState<RailDrop | null>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: RAIL_DRAG_DISTANCE } }),
  );

  const { projects, projectKeys, noProject, selectedProjectKey, routeThreadKey } = model;
  // Without the column, the rail keeps its own Waiting, Working and Done lists.
  const railFilter = columnShown ? "all" : filter;
  // With the thread column, the highlighted row is the list the column shows; without it, the
  // open thread's project, as before.
  const highlightKey = columnShown ? column.scope : selectedProjectKey;
  const showAutomations =
    columnShown && (model.automations.counts.open > 0 || highlightKey === AUTOMATIONS_SCOPE);
  // Snoozed projects leave the rail like hidden ones, and keep their place for when they wake.
  const sorted = (rows: readonly RailRowEntry[]) =>
    sortRailEntries(rows, sort, (key) => projects.get(key)?.group.displayName ?? "");
  const ownEntries = buildRailEntries(layout, projectKeys, [...hiddenProjects, ...snoozedKeys]);
  const entries = sorted(withoutFolders ? flattenRailEntries(ownEntries) : ownEntries);
  // Only the user's own order with its folders can be moved in. Each project's menu still files
  // into a folder, which is read from that order.
  const movable = sort === "manual" && !withoutFolders;
  const hiddenList = hiddenProjects.flatMap((key) => projects.get(key) ?? []);
  const snoozedList = [...snoozedKeys].flatMap((key) => {
    const project = projects.get(key);
    const until = snoozedProjects[key];
    return project && until ? [{ project, until }] : [];
  });
  const awakeProjectKeys = projectKeys.filter((key) => !snoozedKeys.has(key));
  const topIds = ownEntries.map(entryId);
  const folderChoices = ownEntries.flatMap((entry) =>
    entry.kind === "folder" ? [{ folderId: entry.folderId, name: entry.name }] : [],
  );
  const folderOf = (projectKey: string) =>
    ownEntries.find(
      (entry): entry is Extract<RailRowEntry, { kind: "folder" }> =>
        entry.kind === "folder" && entry.projectKeys.includes(projectKey),
    ) ?? null;
  const scratchEnvironment = scratchEnvironmentId(noProject?.group.environmentId ?? null);
  const showNoProject = noProject !== null || scratchEnvironment !== null;
  const newThreadShortcutLabel = shortcutLabelForCommand(keybindings, "chat.new");

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- records the shown thread as its project's last viewed one; tabs, links, history and shortcuts change the route without the rail
  useEffect(() => {
    if (selectedProjectKey !== null && routeThreadKey !== null) {
      rememberThread(selectedProjectKey, routeThreadKey);
    }
  }, [rememberThread, routeThreadKey, selectedProjectKey]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a snooze that ran out (checked each minute) is removed, and the project's return is announced
  useEffect(() => {
    if (wokenKey === "") return;
    const woken = wokenKey.split("\n");
    useProjectRailStore.getState().wakeProjects(woken);
    const names = woken.flatMap((key) => {
      const name = projects.get(key)?.group.displayName;
      return name === undefined ? [] : [name];
    });
    if (names.length === 0) return;
    // Resolved here, not from render, so a language switch does not announce the wake again.
    void getMessages().then((resolve) => {
      for (const name of names) {
        toastManager.add(
          stackedThreadToast({
            type: "info",
            title: resolve(msg`${{ name }} is back`),
            description: resolve(msg("Its snooze ended, so it is in the sidebar again.")),
          }),
        );
      }
    });
  }, [projects, wokenKey]);

  // A message sent in a hidden or snoozed project brings that project back where it was.
  const sentInProjects = useProjectRailStore((store) => store.sentInProjects);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- applies a send from the composer, which cannot see project groups, to the rail's hidden and snoozed lists
  useEffect(() => {
    if (sentInProjects.length === 0) return;
    const groups = [...projects.values()].map((project) => project.group);
    for (const projectKey of railProjectKeysForMembers(groups, sentInProjects)) {
      bringBackRailProject(projectKey);
    }
    useProjectRailStore.getState().clearSentInProjects();
  }, [projects, sentInProjects]);

  const change = (update: (layout: RailLayoutState) => RailLayoutState) =>
    updateLayout(projectKeys, update);

  const navigateToThread = (threadRef: ScopedThreadRef) => {
    if (isMobile) setOpenMobile(false);
    return router.navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(threadRef),
    });
  };
  const startThreadIn = (project: RailProject) => {
    if (isMobile) setOpenMobile(false);
    void handleNewThread(
      readNewThreadProjectRef(scopeProjectRef(project.group.environmentId, project.group.id)),
    );
  };

  const openRailProject = (project: RailProject, startNew: () => void) => {
    const target = pickRailProjectThread(
      project.openThreads,
      railThreadKey,
      lastThreadByProject[project.group.projectKey] ?? null,
    );
    if (target === null) startNew();
    else void navigateToThread(scopeThreadRef(target.environmentId, target.id));
  };

  // With the thread column, a project click lists its threads there and opens the one you were
  // last on, or the one at the top, so the chat leaves the old project too. A project with no
  // open thread starts one. Clicking the project already open only brings its list back.
  const openInColumn = (project: RailProject, startNew: () => void) => {
    const projectKey = project.group.projectKey;
    if (projectKey === column.routeProjectKey) {
      column.choose(projectKey);
      return;
    }
    const first = firstColumnThread(
      tabsSource,
      project.group,
      lastThreadByProject[projectKey] ?? null,
    );
    if (first === null) {
      column.choose(projectKey);
      startNew();
      return;
    }
    column.chooseWhileOpening(projectKey, first.key);
    void openTab(first);
  };

  // Opening from Waiting or Done keeps that list up, so the next one is a click away.
  const openQueueItem = (item: RailQueueItem) => {
    if (item.projectKey !== null) useProjectRailStore.getState().revealProject(item.projectKey);
    void navigateToThread(item.tab.ref);
  };

  // Clearing or settling the open thread from Done moves on to the next one, in the order Done
  // shows them: New, then Opened.
  const nextDoneItem = (removed: readonly RailQueueItem[]) =>
    nextThreadAfterRemoval(
      [...queue.done.filter((item) => !item.opened), ...queue.done.filter((item) => item.opened)],
      new Set(removed.map((item) => item.key)),
      routeThreadKey,
    );
  const clearQueueItems = (items: readonly RailQueueItem[]) => {
    const next = nextDoneItem(items);
    clearFromDone(items.map((item) => ({ tab: item.tab, unread: !item.opened })));
    if (next !== null) openQueueItem(next);
  };
  const settleQueueItem = (item: RailQueueItem) =>
    void settleFromList(item.tab, {
      wasOpen: item.key === routeThreadKey,
      moveOn: () => {
        const next = nextDoneItem([item]);
        if (next !== null) openQueueItem(next);
      },
    });

  const newScratchThread = () => {
    if (scratchEnvironment !== null) {
      if (isMobile) setOpenMobile(false);
      void startScratchThread(scratchEnvironment);
    } else if (noProject !== null) {
      startThreadIn(noProject);
    }
  };

  const openNoProject = () => {
    if (noProject === null) newScratchThread();
    else if (columnShown) openInColumn(noProject, newScratchThread);
    else openRailProject(noProject, newScratchThread);
  };

  const newFolder = (projectKey?: string) => {
    const folderId = randomUUID();
    // The filtered lists and the one without folders have no row for it.
    setWithoutFolders(false);
    setFavoritesOnly(false);
    setActiveOnly(false);
    setRecentOnly(false);
    change((current) =>
      createRailFolder(current, {
        folderId,
        name: "New Folder",
        ...(projectKey === undefined ? {} : { projectKey }),
      }),
    );
    renameFocusRef.current = folderId;
    setRenamingFolderId(folderId);
  };

  const actions: RailRowActions = {
    openProject: (projectKey) => {
      const project = projects.get(projectKey);
      if (!project) return;
      if (columnShown) openInColumn(project, () => startThreadIn(project));
      else openRailProject(project, () => startThreadIn(project));
    },
    newThread: (projectKey) => {
      const project = projects.get(projectKey);
      if (project) startThreadIn(project);
    },
    stepProject: (projectKey, direction) => {
      const folder = folderOf(projectKey);
      const placement =
        folder === null
          ? railStepPlacement(topIds, railProjectEntry(projectKey), null, direction)
          : railStepPlacement(folder.projectKeys, projectKey, folder.folderId, direction);
      if (placement) change((current) => moveRailProject(current, projectKey, placement));
    },
    setProjectFolder: (projectKey, folderId) => {
      const current = folderOf(projectKey)?.folderId ?? null;
      if (current === folderId) return;
      change((state) =>
        moveRailProject(
          state,
          projectKey,
          folderId !== null
            ? { folderId, anchor: null }
            : { folderId: null, anchor: { item: railFolderEntry(current!), side: "after" } },
        ),
      );
    },
    newFolder,
    toggleFolder: (folderId) =>
      change((current) =>
        setRailFolderCollapsed(current, folderId, !current.folders[folderId]?.collapsed),
      ),
    stepFolder: (folderId, direction) => {
      const placement = railStepPlacement(topIds, railFolderEntry(folderId), null, direction);
      if (placement) change((current) => moveRailFolder(current, folderId, placement.anchor));
    },
    startRename: (folderId) => {
      renameFocusRef.current = folderId;
      setRenamingFolderId(folderId);
    },
    finishRename: (folderId, name) => {
      if (name !== null) change((current) => renameRailFolder(current, folderId, name));
      renameFocusRef.current = null;
      setRenamingFolderId(null);
    },
    startProjectRename: (projectKey) => {
      renameFocusRef.current = projectKey;
      setRenamingProjectKey(projectKey);
    },
    finishProjectRename: (projectKey, name) => {
      renameFocusRef.current = null;
      setRenamingProjectKey(null);
      const group = projects.get(projectKey)?.group;
      const title = name?.trim() ?? "";
      if (!group || title === "" || title === group.displayName) return;
      void updateProjectGroup(group.memberProjects, { title }, m(msg("Failed to rename project")));
    },
    removeFolder: (folderId) => {
      const removed = snapshotRailFolder(useProjectRailStore.getState().layout, folderId);
      if (removed === null) return;
      change((current) => removeRailFolder(current, folderId));
      toastManager.add(
        stackedThreadToast({
          type: "success",
          title: m(msg`Removed ${{ name: removed.folder.name }}`),
          description: m(msg("Its projects stay in the list.")),
          actionProps: {
            children: m(msg("Undo")),
            onClick: () =>
              useProjectRailStore
                .getState()
                .updateLayout(projectKeys, (current) => restoreRailFolder(current, removed)),
          },
        }),
      );
    },
    hideProject: (projectKey) => {
      const name = projects.get(projectKey)?.group.displayName ?? m(msg("Project"));
      hideProject(projectKey);
      toastManager.add(
        stackedThreadToast({
          type: "success",
          title: m(msg`Hid ${{ name }}`),
          description: m(msg("Find it under Hidden at the bottom of the sidebar.")),
          actionProps: {
            children: m(msg("Undo")),
            onClick: () => useProjectRailStore.getState().showProject(projectKey),
          },
        }),
      );
    },
    removeProject: (projectKey) => {
      const group = projects.get(projectKey)?.group;
      if (!group) return;
      const isOpen = column.routeProjectKey === projectKey;
      void removeProject(group.memberProjects, group, group.memberProjects).then((removed) => {
        if (!removed) return;
        // Added again later, the project starts as a new one, with none of its old choices.
        const store = useProjectRailStore.getState();
        store.showProject(projectKey);
        store.wakeProjects([projectKey]);
        store.setNewThreadEnvironment(projectKey, null);
        setProjectFavorite(projectKey, false);
        if (isOpen) void router.navigate({ to: "/", replace: true });
      });
    },
    snoozeProject: (projectKey, until) => {
      const name = projects.get(projectKey)?.group.displayName ?? m(msg("Project"));
      const previous = useProjectRailStore.getState().snoozedProjects[projectKey];
      useProjectRailStore.getState().snoozeProject(projectKey, until);
      toastManager.add(
        stackedThreadToast({
          type: "success",
          title: m(msg`Snoozed ${{ name }}`),
          description: isIndefiniteSnooze(until)
            ? m(msg("It stays under Snoozed until you wake it."))
            : m(msg`Back at ${{ time: untilLabel(until, timestampFormat) }}.`),
          actionProps: {
            children: m(msg("Undo")),
            onClick: () =>
              useProjectRailStore.getState().restoreProjectSnooze(projectKey, previous),
          },
        }),
      );
    },
    setFavorite: (projectKey, favorite) => setProjectFavorite(projectKey, favorite),
    setNewThreadEnvironment: (projectKey, environmentId) =>
      useProjectRailStore.getState().setNewThreadEnvironment(projectKey, environmentId),
    restoreMenuFocus: () => renameFocusRef.current === null,
    suppressClick: () => suppressClickRef.current,
  };

  // Opening a search result brings its project into view: back from Hidden or Snoozed, where it
  // was, with its folder open. A project already in view is left as it is.
  const bringIntoRail = (projectKey: string) => {
    bringBackRailProject(projectKey);
    useProjectRailStore.getState().revealProject(projectKey);
  };
  const search = useRailThreadSearch({
    searchableThreads: model.searchableThreads,
    settledThreadKeys: model.settledThreadKeys,
    routeThreadKey,
    navigateToThread,
    projects: railProjectOrder(
      sorted(
        withoutFolders
          ? flattenRailEntries(buildRailEntries(layout, projectKeys))
          : buildRailEntries(layout, projectKeys),
      ),
    ).flatMap((projectKey) => projects.get(projectKey) ?? []),
    favoriteProjectKeys: favoriteProjects,
    selectedProjectKey: highlightKey,
    projectAway: (projectKey) =>
      railProjectAway({ hiddenProjects, snoozedProjects }, projectKey, snoozeNowMs),
    awayLabel: (away: RailProjectAway) =>
      away.kind === "hidden"
        ? gt({ context: "a project left out of the sidebar" })`Hidden`
        : isIndefiniteSnooze(away.until)
          ? gt`Snoozed until you wake it`
          : gt`Snoozed until ${{ time: untilLabel(away.until, timestampFormat) }}`,
    openProject: (projectKey) => {
      bringIntoRail(projectKey);
      actions.openProject(projectKey);
    },
    onOpenThread: (thread) => {
      const groups = [...projects.values()].map((project) => project.group);
      const memberKey = `${thread.environmentId}:${thread.projectId}`;
      for (const projectKey of railProjectKeysForMembers(groups, [memberKey])) {
        bringIntoRail(projectKey);
      }
    },
  });

  const newThreadFromHeader = () => {
    const project =
      (highlightKey === null ? undefined : projects.get(highlightKey)) ??
      (noProject !== null && highlightKey === noProject.group.projectKey ? noProject : undefined);
    if (project) startThreadIn(project);
    else openCommandPalette({ open: "new-thread-in" });
  };

  const resetDrag = () => {
    setDrag(null);
    setDrop(null);
  };
  const trackDrop = (event: DragMoveEvent) => {
    const row = event.over?.data.current as RailDropRow | undefined;
    if (drag === null || event.over === null || row === undefined) {
      setDrop(null);
      return;
    }
    const pointer = event.activatorEvent as PointerEvent;
    const pointerY = pointer.clientY + event.delta.y;
    const { top, height } = event.over.rect;
    const y = height > 0 ? Math.min(1, Math.max(0, (pointerY - top) / height)) : 0.5;
    setDrop(resolveRailDrop(drag, row, y));
  };

  if (state === "collapsed" && !isMobile) {
    return (
      <RailCollapsed
        entries={entries}
        projects={projects}
        noProject={noProject}
        showNoProject={showNoProject}
        noProjectPosition={noProjectPosition}
        selectedProjectKey={highlightKey}
        automations={
          showAutomations
            ? {
                counts: model.automations.counts,
                selected: highlightKey === AUTOMATIONS_SCOPE,
                onOpen: () => column.choose(AUTOMATIONS_SCOPE),
              }
            : null
        }
        onOpenProject={actions.openProject}
        onOpenNoProject={openNoProject}
        onToggleFolder={actions.toggleFolder}
      />
    );
  }

  const noProjectRow = showNoProject ? (
    <div
      className={cn(
        "shrink-0 px-(--sidebar-content-inset)",
        noProjectPosition === "bottom" && "pb-(--sidebar-content-inset)",
      )}
    >
      <RailNoProjectRow
        project={noProject}
        selected={noProject !== null && highlightKey === noProject.group.projectKey}
        position={noProjectPosition}
        onOpen={openNoProject}
        onNewThread={newScratchThread}
        onPositionChange={setNoProjectPosition}
      />
    </div>
  ) : null;

  const rows: ReactNode[] = [];
  entries.forEach((entry, index) => {
    const canMoveUp = movable && index > 0;
    const canMoveDown = movable && index < entries.length - 1;
    if (entry.kind === "project") {
      const project = projects.get(entry.projectKey);
      if (!project) return;
      rows.push(
        <RailProjectRow
          key={railProjectEntry(entry.projectKey)}
          project={project}
          favorite={favoriteProjects.includes(entry.projectKey)}
          draggable={movable}
          folderId={null}
          menuFolderId={folderOf(entry.projectKey)?.folderId ?? null}
          lastRowKey={railProjectEntry(entry.projectKey)}
          selected={highlightKey === entry.projectKey}
          canMoveUp={canMoveUp}
          canMoveDown={canMoveDown}
          folders={folderChoices}
          drop={drop}
          actions={actions}
          renaming={renamingProjectKey === entry.projectKey}
        />,
      );
      return;
    }
    const lastProjectKey = entry.projectKeys.at(-1);
    const lastRowKey = entry.collapsed
      ? railFolderEntry(entry.folderId)
      : lastProjectKey === undefined
        ? `e:${entry.folderId}`
        : railProjectEntry(lastProjectKey);
    rows.push(
      <RailFolderRow
        key={railFolderEntry(entry.folderId)}
        folderId={entry.folderId}
        name={entry.name}
        collapsed={entry.collapsed}
        projectCount={entry.projectKeys.length}
        counts={folderCounts(entry.projectKeys, projects)}
        lastRowKey={lastRowKey}
        draggable={movable}
        renaming={renamingFolderId === entry.folderId}
        canMoveUp={canMoveUp}
        canMoveDown={canMoveDown}
        drop={drop}
        actions={actions}
      />,
    );
    if (entry.collapsed) return;
    if (entry.projectKeys.length === 0) {
      rows.push(
        <RailEmptyFolderRow key={`e:${entry.folderId}`} folderId={entry.folderId} drop={drop} />,
      );
      return;
    }
    entry.projectKeys.forEach((projectKey, position) => {
      const project = projects.get(projectKey);
      if (!project) return;
      rows.push(
        <RailProjectRow
          key={railProjectEntry(projectKey)}
          project={project}
          favorite={favoriteProjects.includes(projectKey)}
          draggable={movable}
          folderId={entry.folderId}
          lastRowKey={lastRowKey}
          selected={highlightKey === projectKey}
          canMoveUp={movable && position > 0}
          canMoveDown={movable && position < entry.projectKeys.length - 1}
          folders={folderChoices}
          drop={drop}
          actions={actions}
          renaming={renamingProjectKey === projectKey}
        />,
      );
    });
  });

  // One list, so a filtered A to Z runs by name throughout instead of folder by folder.
  const shownKeys = railProjectOrder(sorted(flattenRailEntries(ownEntries)));
  const favoriteKeys = shownKeys.filter((key) => favoriteProjects.includes(key));
  const isActive = (projectKey: string) =>
    hasActiveRailThreads(projects.get(projectKey)?.counts ?? EMPTY_RAIL_COUNTS);
  const isRecent = (projectKey: string) => model.recentProjectKeys.has(projectKey);
  const filtering = favoritesOnly || activeOnly || recentOnly;
  // Filtered projects keep the rail's order, without folders; moving and dragging stay in the
  // full list. The open project stays in the active list, so it never leaves the moment its
  // agent finishes.
  const filteredRows = (favoritesOnly ? favoriteKeys : shownKeys)
    .filter((key) => !activeOnly || isActive(key) || key === highlightKey)
    .filter((key) => !recentOnly || isRecent(key))
    .flatMap((projectKey) => {
      const project = projects.get(projectKey);
      if (!project) return [];
      return [
        <RailProjectRow
          key={railProjectEntry(projectKey)}
          project={project}
          favorite={favoriteProjects.includes(projectKey)}
          draggable={false}
          folderId={null}
          menuFolderId={folderOf(projectKey)?.folderId ?? null}
          lastRowKey={railProjectEntry(projectKey)}
          selected={highlightKey === projectKey}
          canMoveUp={false}
          canMoveDown={false}
          folders={folderChoices}
          drop={null}
          actions={actions}
          renaming={renamingProjectKey === projectKey}
        />,
      ];
    });

  const allCounts = addRailCounts(
    folderCounts(awakeProjectKeys, projects),
    noProject?.counts ?? EMPTY_RAIL_COUNTS,
  );
  const allRunning =
    awakeProjectKeys.reduce((sum, key) => sum + (projects.get(key)?.running ?? 0), 0) +
    (noProject?.running ?? 0);

  const draggedLabel =
    drag === null
      ? null
      : drag.kind === "project"
        ? (projects.get(drag.projectKey)?.group.displayName ?? null)
        : (folderChoices.find((folder) => folder.folderId === drag.folderId)?.name ?? null);

  return (
    <SidebarFolderDrop>
      <SidebarChromeHeader isElectron={isElectron} />
      <SidebarContent
        className="min-h-full"
        fixedHeader={
          <>
            <SidebarGroup className="z-[1]">
              <SidebarThreadHeader
                hasProjects={projectKeys.length > 0}
                projectScope={
                  // The rail lists every project itself, so its header only adds one.
                  <SidebarHeaderIconButton
                    label={gt`Add project`}
                    onClick={() => openCommandPalette({ open: "add-project" })}
                  >
                    <FolderPlusIcon />
                  </SidebarHeaderIconButton>
                }
                onNewThread={newThreadFromHeader}
                newThreadDisabled={projectKeys.length === 0 && !showNoProject}
                newThreadShortcutLabel={newThreadShortcutLabel}
                newThreadInProjectShortcutLabel={undefined}
                showNewThreadInProjectHint={false}
                searchInputRef={search.inputRef}
                searchQuery={search.query}
                onSearchQueryChange={search.setQuery}
                onSearchKeyDown={search.onKeyDown}
                isSearching={search.isSearching}
                searchResultKeys={search.resultKeys}
                searchHighlight={search.highlight}
                onClearSearch={search.clear}
                // T3 Zip: the rail search has no recent-searches dropdown yet.
                onSearchFocus={() => undefined}
                searchLabel={gt`Search projects and threads`}
              />
            </SidebarGroup>
            {/* No Project, the views and the Projects header stay put; the list scrolls below. */}
            {noProjectPosition === "top" && !search.isSearching ? noProjectRow : null}
            <div className={cn("px-(--sidebar-content-inset)", search.isSearching && "hidden")}>
              {columnShown ? (
                <div className={noProjectPosition === "top" && showNoProject ? "pt-px" : "pt-2"}>
                  <RailViewRow
                    view="all"
                    counts={allCounts}
                    running={allRunning}
                    selected={highlightKey === ALL_PROJECTS_SCOPE}
                    onOpen={() => column.choose(ALL_PROJECTS_SCOPE)}
                  />
                  {showAutomations ? (
                    <div className="pt-px">
                      <RailViewRow
                        view="automations"
                        counts={model.automations.counts}
                        running={model.automations.running}
                        selected={highlightKey === AUTOMATIONS_SCOPE}
                        onOpen={() => column.choose(AUTOMATIONS_SCOPE)}
                      />
                    </div>
                  ) : null}
                </div>
              ) : (
                <RailFilterBar
                  filters={RAIL_QUEUE_FILTERS}
                  filter={filter}
                  onChange={setFilter}
                  counts={{
                    waiting: queue.waiting.length,
                    working: queue.working.length,
                    done: queue.done.length,
                  }}
                />
              )}
              {/* A hairline sets the views above apart from the project list. */}
              <div
                aria-hidden
                className="mx-(--sidebar-row-content-inset) mt-2 h-px bg-(--rail-divider,var(--sidebar-border))"
              />
              {railFilter === "all" ? (
                <ProjectsHeader
                  onNewProject={() => openCommandPalette({ open: "add-project" })}
                  onNewFolder={() => newFolder()}
                  favoritesOnly={favoritesOnly}
                  favoriteCount={favoriteKeys.length}
                  activeOnly={activeOnly}
                  activeCount={shownKeys.filter(isActive).length}
                  onActiveOnlyChange={setActiveOnly}
                  recentOnly={recentOnly}
                  recentCount={shownKeys.filter(isRecent).length}
                  onRecentOnlyChange={setRecentOnly}
                  hasFolders={folderChoices.length > 0}
                  withoutFolders={withoutFolders}
                  onWithoutFoldersChange={setWithoutFolders}
                  onFavoritesOnlyChange={setFavoritesOnly}
                  sort={sort}
                  onSortChange={setSort}
                  onShowThreadList={
                    !threadColumnOpen && threadColumnFits(viewportWidth, false, interfaceFontSize)
                      ? () => setThreadColumnOpen(true)
                      : null
                  }
                />
              ) : null}
            </div>
          </>
        }
      >
        {search.isSearching ? (
          <SidebarGroup className="flex-1" role="presentation">
            {search.resultsList}
          </SidebarGroup>
        ) : null}
        {railFilter !== "all" ? (
          <div
            className={cn(
              "px-(--sidebar-content-inset) pb-(--sidebar-content-inset)",
              search.isSearching && "hidden",
            )}
          >
            <RailQueueList
              kind={railFilter}
              items={queue[railFilter]}
              nowMs={queue.nowMs}
              activeKey={routeThreadKey}
              onOpen={openQueueItem}
              onClear={clearQueueItems}
              onSettle={settleQueueItem}
            />
          </div>
        ) : null}
        <div
          className={cn(
            "px-(--sidebar-content-inset) pb-(--sidebar-content-inset)",
            (search.isSearching || railFilter !== "all") && "hidden",
          )}
        >
          <DndContext
            sensors={sensors}
            collisionDetection={pointerWithin}
            onDragStart={(event) => {
              setDrag((event.active.data.current as RailDragItem | undefined) ?? null);
            }}
            onDragMove={trackDrop}
            onDragOver={trackDrop}
            onDragEnd={() => {
              if (drag !== null && drop !== null) {
                change((current) => applyRailDrop(current, drag, drop));
              }
              resetDrag();
              suppressClickRef.current = true;
              requestAnimationFrame(() => {
                suppressClickRef.current = false;
              });
            }}
            onDragCancel={resetDrag}
          >
            {filtering ? (
              filteredRows.length === 0 ? (
                <p className="px-2 py-3 text-xs text-sidebar-muted-foreground">
                  {favoritesOnly && favoriteKeys.length === 0 ? (
                    <T>No favorites yet. Right-click a project and choose Add to Favorites.</T>
                  ) : !recentOnly ? (
                    <T>Nothing is working or waiting for you.</T>
                  ) : favoritesOnly || activeOnly ? (
                    <T>No projects match these filters.</T>
                  ) : (
                    <T>You haven't sent a message in the past 24 hours.</T>
                  )}
                </p>
              ) : (
                <ul
                  aria-label={favoritesOnly ? gt`Favorite Projects` : gt`Projects`}
                  className="flex flex-col gap-px pt-1"
                >
                  {filteredRows}
                </ul>
              )
            ) : rows.length === 0 ? (
              <p className="px-2 py-3 text-xs text-sidebar-muted-foreground">
                <T>No projects yet. Add one with the + above.</T>
              </p>
            ) : (
              <ul aria-label={gt`Projects`} className="flex flex-col gap-px">
                {rows}
              </ul>
            )}
            <DragOverlay dropAnimation={null}>
              {draggedLabel === null ? null : (
                <div className="w-fit max-w-56 truncate rounded-md bg-sidebar-row-active px-2.5 py-1.5 text-sm font-medium text-sidebar-foreground shadow-lg ring-1 ring-sidebar-border">
                  {draggedLabel}
                </div>
              )}
            </DragOverlay>
          </DndContext>
        </div>
        {/* At the bottom it is the list's last row and scrolls with it, never pinned over it. */}
        {noProjectPosition === "bottom" && !search.isSearching && railFilter === "all"
          ? noProjectRow
          : null}
      </SidebarContent>
      <div className="shrink-0 px-(--sidebar-content-inset) py-1">
        <RailShelves
          model={model}
          onSettledOpenChange={setSettledOpen}
          onOpenThread={(threadRef) => void navigateToThread(threadRef)}
          hidden={hiddenList}
          onShowProject={showProject}
          snoozedProjects={snoozedList}
          onWakeProject={(projectKey) => useProjectRailStore.getState().wakeProjects([projectKey])}
          onOpenProject={(project) => actions.openProject(project.group.projectKey)}
        />
      </div>
      <SidebarChromeFooter isElectron={isElectron} />
    </SidebarFolderDrop>
  );
}
