export interface HtmlPage {
  hiddenAddresses: string[];
  links: string[];
  text: string;
  title: string | null;
}

export const HTML_TOKENS =
  /<!--[\s\S]*?(?:-->|$)|<(script|style)\b[\s\S]*?(?:<\/\1\s*>|$)|<[a-z/!?][^>]*(?:>|$)|[^<]+|</gi;
const TITLE_START = /^<title[\s>]/i;
const LINK_START = /^<a\s/i;
const LINK_END = /^<\/a\s*>/i;
const WEB_ADDRESS = /^https?:/i;
const HEAD = /<head\b[\s\S]*?<\/head\s*>/i;
const BLOCK = /^<\/?(?:blockquote|div|h[1-6]|hr|ol|p|section|table|ul)\b/i;
const LINE = /^<(?:br|li|tr)\b/i;
const SPACES_AT_LINE_ENDS = /[^\S\n]*\n[^\S\n]*/g;
const EMPTY_LINES = /\n{3,}/g;
const SKIPPED = /^<(?:!|\?|script\b|style\b)/i;
const HREF = /(?<![\w:-])href\s*=\s*(?:"(?<double>[^"]*)"|'(?<single>[^']*)'|(?<bare>[^\s"'>]+))/i;
const CLOUDFLARE_ADDRESS = /(?<![\w:-])data-cfemail\s*=\s*["']?(?<hidden>[\da-f]+)/i;
const CLOUDFLARE_LINK = /\/cdn-cgi\/l\/email-protection#(?<hidden>[\da-f]+)$/i;
const ENTITY = /&(?:#(?<decimal>\d{1,7})|#x(?<hex>[\da-f]{1,6})|(?<name>[a-z]{2,6}));/gi;
const WHITESPACE = /\s+/g;
const TITLE_MAX_LENGTH = 300;
const LAST_CODE_POINT = 0x10_ff_ff;
const NAMED_ENTITIES: ReadonlyMap<string | undefined, string> = new Map([
  ["amp", "&"],
  ["apos", "'"],
  ["commat", "@"],
  ["gt", ">"],
  ["lt", "<"],
  ["nbsp", " "],
  ["period", "."],
  ["quot", '"'],
]);

export function decodeEntities(text: string): string {
  return text.replace(ENTITY, (entity, decimal?: string, hex?: string, name?: string) => {
    const code = Number.parseInt(decimal ?? hex ?? "", hex === undefined ? 10 : 16);
    const isCharacter = code > 0 && code <= LAST_CODE_POINT;

    return isCharacter
      ? String.fromCodePoint(code)
      : (NAMED_ENTITIES.get(name?.toLowerCase()) ?? entity);
  });
}

function decodeCloudflare(hidden: string): string {
  const [key = 0, ...bytes] = Buffer.from(hidden, "hex");
  return Buffer.from(bytes.map((byte) => byte ^ key)).toString("utf8");
}

function linkIn(tag: string): string[] {
  const { bare, double, single } = HREF.exec(tag)?.groups ?? {};
  const link = decodeEntities(double ?? single ?? bare ?? "").trim();
  const hidden = CLOUDFLARE_LINK.exec(link)?.groups?.["hidden"];

  if (link === "") {
    return [];
  }

  return [hidden === undefined ? link : `mailto:${decodeCloudflare(hidden)}`];
}

function titleOf(text: string): string | null {
  return text.replace(WHITESPACE, " ").trim().slice(0, TITLE_MAX_LENGTH).trimEnd() || null;
}

export function parseHtml(html: string): HtmlPage {
  const page: HtmlPage = { hiddenAddresses: [], links: [], text: "", title: null };
  const words: string[] = [];
  let isTitle = false;

  for (const [token] of html.matchAll(HTML_TOKENS)) {
    if (!token.startsWith("<")) {
      const text = decodeEntities(token);
      words.push(text);
      page.title = isTitle && page.title === null ? titleOf(text) : page.title;
      isTitle = false;
    } else if (!SKIPPED.test(token)) {
      const hidden = CLOUDFLARE_ADDRESS.exec(token)?.groups?.["hidden"];

      isTitle = TITLE_START.test(token);
      page.links.push(...(LINK_START.test(token) ? linkIn(token) : []));
      page.hiddenAddresses.push(...(hidden === undefined ? [] : [decodeCloudflare(hidden)]));
    }
  }

  page.text = words.join(" ");
  return page;
}

/** An HTML text the way it reads without its tags, with the address behind each link. */
export function plainTextOf(html: string): string {
  let link: string | undefined;
  let text = "";

  for (const [token] of html.replace(HEAD, "").matchAll(HTML_TOKENS)) {
    if (!token.startsWith("<")) {
      text += decodeEntities(token.replace(WHITESPACE, " "));
    } else if (LINK_START.test(token)) {
      [link] = linkIn(token);
    } else if (LINK_END.test(token)) {
      text += link !== undefined && WEB_ADDRESS.test(link) ? ` (${link})` : "";
      link = undefined;
    } else if (BLOCK.test(token)) {
      text += "\n\n";
    } else if (LINE.test(token)) {
      text += "\n";
    }
  }

  return text.replace(SPACES_AT_LINE_ENDS, "\n").replace(EMPTY_LINES, "\n\n").trim();
}
