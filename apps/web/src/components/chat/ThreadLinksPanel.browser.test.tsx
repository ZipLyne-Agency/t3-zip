import "~/index.css";

import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { ThreadLinksList } from "./ThreadLinksPanel";

const LONG = "A long description of the page that goes on well past the width of the card it is in";
const links = Array.from({ length: 6 }, (_, index) => ({
  url: `https://site${index}.invalid/page`,
  title: `Page ${index}`,
  description: index === 0 ? LONG : null,
}));

it("lists described links, shows the rest on request and opens the one clicked", async () => {
  const opened: string[] = [];
  const external: string[] = [];
  const menus: string[] = [];
  await using _screen = await render(
    <div style={{ width: 280 }}>
      <ThreadLinksList
        links={links}
        onOpen={(url) => opened.push(url)}
        onOpenExternal={(url) => external.push(url)}
        onContextMenu={(url, event) => {
          event.preventDefault();
          menus.push(url);
        }}
      />
    </div>,
  );
  await expect.element(page.getByRole("heading", { name: "Links" })).toBeVisible();
  await expect.element(page.getByText(LONG)).toBeVisible();
  expect(page.getByRole("link").elements()).toHaveLength(4);
  for (const row of page.getByRole("link").elements()) {
    expect(row.getBoundingClientRect().width).toBeLessThanOrEqual(280);
  }

  await page.getByRole("button", { name: "Show 2 more" }).click();
  expect(page.getByRole("link").elements()).toHaveLength(6);

  await page.getByRole("link", { name: "Page 5" }).click();
  expect(opened).toEqual(["https://site5.invalid/page"]);

  const row = page.getByRole("listitem").nth(0);
  await row.hover();
  await expect.element(row.getByRole("button", { name: "Copy link" })).toBeVisible();
  const text = page.getByText(LONG).element().getBoundingClientRect();
  const copy = row.getByRole("button", { name: "Copy link" }).element().getBoundingClientRect();
  expect(text.right).toBeLessThanOrEqual(copy.left);
  await row.getByRole("button", { name: "Open in system browser" }).click();
  expect(external).toEqual(["https://site0.invalid/page"]);
  expect(opened).toHaveLength(1);

  await row.getByRole("link").click({ button: "right" });
  expect(menus).toEqual(["https://site0.invalid/page"]);
});

it("shows nothing without links", async () => {
  await using _screen = await render(
    <ThreadLinksList
      links={[]}
      onOpen={() => undefined}
      onOpenExternal={() => undefined}
      onContextMenu={() => undefined}
    />,
  );
  expect(document.querySelector("#thread-details-links-heading")).toBeNull();
});
