import type { RecordUsage } from "../usage.js";
import { VendorError } from "../vendor-error.js";
import { completeStructured, type StructuredCompletionRequest } from "../vendors/openrouter.js";
import { draftingConstants } from "./constants.js";

type WriterRequest<T> = Pick<
  StructuredCompletionRequest<T>,
  "messages" | "name" | "operation" | "schema"
>;

const { writerCallMaxCostMicros, writerMaxTokens, writerModel, writerTimeoutMs } =
  draftingConstants;

/** Resolves to `null` when the writer's answer can't be read. */
export async function askWriter<T>(
  request: WriterRequest<T>,
  recordUsage: RecordUsage,
): Promise<T | null> {
  try {
    return await completeStructured(
      {
        ...request,
        maxTokens: writerMaxTokens,
        model: writerModel,
        reasoningEffort: "low",
        reservedCostMicros: writerCallMaxCostMicros,
        timeoutMs: writerTimeoutMs,
      },
      recordUsage,
    );
  } catch (err) {
    if (err instanceof VendorError && err.code === "invalid_response") {
      return null;
    }

    throw err;
  }
}
