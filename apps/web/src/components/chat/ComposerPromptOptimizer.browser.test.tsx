import type { EnvironmentPromptOptimizeRequest } from "@t3tools/contracts/promptOptimizer";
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

/** One composer over two threads' drafts, as the app keeps one while the thread changes. */
function Composer(props: { request: PromptOptimizeRequest; id: number }) {
  const [thread, setThread] = useState("first");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const stored = useRef<Record<string, string>>({});
  const threadRef = useRef(thread);
  const formRef = useRef<HTMLFormElement>(null);
  const draft = drafts[thread] ?? "";
  const writeTo = (key: string, text: string) => {
    stored.current = { ...stored.current, [key]: text };
    setDrafts(stored.current);
  };
  const write = (text: string) => writeTo(threadRef.current, text);
  const replaceIn = (key: string, expected: string, next: string) => {
    if ((stored.current[key] ?? "") !== expected) return false;
    writeTo(key, next);
    return true;
  };
  const optimizer = useComposerPromptOptimizer({
    request: props.request,
    draftKey: `${props.id}:${thread}`,
    draft,
    readDraft: () => stored.current[threadRef.current] ?? "",
    replaceDraft: (expected, next) => replaceIn(threadRef.current, expected, next),
    readStoredDraft: () => stored.current[thread] ?? "",
    replaceStoredDraft: (expected, next) => replaceIn(thread, expected, next),
    targetProvider: "claudeAgent",
    targetModel: "claude-opus-5-6",
    disabled: false,
    formRef,
  });
  return (
    <form ref={formRef}>
      <button
        type="button"
        onClick={() => {
          threadRef.current = threadRef.current === "first" ? "second" : "first";
          setThread(threadRef.current);
        }}
      >
        Switch thread
      </button>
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

let composers = 0;
async function renderComposer(request: PromptOptimizeRequest) {
  // Jobs outlive a composer, so each test names its own drafts.
  composers += 1;
  return render(
    <ToastProvider>
      <Composer request={request} id={composers} />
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

it("finishes a rewrite after the user moves to another thread", async () => {
  const rewrites = pendingRewrites();
  await using _screen = await renderComposer(rewrites.request);
  const message = page.getByRole("textbox", { name: "Message" });
  const other = page.getByRole("button", { name: "Switch thread" });
  await userEvent.fill(message, "fix login");
  await userEvent.click(page.getByRole("button", { name: "Optimize prompt" }));
  await vi.waitFor(() => expect(rewrites.waiting).toBe(true));

  await userEvent.click(other);
  await userEvent.fill(message, "another thought");
  await expect.element(page.getByRole("button", { name: "Optimize prompt" })).toBeEnabled();
  rewrites.answer("Fix the login redirect.");
  await expect.element(message).toHaveValue("another thought");

  await userEvent.click(other);
  await expect.element(message).toHaveValue("Fix the login redirect.");
  await userEvent.click(page.getByRole("button", { name: "Undo optimize" }));
  await expect.element(message).toHaveValue("fix login");
});
