import * as NodeModule from "node:module";

import { parseNewThreadLink } from "@t3tools/client-runtime/prompt-links";
import { claimSignedStart } from "@t3tools/shared/signedStart";
import { describe, expect, it } from "vite-plus/test";

import {
  linkedThreadDraftAction,
  promptLinkSearchFromParams,
  stepPendingPromptLink,
} from "./prompt-link-model";

const requireFromNative = NodeModule.createRequire(
  NodeModule.createRequire(import.meta.url).resolve("@react-navigation/native/package.json"),
);
const { getStateFromPath } = requireFromNative("@react-navigation/core") as {
  readonly getStateFromPath: typeof import("@react-navigation/native").getStateFromPath;
};

describe("promptLinkSearchFromParams", () => {
  it("round-trips decoded route params into the shared parser", () => {
    const search = promptLinkSearchFromParams({
      prompt: "Fix the bug & add tests = done?",
      repo: ["pingdotgg/t3code", "ignored/second"],
      provider: "codex",
      screen: "NewTask",
    });

    expect(parseNewThreadLink(search ?? "")).toEqual({
      ok: true,
      value: {
        kind: "new",
        prompt: { text: "Fix the bug & add tests = done?", hiddenCharacters: 0 },
        repository: {
          host: "github.com",
          path: "pingdotgg/t3code",
          url: "https://github.com/pingdotgg/t3code",
        },
        provider: "codex",
        model: null,
      },
    });
  });

  it("keeps a signed link's bytes through the router, and refuses one that was added to", async () => {
    const { privateKey, publicKey } = (await crypto.subtle.generateKey("Ed25519", true, [
      "sign",
      "verify",
    ])) as CryptoKeyPair;
    const now = 1_800_000_000_000;
    const base64 = (value: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(value)));
    const params = new URLSearchParams({
      repo: "acme/titan",
      prompt: "Fix these:\n\n> a+b & c=d é שלום 100% 👩‍👩‍👧",
      start: String(now / 1_000 + 300),
    });
    const signed = new TextEncoder().encode(JSON.stringify([...params]));
    const signature = base64(await crypto.subtle.sign("Ed25519", privateKey, signed));
    params.set("sig", signature.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""));
    const key = base64(await crypto.subtle.exportKey("raw", publicKey));
    const claim = (query: string) => {
      const route = getStateFromPath(`new?${query}`, {
        screens: { NewTaskProject: "new" },
      })?.routes[0];
      return claimSignedStart(
        promptLinkSearchFromParams(route?.params as Record<string, unknown>) ?? "",
        key,
        now,
      );
    };

    expect(claim(`${params}&provider=codex`)).toBe("refused");
    expect(claim(`prompt=other&${params}`)).toBe("refused");
    expect(claim(String(params))).toBe("start");
    expect(claim(String(params))).toBe("refused");
  });
});

describe("stepPendingPromptLink", () => {
  const waiting = "repo=t3tools%2Ft3code";

  it("holds a link on its screen until its target is ready, then resolves it once", () => {
    expect(stepPendingPromptLink(waiting, { screenOnStack: true, ready: false })).toEqual({
      pending: waiting,
      resolve: null,
    });
    expect(stepPendingPromptLink(waiting, { screenOnStack: true, ready: true })).toEqual({
      pending: null,
      resolve: waiting,
    });
  });
});

describe("linkedThreadDraftAction", () => {
  it("asks before replacing a draft that holds attachments, even with no or matching text", () => {
    expect(linkedThreadDraftAction("   ", "Hello", false)).toBe("fill");
    expect(linkedThreadDraftAction("Hello", "Hello", false)).toBe("keep");
    expect(linkedThreadDraftAction("", "Hello", true)).toBe("ask");
    expect(linkedThreadDraftAction("Hello", "Hello", true)).toBe("ask");
  });
});
