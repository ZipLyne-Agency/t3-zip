import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import {
  executeAtomQuery,
  isAtomCommandOutcomeUnknown,
  runAtomCommand,
} from "@t3tools/client-runtime/state/runtime";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { T3_PROJECT_FILE_NAME } from "@t3tools/contracts/t3ProjectFile";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { parseT3ProjectFile } from "@t3tools/shared/t3ProjectFile";
import { resolveNewThreadModelSelection } from "@t3tools/shared/usageLimits";

import {
  buildModelOptions,
  resolveDefaultableModelSelection,
  resolveNewTaskModelSelection,
  serverConfigForCwd,
} from "../../lib/modelOptions";
import { buildProjectThreadStartTurnInput } from "../../lib/projectThreadStartTurn";
import { uuidv4 } from "../../lib/uuid";
import { appAtomRegistry } from "../../state/atom-registry";
import { projectEnvironment } from "../../state/projects";
import { environmentServerConfigsAtom } from "../../state/server";
import { threadEnvironment } from "../../state/threads";
import {
  stickyComposerModelSelectionAtom,
  waitForComposerDraftsLoaded,
} from "../../state/use-composer-drafts";
import { armAgentAwarenessLiveActivityForLocalWork } from "../agent-awareness/remoteRegistration";
import { waitForThreadShell } from "../threads/threadForkNavigation";

const PROJECT_FILE_WAIT_MS = 5_000;

async function readT3ProjectFile(project: EnvironmentProject) {
  const abort = new AbortController();
  // Without a limit, a stalled host would leave the link opening forever.
  const timer = setTimeout(() => abort.abort(), PROJECT_FILE_WAIT_MS);
  const result = await executeAtomQuery(
    appAtomRegistry,
    projectEnvironment.readFile({
      environmentId: project.environmentId,
      input: {
        cwd: project.workspaceRoot,
        relativePath: T3_PROJECT_FILE_NAME,
        allowMissing: true,
      },
    }),
    { reportFailure: false, reportDefect: false, signal: abort.signal },
  );
  clearTimeout(timer);
  if (result._tag === "Failure" || result.value.exists === false || result.value.truncated) {
    return null;
  }
  return parseT3ProjectFile(result.value.contents);
}

/** The model the new-task screen would open the project with. */
function newThreadModelSelection(
  project: EnvironmentProject,
  config: Parameters<typeof buildModelOptions>[0],
  configured: Parameters<typeof resolveDefaultableModelSelection>[1],
) {
  const projectDefault = resolveDefaultableModelSelection(config, configured, project.id);
  const sticky = resolveDefaultableModelSelection(
    config,
    appAtomRegistry.get(stickyComposerModelSelectionAtom),
    project.id,
  );
  return resolveNewThreadModelSelection({
    defaultSelection: resolveNewTaskModelSelection({
      draftSelection: null,
      projectDefaultSelection: projectDefault,
      stickySelection: sticky,
      modelOptions: buildModelOptions(config, projectDefault ?? sticky, undefined, project.id),
    }),
    explicitSelection: projectDefault ? null : sticky,
    fallbackSelection: config?.settings.fallbackModelSelection ?? null,
    providers: config?.providers ?? [],
    ...(config ? { settings: config.settings } : {}),
    projectId: project.id,
    now: Date.now(),
  }).selection;
}

/**
 * T3 Zip: starts a thread from a signed link, with the project's defaults. "refused" when nothing
 * started: the project makes new worktrees, whose base branch is chosen in the composer, or the
 * server refused. "unknown" when the connection dropped before the server answered.
 */
export async function startLinkedThread(
  project: EnvironmentProject,
  text: string,
): Promise<
  | { readonly status: "started"; readonly threadId: ThreadId }
  | { readonly status: "refused" | "unknown" }
> {
  const { environmentId } = project;
  try {
    await waitForComposerDraftsLoaded();
  } catch {
    return { status: "refused" };
  }
  const projectFile = await readT3ProjectFile(project);
  const config = serverConfigForCwd(
    appAtomRegistry.get(environmentServerConfigsAtom).get(environmentId),
    project.workspaceRoot,
  );
  if (!config) return { status: "refused" };
  const { settings } = resolveProjectSettings(config.settings, project.id, project, projectFile);
  const modelSelection = newThreadModelSelection(project, config, settings.defaultModelSelection);
  if (settings.defaultThreadEnvMode !== "local" || modelSelection === null) {
    return { status: "refused" };
  }

  const threadId = ThreadId.make(uuidv4());
  const input = buildProjectThreadStartTurnInput({
    projectId: project.id,
    projectCwd: project.workspaceRoot,
    threadId,
    commandId: uuidv4(),
    messageId: uuidv4(),
    createdAt: new Date().toISOString(),
    text,
    uploadedAttachments: [],
    modelSelection,
    runtimeMode: settings.defaultRuntimeMode,
    interactionMode: "default",
    workspaceMode: "local",
    branch: null,
    worktreePath: null,
    startFromOrigin: false,
  });
  const result = await runAtomCommand(
    appAtomRegistry,
    threadEnvironment.startTurn,
    { environmentId, input },
    { reportFailure: false },
  );
  const arrived = await (result._tag === "Success" || isAtomCommandOutcomeUnknown(result)
    ? waitForThreadShell({ environmentId, threadId })
    : false);
  if (result._tag === "Failure" && !arrived) {
    return { status: isAtomCommandOutcomeUnknown(result) ? "unknown" : "refused" };
  }
  armAgentAwarenessLiveActivityForLocalWork({
    environmentId,
    threadTitle: input.titleSeed,
    projectTitle: project.title,
  });
  return { status: "started", threadId };
}
