/**
 * The shared rail as this phone holds it: the primary environment's setting with this device's
 * unconfirmed write over it. The drawer edits it (`useProjectDrawerRail`) and a new thread reads
 * the machine chosen for its project from it.
 */
import type { EnvironmentPresentation } from "@t3tools/client-runtime/connection";
import type { NewThreadEnvironments } from "@t3tools/client-runtime/state/project-rail";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";

import { appAtomRegistry } from "../../state/atom-registry";
import { environmentPresentations } from "../../state/presentation";
import {
  effectiveProjectRail,
  primaryProjectRail,
  type EnvironmentProjectRail,
  type SharedProjectRail,
} from "./project-drawer";

/**
 * Environments with settings, connected or remembered from the last connection, and the rail
 * those settings hold, in the catalog's order. Reading the remembered rail keeps folders in
 * place while the phone reconnects; writes wait for a live connection.
 */
function railsFromPresentations(
  presentations: ReadonlyMap<EnvironmentId, EnvironmentPresentation>,
): Array<{
  readonly environmentId: EnvironmentId;
  readonly rail: SharedProjectRail | undefined;
  readonly connected: boolean;
}> {
  return [...presentations].flatMap(([environmentId, presentation]) =>
    presentation.serverConfig
      ? [
          {
            environmentId,
            rail: presentation.serverConfig.settings.projectRail,
            connected: presentation.connection.phase === "connected",
          },
        ]
      : [],
  );
}

type PendingRail = { readonly base: string | null; readonly rail: SharedProjectRail };

/** Writes this device sent and the server has not echoed yet, by environment. */
export const pendingRailsAtom = Atom.make<ReadonlyMap<EnvironmentId, PendingRail>>(new Map()).pipe(
  Atom.keepAlive,
);

export function setPendingRail(environmentId: EnvironmentId, pending: PendingRail | null) {
  const next = new Map(appAtomRegistry.get(pendingRailsAtom));
  if (pending === null) next.delete(environmentId);
  else next.set(environmentId, pending);
  appAtomRegistry.set(pendingRailsAtom, next);
}

/** The primary environment's rail, with this device's unconfirmed write over it. */
export function primaryRail(
  presentations: ReadonlyMap<EnvironmentId, EnvironmentPresentation>,
  pending: ReadonlyMap<EnvironmentId, PendingRail>,
):
  | (EnvironmentProjectRail<EnvironmentId> & {
      readonly server: SharedProjectRail;
      readonly connected: boolean;
    })
  | null {
  const rails = railsFromPresentations(presentations);
  const primary = primaryProjectRail(rails);
  if (primary === null) return null;
  const connected = rails.some(
    (entry) => entry.environmentId === primary.environmentId && entry.connected,
  );
  const rail = effectiveProjectRail(primary.rail, pending.get(primary.environmentId) ?? null);
  return rail
    ? { environmentId: primary.environmentId, rail, server: primary.rail, connected }
    : null;
}

const NO_NEW_THREAD_ENVIRONMENTS: NewThreadEnvironments = {};

/** The machine chosen for each project's new threads, by project scope key. */
export function readNewThreadEnvironments(): NewThreadEnvironments {
  const primary = primaryRail(
    appAtomRegistry.get(environmentPresentations.presentationsAtom),
    appAtomRegistry.get(pendingRailsAtom),
  );
  return primary?.rail.newThreadEnvironments ?? NO_NEW_THREAD_ENVIRONMENTS;
}
