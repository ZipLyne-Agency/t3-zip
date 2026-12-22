import type { EnvironmentPromptOptimizeRequest } from "@t3tools/contracts";
import { useRef, useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { ToastProvider } from "../ui/toast";
import {
  ComposerOptimizeButton,
  type PromptOptimizeRequest,
  useComposerPromptOptimizer,
} from "./ComposerPromptOptimizer";

/** A rewrite that answers when the test says so, so the test can type while it is in flight. */
function pendingRewrites() {
  const requests: Array<EnvironmentPromptOptimizeRequest> = [];
  let answer: ((text: string) => void) | null = null;
  const request: PromptOptimizeRequest = (payload) =>
    new Promise((resolve) => {
      requests.push(payload);
      answer = (text) => resolve({ text });
    });
  return {
    request,
    requests,
    answer: (text: string) => answer?.(text),
    get waiting() {
      return answer !== null;
    },
  };
}

function Composer(props: { request: PromptOptimizeRequest }) {
  const [draft, setDraft] = useState("");
  const draftRef = useRef(draft);
  const formRef = useRef<HTMLFormElement>(null);
  const write = (text: string) => {
    draftRef.current = text;
    setDraft(text);
  };
  const optimizer = useComposerPromptOptimizer({
    request: props.request,
    draft,
    readDraft: () => draftRef.current,
    replaceDraft: (expected, next) => {
      if (draftRef.current !== expected) return false;
      write(next);
      return true;
    },
    targetProvider: "claudeAgent",
    targetModel: "claude-opus-5-6",
    disabled: false,
    formRef,
  });
  return (
    <form ref={formRef}>
      <textarea
        aria-label="Message"
        value={draft}
        onChange={(event) => write(event.target.value)}
      />
      <ComposerOptimizeButton
        busy={optimizer.busy}
        offersUndo={optimizer.offersUndo}
        disabled={draft.trim().length === 0}
        shortcutLabel={null}
        onOptimize={() => void optimizer.optimize()}
      />
    </form>
  );
}

async function renderComposer(request: PromptOptimizeRequest) {
  return render(
    <ToastProvider>
      <Composer request={request} />
    </ToastProvider>,
  );
}

it("rewrites the draft in place and the same button puts the original back", async () => {
  const rewrites = pendingRewrites();
  await using _screen = await renderComposer(rewrites.request);
  const message = page.getByRole("textbox", { name: "Message" });
  await userEvent.fill(message, "fix login");

  await userEvent.click(page.getByRole("button", { name: "Optimize prompt" }));
  await vi.waitFor(() => expect(rewrites.waiting).toBe(true));
  expect(rewrites.requests[0]).toMatchObject({
    prompt: "fix login",
    targetModel: "claude-opus-5-6",
  });
  await expect.element(page.getByRole("button", { name: "Stop optimizing" })).toBeVisible();

  rewrites.answer("Fix the login bug and say how you checked it.");
  await expect.element(message).toHaveValue("Fix the login bug and say how you checked it.");

  await userEvent.click(page.getByRole("button", { name: "Undo optimize" }));
  await expect.element(message).toHaveValue("fix login");
  await expect.element(page.getByRole("button", { name: "Optimize prompt" })).toBeVisible();
});

it("keeps what the user typed while the rewrite was on its way", async () => {
  const rewrites = pendingRewrites();
  await using _screen = await renderComposer(rewrites.request);
  const message = page.getByRole("textbox", { name: "Message" });
  await userEvent.fill(message, "fix login");

  await userEvent.click(page.getByRole("button", { name: "Optimize prompt" }));
  await vi.waitFor(() => expect(rewrites.waiting).toBe(true));
  await userEvent.fill(message, "fix login now");

  rewrites.answer("Fix the login bug.");
  await expect
    .element(page.getByText("The draft changed, so the rewrite wasn't applied"))
    .toBeVisible();
  await expect.element(message).toHaveValue("fix login now");
  await expect.element(page.getByRole("button", { name: "Optimize prompt" })).toBeVisible();
});

it("stops at once when pressed again", async () => {
  const rewrites = pendingRewrites();
  await using _screen = await renderComposer(rewrites.request);
  const message = page.getByRole("textbox", { name: "Message" });
  await userEvent.fill(message, "fix login");

  await userEvent.click(page.getByRole("button", { name: "Optimize prompt" }));
  await userEvent.click(page.getByRole("button", { name: "Stop optimizing" }));
  await expect.element(page.getByRole("button", { name: "Optimize prompt" })).toBeVisible();

  rewrites.answer("Fix the login bug.");
  await expect.element(message).toHaveValue("fix login");
});
