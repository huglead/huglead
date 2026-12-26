import { repositories, type SignalQuery, type UsageProvider } from "@huglead/db";
import { httpStatus } from "@huglead/shared/constants";
import { randomUUID } from "node:crypto";
import { engineConstants } from "./constants.js";
import { isSameSearch } from "./fingerprint.js";
import { hasUsableKey, reportMissingKey } from "./missing-key.js";
import { reserveMonthly, settledRead } from "./monthly-cap.js";
import { ownSearches, type OwnSpec } from "./profile/own-searches.js";
import { reservedTreg } from "./reserved-treg.js";
import type { RecordUsage } from "./usage.js";
import { VendorError } from "./vendor-error.js";
import { COST_MICROS_PER_USD, type TregCaller } from "./vendors/treg.js";

export interface OwnQuery<Spec extends OwnSpec = OwnSpec> extends SignalQuery {
  spec: Spec;
}

interface OwnReadInput {
  maxCostMicros: number;
  provider: UsageProvider;
}

class OwnReadRefusedError extends Error {}

const { monthlyMaxMicros, operation } = engineConstants.ownAccounts.reads;

function ceilingError(): OwnReadRefusedError {
  return new OwnReadRefusedError(`${operation} reached its monthly ceiling`);
}

export async function isAccountConfirmed(query: OwnQuery): Promise<boolean> {
  const product = await repositories.product.findById(query.spec.productId);

  return (
    product?.status === "ready" &&
    ownSearches(product).some((search) => isSameSearch(search, query))
  );
}

export function ownTreg(query: OwnQuery): TregCaller {
  const { id: queryId, nextRunAt, spec } = query;

  return {
    request: async (request) => {
      const { endpoint, item, maxCostUsd } = request;

      if (!hasUsableKey("TREG_TOKEN")) {
        await reportMissingKey("TREG_TOKEN");
        throw new OwnReadRefusedError("TREG_TOKEN is not set");
      }

      const treg = await reservedTreg({
        attempt: query,
        calls: 1,
        maxCostMicros: Math.round(maxCostUsd * COST_MICROS_PER_USD),
        monthlyMaxMicros,
        operation,
        productId: spec.productId,
        queryId,
        reservation: `own:${queryId}:${String(nextRunAt.getTime())}:${endpoint}:${String(item)}`,
      });

      if (treg === null) {
        throw ceilingError();
      }

      return treg.request(request);
    },
  };
}

export async function ownRead<T>(
  { id: queryId, spec }: OwnQuery,
  { maxCostMicros, provider }: OwnReadInput,
  read: (recordUsage: RecordUsage) => Promise<T>,
): Promise<T> {
  const id = `own:${queryId}:${randomUUID()}`;
  const isReserved = await reserveMonthly({
    id,
    maxCostMicros,
    monthlyMaxMicros,
    operation,
    productId: spec.productId,
    provider,
    queryId,
  });

  if (!isReserved) {
    throw ceilingError();
  }

  return settledRead(id, "own_read_cost", read);
}

export async function noneIfOptedOut<T>(read: () => Promise<T[]>): Promise<T[]> {
  try {
    return await read();
  } catch (err) {
    if (err instanceof VendorError && err.status === httpStatus.UNAVAILABLE_FOR_LEGAL_REASONS) {
      return [];
    }

    throw err;
  }
}

export async function unlessRefused<T>(read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch (err) {
    if (err instanceof OwnReadRefusedError) {
      return null;
    }

    throw err;
  }
}
