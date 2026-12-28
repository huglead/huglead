export interface HtmlPage {
  hiddenAddresses: string[];
  links: string[];
  text: string;
  title: string | null;
}

// Every alternative ends at the end of the page too, so hostile markup is still read only once.
const TOKENS =
  /<!--[\s\S]*?(?:-->|$)|<(script|style)\b[\s\S]*?(?:<\/\1\s*>|$)|<[a-z/!?][^>]*(?:>|$)|[^<]+|</gi;
const TITLE_START = /^<title[\s>]/i;
const LINK_START = /^<a\s/i;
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

function decodeEntities(text: string): string {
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

  for (const [token] of html.matchAll(TOKENS)) {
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
