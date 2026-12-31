import { useAtomValue } from "@effect/atom-react";
import { AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentsWithScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  clearSentThreadMessages,
  sentThreadMessagesAtom,
  type SentThreadMessage,
} from "../../state/project-rail-sends";
import {
  editSharedProjectRail,
  projectsToBringBack,
  type ProjectRailChange,
} from "./project-drawer";
import { pendingRailsAtom, primaryRail, setPendingRail } from "./project-rail-state";

// One write at a time, so each builds on the one before it.
let writeQueue: Promise<void> = Promise.resolve();

function enqueueRailWrite(write: () => Promise<void>) {
  writeQueue = writeQueue.then(write).catch(() => undefined);
}

/**
 * The drawer's shared rail, read from and written whole to the primary environment only. Null
 * `rail` means none is seeded: the drawer keeps its recent list and offers no layout actions.
 */
export function useProjectDrawerRail(input: {
  readonly knownProjectKeys: ReadonlyArray<string>;
  /** The project scope a sent message belongs to, or null when it is not known here. */
  readonly projectKeyOfSent: (message: SentThreadMessage) => string | null;
}) {
  const gt = useGT();
  const presentations = useAtomValue(environmentPresentations.presentationsAtom);
  const pending = useAtomValue(pendingRailsAtom);
  const primary = primaryRail(presentations, pending);
  const writable = useEnvironmentsWithScope(primary ? [primary] : [], AuthSettingsWriteScope);
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: "project rail update",
    reportFailure: false,
  });

  const apply = (change: ProjectRailChange) => {
    const knownProjectKeys = input.knownProjectKeys;
    enqueueRailWrite(async () => {
      // Build on the latest value held, so a write never drops one before it.
      const latest = primaryRail(
        appAtomRegistry.get(environmentPresentations.presentationsAtom),
        appAtomRegistry.get(pendingRailsAtom),
      );
      if (latest === null || !latest.connected || !writable.has(latest.environmentId)) return;
      const { environmentId } = latest;
      const next = editSharedProjectRail(latest.rail, change, {
        knownProjectKeys,
        nowMs: Date.now(),
      });
      if (next === null) return;
      const write = { base: latest.server.updatedAt, rail: next };
      setPendingRail(environmentId, write);
      const result = await updateSettings({
        environmentId,
        input: { patch: { projectRail: next } },
      });
      if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
      // Restore the server's value unless a later write replaced this one.
      if (appAtomRegistry.get(pendingRailsAtom).get(environmentId) === write) {
        setPendingRail(environmentId, null);
      }
      Dialog.alert(gt`Could not save the project list`, gt`Try again.`);
    });
  };

  const rail = primary?.rail ?? null;
  // Shows hidden projects and wakes snoozed ones with the shelves' own writes; without a
  // shared rail there is nothing to write.
  const bringBack = (projectKeys: ReadonlyArray<string>) => {
    if (rail === null) return;
    for (const change of projectsToBringBack(rail, projectKeys)) apply(change);
  };
  const sent = useAtomValue(sentThreadMessagesAtom);
  const bringBackSent = useEffectEvent((messages: ReadonlyArray<SentThreadMessage>) => {
    clearSentThreadMessages(messages);
    bringBack(messages.flatMap((message) => input.projectKeyOfSent(message) ?? []));
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a message sent from the composer, which cannot see project scopes, brings its hidden or snoozed project back, as on desktop
  useEffect(() => {
    if (sent.length > 0) bringBackSent(sent);
  }, [sent]);

  return {
    rail,
    canEdit: primary !== null && primary.connected && writable.has(primary.environmentId),
    apply,
    bringBack,
  };
}
