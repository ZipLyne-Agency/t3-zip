import * as Schema from "effect/Schema";

/**
 * T3 Zip: rewrites a composer draft into a stronger prompt for the model the thread will send it
 * to. One request per press; the server runs it on the text generation model.
 */
export const PROMPT_OPTIMIZER_MAX_PROMPT_LENGTH = 20_000;
export const PROMPT_OPTIMIZER_MAX_CONTEXT_LENGTH = 4_000;

export const EnvironmentPromptOptimizeRequest = Schema.Struct({
  prompt: Schema.String.check(Schema.isMaxLength(PROMPT_OPTIMIZER_MAX_PROMPT_LENGTH)),
  /** The model the thread sends to, such as `claude-opus-5-6` or `gpt-6.3-astra`. */
  targetModel: Schema.String.check(Schema.isMaxLength(200)),
  /** The provider driver kind, such as `claudeAgent` or `codex`. */
  targetProvider: Schema.String.check(Schema.isMaxLength(100)),
  context: Schema.Struct({
    projectName: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
    threadTitle: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(300))),
    /** The thread's latest assistant reply, trimmed, so "do that" can be spelled out. */
    lastReply: Schema.optionalKey(
      Schema.String.check(Schema.isMaxLength(PROMPT_OPTIMIZER_MAX_CONTEXT_LENGTH)),
    ),
  }),
});
export type EnvironmentPromptOptimizeRequest = typeof EnvironmentPromptOptimizeRequest.Type;

export const EnvironmentPromptOptimizeResult = Schema.Struct({ text: Schema.String });
export type EnvironmentPromptOptimizeResult = typeof EnvironmentPromptOptimizeResult.Type;
