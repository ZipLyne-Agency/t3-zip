/**
 * T3 Zip: the add-on tools this device lets an app run without asking, per machine, chosen
 * with Always Allow and taken back in Settings.
 */
import * as Schema from "effect/Schema";

import {
  getLocalStorageItem,
  useLocalStorage,
  writeLocalStorageValue,
} from "./hooks/useLocalStorage";

const KEY = "t3zip:mcp-app-always-allowed:v1";
const Approvals = Schema.Array(
  Schema.Struct({ environmentId: Schema.String, server: Schema.String, tool: Schema.String }),
);
export type McpAppApproval = (typeof Approvals.Type)[number];

const NONE: ReadonlyArray<McpAppApproval> = [];

const stored = () => getLocalStorageItem(KEY, Approvals) ?? NONE;

const matches = (approval: McpAppApproval) => (other: McpAppApproval) =>
  other.environmentId === approval.environmentId &&
  other.server === approval.server &&
  other.tool === approval.tool;

export const isMcpAppToolAllowed = (approval: McpAppApproval) => stored().some(matches(approval));

export function allowMcpAppTool(approval: McpAppApproval) {
  if (!isMcpAppToolAllowed(approval)) {
    // Tells an open Settings page, which a bare storage write would not.
    writeLocalStorageValue(KEY, [...stored(), approval], NONE, Approvals);
  }
}

export function useMcpAppApprovals(environmentId: string) {
  const [approvals, setApprovals] = useLocalStorage(KEY, NONE, Approvals);
  return {
    approvals: approvals.filter((approval) => approval.environmentId === environmentId),
    revoke: (approval: McpAppApproval) =>
      setApprovals((current) => current.filter((other) => !matches(approval)(other))),
  };
}
