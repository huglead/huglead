import { httpStatus } from "@huglead/shared/constants";
import { env } from "../../env.js";
import { engineConstants } from "../constants.js";
import { VendorError } from "../vendor-error.js";
import type { StructuredCompletionRequest } from "../vendors/openrouter.js";

type WriterModel = Pick<StructuredCompletionRequest<unknown>, "maxPrice" | "model">;

const { maxPrice, model: defaultModel } = engineConstants.contentWriting;

const UNSUPPORTED_CODE = "404 Filter by Parameters";
const MODEL_REFUSALS: ReadonlySet<number | null> = new Set([
  httpStatus.BAD_REQUEST,
  httpStatus.NOT_FOUND,
]);
const REASONS: ReadonlyMap<string | null, string> = new Map([
  ["400 unknown_model", "OpenRouter has no model with this ID"],
  [UNSUPPORTED_CODE, "it has no structured output"],
]);

export function writerModel(): WriterModel {
  const { SOCIAL_POSTS_MODEL: model } = env;
  return model === undefined ? { maxPrice, model: defaultModel } : { model };
}

export function isUnsupported(err: unknown): boolean {
  return err instanceof VendorError && err.code === UNSUPPORTED_CODE;
}

export function withModelNamed(err: unknown): unknown {
  const model = env.SOCIAL_POSTS_MODEL;

  if (model === undefined || !(err instanceof VendorError) || !MODEL_REFUSALS.has(err.status)) {
    return err;
  }

  const { code, message, provider, status } = err;
  const reason = REASONS.get(code) ?? message;

  return new VendorError(`SOCIAL_POSTS_MODEL is "${model}", which can't write posts: ${reason}`, {
    cause: err,
    code,
    provider,
    retryable: false,
    status,
  });
}
