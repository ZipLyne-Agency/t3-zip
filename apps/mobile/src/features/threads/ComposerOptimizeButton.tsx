// T3 Zip: one press rewrites the composer draft for the model it will be sent to.
import { optimizeEnvironmentPrompt } from "@t3tools/client-runtime/voice-input";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { EnvironmentInternalError } from "@t3tools/contracts/environmentHttp";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { PROMPT_OPTIMIZER_MAX_PROMPT_LENGTH } from "@t3tools/contracts/promptOptimizer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { Pressable } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import * as Dialog from "../../components/ui/Dialog";
import { useAndroidControlSizing } from "../../components/ui/useAndroidControlSizing";
import { cn } from "../../lib/cn";
import { useEnvironmentScope, usePreparedConnection } from "../../state/session";
import { runSpeech } from "../voice-input/voiceDestination";

const isEnvironmentInternalError = Schema.is(EnvironmentInternalError);

/**
 * Optimize, and after a rewrite the same button offers Undo until the draft changes again, so the
 * original is one tap away without a toast.
 */
export function ComposerOptimizeButton(props: {
  readonly size?: "regular" | "large";
  readonly environmentId: EnvironmentId;
  readonly draft: string;
  /** The draft as stored right now, which may be newer than the last render. */
  readonly readDraft: () => string;
  /** Replaces the whole draft. */
  readonly onReplaceDraft: (text: string) => void;
  readonly targetProvider: string;
  readonly targetModel: string;
  readonly projectName?: string | undefined;
  readonly threadTitle?: string | undefined;
  readonly disabled: boolean;
}) {
  const gt = useGT();
  const { scale } = useAndroidControlSizing();
  const prepared = Option.getOrNull(usePreparedConnection(props.environmentId));
  const canOperate = useEnvironmentScope(props.environmentId, AuthOrchestrationOperateScope);
  const [busy, setBusy] = useState(false);
  const [undo, setUndo] = useState<{ original: string; rewritten: string } | null>(null);
  const running = useRef<AbortController | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- an optimize in flight ends when its composer unmounts
  useEffect(() => () => running.current?.abort(), []);

  if (!prepared || !canOperate) return null;
  const offersUndo = !busy && undo !== null && props.draft === undo.rewritten;
  const iconSize = Math.round((props.size === "large" ? 24 : 20) * scale);
  const disabled = !busy && !offersUndo && (props.disabled || props.draft.trim().length === 0);

  const optimize = async () => {
    if (running.current) {
      running.current.abort();
      running.current = null;
      setBusy(false);
      return;
    }
    if (offersUndo) {
      if (props.readDraft() === undo.rewritten) props.onReplaceDraft(undo.original);
      setUndo(null);
      return;
    }
    const original = props.draft;
    if (original.length > PROMPT_OPTIMIZER_MAX_PROMPT_LENGTH) {
      Dialog.alert(gt`This draft is too long to optimize`);
      return;
    }
    const controller = new AbortController();
    running.current = controller;
    setBusy(true);
    // Settled into a value first: the React Compiler skips components that use try/finally.
    const outcome = await runSpeech(
      optimizeEnvironmentPrompt(
        prepared,
        {
          prompt: original,
          targetProvider: props.targetProvider,
          targetModel: props.targetModel,
          context: {
            ...(props.projectName ? { projectName: props.projectName.slice(0, 200) } : {}),
            ...(props.threadTitle ? { threadTitle: props.threadTitle.slice(0, 300) } : {}),
          },
        },
        () => !controller.signal.aborted,
      ),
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
      Dialog.alert(gt`Couldn't optimize the prompt`, detail);
      return;
    }
    if (outcome.text.trim() === original.trim()) {
      Dialog.alert(gt`Your prompt already reads well`);
      return;
    }
    // Typing or sending during the request wins over the rewrite.
    if (props.readDraft() !== original) return;
    props.onReplaceDraft(outcome.text);
    setUndo({ original, rewritten: outcome.text });
  };

  return (
    <Pressable
      accessibilityLabel={
        busy ? gt`Stop optimizing` : offersUndo ? gt`Undo optimize` : gt`Optimize prompt`
      }
      accessibilityRole="button"
      accessibilityState={{ busy, disabled }}
      className={cn(
        "size-[44px] shrink-0 items-center justify-center",
        !disabled && "active:opacity-70",
      )}
      disabled={disabled}
      onPress={() => void optimize()}
      style={{ opacity: disabled ? 0.4 : 1 }}
    >
      {busy ? (
        <AppActivityIndicator size="small" colorClassName="accent-icon-muted" />
      ) : (
        <SymbolView
          name={offersUndo ? "arrow.uturn.backward" : "wand.and.rays"}
          size={iconSize}
          tintColorClassName="accent-icon"
          type="monochrome"
        />
      )}
    </Pressable>
  );
}
