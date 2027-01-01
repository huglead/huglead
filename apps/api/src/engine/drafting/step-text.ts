import { sequenceLimits } from "@huglead/shared/sequence";
import { mayPostComment, templateVariablesIn, unknownTokensInHtml } from "@huglead/shared/utils";
import type { MessageProblem } from "./message-check.js";

export type StepTextKind = "comment" | "email" | "followup" | "message" | "note";

export interface WrittenText {
  html: string | null;
  subject: string | null;
  text: string;
}

export type StepTextProblem =
  Extract<MessageProblem, "empty" | "link" | "placeholder" | "too_long"> | "repeated";

interface TextPlace {
  earlierTexts: readonly string[];
  kind: StepTextKind;
  sendTo: string;
}

const { MAX_HTML_LENGTH, MAX_TEXT_LENGTH } = sequenceLimits;
const MAX_LENGTH: Readonly<Record<StepTextKind, number>> = {
  ...MAX_TEXT_LENGTH,
  followup: MAX_TEXT_LENGTH.email,
};
const BRACE_OR_BRACKET = /[{}[\]]/;

function comparable(text: string): string {
  return text.trim().toLowerCase();
}

function isTooLong({ html, subject, text }: WrittenText, kind: StepTextKind): boolean {
  const isBodyTooLong =
    html === null ? text.length > MAX_LENGTH[kind] : html.length > MAX_HTML_LENGTH;

  return isBodyTooLong || (subject ?? "").length > MAX_TEXT_LENGTH.subject;
}

function hasPlaceholder({ html, subject, text }: WrittenText): boolean {
  return html === null
    ? BRACE_OR_BRACKET.test(`${subject ?? ""}${text}`)
    : BRACE_OR_BRACKET.test(subject ?? "") ||
        templateVariablesIn(html).length > 0 ||
        unknownTokensInHtml(html).length > 0;
}

/** The last look at a text before it goes out by itself. */
export function stepTextProblems(
  written: WrittenText,
  { earlierTexts, kind, sendTo }: TextPlace,
): StepTextProblem[] {
  const { subject, text } = written;
  const checks: ReadonlyArray<readonly [StepTextProblem, boolean]> = [
    ["empty", text.trim() === "" || subject?.trim() === ""],
    ["too_long", isTooLong(written, kind)],
    ["placeholder", hasPlaceholder(written)],
    ["link", kind === "comment" && !mayPostComment(sendTo, text)],
    ["repeated", earlierTexts.some((earlier) => comparable(earlier) === comparable(text))],
  ];

  return checks.flatMap(([problem, isFound]) => (isFound ? [problem] : []));
}
