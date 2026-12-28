import * as Workspace from "@t3tools/client-runtime/state/workspace";

import { mSource } from "gt-react-native";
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
  resolve = mSource,
  syncingRows = false,
  quietSync = false,
): WorkspaceConnectionStatusPresentation | null {
  const presentation = Workspace.workspaceConnectionStatusPresentation(
    state,
    resolve,
    syncingRows,
    quietSync,
  );
  if (presentation === null) return null;
  return {
    ...presentation,
    // Rows checking in is a sync status, never trouble.
    connectionTrouble: !presentation.syncing && hasConnectionTrouble(state),
  };
}
