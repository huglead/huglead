import type { MessageMode, MessagePreviewDto, MessageStyleDto } from "@huglead/shared/dtos";
import { MessageTemplateSchema, type SaveMessageStyleBody } from "@huglead/shared/validators";
import * as z from "zod";
import type { AutosaveCheck, Edit } from "./autosave";
import { templateVariableLabels } from "./template-labels";

export type TemplateDraft = Record<"subject" | "text", string>;

export interface StyleDraft extends Partial<TemplateDraft> {
  mode: MessageMode;
}

type WrittenStyle = { mode: "ai" } | ({ mode: "template" } & z.infer<typeof MessageTemplateSchema>);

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

export function savedTemplate({
  subject,
  text,
}: Pick<MessageStyleDto, "subject" | "text">): TemplateDraft {
  return { subject: subject ?? "", text: text ?? "" };
}

export function storedStyle(style: MessageStyleDto): StyleDraft {
  return { mode: style.mode, ...savedTemplate(style) };
}

export function shownTemplate(
  stored: Partial<TemplateDraft>,
  typed: Partial<TemplateDraft>,
): TemplateDraft {
  return {
    subject: typed.subject ?? stored.subject ?? "",
    text: typed.text ?? stored.text ?? "",
  };
}

export function isBlankTemplate({ subject, text }: TemplateDraft): boolean {
  return subject.trim() === "" && text.trim() === "";
}

export function writtenSubject(subject: string): string | null {
  return subject.trim() || null;
}

export const MessageStyleFormSchema: z.ZodType<WrittenStyle, WrittenStyle> = z
  .custom<WrittenStyle>()
  .transform((style): WrittenStyle =>
    style.mode === "ai" ? style : { ...style, subject: writtenSubject(style.subject ?? "") },
  )
  .pipe(
    z.discriminatedUnion("mode", [
      z.object({ mode: z.literal("ai") }),
      MessageTemplateSchema.extend({ mode: z.literal("template") }),
    ]),
  );

export function templateFieldProblem(
  field: keyof TemplateDraft,
  draft: TemplateDraft,
): string | null {
  const { error } = MessageStyleFormSchema.safeParse({ mode: "template", ...draft });
  return error?.issues.find(({ path }) => path[0] === field)?.message ?? null;
}

function isSameText(left: string | undefined, right: string | undefined): boolean {
  return left?.trim() === right?.trim();
}

export function editedParts(
  before: Partial<TemplateDraft>,
  { subject, text }: Partial<TemplateDraft>,
): Partial<TemplateDraft> {
  return {
    ...(subject === undefined || isSameText(before.subject, subject) ? {} : { subject }),
    ...(text === undefined || isSameText(before.text, text) ? {} : { text }),
  };
}

export function mergedStyle({ before, mine, theirs }: Edit<StyleDraft>): AutosaveCheck<StyleDraft> {
  const edits = editedParts(before, mine);

  if (mine.mode === before.mode && Object.keys(edits).length === 0) {
    return { ok: true, value: theirs };
  }

  const { data, error } = MessageStyleFormSchema.safeParse({
    ...theirs,
    ...edits,
    mode: mine.mode,
  });

  if (data === undefined) {
    return { error: error.issues.map(({ message }) => message).join(" "), ok: false };
  }

  return {
    ok: true,
    value:
      data.mode === "ai" ? { ...theirs, ...data } : { mode: data.mode, ...savedTemplate(data) },
  };
}

export function rebasedStyle({
  before,
  mine,
  theirs,
}: Edit<StyleDraft>): Pick<Edit<StyleDraft>, "before" | "mine"> {
  const edits = editedParts(before, mine);
  const rebased = { before: { ...before }, mine: { ...mine } };

  for (const part of ["subject", "text"] as const) {
    if (edits[part] === undefined) {
      rebased.before[part] = theirs[part];

      if (!isSameText(mine[part], theirs[part])) {
        rebased.mine[part] = undefined;
      }
    }
  }

  return rebased;
}

export function styleChanges(next: StyleDraft, stored: StyleDraft): SaveMessageStyleBody {
  const { mode } = next;

  if (mode === "ai") {
    return { mode };
  }

  const { subject, ...parts } = editedParts(stored, next);
  return { mode, ...parts, ...(subject === undefined ? {} : { subject: writtenSubject(subject) }) };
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

export function knownShare(known: number, checked: number): string {
  const share = (100 * known) / checked;

  if (known === 0 || known === checked) {
    return `${String(share)}%`;
  }

  return share < 1 ? "under 1%" : `${String(Math.min(Math.round(share), 99))}%`;
}
