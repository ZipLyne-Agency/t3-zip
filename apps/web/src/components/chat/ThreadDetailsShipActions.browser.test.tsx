import "../../index.css";

import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { ToastProvider } from "../ui/toast";
import { SHIP_ACTIONS, ThreadDetailsShipActions } from "./ThreadDetailsShipActions";

describe("ThreadDetailsShipActions", () => {
  it("renders all four ship buttons and sends a distinct prompt for each", async () => {
    const sent: Array<string> = [];
    const onSendPrompt = vi.fn(async (prompt: string) => {
      sent.push(prompt);
    });

    await using _screen = await render(
      <ThreadDetailsShipActions onSendPrompt={onSendPrompt} cooldownMs={0} />,
    );

    const labels = ["Ship Direct", "Ship Full", "Ship All Direct", "Ship All Full"] as const;
    for (const label of labels) {
      await page.getByRole("button", { name: label, exact: true }).click();
    }

    expect(sent).toEqual(SHIP_ACTIONS.map((action) => action.prompt));
    expect(new Set(sent).size).toBe(4);
    expect(sent[0]).toContain("only the changes you made in this session");
    expect(sent[0]).toContain("direct path");
    expect(sent[1]).toContain("only the changes you made in this session");
    expect(sent[1]).toContain("full CI/CD path");
    expect(sent[2]).toContain("all uncommitted changes");
    expect(sent[2]).toContain("direct path");
    expect(sent[3]).toContain("all uncommitted changes");
    expect(sent[3]).toContain("full CI/CD path");
  });

  it("prevents a rapid double-click from queuing two ships", async () => {
    const onSendPrompt = vi.fn(async () => {});

    await using _screen = await render(
      <ThreadDetailsShipActions onSendPrompt={onSendPrompt} cooldownMs={500} />,
    );

    const button = page.getByRole("button", { name: "Ship Direct", exact: true });
    await button.click();
    await expect.element(button).toBeDisabled();
    expect(onSendPrompt).toHaveBeenCalledTimes(1);
  });

  it("re-enables buttons and shows an error toast when sending fails", async () => {
    const onSendPrompt = vi.fn(async () => {
      throw new Error("Connection lost");
    });

    await using _screen = await render(
      <ToastProvider>
        <ThreadDetailsShipActions onSendPrompt={onSendPrompt} cooldownMs={500} />
      </ToastProvider>,
    );

    const button = page.getByRole("button", { name: "Ship Full", exact: true });
    await button.click();

    await expect.element(button).toBeEnabled();
    await expect.element(page.getByText("Could not send ship prompt")).toBeVisible();
  });
});
