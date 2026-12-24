import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { formatCompactRelativeElapsed } from "@t3tools/client-runtime/relative-time";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { filterVisibleThreadListThreads } from "@t3tools/client-runtime/state/thread-list";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { msg, useGT, useMessages } from "gt-react";
import { CircleCheckIcon } from "lucide-react";
import { useState } from "react";

import { useThreadActions } from "../../hooks/useThreadActions";
import { cn } from "../../lib/utils";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { useDelegatedUnderParent, useQuietThreadShells } from "../../state/entities";
import { groupMemberKeys } from "../tabs/threadTabs.logic";
import { reportThreadActionFailure } from "../tabs/useThreadMuteActions";
import { Button } from "../ui/button";
import { ColumnBar } from "./ColumnBar";
import { useSettledList } from "./useSettledList";

const threadRefOf = (thread: EnvironmentThreadShell) =>
  scopeThreadRef(thread.environmentId, thread.id);

function SettledRow(props: {
  readonly thread: EnvironmentThreadShell;
  readonly age: string | null;
  readonly active: boolean;
  readonly onOpen: () => void;
  readonly onReopen: () => void;
}) {
  const gt = useGT();
  const { title } = props.thread;
  return (
    <li
      className={cn(
        "flex items-center gap-2 rounded-md pr-1.5 hover:bg-sidebar-row-hover",
        props.active && "bg-sidebar-row-active",
      )}
    >
      <button
        type="button"
        aria-current={props.active ? "page" : undefined}
        onClick={props.onOpen}
        className="flex min-w-0 flex-1 cursor-pointer flex-col rounded-md px-2 py-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <span className="text-sm leading-5 break-words">{title}</span>
        {props.age === null ? null : (
          <span className="text-xs leading-4 text-sidebar-muted-foreground">{props.age}</span>
        )}
      </button>
      <Button
        variant="outline"
        size="xs"
        className="shrink-0"
        aria-label={gt`Reopen ${{ title }}`}
        onClick={props.onReopen}
      >
        {gt`Reopen`}
      </Button>
    </li>
  );
}

/** T3 Zip: a project's settled threads at the bottom of its column, each one click from coming back. */
export function SettledBar(props: {
  readonly group: SidebarProjectSnapshot;
  readonly nowMs: number;
  /** The open thread, so its row reads as current. */
  readonly activeKey: string | null;
  readonly onOpen: (ref: ScopedThreadRef) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { unsettleThread } = useThreadActions();
  const [open, setOpen] = useState(false);
  const delegatedUnderParent = useDelegatedUnderParent();
  const memberKeys = groupMemberKeys(props.group);
  const threads = filterVisibleThreadListThreads(
    useQuietThreadShells().filter((thread) =>
      memberKeys.has(`${thread.environmentId}:${thread.projectId}`),
    ),
    { delegatedUnderParent },
  );
  const refs = props.group.memberProjectRefs;
  const list = useSettledList({
    scopes: [...new Set(refs.map((ref) => ref.environmentId))].map((environmentId) => ({
      environmentId,
      projectIds: refs.flatMap((ref) =>
        ref.environmentId === environmentId ? [ref.projectId] : [],
      ),
    })),
    threads,
    settled: threads.filter(
      (thread) =>
        thread.settledOverride === "settled" &&
        thread.archivedAt === null &&
        thread.laterAt == null,
    ),
    open,
  });
  if (list.count === 0) return null;
  const ageOf = (thread: EnvironmentThreadShell) => {
    const settledMs = Date.parse(thread.settledAt ?? "");
    return Number.isNaN(settledMs)
      ? null
      : formatCompactRelativeElapsed(props.nowMs - settledMs, m);
  };
  return (
    <ColumnBar
      label={gt`Settled`}
      icon={<CircleCheckIcon aria-hidden className="size-3" />}
      count={list.count}
      onOpenChange={setOpen}
      tall
    >
      {list.threads.map((thread) => {
        const ref = threadRefOf(thread);
        const key = scopedThreadKey(ref);
        return (
          <SettledRow
            key={key}
            thread={thread}
            age={ageOf(thread)}
            active={key === props.activeKey}
            onOpen={() => props.onOpen(ref)}
            onReopen={() =>
              void unsettleThread(ref).then((result) =>
                reportThreadActionFailure(m(msg("Failed to reopen thread")), result),
              )
            }
          />
        );
      })}
      {list.failed ? (
        <li className="flex items-center justify-between gap-2 px-2 py-1.5 text-xs text-sidebar-muted-foreground">
          <span className="min-w-0">{gt`Settled threads did not load.`}</span>
          <Button variant="outline" size="xs" className="shrink-0" onClick={list.retry}>
            {gt`Try Again`}
          </Button>
        </li>
      ) : list.hasMore ? (
        <li className="flex justify-center py-1.5">
          <Button variant="outline" size="xs" disabled={list.loading} onClick={list.showMore}>
            {list.loading ? gt`Loading…` : gt`Show More`}
          </Button>
        </li>
      ) : null}
    </ColumnBar>
  );
}
