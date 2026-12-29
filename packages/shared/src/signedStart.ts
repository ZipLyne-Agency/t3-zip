import { ed25519 } from "@noble/curves/ed25519";

/**
 * T3 Zip: only a link HotLyne signed starts a thread, since any website can open a link. `sig`
 * covers every other parameter, in order, as JSON; `start` is its expiry in Unix seconds.
 * Hermes has no WebCrypto, so the check runs in JavaScript on every client.
 */
export type SignedStart = "start" | "unsigned" | "expired" | "refused";

const usedSignatures = new Set<string>();

function bytes(base64: string) {
  const binary = atob(base64.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

/** Answers "start" once per link, so a repeated or replayed one opens a draft. */
export function claimSignedStart(
  search: string,
  publicKey: string,
  // oxlint-disable-next-line effecttsgo/global-date -- Clients call this outside an Effect runtime.
  now: number = Date.now(),
): SignedStart {
  const params = new URLSearchParams(search);
  const signature = params.get("sig");
  if (signature === null) return "unsigned";
  params.delete("sig");
  let verified = false;
  try {
    const signed = new TextEncoder().encode(JSON.stringify([...params]));
    verified = ed25519.verify(bytes(signature), signed, bytes(publicKey), { zip215: false });
  } catch {
    // No key in this build, or a malformed key or signature.
  }
  if (!verified) return "refused";
  // Written so a missing or unreadable `start` counts as expired.
  if (!(Number(params.get("start")) * 1_000 > now)) return "expired";
  // By content: a signature can be spelled in more than one way.
  const content = params.toString();
  if (usedSignatures.has(content)) return "refused";
  usedSignatures.add(content);
  return "start";
}
