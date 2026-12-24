/**
 * T3 Zip: only a link HotLyne signed starts a thread, since any website can open a link. `sig`
 * covers every other parameter, in order, as JSON; `start` is its expiry in Unix seconds.
 */
export type SignedStart = "start" | "unsigned" | "expired" | "refused";

const usedSignatures = new Set<string>();

function bytes(base64: string) {
  const binary = atob(base64.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

/** Answers "start" once per link, so a repeated or replayed one opens a draft. */
export async function claimSignedStart(
  search: string,
  publicKey: string = import.meta.env.VITE_T3ZIP_LINK_KEY,
  now: number = Date.now(),
): Promise<SignedStart> {
  const params = new URLSearchParams(search);
  const signature = params.get("sig");
  if (signature === null) return "unsigned";
  params.delete("sig");
  let verified = false;
  try {
    const key = await crypto.subtle.importKey("raw", bytes(publicKey), "Ed25519", false, [
      "verify",
    ]);
    const signed = new TextEncoder().encode(JSON.stringify([...params]));
    verified = await crypto.subtle.verify("Ed25519", key, bytes(signature), signed);
  } catch {
    // No key in this build, a malformed one, or a browser without Ed25519.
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
