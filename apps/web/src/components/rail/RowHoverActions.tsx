import { threadChipCopyTarget } from "@t3tools/client-runtime/thread-reference";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT, useMessages } from "gt-react";
import { CheckIcon, CopyIcon, EraserIcon } from "lucide-react";

import { configuredHostedAppUrl } from "~/hostedPairing";
import { copyThreadReference } from "~/lib/copyThreadReference";
import { cn } from "~/lib/utils";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

/**
 * The group owns the actions' visibility, so keyboard focus on one shows them all. It sits over the
 * end of the row's title, so `row-action-backdrop` keeps it solid, gap included, with no hover
 * tint of its own; each button tints only itself. The buttons are 26px, which keeps them
 * clear of a second line; `RailFilters` leaves room for them at the end of its titles.
 */
const ROW_ACTIONS_CLASS_NAME =
  "row-action-backdrop absolute top-0.75 right-0.75 flex items-center gap-0.5 rounded-md opacity-0 transition-opacity duration-100 focus-within:opacity-100 motion-reduce:transition-none pointer-coarse:opacity-100";
const ROW_ACTION_CLASS_NAME =
  "row-action-opaque inline-flex size-6.5 cursor-pointer items-center justify-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";

/**
 * A thread row's hover actions over its end, as icons named by tooltips. Clear sits at the far
 * right, green with its own icon so it never reads as Settle. Null when the row offers none.
 * `revealClassName` is the row's `group-hover` reveal; Tailwind only sees literal class names.
 */
export function RowHoverActions(props: {
  readonly title: string;
  readonly active: boolean;
  readonly revealClassName: string;
  /** Copy Link copies what the thread menu does; null for a draft, which has no link yet. */
  readonly threadRef: ScopedThreadRef | null;
  readonly onClear: (() => void) | null;
  readonly onSettle: (() => void) | null;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const { threadRef } = props;
  if (threadRef === null && props.onClear === null && props.onSettle === null) return null;
  const activeMark = props.active ? "" : undefined;
  return (
    <span
      data-row-active={activeMark}
      className={cn(ROW_ACTIONS_CLASS_NAME, props.revealClassName)}
    >
      {threadRef !== null ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                aria-label={gt`Copy link to ${{ title: props.title }}`}
                onClick={() =>
                  void copyThreadReference(
                    threadChipCopyTarget(threadRef, props.title, configuredHostedAppUrl(), resolve),
                    { notifySuccess: true },
                  )
                }
                data-row-active={activeMark}
                className={cn(
                  ROW_ACTION_CLASS_NAME,
                  "text-sidebar-muted-foreground hover:text-sidebar-foreground",
                )}
              />
            }
          >
            <CopyIcon aria-hidden className="size-4" />
          </TooltipTrigger>
          <TooltipPopup side="top">{gt`Copy Link`}</TooltipPopup>
        </Tooltip>
      ) : null}
      {props.onSettle !== null ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                aria-label={gt`Settle ${{ title: props.title }}`}
                onClick={props.onSettle}
                data-row-active={activeMark}
                className={cn(
                  ROW_ACTION_CLASS_NAME,
                  "text-sidebar-muted-foreground hover:text-sidebar-foreground",
                )}
              />
            }
          >
            <CheckIcon aria-hidden className="size-4" />
          </TooltipTrigger>
          <TooltipPopup side="top">{gt`Settle Thread`}</TooltipPopup>
        </Tooltip>
      ) : null}
      {props.onClear !== null ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                aria-label={gt`Clear ${{ title: props.title }}`}
                onClick={props.onClear}
                data-tone="success"
                data-row-active={activeMark}
                className={cn(ROW_ACTION_CLASS_NAME, "text-success-foreground")}
              />
            }
          >
            <EraserIcon aria-hidden className="size-4" />
          </TooltipTrigger>
          <TooltipPopup side="top">{gt`Clear from Done`}</TooltipPopup>
        </Tooltip>
      ) : null}
    </span>
  );
}
