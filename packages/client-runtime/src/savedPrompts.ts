// T3 Zip: reusable saved prompts stored in server settings and shared across desktop, web, and mobile.
import { MAX_SAVED_PROMPTS, type SavedPromptSetting } from "@t3tools/contracts/settings";

export function filterSavedPrompts(
  prompts: ReadonlyArray<SavedPromptSetting>,
  query: string,
): ReadonlyArray<SavedPromptSetting> {
  const needle = query.trim().toLowerCase();
  if (!needle) return prompts;
  return prompts.filter(
    (item) =>
      item.title.toLowerCase().includes(needle) || item.prompt.toLowerCase().includes(needle),
  );
}

export function insertSavedPromptIntoDraft(currentDraft: string, savedPrompt: string): string {
  const trimmedSaved = savedPrompt.trim();
  if (!trimmedSaved) return currentDraft;
  if (currentDraft.trim().length === 0) {
    return trimmedSaved;
  }
  return `${currentDraft.trimEnd()}\n\n${trimmedSaved}`;
}

export function savedPromptPreview(prompt: string, maxChars = 110): string {
  const collapsed = prompt.trim().replace(/\s+/g, " ");
  if (collapsed.length <= maxChars) return collapsed;
  return `${collapsed.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

export function makeSavedPromptId(
  title: string,
  existing: ReadonlyArray<SavedPromptSetting>,
): string {
  const used = new Set(existing.map((item) => item.id));
  const base =
    title
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "prompt";
  if (!used.has(base)) return base;
  let index = 2;
  while (used.has(`${base}-${index}`)) {
    index += 1;
  }
  return `${base}-${index}`;
}

export function upsertSavedPrompt(
  prompts: ReadonlyArray<SavedPromptSetting>,
  input: {
    readonly id?: string | undefined;
    readonly title: string;
    readonly prompt: string;
  },
): ReadonlyArray<SavedPromptSetting> {
  const title = input.title.trim();
  const prompt = input.prompt.trim();
  if (!title || !prompt) return prompts;

  if (input.id) {
    const existingIndex = prompts.findIndex((item) => item.id === input.id);
    if (existingIndex >= 0) {
      return prompts.map((item, idx) =>
        idx === existingIndex ? { id: item.id, title, prompt } : item,
      );
    }
  }

  if (prompts.length >= MAX_SAVED_PROMPTS) {
    return prompts;
  }

  const id = input.id?.trim() || makeSavedPromptId(title, prompts);
  return [{ id, title, prompt }, ...prompts];
}

export function removeSavedPrompt(
  prompts: ReadonlyArray<SavedPromptSetting>,
  id: string,
): ReadonlyArray<SavedPromptSetting> {
  return prompts.filter((item) => item.id !== id);
}

export function restoreSavedPrompt(
  prompts: ReadonlyArray<SavedPromptSetting>,
  item: SavedPromptSetting,
  index: number,
): ReadonlyArray<SavedPromptSetting> {
  if (prompts.some((candidate) => candidate.id === item.id)) {
    return prompts;
  }
  if (prompts.length >= MAX_SAVED_PROMPTS) {
    return prompts;
  }
  const clampedIndex = Math.max(0, Math.min(index, prompts.length));
  return [...prompts.slice(0, clampedIndex), item, ...prompts.slice(clampedIndex)];
}

export function sameSavedPrompts(
  left: ReadonlyArray<SavedPromptSetting>,
  right: ReadonlyArray<SavedPromptSetting>,
): boolean {
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i += 1) {
    const a = left[i]!;
    const b = right[i]!;
    if (a.id !== b.id || a.title !== b.title || a.prompt !== b.prompt) {
      return false;
    }
  }
  return true;
}
