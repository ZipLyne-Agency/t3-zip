import type { EnvironmentThreadShell } from "./models.ts";

/** How far back the rail's recent filter looks. */
export const RAIL_RECENT_WINDOW_MS = 24 * 60 * 60 * 1000;

type SentThread = Pick<
  EnvironmentThreadShell,
  "environmentId" | "projectId" | "latestUserMessageAt" | "latestUserAuthoredMessageAt"
>;

/**
 * Projects the user wrote a message in during the past 24 hours, by project group key. Messages
 * agents and schedules send in the user role don't count; a server too old to tell them apart
 * counts every one. Settled, muted and snoozed threads count like any other.
 */
export function recentRailProjectKeys(
  groups: Iterable<{
    readonly projectKey: string;
    readonly memberProjectRefs: ReadonlyArray<Pick<SentThread, "environmentId" | "projectId">>;
  }>,
  threads: Iterable<SentThread>,
  nowMs: number,
): ReadonlySet<string> {
  const sentIn = new Set<string>();
  for (const thread of threads) {
    const sentAt =
      thread.latestUserAuthoredMessageAt === undefined
        ? thread.latestUserMessageAt
        : thread.latestUserAuthoredMessageAt;
    if (sentAt !== null && nowMs - Date.parse(sentAt) < RAIL_RECENT_WINDOW_MS) {
      sentIn.add(`${thread.environmentId}:${thread.projectId}`);
    }
  }
  const recent = new Set<string>();
  for (const group of groups) {
    if (group.memberProjectRefs.some((ref) => sentIn.has(`${ref.environmentId}:${ref.projectId}`)))
      recent.add(group.projectKey);
  }
  return recent;
}
