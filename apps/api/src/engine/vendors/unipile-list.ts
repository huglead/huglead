import * as z from "zod";
import { callUnipile } from "./unipile.js";

const MAX_PAGES = 5;

export const UNCACHED = { "Cache-Control": "no-cache" };

export const ProviderIdSchema = z.string().trim().min(1).max(1000).nullish().catch(null);

export const ListedDateSchema = z.iso
  .datetime({ offset: true })
  .transform((date) => new Date(date));

export type Likeness = "other" | "same" | "unclear";

interface ListInput<T> {
  isTooOld?: (item: T) => boolean;
  itemSchema: z.ZodType<T>;
  itemsPerPage: number;
  operation: string;
  path: string;
  query?: Readonly<Record<string, string>>;
}

export function accountPath(accountId: string, path: string): string {
  return `/${encodeURIComponent(accountId)}${path}`;
}

export function asOneLine(text: string): string {
  return text.trim().replaceAll(/\s+/gu, " ");
}

export async function findInList<T>(
  { isTooOld, itemSchema, itemsPerPage, operation, path, query }: ListInput<T>,
  likenessOf: (item: T) => Likeness | Promise<Likeness>,
): Promise<T | null> {
  const pageSchema = z.object({ data: z.array(itemSchema), next_cursor: z.string().nullish() });
  let cursor: string | null = null;
  let hasUnclear = false;
  let isAllRead = false;
  let last: T | undefined;

  for (let page = 0; page < MAX_PAGES; page += 1) {
    const params = new URLSearchParams({ ...query, limit: String(itemsPerPage) });

    if (cursor !== null) {
      params.set("cursor", cursor);
    }

    const answer: z.infer<typeof pageSchema> = await callUnipile(
      { headers: UNCACHED, method: "GET", operation, path: `${path}?${params.toString()}` },
      pageSchema,
    );

    for (const item of answer.data) {
      const likeness = await likenessOf(item);

      if (likeness === "same") {
        return item;
      }

      hasUnclear ||= likeness === "unclear";
      last = item;
    }

    if (!answer.next_cursor) {
      isAllRead = answer.data.length < itemsPerPage;
      break;
    }

    cursor = answer.next_cursor;
  }

  if (hasUnclear) {
    throw new Error(`Unipile ${operation} lists something that may be the one looked for`);
  }

  if (isAllRead || (last !== undefined && isTooOld?.(last))) {
    return null;
  }

  throw new Error(`Unipile ${operation} is too short to say that something isn't there`);
}
