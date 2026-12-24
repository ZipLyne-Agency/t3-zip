import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { resolveNewThreadModelSelection } from "@t3tools/shared/usageLimits";

import { useComposerDraftStore } from "../composerDraftStore";
import { resolveProjectDefaultProviderModelSelection } from "../providerInstances";
import { readProject } from "../state/entities";
import { readEnvironment, readEnvironmentProviders } from "../state/environments";

/** The model a new thread in the project would start with, for threads started without a composer. */
export function newThreadModelSelection(projectRef: ScopedProjectRef) {
  const project = readProject(projectRef);
  const settings = readEnvironment(projectRef.environmentId)?.serverConfig?.settings;
  if (!settings) return null;
  const providers = readEnvironmentProviders(projectRef.environmentId) ?? [];
  const configured = resolveProjectSettings(settings, projectRef.projectId, project ?? undefined)
    .settings.defaultModelSelection;
  const { stickyActiveProvider, stickyModelSelectionByProvider } = useComposerDraftStore.getState();
  const lastPicked =
    stickyActiveProvider === null
      ? null
      : (stickyModelSelectionByProvider[stickyActiveProvider] ?? null);
  const wanted =
    configured ??
    lastPicked ??
    resolveProjectDefaultProviderModelSelection(providers, settings, projectRef.projectId);
  const resolution = resolveNewThreadModelSelection({
    defaultSelection: wanted,
    fallbackSelection: settings.fallbackModelSelection ?? null,
    providers,
    settings,
    projectId: projectRef.projectId,
    now: Date.now(),
  });
  return resolution.fallback ? resolution.selection : wanted;
}
