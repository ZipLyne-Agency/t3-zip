import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { render } from "../../../test/render";
import { ZipSwapAccountList } from "./ZipSwapAccounts";

const now = Date.parse("2026-01-01T00:00:00.000Z");
const claude = ProviderDriverKind.make("claudeAgent");
const codex = ProviderDriverKind.make("codex");

const window = (kind: "session" | "weekly", usedPercent: number, resetsAt: string) => ({
  id: kind,
  kind,
  label: kind === "session" ? "Session" : "Weekly",
  usedPercent,
  resetsAt,
});
const account = (
  id: string,
  label: string,
  used: readonly [number, number],
  state: { active?: boolean; next?: boolean; limited?: boolean; switchProblem?: string } = {},
  driver = claude,
) => ({
  id,
  label,
  windows: [
    window("session", used[0], "2026-01-01T03:12:00.000Z"),
    window("weekly", used[1], "2026-01-04T05:00:00.000Z"),
  ],
  zipSwap: { driver, active: false, next: false, limited: false, ...state },
});

it("shows which account is in use and switches to another", async () => {
  const onSwitch =
    vi.fn<(driver: ProviderDriverKind, accountId: string) => Promise<string | null>>();
  await using screen = await render(
    <div className="bg-background p-6">
      <ZipSwapAccountList
        label="ZipSwap"
        canSwitch
        onSwitch={onSwitch}
        now={now}
        groups={[
          {
            driver: claude,
            accounts: [
              account("claude:1", "ZipLyne Max", [62, 40], { active: true }),
              account("claude:2", "Personal", [5, 12], { next: true }),
              account("claude:3", "A Very Long Account Name For A Shared Team Seat", [10, 30]),
              account("claude:4", "Studio", [100, 71], {
                limited: true,
                switchProblem: "At its usage limit",
              }),
              account("claude:5", "someone@example.com", [0, 0], {
                switchProblem: "Sign-in expired",
              }),
            ],
          },
          {
            driver: codex,
            accounts: [account("codex:1", "ZipLyne Pro", [20, 55], { active: true }, codex)],
          },
        ]}
      />
    </div>,
  );

  // Only accounts ZipSwap would accept offer a switch.
  await expect.element(screen.getByRole("button", { name: /^Switch to/ }).nth(1)).toBeVisible();
  expect(screen.getByRole("button", { name: /^Switch to/ }).elements()).toHaveLength(2);
  await expect.element(screen.getByText("Sign-in expired")).toBeVisible();
  expect(screen.getByText("At its usage limit").elements()).toHaveLength(0);

  const button = screen.getByRole("button", { name: "Switch to Personal" });
  onSwitch.mockResolvedValueOnce("ZipSwap is busy.");
  await button.click();
  await expect.element(screen.getByRole("alert")).toHaveTextContent("ZipSwap is busy.");

  const answer = Promise.withResolvers<null>();
  onSwitch.mockReturnValueOnce(answer.promise);
  await button.click();
  await expect.element(button).toHaveTextContent("Switching…");
  // The old reason stays up so the rows below hold still.
  await expect.element(screen.getByRole("alert")).toBeVisible();
  expect(onSwitch).toHaveBeenLastCalledWith(claude, "claude:2");
  answer.resolve(null);
  await expect.poll(() => button.element().textContent).toBe("Switch");
  expect(screen.getByRole("alert").elements()).toHaveLength(0);
});
