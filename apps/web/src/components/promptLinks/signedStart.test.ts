import { promptLinkAppPath } from "@t3tools/shared/promptLinks";
import { beforeAll, describe, expect, it } from "vite-plus/test";

import { claimSignedStart } from "./signedStart";

const NOW = 1_800_000_000_000;
let privateKey: CryptoKey;
let publicKey: string;

const base64 = (value: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(value)));

beforeAll(async () => {
  const pair = (await crypto.subtle.generateKey("Ed25519", true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  privateKey = pair.privateKey;
  publicKey = base64(await crypto.subtle.exportKey("raw", pair.publicKey));
});

async function link(input: { prompt: string; start?: number }) {
  const params = new URLSearchParams({
    repo: "acme/titan",
    prompt: input.prompt,
    start: String(input.start ?? NOW / 1_000 + 300),
  });
  const text = new TextEncoder().encode(JSON.stringify([...params]));
  const signature = base64(await crypto.subtle.sign("Ed25519", privateKey, text));
  params.set("sig", signature.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""));
  return promptLinkAppPath(`t3code://new?${params}`)!.slice("/new".length);
}

describe("claimSignedStart", () => {
  it("starts a signed link once", async () => {
    const search = await link({ prompt: "Fix these:\n\n- #1146: a+b & c=d é" });
    expect(await claimSignedStart(search, publicKey, NOW)).toBe("start");
    expect(await claimSignedStart(search, publicKey, NOW)).toBe("refused");
  });

  it("does not start a link that was changed, added to, or signed for another build", async () => {
    const search = await link({ prompt: "Fix it" });
    const other = (await crypto.subtle.generateKey("Ed25519", true, [
      "sign",
      "verify",
    ])) as CryptoKeyPair;
    const otherKey = base64(await crypto.subtle.exportKey("raw", other.publicKey));
    expect(await claimSignedStart(search.replace("Fix", "Rm"), publicKey, NOW)).toBe("refused");
    expect(await claimSignedStart(`${search}&provider=codex`, publicKey, NOW)).toBe("refused");
    expect(await claimSignedStart(`?prompt=rm${search.replace("?", "&")}`, publicKey, NOW)).toBe(
      "refused",
    );
    expect(await claimSignedStart(search, otherKey, NOW)).toBe("refused");
    expect(await claimSignedStart(search, "", NOW)).toBe("refused");
    expect(await claimSignedStart(search, publicKey, NOW)).toBe("start");
  });

  it("opens ordinary and expired links as drafts", async () => {
    expect(await claimSignedStart("?prompt=hi&start=9999999999", publicKey, NOW)).toBe("unsigned");
    const old = await link({ prompt: "Fix it", start: NOW / 1_000 });
    expect(await claimSignedStart(old, publicKey, NOW)).toBe("expired");
  });
});
