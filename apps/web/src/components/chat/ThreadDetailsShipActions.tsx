// T3 Zip: one-click ship prompt buttons in the Thread Details card.
import { msg, useGT, useMessages } from "gt-react";
import { memo, useEffect, useRef, useState } from "react";

import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import { ThreadDetailsSection } from "./ThreadDetailsSection";

export type ShipActionId = "ship-direct" | "ship-full" | "ship-all-direct" | "ship-all-full";

export interface ShipActionDefinition {
  readonly id: ShipActionId;
  readonly prompt: string;
}

export const SHIP_ACTION_COOLDOWN_MS = 1500;

export const SHIP_ACTIONS: ReadonlyArray<ShipActionDefinition> = [
  {
    id: "ship-direct",
    prompt:
      "Ship only the changes you made in this session using the direct path: run the smallest local checks that settle the change, commit only your scoped changes, push, run any required migrations, deploy the affected components directly, and verify live. Leave unrelated uncommitted changes untouched.",
  },
  {
    id: "ship-full",
    prompt:
      "Ship only the changes you made in this session using the full CI/CD path: commit only your scoped changes, push, wait for the repository's CI/CD pipeline to finish and let it deploy; run only the migrations or deploys the pipeline does not handle, then verify live. Leave unrelated uncommitted changes untouched.",
  },
  {
    id: "ship-all-direct",
    prompt:
      "Ship all uncommitted changes in this repository (including changes made by other sessions or by me) using the direct path: leave out any secrets or credentials and report them, run the smallest local checks that settle the changes, commit all uncommitted changes, push, run any required migrations, deploy every affected component directly, and verify live.",
  },
  {
    id: "ship-all-full",
    prompt:
      "Ship all uncommitted changes in this repository (including changes made by other sessions or by me) using the full CI/CD path: leave out any secrets or credentials and report them, commit all uncommitted changes, push, wait for the repository's CI/CD pipeline to finish and let it deploy; run only the migrations or deploys the pipeline does not handle, then verify live.",
  },
];

const SHIP_ACTION_META = {
  "ship-direct": {
    label: msg("Ship Direct"),
    tooltip: msg("Ship only this session's changes via direct deploy"),
  },
  "ship-full": {
    label: msg("Ship Full"),
    tooltip: msg("Ship only this session's changes via full CI/CD"),
  },
  "ship-all-direct": {
    label: msg("Ship All Direct"),
    tooltip: msg("Ship all uncommitted changes via direct deploy"),
  },
  "ship-all-full": {
    label: msg("Ship All Full"),
    tooltip: msg("Ship all uncommitted changes via full CI/CD"),
  },
} as const;

export const ThreadDetailsShipActions = memo(function ThreadDetailsShipActions(props: {
  readonly onSendPrompt: (prompt: string) => Promise<void>;
  readonly disabledReason?: string | null | undefined;
  /** Override cooldown duration in tests. */
  readonly cooldownMs?: number | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  const [sendingId, setSendingId] = useState<ShipActionId | null>(null);
  const [coolingDown, setCoolingDown] = useState(false);
  const cooldownTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cooldownMs = props.cooldownMs ?? SHIP_ACTION_COOLDOWN_MS;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears pending cooldown timer on unmount
  useEffect(
    () => () => {
      if (cooldownTimerRef.current !== null) {
        clearTimeout(cooldownTimerRef.current);
      }
    },
    [],
  );

  const isDisabled = sendingId !== null || coolingDown || Boolean(props.disabledReason);

  const handleClick = async (action: ShipActionDefinition) => {
    if (isDisabled) return;
    setSendingId(action.id);
    const outcome = await props.onSendPrompt(action.prompt).then(
      () => ({ ok: true as const }),
      (error: unknown) => ({ ok: false as const, error }),
    );
    setSendingId(null);
    if (!outcome.ok) {
      toastManager.add({
        type: "error",
        title: gt`Could not send ship prompt`,
        description:
          outcome.error instanceof Error ? outcome.error.message : gt`Try again in a moment.`,
      });
      return;
    }
    if (cooldownMs > 0) {
      setCoolingDown(true);
      cooldownTimerRef.current = setTimeout(() => {
        cooldownTimerRef.current = null;
        setCoolingDown(false);
      }, cooldownMs);
    }
  };

  return (
    <ThreadDetailsSection
      headingId="thread-details-ship-heading"
      title={gt`Ship`}
      data-thread-ship-actions
    >
      <div className="grid grid-cols-2 gap-1.5 pointer-coarse:gap-y-5 px-1.5 pb-1">
        {SHIP_ACTIONS.map((action) => {
          const meta = SHIP_ACTION_META[action.id];
          const label = messages(meta.label);
          const tooltip = props.disabledReason || messages(meta.tooltip);
          const isSending = sendingId === action.id;
          return (
            <SharedTooltipTrigger
              key={action.id}
              label={tooltip}
              render={
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  disabled={isDisabled}
                  onClick={() => void handleClick(action)}
                  aria-label={label}
                  className="w-full justify-center"
                />
              }
            >
              {isSending ? <Spinner className="size-3.5 shrink-0" /> : null}
              <span className="truncate">{label}</span>
            </SharedTooltipTrigger>
          );
        })}
      </div>
    </ThreadDetailsSection>
  );
});
