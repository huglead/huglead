import { time } from "@huglead/shared/constants";
import * as z from "zod";
import { env } from "../../env.js";
import { JsonTextSchema } from "../../lib/json-text.js";
import { isBalanceRefusal } from "../balance-refusal.js";
import { engineConstants } from "../constants.js";
import { previewConstants } from "../preview/constants.js";
import { currentUnpaidRun } from "../preview/unpaid-run.js";
import { profileConstants } from "../profile/constants.js";
import type { RecordUsage } from "../usage.js";
import { VendorError } from "../vendor-error.js";
import {
  invalidResponseError,
  isRejected,
  sendVendorRequest,
  statusError,
  type VendorAnswer,
} from "./vendor-request.js";

export interface TokenPrice {
  completion: number;
  prompt: number;
}

const COMPLETIONS_URL = "https://openrouter.ai/api/v1/chat/completions";
const COST_MICROS_PER_CREDIT = 1_000_000;
const DEFAULT_TIMEOUT_MS = time.ONE_MINUTE;
const PROMPT_OVERHEAD_TOKENS = 1000;
const MAX_MICROS_PER_TOKEN: Readonly<Record<string, TokenPrice | undefined>> = {
  [engineConstants.graderModel]: { prompt: 0.3, completion: 1.2 },
  [profileConstants.model]: { prompt: 3, completion: 15 },
};
const CUT_OFF_REASON = "length";
const UNKNOWN_MODEL_ENDING = " is not a valid model ID";
const UNFINISHED_REASONS: ReadonlySet<string | null | undefined> = new Set([
  "error",
  CUT_OFF_REASON,
]);

const CutOffBodySchema = z.object({
  choices: z.tuple([z.object({ finish_reason: z.literal(CUT_OFF_REASON) })], z.unknown()),
});

const UsageBodySchema = z.object({
  usage: z.object({
    cost: z.number().nonnegative().nullable().catch(null),
    total_tokens: z.int().nonnegative().catch(0),
  }),
});

const ErrorLabelSchema = z
  .string()
  .regex(/^[\w ]{1,60}$/)
  .optional()
  .catch(undefined);

const ErrorBodySchema = z
  .object({
    error: z
      .object({
        code: z.union([z.number(), z.string()]).transform(String),
        message: z.string().catch(""),
        metadata: z
          .object({ failed_routing_step: ErrorLabelSchema, reason: ErrorLabelSchema })
          .nullish()
          .catch(null),
      })
      .transform(({ code, message, metadata }) => {
        const problem = message.endsWith(UNKNOWN_MODEL_ENDING) ? "unknown_model" : undefined;
        return [code, problem, metadata?.reason, metadata?.failed_routing_step]
          .filter(Boolean)
          .join(" ");
      })
      .optional(),
  })
  .catch({});

export type ReasoningEffort = "none" | "low" | "high";

export interface StructuredCompletionRequest<T> {
  operation: string;
  model: string;
  name: string;
  schema: z.ZodType<T>;
  messages: ReadonlyArray<{ role: "system" | "user"; content: string }>;
  maxTokens: number;
  maxTokensWhenCutOff?: number;
  maxPrice?: TokenPrice;
  preferredTokensPerSecond?: number;
  reasoningEffort?: ReasoningEffort;
  reservedCostMicros?: number;
  temperature?: number;
  sendsMaxPrice?: boolean;
  timeoutMs?: number;
}

function completionSchema<T>(schema: z.ZodType<T>) {
  const choice = z.object({
    error: z.null().optional(),
    finish_reason: z
      .string()
      .nullish()
      .refine((reason) => !UNFINISHED_REASONS.has(reason)),
    message: z.object({ content: JsonTextSchema.pipe(schema) }),
  });

  return z.object({ error: z.null().optional(), choices: z.tuple([choice], z.unknown()) });
}

function highestCostMicros(body: object, maxTokens: number, price: TokenPrice): number {
  const promptBytes = new TextEncoder().encode(JSON.stringify(body)).length;
  return (promptBytes + PROMPT_OVERHEAD_TOKENS) * price.prompt + maxTokens * price.completion;
}

class CutOffError extends VendorError {}

function limitsOf({
  maxTokens,
  model,
  reasoningEffort,
}: StructuredCompletionRequest<unknown>): Pick<
  StructuredCompletionRequest<unknown>,
  "maxTokens" | "reasoningEffort"
> {
  if (currentUnpaidRun() === undefined || model !== profileConstants.model) {
    return { maxTokens, reasoningEffort };
  }

  const { profileRequest } = previewConstants;
  return { ...profileRequest, maxTokens: Math.min(maxTokens, profileRequest.maxTokens) };
}

async function askModel<T>(
  request: StructuredCompletionRequest<T>,
  recordUsage: RecordUsage,
): Promise<T> {
  const { messages, model, name, operation, schema, temperature } = request;
  const call = { provider: "openrouter", operation } as const;
  const isUnpaid = currentUnpaidRun() !== undefined;
  const maxPrice =
    request.maxPrice ??
    (isUnpaid || request.sendsMaxPrice === true ? MAX_MICROS_PER_TOKEN[model] : undefined);
  const { maxTokens, reasoningEffort } = limitsOf(request);
  const body = {
    model,
    messages,
    max_tokens: maxTokens,
    reasoning: reasoningEffort === undefined ? undefined : { effort: reasoningEffort },
    temperature,
    response_format: {
      type: "json_schema",
      json_schema: { name, strict: true, schema: z.toJSONSchema(schema) },
    },
    provider: {
      require_parameters: true,
      max_price: maxPrice,
      preferred_min_throughput: request.preferredTokensPerSecond,
    },
  };
  const price = maxPrice ?? MAX_MICROS_PER_TOKEN[model];
  const highestMicros = price === undefined ? 0 : highestCostMicros(body, maxTokens, price);
  const unknownCostMicros = request.reservedCostMicros ?? Math.ceil(highestMicros);
  let answer: VendorAnswer;

  try {
    answer = await sendVendorRequest({
      ...call,
      apiKey: env.OPENROUTER_API_KEY,
      method: "POST",
      url: COMPLETIONS_URL,
      body,
      maxCostMicros: maxPrice === undefined ? undefined : highestMicros,
      timeoutMs: request.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    });
  } catch (err) {
    if (!isUnpaid && err instanceof VendorError && err.code === "unreachable") {
      await recordUsage({ ...call, units: 0, costMicros: unknownCostMicros });
    }

    throw err;
  }

  const billed = UsageBodySchema.safeParse(answer.body);
  const { cost, total_tokens: units } = billed.data?.usage ?? { cost: null, total_tokens: 0 };
  const { reservation } = answer;
  const { error: errorCode } = ErrorBodySchema.parse(answer.body);
  const isAnswered = answer.ok && errorCode === undefined;

  if (cost !== null) {
    const costMicros = Math.round(cost * COST_MICROS_PER_CREDIT);
    await recordUsage({ ...call, units, costMicros, reservation });
  } else if (reservation === undefined && isAnswered) {
    await recordUsage({ ...call, units, costMicros: unknownCostMicros });
  } else if (reservation !== undefined && !billed.success && isRejected(answer.status)) {
    await recordUsage({ ...call, units, costMicros: 0, reservation });
  }

  if (!answer.ok) {
    throw statusError(call, answer, { code: errorCode });
  }

  const completion = completionSchema(schema).safeParse(answer.body);

  if (!completion.success) {
    const error = invalidResponseError(call, answer, completion.error, true);
    throw CutOffBodySchema.safeParse(answer.body).success
      ? new CutOffError(error.message, error)
      : error;
  }

  return completion.data.choices[0].message.content;
}

export async function completeStructured<T>(
  request: StructuredCompletionRequest<T>,
  recordUsage: RecordUsage,
): Promise<T> {
  const { maxTokens, maxTokensWhenCutOff = maxTokens } = request;

  try {
    return await askModel(request, recordUsage);
  } catch (err) {
    if (
      maxTokensWhenCutOff <= maxTokens ||
      currentUnpaidRun() !== undefined ||
      !(err instanceof CutOffError)
    ) {
      throw err;
    }
  }

  try {
    return await askModel({ ...request, maxTokens: maxTokensWhenCutOff }, recordUsage);
  } catch (err) {
    throw isBalanceRefusal(err)
      ? new VendorError("The answer was cut off, and the balance is too low for a longer one", {
          cause: err,
          code: "cut_off",
          provider: err.provider,
          retryable: false,
        })
      : err;
  }
}
