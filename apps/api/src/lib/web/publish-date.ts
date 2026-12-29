import * as z from "zod";
import { JsonTextSchema } from "../json-text.js";
import { decodeEntities, HTML_TOKENS } from "./html-page.js";
import { parseMediaType } from "./public-fetch.js";

const META_START = /^<meta\s/i;
const SCRIPT_START = /^<script\s[^>]*>/i;
const SCRIPT_END = /<\/script\s*>$/i;
const ATTRIBUTES =
  /(?<name>[^\s"'<>/=]+)(?:\s*=\s*(?:"(?<double>[^"]*)"|'(?<single>[^']*)'|(?<bare>[^\s"'>]+)))?/g;
const DATED_TYPE = /(?:Article|Posting)$/;
const STARTS_WITH_YEAR = /^\d{4}\b/;

const StatedDateSchema = z.string().trim().regex(STARTS_WITH_YEAR).pipe(z.coerce.date());

const LinkedItemSchema = z.object({
  "@graph": z.unknown().optional(),
  "@type": z.union([z.string(), z.array(z.string())]).catch([]),
  datePosted: z.unknown().optional(),
  datePublished: z.unknown().optional(),
});

type LinkedItem = z.infer<typeof LinkedItemSchema>;

function attributesOf(tag: string): Map<string | undefined, string> {
  return new Map(
    Array.from(tag.matchAll(ATTRIBUTES), ([, name, double, single, bare]) => [
      name?.toLowerCase(),
      decodeEntities(double ?? single ?? bare ?? "").trim(),
    ]),
  );
}

function linkedItemsIn(value: unknown): LinkedItem[] {
  const entries: unknown[] = Array.isArray(value) ? value : [value];

  return entries.flatMap((entry) => {
    const { data: item, success } = LinkedItemSchema.safeParse(entry);
    return success ? [item] : [];
  });
}

function datesInLinkedData(json: string): unknown[] {
  const { data, success } = JsonTextSchema.safeParse(json);
  const roots = success ? linkedItemsIn(data) : [];
  const items = [...roots, ...roots.flatMap(({ "@graph": graph }) => linkedItemsIn(graph))];

  return items
    .filter(({ "@type": types }) => [types].flat().some((type) => DATED_TYPE.test(type)))
    .flatMap(({ datePosted, datePublished }) => [datePosted, datePublished]);
}

function datesStatedIn(token: string): unknown[] {
  if (META_START.test(token)) {
    const attributes = attributesOf(token);
    const isPublishTime = attributes.get("property")?.toLowerCase() === "article:published_time";

    return isPublishTime ? [attributes.get("content")] : [];
  }

  const [scriptStart] = SCRIPT_START.exec(token) ?? [];

  if (scriptStart === undefined) {
    return [];
  }

  const type = parseMediaType(attributesOf(scriptStart).get("type") ?? null);

  return type === "application/ld+json"
    ? datesInLinkedData(token.slice(scriptStart.length).replace(SCRIPT_END, ""))
    : [];
}

export function publishDateIn(html: string): Date | null {
  let oldest: Date | null = null;

  for (const [token] of html.matchAll(HTML_TOKENS)) {
    for (const stated of datesStatedIn(token)) {
      const { data: date, success } = StatedDateSchema.safeParse(stated);

      if (success && (oldest === null || date < oldest)) {
        oldest = date;
      }
    }
  }

  return oldest;
}
