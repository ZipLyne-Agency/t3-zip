import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { deriveThreadTitleSeed } from "@t3tools/client-runtime/operations";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { useNavigate } from "@tanstack/react-router";

import { newThreadModelSelection } from "~/lib/newThreadModelSelection";
import { readT3ProjectFile } from "~/lib/t3ProjectFileDefaults";
import { newMessageId, newThreadId } from "~/lib/utils";
import { readEnvironment } from "~/state/environments";
import { threadEnvironment } from "~/state/threads";
import { threadTriagePermitted, useOrchestrationCommand } from "~/state/use-orchestration-command";
import { buildThreadRouteParams } from "~/threadRoutes";

/**
 * T3 Zip: starts a thread from a signed link, with the project's defaults, and opens it. False
 * when nothing started: the project makes new worktrees, whose base branch and setup commands
 * are chosen in the composer, or the server refused.
 */
export function useStartLinkedThread() {
  const navigate = useNavigate();
  const startTurn = useOrchestrationCommand(
    threadEnvironment.startTurn,
    { reportFailure: false },
    // A link can open the app, so it can arrive before the host has said what this client may do.
    // The server checks again.
    threadTriagePermitted,
  );

  return async (project: EnvironmentProject, text: string): Promise<boolean> => {
    const { environmentId } = project;
    const serverSettings = readEnvironment(environmentId)?.serverConfig?.settings;
    const modelSelection = newThreadModelSelection(scopeProjectRef(environmentId, project.id));
    if (!serverSettings || modelSelection === null) return false;
    const { defaultThreadEnvMode, defaultRuntimeMode: runtimeMode } = resolveProjectSettings(
      serverSettings,
      project.id,
      project,
      // Without a limit, a stalled host would leave the link opening forever.
      await readT3ProjectFile(environmentId, project.workspaceRoot, AbortSignal.timeout(5_000)),
    ).settings;
    if (defaultThreadEnvMode !== "local") return false;

    const threadId = newThreadId();
    const createdAt = new Date().toISOString();
    // The same text in both, which tells the server to write a better title.
    const title = deriveThreadTitleSeed({ text, attachments: [], fallbackLabels: [] });
    const started = await startTurn({
      environmentId,
      input: {
        threadId,
        message: { messageId: newMessageId(), role: "user", text, attachments: [] },
        modelSelection,
        titleSeed: title,
        runtimeMode,
        interactionMode: "default",
        bootstrap: {
          createThread: {
            projectId: project.id,
            title,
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
    if (started._tag === "Failure") return false;
    await navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(environmentId, threadId)),
      replace: true,
    });
    return true;
  };
}
