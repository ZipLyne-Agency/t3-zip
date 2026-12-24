/**
 * T3 Zip: one manager thread per project, switched on per project. The server keeps which
 * thread it is (`projectManagers` setting) and sends it notes; this turns it on and off, and
 * sets it up the first time it is opened.
 */
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ProjectManagerSettings } from "@t3tools/contracts/settings";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import { PROJECT_MANAGER_BRIEF } from "@t3tools/shared/projectManager";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { useRouter } from "@tanstack/react-router";
import { msg, getMessages } from "gt-react";

import { newThreadModelSelection } from "../../lib/newThreadModelSelection";
import { newMessageId, newThreadId } from "../../lib/utils";
import { useServerConfigs } from "../../state/entities";
import { serverEnvironment } from "../../state/server";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { buildThreadRouteParams } from "../../threadRoutes";
import { stackedThreadToast, toastManager } from "../ui/toast";

/** Projects whose manager is being set up, so a second click cannot start a second one. */
const settingUp = new Set<string>();

async function reportFailure() {
  const resolve = await getMessages();
  toastManager.add(
    stackedThreadToast({
      type: "error",
      title: resolve(msg("Manager did not start")),
      description: resolve(msg("Check the project's default model, then try again.")),
    }),
  );
}

export interface ProjectManager {
  /** False for No Project and for servers that do not send notes. */
  readonly supported: boolean;
  readonly enabled: boolean;
  /** The manager's thread, once set up. */
  readonly threadId: ThreadId | null;
  readonly setEnabled: (enabled: boolean) => void;
  /** Opens the manager, setting it up first when it has no thread. */
  readonly open: () => void;
}

export function useProjectManager(group: SidebarProjectSnapshot | null): ProjectManager {
  const serverConfigs = useServerConfigs();
  const config = group === null ? undefined : serverConfigs.get(group.environmentId);
  const router = useRouter();
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: true });
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const pin = useOrchestrationCommand(threadEnvironment.pin, { reportFailure: false });
  const supported =
    group !== null && !group.isScratch && config?.environment.capabilities.projectManagers === true;
  const entry = supported ? config.settings.projectManagers[group.id] : undefined;

  const save = (next: ProjectManagerSettings) => {
    if (group === null) return;
    void updateSettings({
      environmentId: group.environmentId,
      input: { patch: { projectManagers: { [group.id]: next } } },
    });
  };

  const show = (threadRef: ScopedThreadRef) =>
    router.navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(threadRef) });

  const setUp = async () => {
    if (group === null) return;
    const projectRef = scopeProjectRef(group.environmentId, group.id);
    const modelSelection = newThreadModelSelection(projectRef);
    if (modelSelection === null || config === undefined) return reportFailure();
    const resolve = await getMessages();
    const threadId = newThreadId();
    const createdAt = new Date().toISOString();
    const runtimeMode = resolveProjectSettings(config.settings, group.id).settings
      .defaultRuntimeMode;
    const started = await startTurn({
      environmentId: group.environmentId,
      input: {
        threadId,
        message: {
          messageId: newMessageId(),
          role: "user",
          text: PROJECT_MANAGER_BRIEF,
          attachments: [],
        },
        modelSelection,
        runtimeMode,
        interactionMode: "default",
        bootstrap: {
          createThread: {
            projectId: group.id,
            title: resolve(msg("Manager")),
            modelSelection,
            runtimeMode,
            interactionMode: "default",
            branch: null,
            worktreePath: null,
            createdAt,
          },
        },
        createdAt,
      },
    });
    if (started._tag === "Failure") return reportFailure();
    save({ enabled: true, threadId, since: new Date().toISOString() });
    // Pinned, so it never settles on its own and the phone lists it at the top.
    void pin({ environmentId: group.environmentId, input: { threadId } });
    await show(scopeThreadRef(group.environmentId, threadId));
  };

  return {
    supported,
    enabled: entry?.enabled === true,
    threadId: entry?.threadId ?? null,
    setEnabled: (enabled) =>
      save({ enabled, threadId: entry?.threadId ?? null, since: new Date().toISOString() }),
    open: () => {
      if (group === null) return;
      // The server forgets a deleted manager, so a saved one is only ever opened.
      const threadId = entry?.threadId ?? null;
      if (threadId !== null) {
        void show(scopeThreadRef(group.environmentId, threadId));
        return;
      }
      if (settingUp.has(group.projectKey)) return;
      settingUp.add(group.projectKey);
      void setUp().finally(() => settingUp.delete(group.projectKey));
    },
  };
}
