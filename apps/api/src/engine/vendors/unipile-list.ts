import * as z from "zod";
import { callUnipile, isParameterRefused } from "./unipile.js";

const MAX_PAGES = 5;

export const UNCACHED = { "Cache-Control": "no-cache" };

export const ProviderIdSchema = z.string().trim().min(1).max(1000).nullish().catch(null);

export const ListedDateSchema = z.iso
  .datetime({ offset: true })
  .transform((date) => new Date(date));

export type Likeness = "other" | "same" | "unclear";

interface ListedItem {
  id?: string | null;
}

interface ListInput<T> {
  isTooOld?: (item: T) => boolean;
  itemSchema: z.ZodType<T>;
  itemsPerPage: number;
  operation: string;
  path: string;
  query?: Readonly<Record<string, string>>;
  total?: number;
}

export function accountPath(accountId: string, path: string): string {
  return `/${encodeURIComponent(accountId)}${path}`;
}

export function asOneLine(text: string): string {
  return text.trim().replaceAll(/\s+/gu, " ");
}

async function unlessOffsetRefused<T>(isByOffset: boolean, page: Promise<T>): Promise<T | null> {
  try {
    return await page;
  } catch (err) {
    if (isByOffset && isParameterRefused(err)) {
      return null;
    }

    throw err;
  }
}

export async function findInList<T extends ListedItem>(
  { isTooOld, itemSchema, itemsPerPage, operation, path, query, total }: ListInput<T>,
  likenessOf: (item: T) => Likeness | Promise<Likeness>,
): Promise<T | null> {
  const pageSchema = z.object({ data: z.array(itemSchema), next_cursor: z.string().nullish() });
  const seenIds = new Set<string>();
  let cursor: string | null = null;
  let hasUnclear = false;
  let isPageFull = false;
  let isProven = false;
  let itemsRead = 0;

  for (let page = 0; page < MAX_PAGES; page += 1) {
    const params = new URLSearchParams({ ...query, limit: String(itemsPerPage) });
    const isByOffset: boolean = cursor === null && itemsRead > 0;

    if (cursor !== null) {
      params.set("cursor", cursor);
    } else if (isByOffset) {
      params.set("offset", String(itemsRead));
    }

    const answer: z.infer<typeof pageSchema> | null = await unlessOffsetRefused(
      isByOffset,
      callUnipile(
        { headers: UNCACHED, method: "GET", operation, path: `${path}?${params.toString()}` },
        pageSchema,
      ),
    );
    const unseen = answer?.data.filter(({ id }) => !id || !seenIds.has(id)) ?? [];
    const isRepeated = isByOffset && unseen.length === 0 && answer?.data.length !== 0;

    if (answer === null || isRepeated) {
      isProven = total === undefined ? !isPageFull : seenIds.size >= total;
      break;
    }

    for (const item of unseen) {
      if (item.id) {
        seenIds.add(item.id);
      }

      const likeness = await likenessOf(item);

      if (likeness === "same") {
        return item;
      }

      hasUnclear ||= likeness === "unclear";
    }

    const last = answer.data.at(-1);
    const next: string | null = answer.next_cursor || null;

    if (last !== undefined && isTooOld?.(last)) {
      isProven = true;
      break;
    }

    if (next === null && (cursor !== null || last === undefined)) {
      isProven = total === undefined || seenIds.size >= total;
      break;
    }

    isPageFull = answer.data.length >= itemsPerPage;
    itemsRead += answer.data.length;
    cursor = next;
  }

  if (hasUnclear) {
    throw new Error(`Unipile ${operation} lists something that may be the one looked for`);
  }

  if (isProven) {
    return null;
  }

  throw new Error(`Unipile ${operation} is too short to say that something isn't there`);
}
