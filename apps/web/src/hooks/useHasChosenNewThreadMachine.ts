import { resolveChosenNewThreadProject } from "@t3tools/client-runtime/state/new-thread-project";
import { selectProjectGroupingSettings } from "@t3tools/client-runtime/state/project-grouping";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";

import { useProjectRailStore } from "../components/rail/railStore";
import { useProjects } from "../state/entities";
import { useClientSettings } from "./useSettings";

/** T3 Zip: whether the user chose a machine, one the project is open on, for its new threads. */
export function useHasChosenNewThreadMachine(project: EnvironmentProject | null): boolean {
  const projects = useProjects();
  const settings = useClientSettings(selectProjectGroupingSettings);
  const newThreadEnvironments = useProjectRailStore((store) => store.newThreadEnvironments);
  return (
    project !== null &&
    resolveChosenNewThreadProject({ project, projects, settings, newThreadEnvironments }) !== null
  );
}
