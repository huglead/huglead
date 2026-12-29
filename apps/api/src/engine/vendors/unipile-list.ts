import * as z from "zod";
import { callUnipile, isParameterRefused } from "./unipile.js";

const MAX_PAGES = 5;

export const UNCACHED = { "Cache-Control": "no-cache" };

export const ProviderIdSchema = z.string().trim().min(1).max(1000).nullish().catch(null);

export const ListedDateSchema = z.iso
  .datetime({ offset: true })
  .transform((date) => new Date(date));

export type Likeness = "other" | "same" | "unclear";

export interface TextSearch {
  otherTexts: readonly string[];
  text: string;
}

interface ListedItem {
  id?: string | null;
}

interface ListInput<T> {
  isTooOld?: (item: T) => boolean;
  itemSchema: z.ZodType<T>;
  itemsPerPage: number;
  maxPages?: number;
  oldInARow?: number;
  operation: string;
  path: string;
  query?: Readonly<Record<string, string>>;
  total?: number;
}

export class UnclearListError extends Error {
  public override readonly name = "UnclearListError";
}

export function accountPath(accountId: string, path: string): string {
  return `/${encodeURIComponent(accountId)}${path}`;
}

export function asOneLine(text: string): string {
  return text.trim().replaceAll(/\s+/gu, " ");
}

export function likenessOfText(
  shown: string,
  { otherTexts, text }: TextSearch,
  wordsOf: (text: string) => string,
): Likeness {
  const isExactly = (wanted: string) => asOneLine(shown) === asOneLine(wanted);
  const isAlike = (wanted: string) => wordsOf(wanted) !== "" && wordsOf(shown) === wordsOf(wanted);
  const others = otherTexts.filter((other) => asOneLine(other) !== asOneLine(text));

  if (isExactly(text)) {
    return "same";
  }

  if (others.some(isExactly)) {
    return "other";
  }

  if (others.some(isAlike)) {
    return isAlike(text) ? "unclear" : "other";
  }

  return isAlike(text) ? "same" : "unclear";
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
  input: ListInput<T>,
  likenessOf: (item: T) => Likeness | Promise<Likeness>,
): Promise<T | null> {
  const { isTooOld, itemSchema, itemsPerPage, operation, path, query } = input;
  const { maxPages = MAX_PAGES, oldInARow = 1 } = input;
  const pageSchema = z
    .object({
      data: z.array(itemSchema),
      next_cursor: z.string().nullish(),
      total_count: z.number().nullish().catch(null),
    })
    .transform(({ data, next_cursor: next, total_count: count }) => ({
      data,
      next: next || null,
      total: typeof count === "number" && count >= data.length ? count : null,
    }));
  const seenIds = new Set<string>();
  let cursor: string | null = null;
  let hasUnclear = false;
  let isProven = false;
  let itemsRead = 0;
  let oldOnes = 0;
  let total = input.total ?? null;

  for (let page = 0; page < maxPages; page += 1) {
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
    total = input.total ?? answer?.total ?? total;

    if (answer === null || isRepeated) {
      isProven = total !== null && seenIds.size >= total;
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
      oldOnes = isTooOld?.(item) ? oldOnes + 1 : 0;
    }

    if (oldOnes >= oldInARow) {
      isProven = true;
      break;
    }

    if (answer.next === null && (cursor !== null || answer.data.length === 0)) {
      isProven = total === null || seenIds.size >= total;
      break;
    }

    itemsRead += answer.data.length;
    cursor = answer.next;
  }

  if (hasUnclear) {
    throw new UnclearListError(
      `Unipile ${operation} lists something that may be the one looked for`,
    );
  }

  if (isProven) {
    return null;
  }

  throw new UnclearListError(`Unipile ${operation} is too short to say that something isn't there`);
}
