import { useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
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
import { msg } from "gt-i18n";
import { useState } from "react";
import { Text, View } from "nitro-ui-renderer";

import { m as mNow, useMessages } from "../../i18n/messages.ts";
import { preferencesAtom } from "../../state/preferences.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import {
  environmentSession,
  readEnvironmentScope,
  serverEnvironment,
  sessionHasScope,
} from "../../state/server.ts";
import { Pressable } from "../../ui/Pressable.tsx";
import { useTheme } from "../../ui/theme.ts";
import { ProviderIcon } from "../modelPicker/ProviderIcon.tsx";
import { resetLabels } from "./limitLabels.ts";
import { useProviderColors } from "./usageColors.ts";
import { usageProviderKind } from "./usageProviders.ts";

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
  const theme = useTheme();
  const canSwitch = useAtomValue(environmentSession.sessionStateAtom(environmentId), (result) =>
    sessionHasScope(result, AuthProvidersManageScope),
  );
  const [state, setState] = useState<SwitchState | null>(null);

  const onSwitch = async (driver: ProviderDriverKind, accountId: string) => {
    if (!readEnvironmentScope(environmentId, AuthProvidersManageScope)) return;
    setState((last) => ({
      accountId,
      switching: true,
      error: last?.accountId === accountId ? last.error : null,
    }));
    const result = await runAtomCommand(
      appAtomRegistry,
      serverEnvironment.zipSwapSwitchAccount,
      { environmentId, input: { driver, accountId } },
      { reportFailure: false },
    );
    setState(
      result._tag === "Success"
        ? null
        : { accountId, switching: false, error: zipSwapFailureText(result, mNow) },
    );
  };

  return (
    <View layout={{ gap: 12 }}>
      <Text
        fontSize={16}
        fontWeight="medium"
        color={theme.foreground}
        layout={{ paddingLeft: 16, paddingRight: 16 }}
      >
        {props.label}
      </Text>
      {props.groups.map(({ driver, accounts }) => (
        <View
          key={driver}
          layout={{ gap: 16, padding: 16 }}
          style={{ background: theme.groupedCard, cornerRadius: 24, cornerCurve: "continuous" }}
        >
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
  const theme = useTheme();
  const m = useMessages();
  const colors = useProviderColors();
  const kind = usageProviderKind(driver);
  const [revealed, setRevealed] = useState(false);
  const isEmail = account.label.includes("@");
  const name = (
    <Text
      fontSize={14}
      fontWeight="medium"
      color={theme.foreground}
      numberOfLines={isEmail ? 1 : 2}
      layout={{ flexShrink: 1 }}
    >
      {isEmail && !revealed ? "••••••@••••••" : account.label}
    </Text>
  );
  // The badge already says an account is at its limit.
  const unusable = !limited && switchProblem !== undefined;
  const note = state?.error ?? (unusable ? switchProblem : undefined);
  return (
    <View layout={{ gap: 8 }}>
      {props.divided ? (
        <View layout={{ height: 1, marginBottom: 4 }} style={{ background: theme.separator }} />
      ) : null}
      <View layout={{ minHeight: 44, flexDirection: "row", alignItems: "center", gap: 8 }}>
        <ProviderIcon driver={driver} size={20} />
        {isEmail ? (
          <Pressable
            onPress={() => setRevealed((value) => !value)}
            layout={{ minHeight: 44, justifyContent: "center", flexShrink: 1 }}
          >
            {name}
          </Pressable>
        ) : (
          name
        )}
        {limited ? (
          <Text fontSize={12} fontWeight="medium" color={theme.warningForeground} numberOfLines={1}>
            {m(msg("At Limit"))}
          </Text>
        ) : next ? (
          <Text fontSize={12} fontWeight="medium" color={theme.secondary} numberOfLines={1}>
            {m(msg({ context: "the account used next" })`Next`)}
          </Text>
        ) : null}
        <View layout={{ flex: 1 }} />
        {active ? (
          <Text fontSize={14} fontWeight="medium" color={theme.foreground} numberOfLines={1}>
            {m(msg({ context: "the account in use" })`Active`)}
          </Text>
        ) : props.canSwitch && switchProblem === undefined ? (
          <Pressable
            onPress={props.onSwitch}
            disabled={props.busy}
            layout={{ minHeight: 44, justifyContent: "center" }}
          >
            <View
              layout={{
                height: 36,
                minWidth: 96,
                alignItems: "center",
                justifyContent: "center",
                paddingLeft: 12,
                paddingRight: 12,
              }}
              style={{
                background: theme.subtleStrong,
                cornerRadius: 18,
                opacity: props.busy ? 0.45 : 1,
              }}
            >
              <Text fontSize={14} fontWeight="medium" color={theme.foreground} numberOfLines={1}>
                {state?.switching ? m(msg("Switching…")) : m(msg("Switch"))}
              </Text>
            </View>
          </Pressable>
        ) : null}
      </View>
      {account.windows.map((window) => (
        <WindowRow
          key={window.id}
          window={window}
          color={kind ? colors[kind] : theme.foreground}
          now={props.now}
          dimmed={unusable}
        />
      ))}
      {note ? (
        <Text
          fontSize={12}
          color={state?.error ? theme.danger : theme.warningForeground}
          numberOfLines={0}
        >
          {note}
        </Text>
      ) : null}
    </View>
  );
}

function WindowRow(props: {
  readonly window: UsageLimitSourceQuotaAccount["windows"][number];
  readonly color: string;
  readonly now: number;
  readonly dimmed: boolean;
}) {
  const { window } = props;
  const showUsed = useAtomValue(preferencesAtom, (preferences) => preferences.usageLimitsShowUsed);
  const theme = useTheme();
  const m = useMessages();
  const remaining = remainingPercent(window);
  const displayed = usageLimitDisplayPercent(remaining, showUsed);
  const reset = resetLabels(window, props.now, m);
  return (
    <View layout={{ gap: 4 }} style={{ opacity: props.dimmed ? 0.5 : 1 }}>
      <View layout={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Text fontSize={12} color={theme.secondary} numberOfLines={1} layout={{ flex: 1 }}>
          {reset ? `${window.label} · ${reset.compact}` : window.label}
        </Text>
        <Text fontSize={12} fontWeight="medium" color={theme.foreground}>
          {showUsed ? m(msg`${{ used: displayed }}% used`) : m(msg`${{ remaining }}% left`)}
        </Text>
      </View>
      <View
        layout={{ height: 6, flexDirection: "row" }}
        style={{ background: theme.subtle, cornerRadius: 3 }}
      >
        <View layout={{ flex: displayed }} style={{ background: props.color, cornerRadius: 3 }} />
        <View layout={{ flex: 100 - displayed }} />
      </View>
    </View>
  );
}
