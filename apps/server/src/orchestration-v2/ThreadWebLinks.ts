import type { OrchestrationV2ThreadWebLink } from "@t3tools/contracts/orchestrationV2";
import { isWildcardHost } from "@t3tools/shared/hostClassification";
import { isLoopbackHost } from "@t3tools/shared/preview";

/** The most links one thread returns, newest first. */
export const THREAD_WEB_LINK_LIMIT = 100;

const DESCRIPTION_MAX_LENGTH = 120;
const TITLE_MAX_LENGTH = 80;

const FENCE = /^\s*(?:>\s*)*(`{3,}|~{3,})/;
// Code spans come first, so a link written inside one is read as code. Images are matched to be skipped.
const LINK =
  /(`+)(.+?)\1|(!?)\[((?:\\.|[^\]\\])*)\]\(\s*<?(https?:\/\/(?:[^\s()<>]|\([^\s()<>]*\))+)>?(?:\s+["'(][^)]*)?\s*\)|<(https?:\/\/[^\s<>]+)>|(https?:\/\/[^\s<>"'`|\]]+)/giu;
const WHOLE_URL = /^https?:\/\/[^\s<>"'`]+$/iu;
const LIST_MARKER = /^(?:[-*+•]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/;
// Labels that say nothing about the page they open.
const GENERIC_LABEL =
  /^(?:(?:click|see|open|view|visit|go|read|check|watch|try|get|download|live|full|the|this|that|it|here|link|url|page|site|website|preview|source|sources|more|now|online|send|current|ref|docs?)\b[\s:.,!→↗]*)+$/iu;
const FILLER_WORDS =
  /\b(?:a|an|and|the|this|that|it|its|it's|is|are|at|on|in|to|for|of|or|here|here's|see|open|view|visit|link|links|url|you|can|from|via|with|current|also|now)\b/giu;
// GitHub pages the card already lists as pull requests and issues, or that only show a build.
const TRACKED_GITHUB_PATH = /^\/[^/]+\/[^/]+\/(?:pull|issues|commit|commits|actions)(?:\/|$)/;

interface Mention {
  readonly url: string;
  readonly key: string;
  readonly label: string | null;
  readonly description: string | null;
}

function parseWebUrl(raw: string): URL | null {
  if (raw.length > 2048 || /[{}$…]|\.\.\./u.test(raw)) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  if (!host.includes(".") || isLoopbackHost(host) || isWildcardHost(host)) return null;
  if (host.startsWith("127.") || host === "example.com" || host.endsWith(".example.com")) {
    return null;
  }
  if (/^(?:www\.)?github\.com$/.test(host) && TRACKED_GITHUB_PATH.test(url.pathname)) return null;
  return url;
}

/** Drops the punctuation that ends a sentence rather than the URL. */
function trimBareUrl(raw: string): string {
  let url = raw;
  for (;;) {
    const last = url.at(-1);
    if (last === undefined) return url;
    const unbalanced = last === ")" && url.split(")").length > url.split("(").length;
    if (!unbalanced && !/[.,;:!?*_~\\]/.test(last)) return url;
    url = url.slice(0, -1);
  }
}

const linkKey = (url: URL) =>
  `${url.host.toLowerCase().replace(/^www\./, "")}${url.pathname.replace(/\/+$/, "")}${url.search}${url.hash}`;

function shortUrl(url: URL): string {
  const host = url.host.replace(/^www\./, "");
  const path = url.pathname.replace(/\/+$/, "");
  return clip(`${host}${path}`, TITLE_MAX_LENGTH);
}

function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:.\p{Cs}]+$/u, "")}…`;
}

function plainText(markdown: string): string {
  return markdown
    .replace(/\\([\\`*_{}[\]()#+\-.!|~>])/g, "$1")
    .replace(/(\*\*|__|~~|`+)/g, "")
    .replace(/(^|[\s(])[*_](?=\S)/g, "$1")
    .replace(/(\S)[*_](?=[\s).,:;!?]|$)/g, "$1")
    .replace(/<\/?[a-z][^>]*>/giu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Private-use characters that hold a link's place while the text around it is cleaned.
const SLOT_START = "\uE000";
const SLOT_END = "\uE001";
const slot = (index: number) => `${SLOT_START}${index}${SLOT_END}`;
const SLOTS = /\uE000(\d+)\uE001/g;

const trimEdges = (text: string) =>
  text
    .replace(/\(\s*\)|\[\s*\]/g, "")
    .replace(/\s+([.,;:!?)])/g, "$1")
    .replace(/\s+/g, " ")
    .replace(/^[\s:;,.|·→>(=\-–—]+/u, "")
    .replace(/[\s:;,|·→(=\-–—]+$/u, "")
    .replace(/\.$/, "")
    .replace(/^(?:and|but|so|which|who)\s+/u, "")
    .replace(/^\p{Ll}+(?=[\s,]|$)/u, (word) => word[0]!.toUpperCase() + word.slice(1))
    .trim();

/** Text that says something beyond the link's own title, or null. */
function describe(text: string, title: string | null): string | null {
  const description = trimEdges(text);
  const said = (title === null ? description : description.replaceAll(title, " ")).replace(
    FILLER_WORDS,
    " ",
  );
  if (!/[\p{L}\p{N}]{2}/u.test(said)) return null;
  return clip(description, DESCRIPTION_MAX_LENGTH);
}

function describeInText(
  text: string,
  index: number,
  labels: ReadonlyArray<string | null>,
  hosts: ReadonlyArray<string>,
): string | null {
  const own = slot(index);
  const sentence =
    text.split(/(?<=[.!?])\s+(?=[\p{Lu}\p{N}\uE000])/u).find((part) => part.includes(own)) ?? text;
  const others = (part: string) =>
    part.replace(SLOTS, (match, other: string) =>
      match === own ? match : (labels[Number(other)] ?? hosts[Number(other)] ?? ""),
    );
  const label = labels[index] ?? null;
  const resolved = others(sentence).trim();
  // "Label: what it is" reads as the description alone; "Label is the page" needs the label.
  const after = resolved.startsWith(own) ? resolved.slice(own.length).trim() : null;
  if (after !== null && /^[:;,.|·→(=\-–—]/u.test(after)) {
    const inner = /^\((.+)\)\.?$/u.exec(after)?.[1];
    const described = describe(inner ?? after, label);
    if (described !== null) return described;
  }
  // An address in the middle of a sentence keeps its place; one that ends it is dropped with the
  // words that lead up to it, as in "The site is live at".
  const midSentence = /[\p{L}\p{N}]/u.test(resolved.slice(resolved.indexOf(own) + own.length));
  const kept =
    label !== null || midSentence
      ? resolved.replace(own, label ?? hosts[index] ?? "")
      : resolved
          .replace(own, " ")
          .replace(/(?:\b(?:at|on|here|to|is|are|see|open|via)\s*)+[\s:.]*$/iu, "");
  const described = describe(kept, label);
  if (described !== null) return described;
  // The link is a sentence of its own, so the one after it on the line describes it.
  const next = others(text.slice(text.indexOf(own) + own.length));
  return describe(next.split(/(?<=[.!?])\s+/u).find((part) => trimEdges(part) !== "") ?? "", label);
}

function tableCells(line: string): ReadonlyArray<string> | null {
  if (!/^\|.*\|$/.test(line)) return null;
  return line
    .slice(1, -1)
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim());
}

function messageMentions(markdown: string): ReadonlyArray<Mention> {
  const mentions: Mention[] = [];
  let fence: string | null = null;
  // The last line that introduces what follows it, for links that stand alone.
  let lead: string | null = null;
  for (const rawLine of markdown.split("\n")) {
    const marker = FENCE.exec(rawLine)?.[1];
    if (marker !== undefined) {
      if (fence === null) fence = marker;
      else if (marker[0] === fence[0] && marker.length >= fence.length) fence = null;
      continue;
    }
    if (fence !== null) continue;
    const unquoted = rawLine.replace(/^\s*(?:>\s*)*/, "").trim();
    if (unquoted === "") continue;
    const isListItem = LIST_MARKER.test(unquoted);
    const line = unquoted.replace(LIST_MARKER, "").replace(/^#{1,6}\s+/, "");

    const found: Array<{ url: URL; label: string | null } | null> = [];
    const slotted = line.replace(
      LINK,
      (
        match: string,
        _ticks: string | undefined,
        code: string | undefined,
        image: string | undefined,
        label: string | undefined,
        target: string | undefined,
        autolink: string | undefined,
        bare: string | undefined,
      ) => {
        if (image === "!") return "";
        if (code !== undefined && !WHOLE_URL.test(code.trim())) return match;
        const written = target ?? autolink ?? code?.trim() ?? trimBareUrl(bare ?? "");
        const url = parseWebUrl(written);
        const text = label === undefined ? "" : plainText(label);
        const named = text !== "" && !/^https?:\/\//iu.test(text) ? text : null;
        found.push(url === null ? null : { url, label: named });
        const rest = bare === undefined ? "" : bare.slice(written.length);
        // A link that isn't listed still reads as its label.
        return url === null ? `${named ?? ""}${rest}` : `${slot(found.length - 1)}${rest}`;
      },
    );
    const labels = found.map((link) => link?.label ?? null);
    const hosts = found.map((link) => link?.url.host.replace(/^www\./, "") ?? "");
    const cells = tableCells(slotted);
    const listed = found.some((link) => link !== null);

    found.forEach((link, index) => {
      if (link === null) return;
      const own = slot(index);
      let label = link.label !== null && !GENERIC_LABEL.test(link.label) ? link.label : null;
      let description: string | null;
      const cell = cells?.find((candidate) => candidate.includes(own));
      if (cells && cell !== undefined) {
        const others = cells
          .filter((candidate) => candidate !== cell && !candidate.includes(SLOT_START))
          .map(plainText)
          .filter((text) => /[\p{L}\p{N}]{2}/u.test(text));
        // A row reads name first, so the first cell names a link its own label doesn't.
        if (label === null && others.length > 0) {
          label = clip(others.shift()!, TITLE_MAX_LENGTH);
        }
        description =
          describeInText(plainText(cell), index, labels, hosts) ??
          describe(others.join(" · "), label);
      } else {
        description = describeInText(plainText(slotted), index, labels, hosts);
      }
      if (description === null && lead !== null) description = describe(lead, label);
      mentions.push({
        url: link.url.href,
        key: linkKey(link.url),
        label: label === null ? null : clip(label, TITLE_MAX_LENGTH),
        description: description === label ? null : description,
      });
    });

    if (!listed && !isListItem && cells === null) {
      lead =
        plainText(line)
          .split(/(?<=[.!?])\s+/u)
          .at(-1) ?? null;
    }
  }
  return mentions;
}

/**
 * The web pages a thread's agent messages link to, each once, latest mention first. The words come
 * from the messages themselves: the title is the link's own text, the description the sentence
 * around it. An earlier mention fills in what the latest one doesn't say.
 */
export function collectThreadWebLinks(
  messagesNewestFirst: Iterable<string>,
): ReadonlyArray<OrchestrationV2ThreadWebLink> {
  const links = new Map<string, Mention>();
  for (const text of messagesNewestFirst) {
    for (const mention of messageMentions(text)) {
      const known = links.get(mention.key);
      if (known === undefined) {
        if (links.size < THREAD_WEB_LINK_LIMIT) links.set(mention.key, mention);
        continue;
      }
      links.set(mention.key, {
        ...known,
        label: known.label ?? mention.label,
        description: known.description ?? mention.description,
      });
    }
  }
  return [...links.values()].map(({ url, label, description }) => {
    const title = label ?? shortUrl(new URL(url));
    return { url, title, description: description === title ? null : description };
  });
}
