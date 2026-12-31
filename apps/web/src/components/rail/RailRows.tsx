import { useDraggable, useDroppable } from "@dnd-kit/core";
import {
  AlarmClockIcon,
  ArrowDownIcon,
  ArrowUpIcon,
  CalendarClockIcon,
  ChevronDownIcon,
  EyeOffIcon,
  FolderIcon,
  FolderMinusIcon,
  FolderPlusIcon,
  LayoutGridIcon,
  MonitorIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PowerOffIcon,
  SquarePenIcon,
  SquareTerminalIcon,
  StarIcon,
  StarOffIcon,
  Trash2Icon,
  UserRoundCogIcon,
} from "lucide-react";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { isPickableProjectMember } from "@t3tools/client-runtime/state/project-grouping";
import { T, useGT, useMessages, plural, part } from "gt-react";
import { useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";

import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";
import { requestCustomSnooze } from "../customSnoozeDialogStore";
import { ProjectFavicon } from "../ProjectFavicon";
import { pickSnoozePreset, resolveSnoozePresets } from "../Sidebar.snooze";
import { useClientSettings } from "../../hooks/useSettings";
import { useEnvironmentsWithScope } from "../../state/session";
import { TopStatusIcon } from "../sidebar/SidebarThreadRow";
import { WORKING_ICON_MOTION } from "../tabs/threadTabs.logic";
import { Button } from "../ui/button";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuItemDetail,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../ui/menu";
import {
  railDropRowKey,
  type NoProjectPosition,
  type RailDragItem,
  type RailDrop,
  type RailDropRow,
} from "./railLayout.logic";
import {
  railNeedsLabel,
  summarizeRailCounts,
  summarizeRailFolder,
  type RailCounts,
  type RailTopStatus,
} from "./railStatus.logic";
import { useProjectRailStore } from "./railStore";
import { useProjectManager } from "./useProjectManager";
import type { RailProject } from "./useRailModel";

const NO_FOLDER = "__none__";
const AUTOMATIC_MACHINE = "__automatic__";

/** What the rows ask the rail to do. Moves and folder changes write the stored rail order. */
export interface RailRowActions {
  readonly openProject: (projectKey: string) => void;
  readonly newThread: (projectKey: string) => void;
  readonly stepProject: (projectKey: string, direction: "up" | "down") => void;
  readonly setProjectFolder: (projectKey: string, folderId: string | null) => void;
  readonly newFolder: (projectKey?: string) => void;
  readonly toggleFolder: (folderId: string) => void;
  readonly stepFolder: (folderId: string, direction: "up" | "down") => void;
  readonly startRename: (folderId: string) => void;
  readonly finishRename: (folderId: string, name: string | null) => void;
  readonly startProjectRename: (projectKey: string) => void;
  readonly finishProjectRename: (projectKey: string, name: string | null) => void;
  readonly removeFolder: (folderId: string) => void;
  readonly hideProject: (projectKey: string) => void;
  /** Asks, then deletes the project and its threads. Files on disk stay. */
  readonly removeProject: (projectKey: string) => void;
  /** Takes the project off the rail until `until`; see the rail store. */
  readonly snoozeProject: (projectKey: string, until: string) => void;
  readonly setFavorite: (projectKey: string, favorite: boolean) => void;
  /** The machine the project's new threads start on; null goes back to the default. */
  readonly setNewThreadEnvironment: (
    projectKey: string,
    environmentId: EnvironmentId | null,
  ) => void;
  /** False while a menu choice moved focus into a folder name, so closing it leaves focus there. */
  readonly restoreMenuFocus: () => boolean;
  /** True right after a drag, so the click that ends it does not open the project. */
  readonly suppressClick: () => boolean;
}

export interface RailFolderChoice {
  readonly folderId: string;
  readonly name: string;
}

function RailNeedsBadge(props: { count: number; className?: string }) {
  if (props.count <= 0) return null;
  return (
    <span
      className={cn(
        "inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-warning/16 px-1 text-3xs font-semibold tabular-nums text-warning-foreground ring-1 ring-inset ring-warning/40 dark:bg-warning/24",
        props.className,
      )}
    >
      <span aria-hidden>{props.count}</span>
      <span className="sr-only">{railNeedsLabel(props.count)}</span>
    </span>
  );
}

/** The ">_" chip No Project shows in place of a project icon. */
export function NoProjectChip(props: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-md bg-muted font-mono text-2xs font-semibold text-muted-foreground",
        props.className,
      )}
    >
      {/* oxlint-disable-next-line t3code/no-untranslated-copy -- the ">_" terminal glyph, not copy */}
      &gt;_
    </span>
  );
}

/**
 * A row's surface, as the classic sidebar draws its rows: the active row filled and the rest
 * filled only on hover. Rows are one line, 32px tall, and grow only when a name or its counts need a second.
 */
function railRowClassName(active: boolean) {
  return cn(
    "flex min-h-8 w-full py-1 cursor-pointer items-center gap-2.5 rounded-md pr-(--sidebar-row-content-inset) text-left outline-none select-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
    active
      ? "bg-sidebar-row-active text-sidebar-foreground light:ring-1 light:ring-inset light:ring-sidebar-border/70"
      : "bg-transparent text-sidebar-foreground hover:bg-sidebar-row-hover",
  );
}

/**
 * The row's right edge: what is going on in it, then how long ago a thread changed. The counts
 * stay put at all times; only the time gives its place to the ⋯ button.
 */
function RailTrailing(props: { menuOpen: boolean; project: RailProject | null }) {
  const { project } = props;
  if (project === null) return null;
  return (
    <span className="flex shrink-0 items-center gap-2">
      <RailStats counts={project.counts} topStatus={project.topStatus} running={project.running} />
      {project.age ? (
        <span
          aria-hidden
          className={cn(
            "min-w-5 text-right text-2xs leading-4 tabular-nums text-sidebar-muted-foreground group-hover/rail-item:invisible group-has-[[data-row-menu]:focus-within]/rail-item:invisible pointer-coarse:invisible",
            props.menuOpen && "invisible",
          )}
        >
          {project.age}
        </span>
      ) : null}
    </span>
  );
}

function RailStat(props: {
  icon: RailTopStatus["icon"];
  count: number;
  className: string;
  label: string;
}) {
  if (props.count <= 0) return null;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-0.5 text-xs font-medium tabular-nums transition-opacity duration-150 ease-out starting:opacity-0 motion-reduce:transition-none",
        props.className,
      )}
    >
      <TopStatusIcon
        icon={props.icon}
        className={cn("size-3", props.icon === "working" && WORKING_ICON_MOTION)}
      />
      <span aria-hidden>{props.count}</span>
      <span className="sr-only">{props.label}</span>
    </span>
  );
}

/**
 * What a project's open threads are doing, in the classic icons and colors: what needs you
 * (with the icon of its most urgent kind), then failed, working, what runs in the background
 * (with the terminal icon its thread rows use) and done. Only counts above zero show, so a
 * quiet project shows nothing.
 */
function RailStats(props: {
  counts: RailCounts;
  topStatus: RailTopStatus | null;
  running: number;
}) {
  const { counts, topStatus } = props;
  const gt = useGT();
  const needsIcon =
    topStatus !== null &&
    counts.needs > 0 &&
    topStatus.icon !== "done" &&
    topStatus.icon !== "working"
      ? topStatus
      : null;
  return (
    <span className="flex items-center gap-2">
      {counts.needs > 0 ? (
        <span
          className={cn(
            "inline-flex items-center gap-1",
            needsIcon?.className ?? "text-warning-foreground",
          )}
        >
          <TopStatusIcon icon={needsIcon?.icon ?? "input"} className="size-3" />
          <RailNeedsBadge count={counts.needs} />
        </span>
      ) : null}
      <RailStat
        icon="failed"
        count={counts.failed}
        className="text-error-foreground"
        label={gt`${{ count: counts.failed }} failed`}
      />
      <RailStat
        icon="working"
        count={counts.working}
        className="text-info-foreground"
        label={gt`${{ count: counts.working }} working`}
      />
      {props.running > 0 ? (
        <span className="inline-flex items-center gap-0.5 text-xs font-medium tabular-nums text-info-foreground transition-opacity duration-150 ease-out starting:opacity-0 motion-reduce:transition-none">
          <SquareTerminalIcon aria-hidden className="size-3" />
          <span aria-hidden>{props.running}</span>
          <span className="sr-only">
            {gt`${plural({ count: props.running }, { one: part`${{ count: props.running }} running in background`, other: part`${{ count: props.running }} running in background` })}`}
          </span>
        </span>
      ) : null}
      <RailStat
        icon="done"
        count={counts.done}
        className="text-success-foreground"
        label={gt`${{ count: counts.done }} done`}
      />
    </span>
  );
}

/**
 * A project row's name, with the star of a favorite. The open-thread summary is read out but not
 * drawn: the counts at the row's right edge show what is going on.
 */
function RailRowText(props: {
  name: string;
  detail: string;
  favorite?: boolean;
  /** Why the rail does not list the project: beside the name, or below a name it would squeeze. */
  note?: string | null;
  /** No Project and All Projects: views above the project list, named in a heavier weight. */
  emphasized?: boolean;
  /** The row's counts. They drop to a second line before they would squeeze the name. */
  children?: ReactNode;
}) {
  const gt = useGT();
  return (
    <span className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-x-2">
      <span className="flex min-w-0 flex-auto items-center gap-1">
        <span
          className={cn("min-w-0 text-sm leading-5 break-words", props.emphasized && "font-medium")}
        >
          {props.name}
        </span>
        {props.favorite ? (
          <StarIcon
            role="img"
            aria-label={gt`Favorite`}
            className="size-3 shrink-0 fill-current text-sidebar-muted-foreground"
          />
        ) : null}
        <span className="sr-only">, {props.detail}</span>
      </span>
      {props.note ? (
        <span className="shrink-0 text-2xs leading-4 text-sidebar-muted-foreground/70">
          {props.note}
        </span>
      ) : null}
      {props.children}
    </span>
  );
}

const FOLDER_DOT_CLASS_NAME = {
  needs: "bg-warning",
  failed: "bg-error",
  done: "bg-success",
  working: "bg-info",
} as const;

/** The classic folder dot for a folded folder: needs you, failed, done, then working. */
function folderDot(counts: RailCounts): keyof typeof FOLDER_DOT_CLASS_NAME | null {
  if (counts.needs > 0) return "needs";
  if (counts.failed > 0) return "failed";
  if (counts.done > 0) return "done";
  if (counts.working > 0) return "working";
  return null;
}

function useRowMenu() {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<{ x: number; y: number } | null>(null);
  return {
    open,
    position,
    onOpenChange: (next: boolean) => {
      setOpen(next);
      if (!next) setPosition(null);
    },
    openAt: (event: ReactMouseEvent) => {
      event.preventDefault();
      setPosition({ x: event.clientX, y: event.clientY });
      setOpen(true);
    },
  };
}

/** The ⋯ button and the right-click menu share one menu, anchored to the pointer for a right-click. */
function RowMenu(props: {
  menu: ReturnType<typeof useRowMenu>;
  label: string;
  restoreFocus: () => boolean;
  children: ReactNode;
}) {
  const { menu } = props;
  const anchor = menu.position
    ? { getBoundingClientRect: () => new DOMRect(menu.position!.x, menu.position!.y, 0, 0) }
    : undefined;
  return (
    <Menu open={menu.open} onOpenChange={menu.onOpenChange}>
      <MenuTrigger
        render={<Button variant="ghost-muted" size="icon-micro" aria-label={props.label} />}
      >
        <MoreHorizontalIcon aria-hidden />
      </MenuTrigger>
      <MenuPopup
        anchor={anchor}
        align={menu.position ? "start" : "end"}
        side="bottom"
        sideOffset={menu.position ? 0 : 4}
        finalFocus={() => props.restoreFocus()}
      >
        {props.children}
      </MenuPopup>
    </Menu>
  );
}

/** Holds a row's ⋯ button, shown on hover, on focus, and while its menu is open. */
function RowMenuSlot(props: { open: boolean; children: ReactNode; className?: string }) {
  return (
    <span
      data-row-menu
      className={cn(
        "absolute inset-y-0 right-1.5 flex items-end pb-1.5 opacity-0 group-hover/rail-item:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100",
        props.open && "opacity-100",
        props.className,
      )}
    >
      {props.children}
    </span>
  );
}

function DropLine(props: { edge: "top" | "bottom" }) {
  return (
    <span
      aria-hidden
      className={cn(
        "pointer-events-none absolute inset-x-1 z-10 h-0.5 rounded-full bg-primary",
        props.edge === "top" ? "-top-px" : "-bottom-px",
      )}
    />
  );
}

/** One rail row as drag and drop sees it: a drop target, and a drag source unless `drag` is null. */
function useRailDnd(row: RailDropRow, drag: RailDragItem | null, drop: RailDrop | null) {
  const rowKey = railDropRowKey(row);
  const droppable = useDroppable({ id: rowKey, data: row });
  const draggable = useDraggable({
    id: rowKey,
    disabled: drag === null,
    ...(drag === null ? {} : { data: drag }),
  });
  return {
    setNodeRef: (node: HTMLElement | null) => {
      droppable.setNodeRef(node);
      draggable.setNodeRef(node);
    },
    listeners: drag === null ? undefined : draggable.listeners,
    isDragging: draggable.isDragging,
    line: drop?.kind === "line" && drop.rowKey === rowKey ? drop.edge : null,
  };
}

export function RailProjectRow(props: {
  project: RailProject;
  favorite: boolean;
  /** False in a filtered list, A to Z and without folders: the order shown is not the rail's own. */
  draggable?: boolean;
  folderId: string | null;
  /** The folder its menu shows selected, when the row is listed outside it (a filtered list, no folders). */
  menuFolderId?: string | null;
  lastRowKey: string;
  selected: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  folders: readonly RailFolderChoice[];
  drop: RailDrop | null;
  actions: RailRowActions;
  renaming?: boolean;
}) {
  const { project, folderId, actions } = props;
  const gt = useGT();
  const { group } = project;
  const projectKey = group.projectKey;
  const menu = useRowMenu();
  const manager = useProjectManager(group);
  const operable = useEnvironmentsWithScope(group.memberProjects, AuthOrchestrationOperateScope);
  const canRemove =
    !group.isScratch && group.memberProjects.every((member) => operable.has(member.environmentId));
  const { setNodeRef, listeners, isDragging, line } = useRailDnd(
    { kind: "project", projectKey, folderId, lastRowKey: props.lastRowKey },
    props.draggable === false || props.renaming ? null : { kind: "project", projectKey },
    props.drop,
  );
  return (
    <li
      ref={setNodeRef}
      className={cn("group/rail-item relative list-none", isDragging && "opacity-40")}
    >
      {line ? <DropLine edge={line} /> : null}
      {props.renaming ? (
        <div
          className={cn(
            "flex h-8 items-center gap-2.5 pr-(--sidebar-row-content-inset)",
            folderId === null ? "pl-(--sidebar-row-content-inset)" : "pl-6",
          )}
        >
          <ProjectFavicon project={group} className="size-4 shrink-0" />
          <RailNameInput
            name={group.displayName}
            label={gt`Project name`}
            onDone={(name) => actions.finishProjectRename(projectKey, name)}
          />
        </div>
      ) : (
        <button
          type="button"
          {...listeners}
          aria-current={props.selected ? "true" : undefined}
          onClick={() => {
            if (!actions.suppressClick()) actions.openProject(projectKey);
          }}
          onContextMenu={menu.openAt}
          className={cn(
            railRowClassName(props.selected),
            folderId === null ? "pl-(--sidebar-row-content-inset)" : "pl-6",
          )}
        >
          <ProjectFavicon project={group} className="size-4 shrink-0" />
          <RailRowText name={group.displayName} detail={project.detail} favorite={props.favorite}>
            <RailTrailing menuOpen={menu.open} project={project} />
          </RailRowText>
        </button>
      )}
      {props.renaming ? null : (
        <RowMenuSlot open={menu.open}>
          <RowMenu
            menu={menu}
            label={gt`Actions for ${{ name: group.displayName }}`}
            restoreFocus={actions.restoreMenuFocus}
          >
            <MenuItem onClick={() => actions.newThread(projectKey)}>
              <SquarePenIcon />
              <T>New Thread</T>
            </MenuItem>
            <MenuItem onClick={() => actions.startProjectRename(projectKey)}>
              <PencilIcon />
              <T>Rename</T>
            </MenuItem>
            <MenuItem onClick={() => actions.setFavorite(projectKey, !props.favorite)}>
              {props.favorite ? <StarOffIcon /> : <StarIcon />}
              {props.favorite ? gt`Remove from Favorites` : gt`Add to Favorites`}
            </MenuItem>
            <NewThreadMachineMenu
              group={group}
              onChange={(environmentId) =>
                actions.setNewThreadEnvironment(projectKey, environmentId)
              }
            />
            {manager.supported ? (
              <>
                <MenuSeparator />
                {manager.enabled ? (
                  <>
                    <MenuItem onClick={manager.open}>
                      <UserRoundCogIcon />
                      <T>Open Manager</T>
                    </MenuItem>
                    <MenuItem onClick={() => manager.setEnabled(false)}>
                      <PowerOffIcon />
                      <T>Turn Off Manager</T>
                    </MenuItem>
                  </>
                ) : (
                  <MenuItem onClick={() => manager.setEnabled(true)}>
                    <UserRoundCogIcon />
                    <T>Turn On Manager</T>
                  </MenuItem>
                )}
              </>
            ) : null}
            <MenuSeparator />
            <MenuItem
              disabled={!props.canMoveUp}
              onClick={() => actions.stepProject(projectKey, "up")}
            >
              <ArrowUpIcon />
              <T>Move Up</T>
            </MenuItem>
            <MenuItem
              disabled={!props.canMoveDown}
              onClick={() => actions.stepProject(projectKey, "down")}
            >
              <ArrowDownIcon />
              <T>Move Down</T>
            </MenuItem>
            <MenuSeparator />
            <MenuGroup>
              <MenuGroupLabel>
                <T context="menu group: the folder a project is in">Folder</T>
              </MenuGroupLabel>
              <MenuRadioGroup
                value={
                  (props.menuFolderId === undefined ? folderId : props.menuFolderId) ?? NO_FOLDER
                }
                onValueChange={(value: string) =>
                  actions.setProjectFolder(projectKey, value === NO_FOLDER ? null : value)
                }
              >
                {props.folders.map((folder) => (
                  <MenuRadioItem key={folder.folderId} value={folder.folderId} closeOnClick>
                    <span className="flex items-center justify-between gap-3">
                      <span className="truncate">{folder.name}</span>
                      <MenuRadioItemIndicator />
                    </span>
                  </MenuRadioItem>
                ))}
                <MenuRadioItem value={NO_FOLDER} closeOnClick>
                  <span className="flex items-center justify-between gap-3">
                    <T>No Folder</T>
                    <MenuRadioItemIndicator />
                  </span>
                </MenuRadioItem>
              </MenuRadioGroup>
            </MenuGroup>
            <MenuItem onClick={() => actions.newFolder(projectKey)}>
              <FolderPlusIcon />
              <T>New Folder…</T>
            </MenuItem>
            <MenuSeparator />
            <MenuSub>
              <MenuSubTrigger>
                <AlarmClockIcon />
                <T>Snooze Project</T>
              </MenuSubTrigger>
              <MenuSubPopup>
                <SnoozeProjectChoices
                  environmentId={group.environmentId}
                  onSnooze={(until) => actions.snoozeProject(projectKey, until)}
                />
              </MenuSubPopup>
            </MenuSub>
            <MenuItem onClick={() => actions.hideProject(projectKey)}>
              <EyeOffIcon />
              <T>Hide Project</T>
            </MenuItem>
            {canRemove ? (
              <MenuItem variant="destructive" onClick={() => actions.removeProject(projectKey)}>
                <Trash2Icon />
                <T>Remove Project…</T>
              </MenuItem>
            ) : null}
          </RowMenu>
        </RowMenuSlot>
      )}
    </li>
  );
}

/** Which machine the project's new threads start on. Shown when it is open on more than one. */
function NewThreadMachineMenu(props: {
  group: RailProject["group"];
  onChange: (environmentId: EnvironmentId | null) => void;
}) {
  const { group } = props;
  const chosen = useProjectRailStore((store) => store.newThreadEnvironments[group.projectKey]);
  const machines = new Map(
    group.memberProjects
      .filter(isPickableProjectMember)
      .map((member) => [member.environmentId, member.environmentLabel ?? member.environmentId]),
  );
  if (group.isScratch || machines.size < 2) return null;
  const value = chosen !== undefined && machines.has(chosen) ? chosen : null;
  return (
    <MenuSub>
      <MenuSubTrigger>
        <MonitorIcon />
        <T>New Threads Run On</T>
      </MenuSubTrigger>
      <MenuSubPopup>
        <MenuRadioGroup
          value={value ?? AUTOMATIC_MACHINE}
          onValueChange={(next: string) =>
            props.onChange([...machines.keys()].find((id) => id === next) ?? null)
          }
        >
          <MenuRadioItem value={AUTOMATIC_MACHINE} closeOnClick>
            <span className="flex items-center justify-between gap-3">
              <T context="new threads start on the default machine">Automatic</T>
              <MenuRadioItemIndicator />
            </span>
          </MenuRadioItem>
          {[...machines].map(([environmentId, label]) => (
            <MenuRadioItem key={environmentId} value={environmentId} closeOnClick>
              <span className="flex items-center justify-between gap-3">
                <span className="truncate" dir={textDirection(label)}>
                  {label}
                </span>
                <MenuRadioItemIndicator />
              </span>
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuSubPopup>
    </MenuSub>
  );
}

/**
 * The times a project can snooze until: the thread snooze choices, with "Until I wake it" first.
 * Rendered only while the submenu is open, so each opening reads a fresh time.
 */
function SnoozeProjectChoices(props: {
  environmentId: EnvironmentId;
  onSnooze: (until: string) => void;
}) {
  const messages = useMessages();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  // oxlint-disable-next-line react/purity -- Mounted only while the submenu is open; each opening reads the time anew.
  const presets = resolveSnoozePresets(new Date(), timestampFormat, props.environmentId, messages);
  return (
    <>
      {presets.map((preset) => (
        <MenuItem
          key={preset.id}
          onClick={() => {
            const picked = pickSnoozePreset(
              presets,
              preset.id,
              timestampFormat,
              props.environmentId,
            );
            if (picked) props.onSnooze(picked.snoozedUntil);
          }}
        >
          {preset.label}
          <MenuItemDetail>{preset.whenLabel}</MenuItemDetail>
        </MenuItem>
      ))}
      <MenuSeparator />
      <MenuItem
        onClick={async () => {
          const choice = await requestCustomSnooze("project");
          if (choice) props.onSnooze(choice.snoozedUntil);
        }}
      >
        <T>Custom…</T>
      </MenuItem>
    </>
  );
}

function RailNameInput(props: {
  name: string;
  label: string;
  onDone: (name: string | null) => void;
}) {
  // Created once: a new ref callback each render would select the text again while typing.
  const [focusOnMount] = useState(() => (node: HTMLInputElement | null) => {
    node?.focus();
    node?.select();
  });
  const [done, setDone] = useState(false);
  const finish = (name: string | null) => {
    if (done) return;
    setDone(true);
    props.onDone(name);
  };
  return (
    <input
      ref={focusOnMount}
      defaultValue={props.name}
      aria-label={props.label}
      onBlur={(event) => finish(event.currentTarget.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          finish(event.currentTarget.value);
        } else if (event.key === "Escape") {
          event.preventDefault();
          finish(null);
        }
      }}
      className="h-7 min-w-0 flex-1 rounded-md border border-ring bg-background px-1.5 text-sm font-semibold text-foreground outline-none"
    />
  );
}

export function RailFolderRow(props: {
  folderId: string;
  name: string;
  collapsed: boolean;
  projectCount: number;
  counts: RailCounts;
  lastRowKey: string;
  /** False in A to Z, where the order shown is not the rail's own. */
  draggable: boolean;
  renaming: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  drop: RailDrop | null;
  actions: RailRowActions;
}) {
  const { folderId, actions } = props;
  const gt = useGT();
  const menu = useRowMenu();
  const { setNodeRef, listeners, isDragging, line } = useRailDnd(
    { kind: "folder", folderId, lastRowKey: props.lastRowKey },
    props.renaming || !props.draggable ? null : { kind: "folder", folderId },
    props.drop,
  );
  const dropInto = props.drop?.kind === "into" && props.drop.folderId === folderId;
  const folded = props.collapsed;
  const dot = folderDot(props.counts);
  return (
    <li
      ref={setNodeRef}
      className={cn(
        "group/rail-item relative mt-2 list-none first:mt-0",
        isDragging && "opacity-40",
      )}
    >
      {line ? <DropLine edge={line} /> : null}
      {props.renaming ? (
        <div className="flex h-8 items-center gap-2.5 px-(--sidebar-row-content-inset)">
          <FolderIcon aria-hidden className="size-4 shrink-0 text-(--sidebar-icon-color)" />
          <RailNameInput
            name={props.name}
            label={gt`Folder name`}
            onDone={(name) => actions.finishRename(folderId, name)}
          />
        </div>
      ) : (
        <button
          type="button"
          {...listeners}
          aria-expanded={!folded}
          onClick={() => {
            if (!actions.suppressClick()) actions.toggleFolder(folderId);
          }}
          onContextMenu={menu.openAt}
          className={cn(
            "flex h-8 w-full cursor-pointer items-center gap-2.5 rounded-(--control-radius) px-(--sidebar-row-content-inset) text-left outline-none select-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
            dropInto && "bg-primary/10 ring-1 ring-inset ring-primary",
          )}
        >
          <FolderIcon aria-hidden className="size-4 shrink-0 text-(--sidebar-icon-color)" />
          <span className="min-w-0 flex-1 truncate text-sm font-semibold text-sidebar-foreground">
            {props.name}
          </span>
          {folded && dot ? (
            <span className={cn("size-1.5 shrink-0 rounded-full", FOLDER_DOT_CLASS_NAME[dot])}>
              <span className="sr-only">
                , {summarizeRailFolder(props.projectCount, props.counts)}
              </span>
            </span>
          ) : null}
          {folded && props.projectCount > 0 ? (
            <span
              className={cn(
                "shrink-0 text-xs tabular-nums text-sidebar-muted-foreground group-hover/rail-item:invisible group-focus-within/rail-item:invisible pointer-coarse:invisible",
                menu.open && "invisible",
              )}
            >
              {props.projectCount}
            </span>
          ) : null}
          <ChevronDownIcon
            aria-hidden
            className={cn(
              "size-3 shrink-0 text-sidebar-muted-foreground transition-transform motion-reduce:transition-none",
              folded && "-rotate-90",
            )}
          />
        </button>
      )}
      {props.renaming ? null : (
        <RowMenuSlot open={menu.open} className="right-6">
          <RowMenu
            menu={menu}
            label={gt`Actions for ${{ name: props.name }}`}
            restoreFocus={actions.restoreMenuFocus}
          >
            <MenuItem onClick={() => actions.startRename(folderId)}>
              <PencilIcon />
              <T>Rename</T>
            </MenuItem>
            <MenuSeparator />
            <MenuItem
              disabled={!props.canMoveUp}
              onClick={() => actions.stepFolder(folderId, "up")}
            >
              <ArrowUpIcon />
              <T>Move Up</T>
            </MenuItem>
            <MenuItem
              disabled={!props.canMoveDown}
              onClick={() => actions.stepFolder(folderId, "down")}
            >
              <ArrowDownIcon />
              <T>Move Down</T>
            </MenuItem>
            <MenuSeparator />
            <MenuItem onClick={() => actions.removeFolder(folderId)}>
              <FolderMinusIcon />
              <span className="flex flex-col">
                <T>Remove Folder</T>
                <span className="text-xs text-muted-foreground">
                  <T>Its projects stay in the list.</T>
                </span>
              </span>
            </MenuItem>
          </RowMenu>
        </RowMenuSlot>
      )}
    </li>
  );
}

export function RailEmptyFolderRow(props: { folderId: string; drop: RailDrop | null }) {
  const { setNodeRef, line } = useRailDnd(
    { kind: "empty", folderId: props.folderId },
    null,
    props.drop,
  );
  const dropInto = props.drop?.kind === "into" && props.drop.folderId === props.folderId;
  return (
    <li ref={setNodeRef} className="relative list-none">
      {line ? <DropLine edge={line} /> : null}
      <p
        className={cn(
          "my-0.5 ml-6 rounded-md border border-dashed border-sidebar-border px-3 py-1.5 text-xs text-sidebar-muted-foreground",
          dropInto && "border-primary bg-primary/10",
        )}
      >
        <T>No projects yet. Drag one here.</T>
      </p>
    </li>
  );
}

export function RailNoProjectRow(props: {
  project: RailProject | null;
  selected: boolean;
  position: NoProjectPosition;
  onOpen: () => void;
  onNewThread: () => void;
  onPositionChange: (position: NoProjectPosition) => void;
}) {
  const gt = useGT();
  const menu = useRowMenu();
  return (
    <div className="group/rail-item relative">
      <button
        type="button"
        aria-current={props.selected ? "true" : undefined}
        onClick={props.onOpen}
        onContextMenu={menu.openAt}
        className={cn(railRowClassName(props.selected), "pl-(--sidebar-row-content-inset)")}
      >
        <NoProjectChip className="size-4 rounded-sm text-3xs" />
        <RailRowText
          name={gt`No Project`}
          detail={props.project?.detail ?? gt`No open threads`}
          emphasized
        >
          <RailTrailing menuOpen={menu.open} project={props.project ?? null} />
        </RailRowText>
      </button>
      <RowMenuSlot open={menu.open}>
        <RowMenu menu={menu} label={gt`Actions for No Project`} restoreFocus={() => true}>
          <MenuItem onClick={props.onNewThread}>
            <SquarePenIcon />
            <T>New Thread</T>
          </MenuItem>
          <MenuSeparator />
          <MenuGroup>
            <MenuGroupLabel>
              <T>Always Show No Project</T>
            </MenuGroupLabel>
            <MenuRadioGroup
              value={props.position}
              onValueChange={(value: NoProjectPosition) => props.onPositionChange(value)}
            >
              <MenuRadioItem value="top" closeOnClick>
                <span className="flex items-center justify-between gap-3">
                  <T>At the Top</T>
                  <MenuRadioItemIndicator />
                </span>
              </MenuRadioItem>
              <MenuRadioItem value="bottom" closeOnClick>
                <span className="flex items-center justify-between gap-3">
                  <T>At the Bottom</T>
                  <MenuRadioItemIndicator />
                </span>
              </MenuRadioItem>
            </MenuRadioGroup>
          </MenuGroup>
        </RowMenu>
      </RowMenuSlot>
    </div>
  );
}

const RAIL_VIEW_ICON = { all: LayoutGridIcon, automations: CalendarClockIcon } as const;

/**
 * A view above the project list while the thread column shows: All Projects, or Automations for
 * the threads with an automation turned on. Its threads list in the column.
 */
export function RailViewRow(props: {
  view: keyof typeof RAIL_VIEW_ICON;
  counts: RailCounts;
  running: number;
  selected: boolean;
  onOpen: () => void;
}) {
  const gt = useGT();
  const Icon = RAIL_VIEW_ICON[props.view];
  return (
    <button
      type="button"
      aria-current={props.selected ? "true" : undefined}
      onClick={props.onOpen}
      className={cn(railRowClassName(props.selected), "pl-(--sidebar-row-content-inset)")}
    >
      <span
        aria-hidden
        className="inline-flex size-4 shrink-0 items-center justify-center rounded-sm bg-muted text-muted-foreground"
      >
        <Icon className="size-2.5" />
      </span>
      <RailRowText
        name={props.view === "all" ? gt`All Projects` : gt`Automations`}
        detail={summarizeRailCounts(props.counts)}
        emphasized
      >
        <RailStats counts={props.counts} topStatus={null} running={props.running} />
      </RailRowText>
    </button>
  );
}

// Highlighting a result by key or late rows keeps it in view, as the thread results do.
const scrollHighlightedResultIntoView = (node: HTMLLIElement | null) => {
  node?.scrollIntoView({ block: "nearest" });
};

/**
 * A project in the rail's search results: the rail row's icon, name, star and counts. A hidden
 * or snoozed project says so, so it is clear why the rail does not list it.
 */
export function RailSearchProjectRow(props: {
  project: RailProject;
  favorite: boolean;
  /** "Hidden" or "Snoozed until …"; null for a project in the rail. */
  awayLabel: string | null;
  resultId: string;
  highlighted: boolean;
  selected: boolean;
  onHighlight: () => void;
  onSelect: () => void;
}) {
  const { project } = props;
  return (
    <li
      ref={props.highlighted ? scrollHighlightedResultIntoView : undefined}
      role="presentation"
      className="list-none"
    >
      <button
        id={props.resultId}
        type="button"
        role="option"
        tabIndex={-1}
        aria-selected={props.highlighted}
        aria-current={props.selected ? "true" : undefined}
        onMouseMove={props.onHighlight}
        // Focus stays in the search box, as for the thread results.
        onPointerDown={(event) => event.preventDefault()}
        onClick={props.onSelect}
        className={cn(
          railRowClassName(props.highlighted || props.selected),
          "pl-(--sidebar-row-content-inset)",
        )}
      >
        <ProjectFavicon project={project.group} className="size-4 shrink-0" />
        <RailRowText
          name={project.group.displayName}
          detail={props.awayLabel ?? project.detail}
          note={props.awayLabel}
          favorite={props.favorite}
        >
          <RailStats
            counts={project.counts}
            topStatus={project.topStatus}
            running={project.running}
          />
        </RailRowText>
      </button>
    </li>
  );
}
