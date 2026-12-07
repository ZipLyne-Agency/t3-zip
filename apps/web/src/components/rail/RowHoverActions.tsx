import { useGT } from "gt-react";
import { CheckIcon, EraserIcon } from "lucide-react";

import { cn } from "~/lib/utils";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

/**
 * The group owns the actions' visibility, so keyboard focus on one shows both. It sits over the
 * end of the row's title, so `row-action-backdrop` keeps it solid, gap included, with no hover
 * tint of its own; each button tints only itself.
 */
const ROW_ACTIONS_CLASS_NAME =
  "row-action-backdrop absolute top-1.5 right-1.5 flex items-center gap-1.5 rounded-md opacity-0 transition-opacity duration-100 focus-within:opacity-100 motion-reduce:transition-none pointer-coarse:opacity-100";
const ROW_ACTION_CLASS_NAME =
  "row-action-opaque inline-flex h-5 cursor-pointer items-center gap-1 rounded-md px-1.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";

/**
 * A thread row's hover actions over its end: Settle, then Clear from Done at the far right,
 * green with its own icon so it never reads as Settle. Null when the row offers neither.
 * `revealClassName` is the row's `group-hover` reveal; Tailwind only sees literal class names.
 */
export function RowHoverActions(props: {
  readonly title: string;
  readonly active: boolean;
  readonly revealClassName: string;
  readonly onClear: (() => void) | null;
  readonly onSettle: (() => void) | null;
}) {
  const gt = useGT();
  if (props.onClear === null && props.onSettle === null) return null;
  const activeMark = props.active ? "" : undefined;
  return (
    <span
      data-row-active={activeMark}
      className={cn(ROW_ACTIONS_CLASS_NAME, props.revealClassName)}
    >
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
            <CheckIcon aria-hidden className="size-3" />
            {gt({ context: "button that settles a thread" })`Settle`}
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
            <EraserIcon aria-hidden className="size-3" />
            {gt({ context: "button that clears a thread from Done" })`Clear`}
          </TooltipTrigger>
          <TooltipPopup side="top">{gt`Clear from Done`}</TooltipPopup>
        </Tooltip>
      ) : null}
    </span>
  );
}
