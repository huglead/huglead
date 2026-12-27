import type { MessagePreviewDto, MessageStyleDto } from "@huglead/shared/dtos";
import { type SaveMessageStyleBody, SaveMessageStyleBodySchema } from "@huglead/shared/validators";
import * as z from "zod";
import { templateVariableLabels } from "./template-labels";

export type TemplateDraft = Record<"subject" | "text", string>;

type SaveMessageStyleInput = z.input<typeof SaveMessageStyleBodySchema>;

type TemplateReach = Pick<
  MessagePreviewDto,
  "checkedLeads" | "missing" | "reachedLeads" | "tooLongLeads"
>;

export interface TemplateCoverage {
  gaps: string[];
  isReaching: boolean;
  summary: string;
}

const SENT_STAYS = "Messages you marked as sent stay as they are.";

function unsentLeadCount(count: number): string {
  return count === 1 ? "1 unsent lead" : `${count} unsent leads`;
}

// The AI choice has no template, so one that is not finished never blocks it.
export function savedStyle({ mode, subject, text }: MessageStyleDto): SaveMessageStyleBody {
  return mode === "ai" ? { mode } : { mode, subject, text: text ?? "" };
}

export function savedTemplate({ subject, text }: MessageStyleDto): TemplateDraft {
  return { subject: subject ?? "", text: text ?? "" };
}

export function isStoredTemplate(
  { subject, text }: TemplateDraft,
  style: MessageStyleDto,
): boolean {
  const stored = savedTemplate(style);
  return subject === stored.subject && text === stored.text;
}

export function isBlankTemplate({ subject, text }: TemplateDraft): boolean {
  return subject.trim() === "" && text.trim() === "";
}

export function writtenSubject(subject: string): string | null {
  return subject.trim() || null;
}

export const MessageStyleFormSchema: z.ZodType<SaveMessageStyleBody, SaveMessageStyleBody> = z
  .custom<SaveMessageStyleBody>()
  .transform((style): SaveMessageStyleInput =>
    style.mode === "ai" ? style : { ...style, subject: writtenSubject(style.subject ?? "") },
  )
  .pipe(SaveMessageStyleBodySchema);

export function templateFieldProblem(
  field: keyof TemplateDraft,
  draft: TemplateDraft,
): string | null {
  const { error } = MessageStyleFormSchema.safeParse({ mode: "template", ...draft });
  return error?.issues.find(({ path }) => path[0] === field)?.message ?? null;
}

export function templateCoverage(
  { checkedLeads, missing, reachedLeads, tooLongLeads }: TemplateReach,
  unsentLeads: number,
): TemplateCoverage | null {
  if (checkedLeads === 0) {
    return null;
  }

  const pool =
    checkedLeads < unsentLeads
      ? `your best ${unsentLeadCount(checkedLeads)}`
      : unsentLeadCount(checkedLeads);
  const gaps = missing.map(
    ({ leads, variable }) => `${templateVariableLabels[variable]} unknown for ${leads}`,
  );

  return {
    gaps: tooLongLeads === 0 ? gaps : [...gaps, `Too long for ${tooLongLeads}`],
    isReaching: reachedLeads > 0,
    summary: `${reachedLeads} of ${pool} ${reachedLeads === 1 ? "gets" : "get"} this message.`,
  };
}

export function styleInfo({
  mode,
  unsentLeads,
}: Pick<MessageStyleDto, "mode" | "unsentLeads">): string {
  if (unsentLeads === 0) {
    return "Every new lead gets the message you choose here.";
  }

  const change = `changes the message of ${unsentLeadCount(unsentLeads)} right away. ${SENT_STAYS}`;

  return mode === "template"
    ? `What you write here ${change}`
    : `Huglead writes each message when you open the lead. If you switch to your own template, it ${change}`;
}

// Never says that every lead or no lead has a detail when that is only nearly so.
export function knownShare(known: number, checked: number): string {
  const share = (100 * known) / checked;

  if (known === 0 || known === checked) {
    return `${String(share)}%`;
  }

  return share < 1 ? "under 1%" : `${String(Math.min(Math.round(share), 99))}%`;
}
