import type { ContentNetwork } from "@huglead/storage-values";
import { contentLimits } from "../constants/content.constant.js";
import { xPostLength } from "./x-post-length.util.js";

export type PostTextProblem = { over: number; type: "too_long" } | { type: "empty" };

export function postTextProblem(network: ContentNetwork, text: string): PostTextProblem | null {
  if (text.trim() === "") {
    return { type: "empty" };
  }

  const over =
    network === "x"
      ? xPostLength(text) - contentLimits.MAX_X_POST_LENGTH
      : text.length - contentLimits.MAX_SAVED_TEXT_LENGTH[network];

  return over > 0 ? { over, type: "too_long" } : null;
}
