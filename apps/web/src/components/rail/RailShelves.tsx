import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { TimestampFormat } from "@t3tools/contracts/settings";
import {
  AlarmClockIcon,
  BellOffIcon,
  BookmarkIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CircleCheckIcon,
  EyeOffIcon,
  LibraryIcon,
} from "lucide-react";
import { msg, T, useGT, plural, part, getMessages } from "gt-react";
import { useState, type ReactNode, type Ref } from "react";

import { isThreadMuted } from "@t3tools/shared/threadMute";
import { useThreadActions } from "../../hooks/useThreadActions";
import { readThreadShell } from "../../state/entities";
import { useClientSettings } from "../../hooks/useSettings";
import { formatShortTimestamp, parseTimestampDate } from "../../timestampFormat";
import { isIndefiniteSnooze } from "../indefiniteSnooze";
import { ProjectFavicon } from "../ProjectFavicon";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { railRemuteInput, type RailThreadState } from "./railStatus.logic";
import type { RailListedThread, RailModel, RailProject } from "./useRailModel";

type ShelfKind = "later" | "snoozed" | "muted" | "settled" | "hidden";

/** A time as "6:00 PM", or "Tue 9:00 AM" when it is not today. */
export function untilLabel(iso: string, timestampFormat: TimestampFormat): string {
  const time = formatShortTimestamp(iso, timestampFormat);
  const date = parseTimestampDate(iso);
  if (!date || date.toDateString() === new Date().toDateString()) return time;
  return `${date.toLocaleDateString(undefined, { weekday: "short" })} ${time}`;
}

/** Shows a failed thread action as a toast; an interrupted one stays quiet. */
async function reportFailure(
  result: AtomCommandResult<unknown, unknown>,
  title: string,
): Promise<void> {
  if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
  const m = await getMessages();
  const error = squashAtomCommandFailure(result);
  toastManager.add(
    stackedThreadToast({
      type: "error",
      title,
      description: error instanceof Error ? error.message : m(msg("An error occurred.")),
    }),
  );
}

const threadRefOf = (thread: EnvironmentThreadShell) =>
  scopeThreadRef(thread.environmentId, thread.id);

/** One named list in the Set Aside panel. */
function ShelfMenuRow({
  icon,
  label,
  count,
  buttonRef,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  /** Left out for Settled, whose total only ever grows. */
  count?: number;
  buttonRef: Ref<HTMLButtonElement> | undefined;
  onClick: () => void;
}) {
  return (
    <li>
      <button
        ref={buttonRef}
        type="button"
        onClick={onClick}
        className="flex h-8 w-full cursor-pointer items-center gap-2.5 rounded-md px-2 text-left text-sm text-foreground outline-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-muted-foreground"
      >
        {icon}
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {count === undefined ? null : (
          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{count}</span>
        )}
        <ChevronRightIcon aria-hidden className="!size-3" />
      </button>
    </li>
  );
}

function ShelfHeader({
  title,
  count,
  description,
  backRef,
  onBack,
}: {
  title: string;
  /** Left out for Settled, whose total only ever grows. */
  count?: number;
  description?: string;
  backRef: Ref<HTMLButtonElement>;
  onBack: () => void;
}) {
  const gt = useGT();
  return (
    <div className="flex flex-col gap-1 px-4 pt-3 pb-2">
      <div className="flex items-center gap-2">
        <Button
          ref={backRef}
          variant="ghost"
          size="icon-xs"
          className="-ms-1.5"
          aria-label={gt`Back`}
          onClick={onBack}
        >
          <ChevronLeftIcon aria-hidden />
        </Button>
        <PopoverTitle>{title}</PopoverTitle>
        {count === undefined ? null : (
          <span className="text-xs tabular-nums text-muted-foreground">{count}</span>
        )}
      </div>
      {description ? <p className="text-xs text-muted-foreground">{description}</p> : null}
    </div>
  );
}

function ShelfThreadRow(props: {
  entry: RailListedThread;
  detail: string | null;
  action: { label: string; onClick: () => void } | null;
  onOpen: () => void;
}) {
  const { thread, projectName } = props.entry;
  return (
    <li className="group/shelf-row flex items-center gap-2 rounded-md px-2 hover:bg-accent/60">
      <button
        type="button"
        onClick={props.onOpen}
        className="flex min-w-0 flex-1 cursor-pointer flex-col items-start rounded-sm py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <span className="w-full truncate text-sm text-foreground">{thread.title}</span>
        <span className="w-full truncate text-xs text-muted-foreground">
          {[projectName, props.detail].filter(Boolean).join(" · ")}
        </span>
      </button>
      {props.action ? (
        <Button variant="outline" size="xs" className="shrink-0" onClick={props.action.onClick}>
          {props.action.label}
        </Button>
      ) : null}
    </li>
  );
}

function ShelfProjectRow(props: {
  project: RailProject;
  detail: string | null;
  actionLabel: string;
  onAction: () => void;
  onOpen: () => void;
}) {
  const { group } = props.project;
  return (
    <li className="flex items-center gap-2 rounded-md px-2 hover:bg-accent/60">
      <button
        type="button"
        onClick={props.onOpen}
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-sm py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <ProjectFavicon project={group} className="size-4 shrink-0" />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm text-foreground">{group.displayName}</span>
          {props.detail ? (
            <span className="truncate text-xs text-muted-foreground">{props.detail}</span>
          ) : null}
        </span>
      </button>
      <Button variant="outline" size="xs" className="shrink-0" onClick={props.onAction}>
        {props.actionLabel}
      </Button>
    </li>
  );
}

function ShelfSubheading(props: { children: ReactNode }) {
  return (
    <p className="px-4 pt-1 pb-1 text-xs font-medium text-muted-foreground">{props.children}</p>
  );
}

function ShelfList(props: { children: ReactNode }) {
  return (
    <ul className="flex min-h-0 flex-col overflow-y-auto px-2 pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {props.children}
    </ul>
  );
}

function ShelfEmpty(props: { children: ReactNode }) {
  return <p className="px-4 pb-4 text-sm text-muted-foreground">{props.children}</p>;
}

const focusOnMount = (node: HTMLButtonElement | null) => node?.focus();

/**
 * Set Aside: one button for Later, Snoozed (threads and projects), Muted, Settled and Hidden across
 * every project. Its panel lists them by name, and each opens in the same panel with a way back.
 */
export function RailShelves(props: {
  model: RailModel;
  /** True only while the Settled list shows, which is what loads older settled threads. */
  onSettledOpenChange: (open: boolean) => void;
  onOpenThread: (threadRef: ScopedThreadRef) => void;
  hidden: readonly RailProject[];
  onShowProject: (projectKey: string) => void;
  /** Snoozed projects with when each comes back; they list on the Snoozed shelf. */
  snoozedProjects: readonly { readonly project: RailProject; readonly until: string }[];
  onWakeProject: (projectKey: string) => void;
  onOpenProject: (project: RailProject) => void;
}) {
  const gt = useGT();
  const { model } = props;
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const { setThreadMuted, setThreadLater, unsnoozeThread, unsettleThread } = useThreadActions();
  const [open, setOpen] = useState(false);
  const [shelf, setShelf] = useState<ShelfKind | null>(null);
  // The list just left, so Back puts focus on its row.
  const [cameFrom, setCameFrom] = useState<ShelfKind | null>(null);
  const showShelf = (next: ShelfKind | null) => {
    setCameFrom(next === null ? shelf : null);
    setShelf(next);
    props.onSettledOpenChange(next === "settled");
  };
  const close = () => {
    setOpen(false);
    setShelf(null);
    setCameFrom(null);
    props.onSettledOpenChange(false);
  };
  // A thread set aside still runs and can still need you; its row says so.
  const laterDetail = (state: RailThreadState) => {
    switch (state) {
      case "needs":
        return gt`Needs You`;
      case "failed":
        return gt`Failed`;
      case "working":
        return gt`Working`;
      default:
        return null;
    }
  };
  const openFromShelf = (thread: EnvironmentThreadShell) => {
    close();
    props.onOpenThread(threadRefOf(thread));
  };

  const unmuteAll = async () => {
    const before = model.muted.map(({ thread }) => thread);
    const results = await Promise.all(
      before.map((thread) =>
        setThreadMuted(threadRefOf(thread), false, undefined, { undo: false }),
      ),
    );
    const unmuted = before.filter((_, index) => results[index]?._tag === "Success");
    if (unmuted.length < before.length) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Some threads could not be unmuted`,
        }),
      );
    }
    if (unmuted.length === 0) return;
    toastManager.add(
      stackedThreadToast({
        type: "success",
        title: gt`Unmuted ${plural({ count: unmuted.length }, { one: part`${{ count: unmuted.length }} thread`, other: part`${{ count: unmuted.length }} threads` })}`,
        actionProps: {
          children: gt`Undo`,
          onClick: () => {
            const undoAt = Date.now();
            for (const thread of unmuted) {
              // A mute set since Unmute All is the newer choice; Undo does not replace it.
              const current = readThreadShell(threadRefOf(thread));
              if (current === null || isThreadMuted(current, undoAt)) continue;
              const input = railRemuteInput(thread, undoAt);
              if (input === null) continue;
              void setThreadMuted(threadRefOf(thread), true, input.mutedUntil, {
                undo: false,
              }).then((result) => reportFailure(result, gt`Failed to mute again`));
            }
          },
        },
      }),
    );
  };

  const menuRows = [
    {
      kind: "later",
      icon: <BookmarkIcon />,
      label: gt`Finish Later`,
      count: model.later.length,
    },
    {
      kind: "snoozed",
      icon: <AlarmClockIcon />,
      label: gt`Snoozed`,
      count: model.snoozed.length + props.snoozedProjects.length,
    },
    { kind: "muted", icon: <BellOffIcon />, label: gt`Muted`, count: model.muted.length },
    { kind: "settled", icon: <CircleCheckIcon />, label: gt`Settled` },
    { kind: "hidden", icon: <EyeOffIcon />, label: gt`Hidden`, count: props.hidden.length },
  ] as const;

  const shelfContent = (kind: ShelfKind) => {
    switch (kind) {
      case "later":
        return (
          <>
            <ShelfHeader
              backRef={focusOnMount}
              onBack={() => showShelf(null)}
              title={gt`Finish Later`}
              count={model.later.length}
            />
            {model.later.length === 0 ? (
              <ShelfEmpty>
                <T>No threads here. Choose Finish later from a thread's menu.</T>
              </ShelfEmpty>
            ) : (
              <ShelfList>
                {model.later.map((entry) => (
                  <ShelfThreadRow
                    key={`${entry.thread.environmentId}:${entry.thread.id}`}
                    entry={entry}
                    detail={laterDetail(entry.state)}
                    action={{
                      label: gt`Bring Back`,
                      onClick: () =>
                        void setThreadLater(threadRefOf(entry.thread), false).then((result) =>
                          reportFailure(result, gt`Failed to bring the thread back`),
                        ),
                    }}
                    onOpen={() => openFromShelf(entry.thread)}
                  />
                ))}
              </ShelfList>
            )}
          </>
        );
      case "snoozed":
        return (
          <>
            <ShelfHeader
              backRef={focusOnMount}
              onBack={() => showShelf(null)}
              title={gt`Snoozed`}
              count={model.snoozed.length + props.snoozedProjects.length}
            />
            <div className="min-h-0 overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {props.snoozedProjects.length > 0 ? (
                <>
                  <ShelfSubheading>
                    <T>Projects</T>
                  </ShelfSubheading>
                  <ShelfList>
                    {props.snoozedProjects.map(({ project, until }) => (
                      <ShelfProjectRow
                        key={project.group.projectKey}
                        project={project}
                        detail={
                          isIndefiniteSnooze(until)
                            ? gt`Until You Wake It`
                            : gt`Until ${{ time: untilLabel(until, timestampFormat) }}`
                        }
                        actionLabel={gt`Wake`}
                        onAction={() => props.onWakeProject(project.group.projectKey)}
                        onOpen={() => {
                          close();
                          props.onOpenProject(project);
                        }}
                      />
                    ))}
                  </ShelfList>
                </>
              ) : null}
              {model.snoozed.length > 0 && props.snoozedProjects.length > 0 ? (
                <ShelfSubheading>
                  <T>Threads</T>
                </ShelfSubheading>
              ) : null}
              {model.snoozed.length === 0 ? (
                props.snoozedProjects.length === 0 ? (
                  <ShelfEmpty>
                    <T>Nothing is snoozed. Snooze a thread, or a project from its ⋯ menu.</T>
                  </ShelfEmpty>
                ) : null
              ) : (
                <ShelfList>
                  {model.snoozed.map((entry) => (
                    <ShelfThreadRow
                      key={`${entry.thread.environmentId}:${entry.thread.id}`}
                      entry={entry}
                      detail={
                        entry.thread.snoozedUntil
                          ? isIndefiniteSnooze(entry.thread.snoozedUntil)
                            ? gt`Until You Wake It`
                            : gt`Until ${{ time: untilLabel(entry.thread.snoozedUntil, timestampFormat) }}`
                          : null
                      }
                      action={{
                        label: gt`Wake`,
                        onClick: () =>
                          void unsnoozeThread(threadRefOf(entry.thread)).then((result) =>
                            reportFailure(result, gt`Failed to wake thread`),
                          ),
                      }}
                      onOpen={() => openFromShelf(entry.thread)}
                    />
                  ))}
                </ShelfList>
              )}
            </div>
          </>
        );
      case "muted":
        return (
          <>
            <ShelfHeader
              backRef={focusOnMount}
              onBack={() => showShelf(null)}
              title={gt`Muted Threads`}
              count={model.muted.length}
              description={gt`Alerts are off for these. Each one comes back on its own at the time shown.`}
            />
            {model.muted.length === 0 ? (
              <ShelfEmpty>
                <T>
                  Nothing is muted. Mute a thread from the bell in its header, or right-click its
                  tab.
                </T>
              </ShelfEmpty>
            ) : (
              <>
                <ShelfList>
                  {model.muted.map((entry) => (
                    <ShelfThreadRow
                      key={`${entry.thread.environmentId}:${entry.thread.id}`}
                      entry={entry}
                      detail={
                        entry.thread.mutedUntil
                          ? gt`Until ${{ time: untilLabel(entry.thread.mutedUntil, timestampFormat) }}`
                          : gt`Until Unmuted`
                      }
                      action={{
                        label: gt`Unmute`,
                        onClick: () =>
                          void setThreadMuted(threadRefOf(entry.thread), false).then((result) =>
                            reportFailure(result, gt`Failed to unmute thread`),
                          ),
                      }}
                      onOpen={() => openFromShelf(entry.thread)}
                    />
                  ))}
                </ShelfList>
                <div className="flex items-center justify-between gap-3 shrink-0 border-t border-border px-4 py-2.5">
                  <span className="text-xs text-muted-foreground">
                    <T>Click a row to open the thread.</T>
                  </span>
                  <Button variant="outline" size="xs" onClick={() => void unmuteAll()}>
                    <T>Unmute All</T>
                  </Button>
                </div>
              </>
            )}
          </>
        );
      case "settled":
        return (
          <>
            <ShelfHeader
              backRef={focusOnMount}
              onBack={() => showShelf(null)}
              title={gt`Settled Threads`}
            />
            {model.settled.threads.length === 0 && !model.settled.loading ? (
              <ShelfEmpty>
                {model.settled.failed
                  ? gt`Settled threads did not load.`
                  : gt`Nothing is settled yet.`}
              </ShelfEmpty>
            ) : (
              <ShelfList>
                {model.settled.threads.map((entry) => (
                  <ShelfThreadRow
                    key={`${entry.thread.environmentId}:${entry.thread.id}`}
                    entry={entry}
                    detail={null}
                    action={{
                      label: gt`Reopen`,
                      onClick: () =>
                        void unsettleThread(threadRefOf(entry.thread)).then((result) =>
                          reportFailure(result, gt`Failed to reopen thread`),
                        ),
                    }}
                    onOpen={() => openFromShelf(entry.thread)}
                  />
                ))}
              </ShelfList>
            )}
            {model.settled.failed ? (
              <div className="flex justify-end shrink-0 border-t border-border px-4 py-2.5">
                <Button variant="outline" size="xs" onClick={model.settled.retry}>
                  <T>Try Again</T>
                </Button>
              </div>
            ) : model.settled.hasMore ? (
              <div className="flex justify-end shrink-0 border-t border-border px-4 py-2.5">
                <Button
                  variant="outline"
                  size="xs"
                  disabled={model.settled.loading}
                  onClick={model.settled.showMore}
                >
                  {model.settled.loading ? gt`Loading…` : gt`Show More`}
                </Button>
              </div>
            ) : null}
          </>
        );
      case "hidden":
        return (
          <>
            <ShelfHeader
              backRef={focusOnMount}
              onBack={() => showShelf(null)}
              title={gt`Hidden Projects`}
              count={props.hidden.length}
              description={gt`Hidden projects stay in their folders. Show one to put it back where it was.`}
            />
            {props.hidden.length === 0 ? (
              <ShelfEmpty>
                <T>Nothing is hidden. Hide a project from its ⋯ menu.</T>
              </ShelfEmpty>
            ) : (
              <ShelfList>
                {props.hidden.map((project) => (
                  <ShelfProjectRow
                    key={project.group.projectKey}
                    project={project}
                    detail={null}
                    actionLabel={gt`Show`}
                    onAction={() => props.onShowProject(project.group.projectKey)}
                    onOpen={() => {
                      close();
                      props.onOpenProject(project);
                    }}
                  />
                ))}
              </ShelfList>
            )}
          </>
        );
    }
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) setOpen(true);
        else close();
      }}
    >
      <PopoverTrigger
        render={
          <button
            type="button"
            className="flex h-8 w-full cursor-pointer items-center gap-2.5 rounded-md px-(--sidebar-row-content-inset) text-left text-sm text-sidebar-foreground outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-[popup-open]:bg-sidebar-row-hover [&>svg]:shrink-0"
          />
        }
      >
        <LibraryIcon aria-hidden className="size-4 text-(--sidebar-icon-color)" />
        <span className="min-w-0 flex-1 truncate">
          <T>Set Aside</T>
        </span>
        <ChevronRightIcon aria-hidden className="size-3 text-sidebar-muted-foreground" />
      </PopoverTrigger>
      {/* The popover keeps the size it opened with, so a longer list has to grow upward. */}
      <PopoverPopup
        side="right"
        align="end"
        sideOffset={8}
        width="lg"
        padding="none"
        className="absolute bottom-0 left-0"
      >
        {shelf === null ? (
          <>
            <div className="px-4 pt-4 pb-1">
              <PopoverTitle>
                <T>Set Aside</T>
              </PopoverTitle>
            </div>
            <ul className="flex flex-col gap-px px-2 pt-1 pb-2">
              {menuRows.map((row) => (
                <ShelfMenuRow
                  key={row.kind}
                  icon={row.icon}
                  label={row.label}
                  {...("count" in row ? { count: row.count } : {})}
                  buttonRef={cameFrom === row.kind ? focusOnMount : undefined}
                  onClick={() => showShelf(row.kind)}
                />
              ))}
            </ul>
          </>
        ) : (
          // Capped to the room above the button, so the title and Back stay on screen.
          <div className="flex max-h-[min(40rem,calc(100dvh-4rem))] flex-col">
            {shelfContent(shelf)}
          </div>
        )}
      </PopoverPopup>
    </Popover>
  );
}
