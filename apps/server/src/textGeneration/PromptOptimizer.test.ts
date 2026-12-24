import { describe, expect, it } from "@effect/vitest";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";

import {
  buildPromptOptimizerPrompt,
  promptGuideFamily,
  resolvePromptOptimizerModelSelection,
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

describe("resolvePromptOptimizerModelSelection", () => {
  const provider = (
    instanceId: string,
    driver: string,
    model: string,
    overrides: Partial<ServerProvider> = {},
  ): ServerProvider => ({
    instanceId: ProviderInstanceId.make(instanceId),
    driver: ProviderDriverKind.make(driver),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-12-22T00:00:00.000Z",
    models: [{ slug: model, name: model, isCustom: false, capabilities: null }],
    slashCommands: [],
    skills: [],
    ...overrides,
  });
  const fallback = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-6-luna" };
  const resolve = (providers: ReadonlyArray<ServerProvider>, preferred?: string) =>
    resolvePromptOptimizerModelSelection({
      providers,
      preferredInstanceId: preferred ? ProviderInstanceId.make(preferred) : undefined,
      fallback,
      now: 0,
    });
  const codex = provider("codex", "codex", "gpt-6.3-astra");
  const claude = provider("claudeAgent", "claudeAgent", "claude-opus-5-6");

  it("writes with Opus 5.6 at medium effort, on the thread default's account", () => {
    const work = provider("claude_work", "claudeAgent", "claude-opus-5-6");
    expect(resolve([codex, claude, work], "claude_work")).toEqual({
      instanceId: "claude_work",
      model: "claude-opus-5-6",
      options: [{ id: "effort", value: "medium" }],
    });
    expect(resolve([codex, claude]).instanceId).toBe("claudeAgent");
  });

  it("uses Astra when Claude cannot run", () => {
    const signedOut = provider("claudeAgent", "claudeAgent", "claude-opus-5-6", {
      auth: { status: "unauthenticated" },
    });
    const exhausted = provider("claude_work", "claudeAgent", "claude-opus-5-6", {
      usageLimits: {
        checkedAt: "1970-01-01T00:00:00Z",
        windows: [{ id: "session", kind: "session", label: "Session", usedPercent: 100 }],
      },
    });
    expect(resolve([signedOut, exhausted, codex])).toEqual({
      instanceId: "codex",
      model: "gpt-6.3-astra",
      options: [{ id: "reasoningEffort", value: "medium" }],
    });
  });

  it("keeps the text generation model when neither is set up", () => {
    expect(resolve([provider("opencode", "opencode", "local")])).toBe(fallback);
  });
});
