import * as z from "zod";
import { productLimits } from "../constants/product.constant.js";
import { templateProblem } from "../utils/message-template.util.js";
import { visibleTextSchema } from "./visible-text.validator.js";

const { MAX_LENGTH, SUBJECT_MAX_LENGTH } = productLimits.messageTemplate;

function templateSchema(maxLength: number): z.ZodString {
  return visibleTextSchema(maxLength).superRefine((text, context) => {
    const message = templateProblem(text);

    if (message !== null) {
      context.addIssue({ code: "custom", message });
    }
  });
}

const MessageTemplateTextSchema = templateSchema(MAX_LENGTH);
const MessageTemplateSubjectSchema = templateSchema(SUBJECT_MAX_LENGTH)
  .refine((subject) => !subject.includes("\n"), "Write the subject on one line")
  .nullable()
  .describe("The subject of the email, null for none");

export const MessageTemplateSchema = z.object({
  subject: MessageTemplateSubjectSchema,
  text: MessageTemplateTextSchema,
});

export const SaveMessageStyleBodySchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("ai") }),
  z.object({
    mode: z.literal("template"),
    subject: MessageTemplateSubjectSchema.optional().describe(
      "The subject of the email, null for none. Omit it to keep the stored one.",
    ),
    text: MessageTemplateTextSchema.optional().describe(
      "The text of the message. Omit it to keep the stored one, which has to exist then.",
    ),
  }),
]);

export type SaveMessageStyleBody = z.infer<typeof SaveMessageStyleBodySchema>;

export const PreviewMessageTemplateBodySchema = MessageTemplateSchema.extend({
  leadId: z.uuid().nullable().describe("The lead to write to, null for the first that fits"),
  subject: MessageTemplateSubjectSchema.default(null),
});

export type PreviewMessageTemplateBody = z.infer<typeof PreviewMessageTemplateBodySchema>;
