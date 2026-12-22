// T3 Zip: one press rewrites the composer draft for the model it will be sent to.
import { optimizeEnvironmentPrompt } from "@t3tools/client-runtime/voice-input";
import {
  AuthOrchestrationOperateScope,
  EnvironmentInternalError,
  type EnvironmentId,
  type EnvironmentPromptOptimizeRequest,
  type EnvironmentPromptOptimizeResult,
  type KeybindingCommand,
  PROMPT_OPTIMIZER_MAX_CONTEXT_LENGTH,
  PROMPT_OPTIMIZER_MAX_PROMPT_LENGTH,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { msg, useGT, useMessages } from "gt-react";
import { Undo2Icon, WandIcon } from "lucide-react";
import { use, useEffect, useRef, useState, type PointerEvent, type RefObject } from "react";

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
  /** The draft as last rendered; Undo is offered while it still reads as the rewrite. */
  readonly draft: string;
  /** The draft as the editor holds it right now, links included. */
  readonly readDraft: () => string;
  /** Replaces the whole draft only while it still reads `expected`; false when it changed. */
  readonly replaceDraft: (expected: string, next: string) => boolean;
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
  const [busy, setBusy] = useState(false);
  const [undo, setUndo] = useState<{ original: string; rewritten: string } | null>(null);
  const running = useRef<AbortController | null>(null);
  const available = input.request !== null;
  // Until the draft is edited, the same button puts the original back.
  const offersUndo = !busy && undo !== null && input.draft === undo.rewritten;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- an optimize in flight ends when its composer unmounts
  useEffect(() => () => running.current?.abort(), []);

  const optimize = useStableCallback(async () => {
    if (running.current) {
      running.current.abort();
      running.current = null;
      setBusy(false);
      return;
    }
    if (offersUndo) {
      if (!input.replaceDraft(undo.rewritten, undo.original))
        toastManager.add({
          type: "info",
          title: m(msg("The draft changed after optimizing, so it wasn't restored")),
        });
      setUndo(null);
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
    running.current = controller;
    setBusy(true);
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
    running.current = null;
    setBusy(false);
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
    if (!input.replaceDraft(original, text)) {
      toastManager.add({
        type: "info",
        title: m(msg("The draft changed, so the rewrite wasn't applied")),
      });
      return;
    }
    setUndo({ original, rewritten: text });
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
