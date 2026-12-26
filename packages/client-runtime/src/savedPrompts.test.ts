import { DEFAULT_SAVED_PROMPTS, ServerSettings } from "@t3tools/contracts/settings";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  filterSavedPrompts,
  insertSavedPromptIntoDraft,
  makeSavedPromptId,
  removeSavedPrompt,
  restoreSavedPrompt,
  sameSavedPrompts,
  savedPromptPreview,
  upsertSavedPrompt,
} from "./savedPrompts.ts";

const decodeServerSettings = Schema.decodeSync(ServerSettings);

describe("savedPrompts", () => {
  it("ships all 10 default prompts with unique ids", () => {
    expect(DEFAULT_SAVED_PROMPTS).toHaveLength(10);
    const ids = new Set(DEFAULT_SAVED_PROMPTS.map((item) => item.id));
    expect(ids.size).toBe(10);
    for (const item of DEFAULT_SAVED_PROMPTS) {
      expect(item.title.trim().length).toBeGreaterThan(0);
      expect(item.prompt.trim().length).toBeGreaterThan(0);
    }
  });

  it("filters by title or body case-insensitively", () => {
    expect(filterSavedPrompts(DEFAULT_SAVED_PROMPTS, "")).toEqual(DEFAULT_SAVED_PROMPTS);
    const slop = filterSavedPrompts(DEFAULT_SAVED_PROMPTS, "slop");
    expect(slop.map((item) => item.id)).toEqual(["slop-audit"]);
    const blacksmith = filterSavedPrompts(DEFAULT_SAVED_PROMPTS, "BLACKSMITH");
    expect(blacksmith.map((item) => item.id)).toEqual(["make-ci-faster"]);
  });

  it("inserts into an empty draft or appends with a blank line", () => {
    expect(insertSavedPromptIntoDraft("", "Run audit")).toBe("Run audit");
    expect(insertSavedPromptIntoDraft("   \n ", "Run audit")).toBe("Run audit");
    expect(insertSavedPromptIntoDraft("Focus on apps/web.", "Run audit")).toBe(
      "Focus on apps/web.\n\nRun audit",
    );
  });

  it("adds, updates, removes, and restores saved prompts without dropping concurrent edits", () => {
    const added = upsertSavedPrompt(DEFAULT_SAVED_PROMPTS, {
      title: "Security Review",
      prompt: "Audit auth boundaries.",
    });
    expect(added).toHaveLength(11);
    expect(added[0]).toEqual({
      id: "security-review",
      title: "Security Review",
      prompt: "Audit auth boundaries.",
    });

    const updated = upsertSavedPrompt(added, {
      id: "security-review",
      title: "Security Audit",
      prompt: "Audit auth and session boundaries.",
    });
    expect(updated).toHaveLength(11);
    expect(updated[0]).toEqual({
      id: "security-review",
      title: "Security Audit",
      prompt: "Audit auth and session boundaries.",
    });

    const deleted = updated[2]!;
    const afterDelete = removeSavedPrompt(updated, deleted.id);
    // Simulate another edit arriving before Undo is clicked.
    const withLaterEdit = upsertSavedPrompt(afterDelete, {
      title: "Later Prompt",
      prompt: "Keep me on undo.",
    });
    const restored = restoreSavedPrompt(withLaterEdit, deleted, 2);
    expect(restored[2]).toEqual(deleted);
    expect(restored.some((item) => item.id === "later-prompt")).toBe(true);
    expect(
      sameSavedPrompts(removeSavedPrompt(updated, "security-review"), DEFAULT_SAVED_PROMPTS),
    ).toBe(true);
  });

  it("generates unique ids when titles collide", () => {
    const id = makeSavedPromptId("Slop Audit", DEFAULT_SAVED_PROMPTS);
    expect(id).toBe("slop-audit-2");
  });

  it("produces single-line previews truncated with an ellipsis", () => {
    expect(savedPromptPreview("Line 1\n\nLine 2", 40)).toBe("Line 1 Line 2");
    expect(savedPromptPreview("a".repeat(50), 20)).toBe(`${"a".repeat(19)}…`);
  });

  it("drops malformed or duplicate entries when decoding ServerSettings", () => {
    const decoded = decodeServerSettings({
      savedPrompts: [
        { id: "valid-1", title: "Valid", prompt: "Do work" },
        { id: "bad-blank", title: "   ", prompt: "Missing title" },
        { id: "valid-1", title: "Duplicate", prompt: "Should drop" },
        "not-an-object",
      ],
    });
    expect(decoded.savedPrompts).toEqual([{ id: "valid-1", title: "Valid", prompt: "Do work" }]);
  });
});
