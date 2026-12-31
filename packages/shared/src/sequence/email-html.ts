import type { EmailSequenceStep, FollowUpSequenceStep } from "@huglead/storage-values";
import type { TemplateVariable } from "../constants/template-variable.constant.js";
import { fillTemplate, templateToken } from "../utils/message-template.util.js";

const PARAGRAPH_BREAK = /\n{2,}/;
const NO_LETTER_OR_DIGIT = /[^\p{L}\p{N}]/gu;

function escapeText(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function escapeValue(value: string): string {
  return value.replace(NO_LETTER_OR_DIGIT, (char) => `&#${String(char.codePointAt(0))};`);
}

export function htmlOfText(text: string): string {
  const paragraphs = text
    .trim()
    .split(PARAGRAPH_BREAK)
    .map(
      (words) =>
        `    <p style="margin: 0 0 16px">${escapeText(words).replaceAll("\n", "<br>")}</p>`,
    );

  return `<body style="margin: 0; padding: 24px; background: #f3f4f6">
  <div style="max-width: 520px; margin: 0 auto; padding: 28px; border-radius: 12px; background: #ffffff; font: 15px/1.6 Arial, sans-serif; color: #1f2937">
${paragraphs.join("\n")}
  </div>
</body>`;
}

export function emailHtmlOf({
  html,
  text,
}: Pick<EmailSequenceStep | FollowUpSequenceStep, "html" | "text">): string {
  return html ?? (text.trim() === "" ? "" : htmlOfText(text));
}

export function fillHtml(
  html: string,
  valueOf: (variable: TemplateVariable, fallback: string | null) => string | null,
): string {
  return fillTemplate(html, (variable, fallback) => {
    const value = valueOf(variable, fallback);
    return value === null ? (fallback ?? templateToken(variable)) : escapeValue(value);
  });
}
