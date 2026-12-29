import type { MessageTemplate } from "@huglead/db";
import { isEditedTemplate } from "../drafting/edited-template.js";
import { rowVersionOf } from "../row-version.js";

export function describeTemplate(template: MessageTemplate) {
  const { channel, instructions, text } = template;

  return {
    channel,
    text,
    instructions,
    version: rowVersionOf(template),
    in_use: isEditedTemplate(template),
  };
}
