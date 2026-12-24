import { useState, type ReactNode } from "react";

import { cn } from "../../lib/utils";
import { TopStatusIcon } from "../sidebar/SidebarThreadRow";
import type { TabEntry } from "../tabs/useThreadTabs";
import { CollapsibleSectionHeader } from "../ui/collapsible-section-header";

/**
 * T3 Zip: threads kept out of the lists above, in a bar at the bottom that stays closed until
 * opened. Its list stays short so the lists above keep their room, and scrolls past a handful.
 */
export function ColumnBar(props: {
  readonly label: string;
  readonly icon?: ReactNode;
  readonly count: number;
  /** The thread whose status the closed bar shows; null for none. */
  readonly status?: TabEntry | null;
  /** Set when the owner remembers whether the list is open; the bar keeps its own state otherwise. */
  readonly open?: boolean;
  /** Tells the owner when the list opens, so it can load only then. */
  readonly onOpenChange?: (open: boolean) => void;
  /** A longer list, for a bar people browse. */
  readonly tall?: boolean;
  readonly children: ReactNode;
}) {
  const [ownOpen, setOwnOpen] = useState(false);
  const open = props.open ?? ownOpen;
  const icon = !open && props.status?.kind === "thread" ? props.status.icon : null;
  return (
    <section
      aria-label={props.label}
      className="shrink-0 border-t border-(--rail-divider,var(--sidebar-border)) px-2 py-1"
    >
      <CollapsibleSectionHeader
        expanded={open}
        onClick={() => {
          setOwnOpen(!open);
          props.onOpenChange?.(!open);
        }}
        accessory={
          <span className="flex shrink-0 items-center gap-1.5 tabular-nums">
            {icon ? (
              <>
                <TopStatusIcon icon={icon.icon} className={cn("size-3", icon.className)} />
                <span className="sr-only">{icon.label}</span>
              </>
            ) : null}
            {props.icon}
            {props.count}
          </span>
        }
      >
        {props.label}
      </CollapsibleSectionHeader>
      {open ? (
        <ul
          className={cn(
            "flex flex-col gap-px overflow-y-auto overscroll-contain pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
            props.tall ? "max-h-[45dvh]" : "max-h-56",
          )}
        >
          {props.children}
        </ul>
      ) : null}
    </section>
  );
}
