import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import {
  projectHasReadyProvider,
  resolveChosenNewThreadProject,
  resolveNewThreadProject,
} from "@t3tools/client-runtime/state/new-thread-project";
import { selectProjectGroupingSettings } from "@t3tools/client-runtime/state/project-grouping";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";

import { useProjectRailStore } from "../components/rail/railStore";
import { getClientSettings } from "../hooks/useSettings";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readProject, readProjects } from "../state/entities";
import { environmentSummaries } from "../state/presentation";
import { environmentServerConfigsAtom } from "../state/server";
import { readEnvironmentScope } from "../state/session";

/** Where a new thread opens when the user named `project` but not a machine. */
export function readNewThreadProject(project: EnvironmentProject): EnvironmentProject {
  const configs = appAtomRegistry.get(environmentServerConfigsAtom);
  const connectedIds = appAtomRegistry.get(environmentSummaries.connectedEnvironmentIdsAtom);
  return resolveNewThreadProject({
    project,
    projects: readProjects(),
    settings: selectProjectGroupingSettings(getClientSettings()),
    newThreadEnvironments: useProjectRailStore.getState().newThreadEnvironments,
    hasReadyProvider: ({ environmentId, id }) =>
      projectHasReadyProvider(
        connectedIds.includes(environmentId) &&
          readEnvironmentScope(environmentId, AuthOrchestrationOperateScope),
        configs.get(environmentId),
        id,
      ),
  });
}

/** T3 Zip: whether `project` is on the machine the user chose for its project's new threads. */
export function isOnChosenNewThreadMachine(project: EnvironmentProject): boolean {
  const chosen = resolveChosenNewThreadProject({
    project,
    projects: readProjects(),
    settings: selectProjectGroupingSettings(getClientSettings()),
    newThreadEnvironments: useProjectRailStore.getState().newThreadEnvironments,
  });
  return chosen?.environmentId === project.environmentId;
}

export function readNewThreadProjectRef(projectRef: ScopedProjectRef): ScopedProjectRef {
  const project = readProject(projectRef);
  if (project === null) return projectRef;
  const target = readNewThreadProject(project);
  return target === project ? projectRef : scopeProjectRef(target.environmentId, target.id);
}
