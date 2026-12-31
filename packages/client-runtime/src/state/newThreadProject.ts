import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { isManagedDriverAllowed } from "@t3tools/contracts/managedPolicy";
import { isProviderDriverKind } from "@t3tools/contracts/providerInstance";
import type { ServerConfig, ServerProvider } from "@t3tools/contracts/server";
import { resolveReportedProviderEnabled } from "@t3tools/contracts/settings";

import type { EnvironmentProject } from "./models.ts";
import {
  buildProjectGroups,
  deriveLogicalProjectKeyFromSettings,
  isPickableProjectMember,
  selectGroupDefaultProject,
  type ProjectGroupingSettings,
} from "./projectGrouping.ts";
import type { NewThreadEnvironments } from "./projectRail.ts";
import { isProviderSnapshotPickerReady } from "./providerInstanceDisplay.ts";

type ProviderSettings = Pick<
  ServerConfig["settings"],
  "providerInstances" | "projectSettingsOverrides"
>;

/**
 * A provider whose first check has not finished. Placeholders report it as not installed, or, for
 * one bundled with the server, without a version.
 */
const isAwaitingFirstCheck = ({ installed, status, version }: ServerProvider) =>
  status === "disabled" || (status === "warning" && (!installed || version === null));

/**
 * Whether the project's machine has a provider that can start a thread. Null while that is
 * unknown: the machine is not connected, or a provider's first check is still pending.
 */
export function projectHasReadyProvider(
  connected: boolean,
  config:
    | {
        readonly providers: ReadonlyArray<ServerProvider>;
        readonly settings?: ProviderSettings | undefined;
        readonly managedPolicy?: ServerConfig["managedPolicy"] | undefined;
      }
    | undefined,
  projectId: ProjectId,
): boolean | null {
  if (!connected || config === undefined) return null;
  const { managedPolicy, providers, settings } = config;
  const usable = providers.filter(
    (provider) =>
      (!isProviderDriverKind(provider.driver) ||
        isManagedDriverAllowed(managedPolicy, provider.driver)) &&
      (settings
        ? resolveReportedProviderEnabled(settings, projectId, provider)
        : provider.enabled) &&
      provider.availability !== "unavailable" &&
      provider.auth.status !== "unauthenticated",
  );
  if (usable.some(isProviderSnapshotPickerReady)) return true;
  return usable.some(isAwaitingFirstCheck) ? null : false;
}

/**
 * The checkout a new thread opens on when nobody picked a machine: `project`, unless its machine
 * has no ready provider and another of the group's `members` is on one that does.
 */
export function selectProjectWithProvider<TProject extends EnvironmentProject>(
  project: TProject,
  members: ReadonlyArray<TProject>,
  hasReadyProvider: (project: TProject) => boolean | null,
): TProject {
  if (hasReadyProvider(project) !== false) return project;
  return (
    selectGroupDefaultProject(
      members.filter(
        (member) =>
          member.environmentId !== project.environmentId &&
          isPickableProjectMember(member) &&
          hasReadyProvider(member) === true,
      ),
    ) ?? project
  );
}

/**
 * T3 Zip: the checkout among `members` on the machine the user chose for the project's new
 * threads, `project` itself when it is there. Null when that machine has no open copy.
 */
export function selectProjectOnEnvironment<TProject extends EnvironmentProject>(
  project: TProject | null,
  members: ReadonlyArray<TProject>,
  environmentId: EnvironmentId,
): TProject | null {
  const there = members.filter(
    (member) => member.environmentId === environmentId && isPickableProjectMember(member),
  );
  return (
    there.find((member) => member.id === project?.id) ?? selectGroupDefaultProject(there) ?? null
  );
}

/**
 * T3 Zip: where the user's choice in the project rail puts a new thread in `project`, or null
 * without one. The choice holds while its machine is offline, so the thread never quietly
 * starts on another one; the draft then says the machine is offline.
 */
export function resolveChosenNewThreadProject<TProject extends EnvironmentProject>(input: {
  readonly project: TProject;
  readonly projects: ReadonlyArray<TProject>;
  readonly settings: ProjectGroupingSettings;
  readonly newThreadEnvironments: NewThreadEnvironments;
}): TProject | null {
  const { newThreadEnvironments, project, projects, settings } = input;
  if (Object.keys(newThreadEnvironments).length === 0) return null;
  // The rail's own groups, whose keys the choices are stored under.
  const group = buildProjectGroups({ projects, settings }).find((candidate) =>
    candidate.memberProjectRefs.some(
      (ref) => ref.environmentId === project.environmentId && ref.projectId === project.id,
    ),
  );
  const environmentId = group && newThreadEnvironments[group.key];
  return group && environmentId
    ? selectProjectOnEnvironment(
        project,
        group.members.map((member) => member.project),
        environmentId,
      )
    : null;
}

/**
 * The checkout the user chose for the project's new threads, or else `selectProjectWithProvider`
 * over the checkouts `settings` group with `project`.
 */
export function resolveNewThreadProject<TProject extends EnvironmentProject>(input: {
  readonly project: TProject;
  readonly projects: ReadonlyArray<TProject>;
  readonly settings: ProjectGroupingSettings;
  readonly newThreadEnvironments?: NewThreadEnvironments;
  readonly hasReadyProvider: (project: TProject) => boolean | null;
}): TProject {
  const { hasReadyProvider, newThreadEnvironments = {}, project, projects, settings } = input;
  const chosen = resolveChosenNewThreadProject({
    project,
    projects,
    settings,
    newThreadEnvironments,
  });
  if (chosen !== null) return chosen;
  if (hasReadyProvider(project) !== false) return project;
  const groupKey = deriveLogicalProjectKeyFromSettings(project, settings);
  return selectProjectWithProvider(
    project,
    projects.filter(
      (candidate) => deriveLogicalProjectKeyFromSettings(candidate, settings) === groupKey,
    ),
    hasReadyProvider,
  );
}
