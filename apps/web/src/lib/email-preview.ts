import type { SequenceLeadsDto, SequenceStep } from "@huglead/shared/dtos";
import { emailHtmlOf, entryOf, fillHtml, type SequenceContext } from "@huglead/shared/sequence";
import { fillTemplate } from "@huglead/shared/utils";
import { templateVariableLabels } from "./template-labels";

export type EmailStep = Extract<SequenceStep, { type: "email" | "followup" }>;

interface PreviewedEmail extends Pick<SequenceContext, "threadId"> {
  leads: Pick<SequenceLeadsDto, "best">;
  step: EmailStep;
  steps: readonly SequenceStep[];
}

export interface EmailPreview {
  page: string;
  subject: string;
}

const NO_SUBJECT = "No subject";
const WRITTEN_BY_HUGLEAD = "Huglead writes the subject";

const PAGE_START = [
  '<!doctype html><meta charset="utf-8">',
  '<meta http-equiv="Content-Security-Policy" content="',
  "default-src 'none'; img-src data: https:; style-src 'unsafe-inline'",
  '"><base target="_blank"><style>',
  "html{color-scheme:light}",
  "body{margin:0;background:#fff;font:14px/1.5 Arial,sans-serif;color:#1f2937;overflow-wrap:anywhere}",
  "a{pointer-events:none!important}",
  "</style>",
].join("");

function subjectOf({ leads: { best }, step, steps, threadId }: PreviewedEmail): string {
  const email = step.type === "email" ? step : entryOf(steps, threadId ?? "")?.step;

  if (email?.type !== "email") {
    return NO_SUBJECT;
  }

  if (email.mode === "ai") {
    return WRITTEN_BY_HUGLEAD;
  }

  const subject = fillTemplate(
    email.subject,
    (variable, fallback) => best?.[variable] ?? fallback ?? templateVariableLabels[variable],
  ).trim();

  if (subject === "") {
    return NO_SUBJECT;
  }

  return email === step ? subject : `Re: ${subject}`;
}

export function emailPreview(email: PreviewedEmail): EmailPreview {
  const {
    leads: { best },
    step,
  } = email;
  const html = fillHtml(
    emailHtmlOf(step),
    (variable, fallback) =>
      best?.[variable] ?? (fallback === null ? templateVariableLabels[variable] : null),
  );

  return { page: `${PAGE_START}${html}`, subject: subjectOf(email) };
}
