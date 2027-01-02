import type { SequenceStep } from "@huglead/storage-values";
import type { TemplateVariable } from "../constants/template-variable.constant.js";
import {
  fillTemplate,
  templateProblem,
  templateToken,
  unknownTokensIn,
  unknownTokensInHtml,
} from "../utils/message-template.util.js";
import { emailHtmlOf } from "./email-html.js";
import { reasonAgainst, type SequenceEntry, walkSequence } from "./reading.js";
import { sequenceLimits } from "./schema.js";

export type SequenceField = "html" | "place" | "subject" | "text";

export interface SequenceProblem {
  field: SequenceField;
  id: string | null;
  text: string;
}

export type LongestValues = Readonly<Record<TemplateVariable, string | null>>;

type TextKind = keyof typeof sequenceLimits.MAX_TEXT_LENGTH;

interface WrittenText {
  field: SequenceField;
  kind: TextKind;
  text: string;
}

const EMPTY: Readonly<Record<TextKind, string>> = {
  comment: "Write the comment",
  email: "Write the email",
  message: "Write the message",
  note: "Write the note",
  subject: "Write a subject",
};

export function longestLengthOf(text: string, longest: LongestValues): number {
  return fillTemplate(text, (variable, fallback) => {
    const value = longest[variable] ?? "";
    const instead = fallback ?? (value === "" ? templateToken(variable) : "");
    return value.length > instead.length ? value : instead;
  }).length;
}

function tokenProblem(token: string): string {
  return token.includes("|") ? `${token} can't be filled in` : `${token} isn't a variable`;
}

function lengthProblem({ kind, text }: WrittenText, longest: LongestValues): string | null {
  const over = longestLengthOf(text, longest) - sequenceLimits.MAX_TEXT_LENGTH[kind];
  return over > 0 ? `${String(over)} ${over === 1 ? "character" : "characters"} too long` : null;
}

function problemsIn(written: WrittenText, longest: LongestValues): (string | null)[] {
  const { field, kind, text } = written;

  if (text.trim() === "") {
    return [EMPTY[kind]];
  }

  if (field === "html") {
    return unknownTokensInHtml(text).map(tokenProblem);
  }

  const unknown = unknownTokensIn(text);

  return [
    ...(unknown.length > 0 ? unknown.map(tokenProblem) : [templateProblem(text)]),
    lengthProblem(written, longest),
  ];
}

function emailBodyOf(step: Extract<SequenceStep, { type: "email" | "followup" }>): WrittenText {
  return step.format === "html"
    ? { field: "html", kind: "email", text: emailHtmlOf(step) }
    : { field: "text", kind: "email", text: step.text };
}

function ownTextsOf(step: SequenceStep): WrittenText[] {
  if (!("mode" in step) || step.mode === "ai") {
    return [];
  }

  switch (step.type) {
    case "connect":
      return step.note ? [{ field: "text", kind: "note", text: step.text }] : [];
    case "email":
      return [{ field: "subject", kind: "subject", text: step.subject }, emailBodyOf(step)];
    case "followup":
      return [emailBodyOf(step)];
    default:
      return [{ field: "text", kind: step.type, text: step.text }];
  }
}

function problemsOf({ context, step }: SequenceEntry, longest: LongestValues): SequenceProblem[] {
  const reason = reasonAgainst(step.type, context);
  const place = { field: "place", text: reason } as const;
  const texts = ownTextsOf(step).flatMap((written) =>
    problemsIn(written, longest).map((text) => ({ field: written.field, text })),
  );

  return [place, ...texts].flatMap(({ field, text }) =>
    text === null ? [] : [{ field, id: step.id, text }],
  );
}

export function sequenceProblems(
  steps: readonly SequenceStep[],
  longest: LongestValues,
): SequenceProblem[] {
  return steps.length === 0
    ? [{ field: "place", id: null, text: "Add a first step" }]
    : walkSequence(steps).flatMap((entry) => problemsOf(entry, longest));
}
