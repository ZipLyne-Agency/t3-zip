import { useAtomValue } from "@effect/atom-react";
import { zipSwapFailureText } from "@t3tools/client-runtime/state/usage";
import { AuthProvidersManageScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import type { UsageLimitSourceQuotaAccount } from "@t3tools/contracts/providerUsageLimits";
import {
  remainingPercent,
  usageLimitDisplayPercent,
  type zipSwapAccountGroups,
} from "@t3tools/shared/usageLimits";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { ProviderIcon } from "../../components/ProviderIcon";
import { AppText as Text } from "../../components/ui/AppText";
import { usageLimitsShowUsedAtom } from "../../state/preferences";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { resetLabels } from "./UsageLimitsSection";
import { usageProviderKind, useProviderColors } from "./usageProviders";

type AccountGroup = NonNullable<ReturnType<typeof zipSwapAccountGroups>>[number];
type SwitchState = {
  readonly accountId: string;
  readonly switching: boolean;
  /** Why the last try failed; it stays up during the next one so the page holds still. */
  readonly error: string | null;
};

/** T3 Zip: the accounts saved in ZipSwap, which one each provider uses, and a way to change it. */
export function ZipSwapAccounts(props: {
  readonly label: string;
  readonly environmentId: EnvironmentId;
  readonly groups: readonly AccountGroup[];
  readonly now: number;
}) {
  const { environmentId } = props;
  const canSwitch = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const switchAccount = useAtomCommand(serverEnvironment.zipSwapSwitchAccount, {
    reportFailure: false,
  });
  const m = useMessages();
  const [state, setState] = useState<SwitchState | null>(null);

  const onSwitch = async (driver: ProviderDriverKind, accountId: string) => {
    if (!readEnvironmentScope(environmentId, AuthProvidersManageScope)) return;
    setState((last) => ({
      accountId,
      switching: true,
      error: last?.accountId === accountId ? last.error : null,
    }));
    const result = await switchAccount({ environmentId, input: { driver, accountId } });
    setState(
      result._tag === "Success"
        ? null
        : { accountId, switching: false, error: zipSwapFailureText(result, m) },
    );
  };

  return (
    <View className="gap-3">
      <Text className="px-4 text-base font-t3-medium text-foreground">{props.label}</Text>
      {props.groups.map(({ driver, accounts }) => (
        <View key={driver} className="gap-4 rounded-[24px] border-continuous bg-grouped-card p-4">
          {accounts.map((account, index) => (
            <AccountRow
              key={account.id}
              account={account}
              divided={index > 0}
              now={props.now}
              canSwitch={canSwitch}
              busy={state?.switching === true}
              state={state?.accountId === account.id ? state : null}
              onSwitch={() => void onSwitch(driver, account.id)}
            />
          ))}
        </View>
      ))}
    </View>
  );
}

function AccountRow(props: {
  readonly account: AccountGroup["accounts"][number];
  readonly divided: boolean;
  readonly now: number;
  readonly canSwitch: boolean;
  readonly busy: boolean;
  readonly state: SwitchState | null;
  readonly onSwitch: () => void;
}) {
  const { account, state } = props;
  const { driver, active, next, limited, switchProblem } = account.zipSwap;
  const gt = useGT();
  const colors = useProviderColors();
  const kind = usageProviderKind(driver);
  const [revealed, setRevealed] = useState(false);
  const isEmail = account.label.includes("@");
  // The badge already says an account is at its limit.
  const unusable = !limited && switchProblem !== undefined;
  const note = state?.error ?? (unusable ? switchProblem : undefined);
  return (
    <View className={props.divided ? "gap-2 border-t border-border-subtle pt-3" : "gap-2"}>
      <View className="min-h-11 flex-row items-center gap-2">
        <ProviderIcon provider={driver} size={20} />
        {isEmail ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Toggle account email visibility`}
            onPress={() => setRevealed((value) => !value)}
            className="min-h-11 min-w-0 shrink justify-center"
          >
            <Text numberOfLines={1} className="text-sm font-t3-medium text-foreground">
              {revealed ? account.label : "••••••@••••••"}
            </Text>
          </Pressable>
        ) : (
          <Text numberOfLines={2} className="min-w-0 shrink text-sm font-t3-medium text-foreground">
            {account.label}
          </Text>
        )}
        {limited ? (
          <Text
            numberOfLines={1}
            className="shrink-0 text-xs font-t3-medium text-warning-foreground"
          >
            {gt`At Limit`}
          </Text>
        ) : next ? (
          <Text numberOfLines={1} className="shrink-0 text-xs font-t3-medium text-foreground-muted">
            {gt({ context: "the account used next" })`Next`}
          </Text>
        ) : null}
        <View className="flex-1" />
        {active ? (
          <Text numberOfLines={1} className="shrink-0 text-sm font-t3-medium text-foreground">
            {gt({ context: "the account in use" })`Active`}
          </Text>
        ) : props.canSwitch && switchProblem === undefined ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Switch to ${{ account: account.label }}`}
            accessibilityState={{ disabled: props.busy }}
            disabled={props.busy}
            hitSlop={4}
            onPress={props.onSwitch}
            className="h-9 min-w-24 shrink-0 items-center justify-center rounded-full bg-subtle-strong px-3 disabled:opacity-[0.45]"
          >
            <Text numberOfLines={1} className="text-sm font-t3-medium text-foreground">
              {state?.switching ? gt`Switching…` : gt`Switch`}
            </Text>
          </Pressable>
        ) : null}
      </View>
      {account.windows.map((window) => (
        <WindowRow
          key={window.id}
          window={window}
          color={kind ? colors[kind] : null}
          now={props.now}
          dimmed={unusable}
        />
      ))}
      {note ? (
        <Text
          accessibilityLiveRegion="polite"
          className={
            state?.error ? "text-xs text-danger-foreground" : "text-xs text-warning-foreground"
          }
        >
          {note}
        </Text>
      ) : null}
    </View>
  );
}

function WindowRow(props: {
  readonly window: UsageLimitSourceQuotaAccount["windows"][number];
  readonly color: string | null;
  readonly now: number;
  readonly dimmed: boolean;
}) {
  const { window } = props;
  const showUsed = useAtomValue(usageLimitsShowUsedAtom) === true;
  const gt = useGT();
  const m = useMessages();
  const remaining = remainingPercent(window);
  const displayed = usageLimitDisplayPercent(remaining, showUsed);
  const reset = resetLabels(window, props.now, m);
  return (
    <View className={props.dimmed ? "gap-1 opacity-50" : "gap-1"}>
      <View className="flex-row items-baseline gap-2">
        <Text numberOfLines={1} className="min-w-0 flex-1 text-xs text-foreground-muted">
          {window.label}
          {reset ? ` · ${reset.compact}` : ""}
        </Text>
        <Text className="text-xs font-t3-medium tabular-nums text-foreground">
          {showUsed ? gt`${{ used: displayed }}% used` : gt`${{ remaining }}% left`}
        </Text>
      </View>
      <View className="h-1.5 flex-row overflow-hidden rounded-full bg-subtle">
        <View
          className="h-full rounded-full bg-foreground"
          style={[
            { flex: displayed },
            props.color === null ? null : { backgroundColor: props.color },
          ]}
        />
        <View style={{ flex: 100 - displayed }} />
      </View>
    </View>
  );
}
