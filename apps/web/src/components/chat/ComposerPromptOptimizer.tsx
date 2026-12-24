// T3 Zip: one press rewrites the composer draft for the model it will be sent to.
import { optimizeEnvironmentPrompt } from "@t3tools/client-runtime/voice-input";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { EnvironmentInternalError } from "@t3tools/contracts/environmentHttp";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  type EnvironmentPromptOptimizeRequest,
  type EnvironmentPromptOptimizeResult,
  PROMPT_OPTIMIZER_MAX_CONTEXT_LENGTH,
  PROMPT_OPTIMIZER_MAX_PROMPT_LENGTH,
} from "@t3tools/contracts/promptOptimizer";
import type { KeybindingCommand } from "@t3tools/contracts/keybindings";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { msg, useGT, useMessages } from "gt-react";
import { Undo2Icon, WandIcon } from "lucide-react";
import { use, useEffect, type PointerEvent, type RefObject } from "react";
import { create } from "zustand";

import { useStableCallback } from "../../hooks/useStableCallback";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { registerCommands } from "../../shortcuts/dispatcher";
import { runEnvironmentSpeech } from "../../speech/runEnvironmentSpeech";
import { useEnvironmentScope, usePreparedConnection } from "../../state/session";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import { BackgroundThreadContext, HiddenThreadContext } from "./backgroundThread";
import { isSideChatShortcutTarget } from "./useChatShortcuts";

export const OPTIMIZE_PROMPT_COMMAND: KeybindingCommand = "composer.optimizePrompt";

const isEnvironmentInternalError = Schema.is(EnvironmentInternalError);
const keepFocus = (event: PointerEvent) => event.preventDefault();

interface OptimizeJob {
  /** Set while the rewrite is on its way. */
  readonly running: AbortController | null;
  readonly undo: { readonly original: string; readonly rewritten: string } | null;
}

const IDLE: OptimizeJob = { running: null, undo: null };

// Kept per draft outside the composer, so a rewrite carries on while another thread is open.
const useOptimizeJobs = create<Readonly<Record<string, OptimizeJob>>>(() => ({}));
const setJob = (draftKey: string, job: OptimizeJob) =>
  useOptimizeJobs.setState({ [draftKey]: job });

type ReplaceDraft = (expected: string, next: string) => boolean;

/** The editor of each draft on screen, which a finished rewrite goes through. */
const openEditors = new Map<string, ReplaceDraft>();

/** The end of a reply holds its outcome, so a long reply keeps its last part. */
function latestReplyContext(reply: string | null | undefined): string | undefined {
  const text = reply?.trim();
  if (!text) return undefined;
  return text.length > PROMPT_OPTIMIZER_MAX_CONTEXT_LENGTH
    ? text.slice(text.length - PROMPT_OPTIMIZER_MAX_CONTEXT_LENGTH)
    : text;
}

export type PromptOptimizeRequest = (
  payload: EnvironmentPromptOptimizeRequest,
  signal: AbortSignal,
) => Promise<EnvironmentPromptOptimizeResult>;

/** Sends a rewrite to the environment's text generation model; null when it can't. */
export function useEnvironmentPromptOptimizeRequest(
  environmentId: EnvironmentId,
): PromptOptimizeRequest | null {
  const prepared = Option.getOrNull(usePreparedConnection(environmentId));
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  if (!prepared || !canOperate) return null;
  return (payload, signal) =>
    runEnvironmentSpeech(
      optimizeEnvironmentPrompt(prepared, payload, () => !signal.aborted),
      { signal },
    );
}

export interface ComposerPromptOptimizerInput {
  readonly request: PromptOptimizeRequest | null;
  /** Which draft the composer is showing. */
  readonly draftKey: string;
  /** The draft as last rendered; Undo is offered while it still reads as the rewrite. */
  readonly draft: string;
  /** The draft as the editor holds it right now, links included. */
  readonly readDraft: () => string;
  /** Replaces the whole draft only while it still reads `expected`; false when it changed. */
  readonly replaceDraft: ReplaceDraft;
  /** The saved draft, and a replace of it for when the composer has moved on to another one. */
  readonly readStoredDraft: () => string;
  readonly replaceStoredDraft: ReplaceDraft;
  readonly targetProvider: string;
  readonly targetModel: string;
  readonly projectName?: string | undefined;
  readonly threadTitle?: string | undefined;
  readonly readLatestReply?: (() => string | null) | undefined;
  readonly disabled: boolean;
  /** The composer form; the shortcut acts only on keys pressed inside it. */
  readonly formRef: RefObject<HTMLElement | null>;
}

export function useComposerPromptOptimizer(input: ComposerPromptOptimizerInput) {
  const m = useMessages();
  const { draftKey } = input;
  const { running, undo } = useOptimizeJobs((jobs) => jobs[draftKey] ?? IDLE);
  const busy = running !== null;
  const available = input.request !== null;
  // Until the draft is edited, the same button puts the original back.
  const offersUndo = !busy && undo !== null && input.draft === undo.rewritten;

  const replaceShown = useStableCallback(
    (key: string, expected: string, next: string) =>
      key === input.draftKey && input.replaceDraft(expected, next),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells a rewrite in flight which draft has an editor on screen
  useEffect(() => {
    const replace: ReplaceDraft = (expected, next) => replaceShown(draftKey, expected, next);
    openEditors.set(draftKey, replace);
    return () => {
      if (openEditors.get(draftKey) === replace) openEditors.delete(draftKey);
    };
  }, [draftKey, replaceShown]);

  const optimize = useStableCallback(async () => {
    if (running) {
      running.abort();
      setJob(draftKey, IDLE);
      return;
    }
    if (offersUndo) {
      if (!input.replaceDraft(undo.rewritten, undo.original))
        toastManager.add({
          type: "info",
          title: m(msg("The draft changed after optimizing, so it wasn't restored")),
        });
      setJob(draftKey, IDLE);
      return;
    }
    const original = input.readDraft();
    const request = input.request;
    if (!request || input.disabled || original.trim().length === 0) return;
    if (original.length > PROMPT_OPTIMIZER_MAX_PROMPT_LENGTH) {
      toastManager.add({
        type: "error",
        title: m(msg("This draft is too long to optimize")),
      });
      return;
    }
    const controller = new AbortController();
    const { replaceStoredDraft } = input;
    // The editor and the saved draft may spell a link or chip differently, so each keeps its own.
    const storedOriginal = input.readStoredDraft();
    setJob(draftKey, { running: controller, undo: null });
    const lastReply = latestReplyContext(input.readLatestReply?.());
    // Settled into a value first: the React Compiler skips hooks that use try/finally.
    const outcome = await request(
      {
        prompt: original,
        targetProvider: input.targetProvider,
        targetModel: input.targetModel,
        context: {
          ...(input.projectName ? { projectName: input.projectName.slice(0, 200) } : {}),
          ...(input.threadTitle ? { threadTitle: input.threadTitle.slice(0, 300) } : {}),
          ...(lastReply ? { lastReply } : {}),
        },
      },
      controller.signal,
    ).then(
      (result) => ({ ok: true as const, text: result.text }),
      (error: unknown) => ({ ok: false as const, error }),
    );
    if (controller.signal.aborted) return;
    setJob(draftKey, IDLE);
    if (!outcome.ok) {
      const detail = isEnvironmentInternalError(outcome.error) ? outcome.error.detail : undefined;
      toastManager.add({
        type: "error",
        title: m(msg("Couldn't optimize the prompt")),
        ...(detail ? { description: detail } : {}),
      });
      return;
    }
    const { text } = outcome;
    if (text.trim() === original.trim()) {
      toastManager.add({ type: "info", title: m(msg("Your prompt already reads well")) });
      return;
    }
    if (!openEditors.get(draftKey)?.(original, text) && !replaceStoredDraft(storedOriginal, text)) {
      toastManager.add({
        type: "info",
        title: m(msg("The draft changed, so the rewrite wasn't applied")),
      });
      return;
    }
    setJob(draftKey, { running: null, undo: { original, rewritten: text } });
  });

  const embedded = use(BackgroundThreadContext);
  const hiddenThread = use(HiddenThreadContext);
  const view = useOwnerWindow();
  const handleShortcut = useStableCallback((event: KeyboardEvent) => {
    const form = input.formRef.current;
    if (!form || !(event.target instanceof Node) || !form.contains(event.target)) return false;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) void optimize();
    return true;
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the optimize shortcut with the command registry while the composer is mounted
  useEffect(() => {
    if (hiddenThread) return;
    return registerCommands(
      { [OPTIMIZE_PROMPT_COMMAND]: handleShortcut },
      {
        capture: true,
        view,
        when: (event) => isSideChatShortcutTarget(event.target) === embedded,
      },
    );
  }, [embedded, handleShortcut, hiddenThread, view]);

  return { available, busy, offersUndo, optimize };
}

export function ComposerOptimizeButton(props: {
  busy: boolean;
  offersUndo: boolean;
  disabled: boolean;
  shortcutLabel: string | null;
  onOptimize: () => void;
}) {
  const gt = useGT();
  const label = props.busy
    ? gt`Stop optimizing`
    : props.offersUndo
      ? gt`Undo optimize`
      : gt`Optimize prompt`;
  return (
    <SharedTooltipTrigger
      render={
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label={label}
          aria-busy={props.busy ? true : undefined}
          disabled={!props.busy && !props.offersUndo && props.disabled}
          onPointerDown={keepFocus}
          onClick={props.onOptimize}
          className="shrink-0"
          data-testid="composer-optimize-prompt"
        />
      }
      label={`${label}${!props.busy && props.shortcutLabel ? ` (${props.shortcutLabel})` : ""}`}
    >
      {props.busy ? (
        <Spinner aria-hidden size="sm" />
      ) : props.offersUndo ? (
        <Undo2Icon />
      ) : (
        <WandIcon />
      )}
    </SharedTooltipTrigger>
  );
}
