import type { UsageProvider } from "@huglead/db";
import { randomUUID } from "node:crypto";
import { engineConstants } from "../constants.js";
import { reserveMonthly, settledRead } from "../monthly-cap.js";
import { reportFailure } from "../report-failure.js";
import type { VendorSecret } from "../sources/registry.js";
import type { RecordUsage } from "../usage.js";
import { VendorError } from "../vendor-error.js";
import { reportVendorFailure } from "../vendor-failure.js";

type ContentProvider = Extract<UsageProvider, "context_dev" | "openrouter">;

export interface CappedCall {
  maxCostMicros: number;
  phase: string;
  postId: string;
  productId: string;
  provider: ContentProvider;
}

export interface CappedAnswer<T> {
  answer: T | null;
  isFree: boolean;
}

const { monthlyMaxMicros, operation } = engineConstants.contentWriting;

const SECRETS: Readonly<Record<ContentProvider, VendorSecret>> = {
  context_dev: "CONTEXT_DEV_API_KEY",
  openrouter: "OPENROUTER_API_KEY",
};

export async function askWithinCap<T>(
  { maxCostMicros, phase, postId, productId, provider }: CappedCall,
  ask: (recordUsage: RecordUsage) => Promise<T>,
): Promise<CappedAnswer<T>> {
  const id = `content-write:${randomUUID()}`;
  const reservation = { id, maxCostMicros, monthlyMaxMicros, operation, productId, provider };
  let spentMicros = 0;

  try {
    if (!(await reserveMonthly(reservation))) {
      return { answer: null, isFree: true };
    }

    const answer = await settledRead(id, `${phase}_cost`, async (recordUsage) =>
      ask(async (usage) => {
        spentMicros += usage.costMicros;
        await recordUsage(usage);
      }),
    );

    return { answer, isFree: spentMicros === 0 };
  } catch (err) {
    await reportFailure(phase, () =>
      reportVendorFailure(err, SECRETS[provider], { phase, postId, productId }),
    );
    const isCostUnknown = err instanceof VendorError && err.isCostUnknown;

    return { answer: null, isFree: spentMicros === 0 && !isCostUnknown };
  }
}
