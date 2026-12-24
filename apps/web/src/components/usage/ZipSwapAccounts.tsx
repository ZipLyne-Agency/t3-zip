import { AuthProvidersManageScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import type { UsageLimitSourceQuotaAccount } from "@t3tools/contracts/providerUsageLimits";
import { zipSwapFailureText } from "@t3tools/client-runtime/state/usage";
import {
  remainingPercent,
  usageLimitDisplayPercent,
  type zipSwapAccountGroups,
} from "@t3tools/shared/usageLimits";
import { formatResetsIn } from "@t3tools/shared/usageLimitsCopy";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import { useClientSettings } from "../../hooks/useSettings";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { cn } from "../../lib/utils";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { providerClients } from "../settings/providerDriverMeta";
import { RedactedSensitiveText } from "../settings/RedactedSensitiveText";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { barColor } from "./UsageLimits";

type AccountGroup = NonNullable<ReturnType<typeof zipSwapAccountGroups>>[number];
type SwitchState = {
  readonly accountId: string;
  readonly switching: boolean;
  /** Why the last try failed; it stays up during the next one so the page holds still. */
  readonly error: string | null;
};

/** T3 Zip: the accounts saved in ZipSwap, which one each provider uses, and a way to change it. */
export function ZipSwapAccounts({
  environmentId,
  ...list
}: {
  readonly label: string;
  readonly environmentId: EnvironmentId;
  readonly groups: readonly AccountGroup[];
  readonly now: number;
}) {
  const canSwitch = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const switchAccount = useAtomCommand(serverEnvironment.zipSwapSwitchAccount, {
    reportFailure: false,
  });
  const m = useMessages();
  return (
    <ZipSwapAccountList
      {...list}
      canSwitch={canSwitch}
      onSwitch={async (driver, accountId) => {
        if (!readEnvironmentScope(environmentId, AuthProvidersManageScope)) return null;
        const result = await switchAccount({ environmentId, input: { driver, accountId } });
        return result._tag === "Success" ? null : zipSwapFailureText(result, m);
      }}
    />
  );
}

export function ZipSwapAccountList({
  label,
  groups,
  now,
  canSwitch,
  onSwitch,
}: {
  readonly label: string;
  readonly groups: readonly AccountGroup[];
  readonly now: number;
  readonly canSwitch: boolean;
  /** Resolves with why the switch failed, or null once it is done. */
  readonly onSwitch: (driver: ProviderDriverKind, accountId: string) => Promise<string | null>;
}) {
  const [state, setState] = useState<SwitchState | null>(null);

  const startSwitch = async (driver: ProviderDriverKind, accountId: string) => {
    setState((last) => ({
      accountId,
      switching: true,
      error: last?.accountId === accountId ? last.error : null,
    }));
    const error = await onSwitch(driver, accountId);
    setState(error === null ? null : { accountId, switching: false, error });
  };

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-sm font-medium text-foreground">{label}</h2>
      {groups.map(({ driver, accounts }) => (
        <ul
          key={driver}
          aria-label={providerClients.get(driver)?.label ?? driver}
          className="divide-y divide-border/60 rounded-lg border border-border/60"
        >
          {accounts.map((account) => (
            <AccountRow
              key={account.id}
              account={account}
              now={now}
              canSwitch={canSwitch}
              busy={state?.switching === true}
              state={state?.accountId === account.id ? state : null}
              onSwitch={() => void startSwitch(driver, account.id)}
            />
          ))}
        </ul>
      ))}
    </section>
  );
}

function AccountRow({
  account,
  now,
  canSwitch,
  busy,
  state,
  onSwitch,
}: {
  readonly account: AccountGroup["accounts"][number];
  readonly now: number;
  readonly canSwitch: boolean;
  readonly busy: boolean;
  readonly state: SwitchState | null;
  readonly onSwitch: () => void;
}) {
  const gt = useGT();
  const { driver, active, next, limited, switchProblem } = account.zipSwap;
  // The badge already says an account is at its limit.
  const unusable = !limited && switchProblem !== undefined;
  const note = state?.error ?? (unusable ? switchProblem : undefined);
  return (
    <li className="flex flex-col gap-3 p-4">
      <div className="flex min-h-7 items-center gap-2">
        <ProviderInstanceIcon
          driverKind={driver}
          displayName={providerClients.get(driver)?.label ?? driver}
          indicatorBackground="var(--background)"
          className="size-5"
          iconClassName="size-4 text-foreground/80"
        />
        {account.label.includes("@") ? (
          <RedactedSensitiveText
            value={account.label}
            ariaLabel={gt`Toggle account email visibility`}
            revealTooltip={gt`Click to reveal email`}
            hideTooltip={gt`Click to hide email`}
            className="truncate font-sans text-sm font-medium"
          />
        ) : (
          <h3 className="line-clamp-2 min-w-0 text-sm font-medium break-words text-foreground">
            {account.label}
          </h3>
        )}
        {limited ? (
          <Badge variant="warning">{gt`At Limit`}</Badge>
        ) : next ? (
          <Badge variant="info">{gt({
            context: "the account used next",
          })`Next`}</Badge>
        ) : null}
        <div className="ms-auto flex shrink-0 items-center">
          {active ? (
            <Badge variant="success">{gt({
              context: "the account in use",
            })`Active`}</Badge>
          ) : canSwitch && switchProblem === undefined ? (
            <Button
              size="compact"
              variant="outline"
              className="min-w-21"
              disabled={busy}
              aria-label={gt`Switch to ${{ account: account.label }}`}
              onClick={onSwitch}
            >
              {state?.switching ? gt`Switching…` : gt`Switch`}
            </Button>
          ) : null}
        </div>
      </div>
      {account.windows.length > 0 ? (
        <div
          className={cn(
            "grid grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] gap-x-6 gap-y-3",
            unusable && "opacity-50",
          )}
        >
          {account.windows.map((window) => (
            <WindowCell key={window.id} window={window} color={barColor(driver)} now={now} />
          ))}
        </div>
      ) : null}
      {note ? (
        <p
          role={state?.error ? "alert" : undefined}
          className={cn(
            "text-xs",
            state?.error ? "text-destructive-foreground" : "text-warning-foreground",
            state?.switching && "opacity-50",
          )}
        >
          {note}
        </p>
      ) : null}
    </li>
  );
}

function WindowCell({
  window,
  color,
  now,
}: {
  readonly window: UsageLimitSourceQuotaAccount["windows"][number];
  readonly color: string;
  readonly now: number;
}) {
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const gt = useGT();
  const m = useMessages();
  const remaining = remainingPercent(window);
  const displayed = usageLimitDisplayPercent(remaining, showUsed);
  const reset = formatResetsIn(window, now, m, "refill");
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex items-baseline gap-2 text-xs whitespace-nowrap text-muted-foreground">
        <span className="min-w-0 truncate">{window.label}</span>
        {reset ? <span className="shrink-0 tabular-nums">{reset}</span> : null}
        <span className="ms-auto shrink-0 font-medium text-foreground tabular-nums">
          {showUsed ? gt`${{ used: displayed }}% used` : gt`${{ remaining }}% left`}
        </span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-foreground/8">
        <div
          className="h-full rounded-full"
          style={{ width: `${displayed}%`, backgroundColor: color }}
        />
      </div>
    </div>
  );
}
