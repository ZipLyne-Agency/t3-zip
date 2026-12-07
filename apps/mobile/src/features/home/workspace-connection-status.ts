import * as Workspace from "@t3tools/client-runtime/state/workspace";

import { m } from "../../i18n/messages";
import type { WorkspaceState } from "../../state/workspaceModel";

export interface WorkspaceConnectionStatusPresentation
  extends Workspace.WorkspaceConnectionStatusPresentation {
  /** T3 Zip: offline, reconnecting or failing; false while the shell only loads or syncs threads. */
  readonly connectionTrouble: boolean;
}

/** T3 Zip: mirrors the shared label's order; everything but the loading and syncing labels is trouble. */
function hasConnectionTrouble(state: WorkspaceState): boolean {
  if (state.networkStatus === "offline") return true;
  if (state.hasReadyEnvironment && state.hasSyncingConnectedEnvironment) return false;
  if (state.connectingEnvironments.length > 0) return true;
  if (state.connectionError !== null) return true;
  return !state.hasPendingShellSnapshot;
}

export function workspaceConnectionStatusPresentation(
  state: WorkspaceState,
  resolve = m,
): WorkspaceConnectionStatusPresentation | null {
  const presentation = Workspace.workspaceConnectionStatusPresentation(state, resolve);
  if (presentation === null) return null;
  return { ...presentation, connectionTrouble: hasConnectionTrouble(state) };
}
