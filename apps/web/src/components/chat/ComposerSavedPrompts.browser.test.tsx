import "../../index.css";

import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { SavedPromptEditorDialog } from "./ComposerSavedPrompts";

it("saving a prompt never submits an enclosing composer form", async () => {
  await page.viewport(900, 700);
  const onComposerSubmit = vi.fn((event: { preventDefault: () => void }) => {
    event.preventDefault();
  });
  const onSave = vi.fn();
  const onOpenChange = vi.fn();

  await using _screen = await render(
    <form onSubmit={onComposerSubmit}>
      <SavedPromptEditorDialog
        open
        initialPrompt={null}
        initialDraftText="Audit this codebase."
        onOpenChange={onOpenChange}
        onSave={onSave}
      />
    </form>,
  );

  await page.getByLabelText("Title").fill("Codebase Audit");
  await page.getByRole("button", { name: "Save Prompt", exact: true }).click();

  expect(onSave).toHaveBeenCalledWith({
    title: "Codebase Audit",
    prompt: "Audit this codebase.",
  });
  expect(onComposerSubmit).not.toHaveBeenCalled();
  expect(onOpenChange).toHaveBeenCalledWith(false);
});
