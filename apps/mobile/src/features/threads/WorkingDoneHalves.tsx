import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { n, part, plural, useGT } from "gt-react-native";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { useReducedMotion } from "react-native-reanimated";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";

/** Whether the combined tab's Working half is folded away. One setting for the screen and sidebar. */
function useWorkingHalfCollapsed() {
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const loaded = AsyncResult.isSuccess(preferencesResult);
  const collapsed = loaded && preferencesResult.value.threadListWorkingHalfCollapsed === true;
  // The transform reads optimistic state, so two presses in one frame toggle twice.
  const toggle = () => {
    if (!loaded) return;
    void savePreferences({
      transform: (current) => ({
        threadListWorkingHalfCollapsed: current.threadListWorkingHalfCollapsed !== true,
      }),
    });
  };
  return { collapsed, toggle } as const;
}

/**
 * The combined Working · Done tab: Done fills the top half and Working the bottom half, each
 * with a fixed heading over its own scrolling list. The halves split the space evenly and never
 * resize with what they hold. Working's heading folds its list away, and Done then takes the
 * space down to that heading.
 */
export function WorkingDoneHalves(props: {
  readonly doneCount: number;
  readonly workingCount: number;
  readonly done: ReactNode;
  readonly working: ReactNode;
  readonly pane: "screen" | "sidebar";
  /**
   * The space the Working list keeps clear at its end (home indicator, tab bar, buttons). Folded,
   * the heading is the last thing in the column and keeps it clear instead.
   */
  readonly bottomInset: number;
}) {
  const gt = useGT();
  const { collapsed, toggle } = useWorkingHalfCollapsed();
  return (
    <View className="flex-1">
      <View style={{ flex: 1, flexBasis: 0 }}>
        <HalfHeading
          label={gt({ context: "thread list filter: finished threads" })`Done`}
          count={props.doneCount}
          countClassName="text-adaptive-emerald-700-300"
          pane={props.pane}
        />
        <View className="flex-1">{props.done}</View>
      </View>
      <View
        className={cn(
          "border-t",
          props.pane === "sidebar" ? "border-drawer-border" : "border-border",
        )}
        style={collapsed ? { paddingBottom: props.bottomInset } : { flex: 1, flexBasis: 0 }}
      >
        <WorkingHeading
          count={props.workingCount}
          collapsed={collapsed}
          onToggle={toggle}
          pane={props.pane}
        />
        {collapsed ? null : <View className="flex-1">{props.working}</View>}
      </View>
    </View>
  );
}

function HalfHeading(props: {
  readonly label: string;
  readonly count: number;
  readonly countClassName: string;
  readonly pane: "screen" | "sidebar";
}) {
  const sidebar = props.pane === "sidebar";
  return (
    <View className={cn("min-h-[36px] flex-row items-center gap-2", sidebar ? "px-3" : "px-5")}>
      <AppText
        accessibilityRole="header"
        textRole="footnote"
        numberOfLines={1}
        className={cn("font-t3-semibold", sidebar ? "text-drawer-foreground" : "text-foreground")}
      >
        {props.label}
      </AppText>
      <HalfCount count={props.count} className={props.countClassName} />
    </View>
  );
}

function HalfCount(props: { readonly count: number; readonly className: string }) {
  return (
    <AppText
      textRole="footnote"
      className={cn(
        "font-t3-semibold",
        props.count === 0 ? "text-foreground-tertiary" : props.className,
      )}
      style={{ fontVariant: ["tabular-nums"] }}
    >
      {props.count}
    </AppText>
  );
}

/**
 * Working's heading, a button that folds its list away. Folded with threads running, a spinner
 * beside the chevron still shows that something is going on in there.
 */
function WorkingHeading(props: {
  readonly count: number;
  readonly collapsed: boolean;
  readonly onToggle: () => void;
  readonly pane: "screen" | "sidebar";
}) {
  const gt = useGT();
  const reducedMotion = useReducedMotion();
  const sidebar = props.pane === "sidebar";
  const running = props.collapsed && props.count > 0;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: !props.collapsed }}
      accessibilityLabel={gt`${plural(
        { count: props.count },
        { one: part`${n} working thread`, other: part`${n} working threads` },
      )}`}
      accessibilityHint={
        props.collapsed ? gt`Expands the working threads.` : gt`Collapses the working threads.`
      }
      onPress={props.onToggle}
      className={cn(
        "min-h-[44px] flex-row items-center gap-2 android:min-h-[48px]",
        sidebar ? "px-3" : "px-5",
      )}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      <AppText
        textRole="footnote"
        numberOfLines={1}
        className={cn("font-t3-semibold", sidebar ? "text-drawer-foreground" : "text-foreground")}
      >
        {gt({ context: "thread list filter: running threads" })`Working`}
      </AppText>
      <HalfCount count={props.count} className="text-adaptive-sky-600-400" />
      <View className="flex-1" />
      {running ? (
        reducedMotion ? (
          // Reduce Motion: a still dot in Working's color instead of a spinning one.
          <SymbolView
            name="circle.fill"
            size={8}
            tintColorClassName="accent-adaptive-sky-600-400"
            type="monochrome"
          />
        ) : (
          <AppActivityIndicator size="small" colorClassName="accent-adaptive-sky-600-400" />
        )
      ) : null}
      <SymbolView
        name="chevron.down"
        size={10}
        tintColorClassName={sidebar ? "accent-drawer-foreground-muted" : "accent-foreground-muted"}
        type="monochrome"
        // Matches the list's shelves: down while folded, up while open.
        style={{ transform: [{ rotate: props.collapsed ? "0deg" : "180deg" }] }}
      />
    </Pressable>
  );
}

/** What a half shows when it lists nothing: one short line. */
export function WorkingDoneHalfEmpty(props: {
  readonly children: string;
  readonly pane: "screen" | "sidebar";
}) {
  return (
    <AppText
      textRole="footnote"
      className={cn(
        "py-3",
        props.pane === "sidebar"
          ? "px-3 text-drawer-foreground-muted"
          : "px-5 text-foreground-muted",
      )}
    >
      {props.children}
    </AppText>
  );
}
