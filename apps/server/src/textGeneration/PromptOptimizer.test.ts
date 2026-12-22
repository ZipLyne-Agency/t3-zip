import { describe, expect, it } from "@effect/vitest";

import {
  buildPromptOptimizerPrompt,
  promptGuideFamily,
  restoreDroppedReferences,
} from "./PromptOptimizer.ts";

describe("promptGuideFamily", () => {
  it("picks the guide for the model the draft goes to", () => {
    expect(promptGuideFamily("claudeAgent", "claude-opus-5-6")).toBe("claude-opus-5-6");
    expect(promptGuideFamily("claudeAgent", "claude-sonnet-5-6")).toBe("claude");
    expect(promptGuideFamily("codex", "gpt-6.3-astra")).toBe("gpt");
    expect(promptGuideFamily("antigravity", "gemini-4-neon")).toBe("gemini");
    expect(promptGuideFamily("opencode", "some-local-model")).toBe("general");
  });
});

describe("buildPromptOptimizerPrompt", () => {
  it("carries the draft, the target model and the context", () => {
    const prompt = buildPromptOptimizerPrompt({
      prompt: "fix the login bug [log](t3-context://v1/file/ctx_abc)",
      targetProvider: "claudeAgent",
      targetModel: "claude-opus-5-6",
      context: { projectName: "Makom", threadTitle: "Login fails", lastReply: "The fix above" },
    });
    expect(prompt).toContain(
      "<draft>\nfix the login bug [log](t3-context://v1/file/ctx_abc)\n</draft>",
    );
    expect(prompt).toContain('model "claude-opus-5-6"');
    expect(prompt).toContain("Project: Makom");
    expect(prompt).toContain("Thread: Login fails");
    expect(prompt).toContain("<latest_reply>\nThe fix above\n</latest_reply>");
  });

  it("leaves out context it was not given", () => {
    const prompt = buildPromptOptimizerPrompt({
      prompt: "hello",
      targetProvider: "codex",
      targetModel: "gpt-6.3-astra",
      context: {},
    });
    expect(prompt).not.toContain("Context:");
  });
});

describe("restoreDroppedReferences", () => {
  const original =
    "Look at ![shot](t3-context://v1/image/ctx_1) and [notes](t3-context://v1/file/ctx_2) please";

  it("keeps a rewrite that kept every attachment", () => {
    const rewritten =
      "Review ![shot](t3-context://v1/image/ctx_1) with [notes](t3-context://v1/file/ctx_2).";
    expect(restoreDroppedReferences(original, rewritten)).toBe(rewritten);
  });

  it("puts back attachments the rewrite dropped, in their original order", () => {
    expect(restoreDroppedReferences(original, "Review the screenshot.")).toBe(
      "Review the screenshot.\n\n![shot](t3-context://v1/image/ctx_1) [notes](t3-context://v1/file/ctx_2)",
    );
  });
});
