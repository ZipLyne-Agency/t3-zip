import { describe, expect, it } from "vite-plus/test";

import { collectThreadWebLinks, THREAD_WEB_LINK_LIMIT } from "./ThreadWebLinks.ts";

const one = (text: string) => {
  const links = collectThreadWebLinks([text]);
  expect(links).toHaveLength(1);
  return links[0]!;
};

describe("collectThreadWebLinks", () => {
  it.each([
    [
      "- **[Amazon Business](https://a.com/x)**: Massive assortment and *automated* ordering.",
      "Amazon Business",
      "Massive assortment and automated ordering",
    ],
    ["The new site is live at https://shop.a.com.", "shop.a.com", "The new site is live"],
    ["Sign back in to https://a.com/ in Chrome.", "a.com", "Sign back in to a.com in Chrome"],
    [
      "Here are the paywall designs:\n\n[Open](https://a.com/p/)",
      "a.com/p",
      "Here are the paywall designs",
    ],
    ["| Report | Sales by month | [Link](https://a.com/r) |", "Report", "Sales by month"],
    ["See `https://a.com/w_(x)`", "a.com/w_(x)", null],
    ["[Terms](https://a.com/t)", "Terms", null],
  ])("names and describes %s", (text, title, description) => {
    const link = one(text);
    expect(link.title).toBe(title);
    expect(link.description).toBe(description);
  });

  it("leaves out code, images, local servers, placeholders and GitHub work items", () => {
    expect(
      collectThreadWebLinks([
        [
          "```sh",
          "curl https://a.com/in-code",
          "```",
          "Run `curl https://a.com/inline` now.",
          "![Shot](https://a.com/shot.png)",
          "http://localhost:3000 and http://127.0.0.1:80/x and https://example.com/a",
          "https://api.a.com/{id}",
          "[PR](https://github.com/o/r/pull/4) and https://github.com/o/r/issues/5",
        ].join("\n"),
      ]),
    ).toEqual([]);
    expect(one("[The repo](https://github.com/o/r) is up.").url).toBe("https://github.com/o/r");
  });

  it("lists each page once, latest first, filling gaps from earlier messages", () => {
    expect(
      collectThreadWebLinks([
        "https://b.com/page/",
        "[Pricing page](https://www.b.com/page): three plans side by side\nhttps://c.com/old",
      ]).map(({ title, description }) => [title, description]),
    ).toEqual([
      ["Pricing page", "Three plans side by side"],
      ["c.com/old", null],
    ]);
  });

  it("stops at the limit", () => {
    const text = Array.from({ length: 300 }, (_, i) => `https://a.com/${i}`).join("\n");
    expect(collectThreadWebLinks([text])).toHaveLength(THREAD_WEB_LINK_LIMIT);
  });
});
