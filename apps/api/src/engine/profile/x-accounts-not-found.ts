import { type Product, repositories, type SignalQuery } from "@huglead/db";
import type { XAccountsNotFoundDto } from "@huglead/shared/dtos";
import * as z from "zod";
import { JsonTextSchema } from "../../lib/json-text.js";
import {
  exactFingerprint,
  isSameSearch,
  type QueryDescription,
  queryFingerprint,
} from "../fingerprint.js";
import { reportFailure } from "../report-failure.js";
import { ownSearches } from "./own-searches.js";
import { wantedCompetitorSearches } from "./searches.js";

type AccountsHolder = Pick<Product, "competitors" | "id" | "ownAccounts">;

const NotFoundCursorSchema = JsonTextSchema.pipe(z.object({ notFoundAt: z.iso.datetime() }));

export function notFoundCursor(): string {
  return JSON.stringify({ notFoundAt: new Date().toISOString() });
}

export function isXAccountNotFound<T extends Pick<SignalQuery, "cursor">>(
  query: T,
): query is T & { cursor: string } {
  return NotFoundCursorSchema.safeParse(query.cursor).success;
}

function xSearches(product: AccountsHolder): QueryDescription[] {
  return [...ownSearches(product), ...wantedCompetitorSearches(product.competitors)].filter(
    ({ source }) => source === "x",
  );
}

export async function askAgainForAdded(
  before: AccountsHolder,
  after: AccountsHolder,
): Promise<void> {
  const known = xSearches(before);
  const added = xSearches(after).filter(
    (search) => !known.some((other) => isSameSearch(other, search)),
  );

  await reportFailure(
    "engine_x_account_again",
    async () => {
      const queries = await repositories.signalQuery.listByFingerprints(
        added.flatMap((search) => [queryFingerprint(search), exactFingerprint(search)]),
      );

      for (const { cursor, id } of queries.filter(isXAccountNotFound)) {
        await repositories.signalQuery.startOver(id, cursor, new Date());
      }
    },
    { productId: after.id },
  );
}

function handlesNotFound(
  saved: readonly QueryDescription[],
  notFound: readonly SignalQuery[],
): string[] {
  const handles = saved.flatMap((search) =>
    "xHandle" in search.spec && notFound.some((query) => isSameSearch(query, search))
      ? [search.spec.xHandle]
      : [],
  );

  return [...new Set(handles)];
}

export async function xAccountsNotFound(product: Product): Promise<XAccountsNotFoundDto> {
  const searches = await repositories.signalQuery.listByOrganization(product.organizationId, "x");
  const notFound = searches.filter(isXAccountNotFound);

  return {
    own: handlesNotFound(ownSearches(product), notFound),
    competitors: handlesNotFound(wantedCompetitorSearches(product.competitors), notFound),
  };
}
