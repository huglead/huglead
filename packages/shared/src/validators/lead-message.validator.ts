import * as z from "zod";
import { productLimits } from "../constants/product.constant.js";

const { leadEmail, sentText, website } = productLimits;

const seenText = z.string().min(1).max(sentText.MAX_LENGTH).describe("The text the caller saw");

const lastPress = z
  .uuid()
  .nullable()
  .describe(
    "The `pressId` the caller saw, null before the first press. An older one sends nothing",
  );

export const SendLeadEmailBodySchema = z.object({
  address: z.string().min(1).max(leadEmail.MAX_LENGTH).describe("The address the caller saw"),
  subject: z.string().min(1).max(sentText.MAX_LENGTH).describe("The subject the caller saw"),
  text: seenText,
  after: lastPress,
});

export type SendLeadEmailBody = z.infer<typeof SendLeadEmailBodySchema>;

export const PostLeadCommentBodySchema = z.object({
  address: z.string().min(1).max(website.MAX_LENGTH).describe("The post's address the caller saw"),
  text: seenText,
  after: lastPress,
});

export type PostLeadCommentBody = z.infer<typeof PostLeadCommentBodySchema>;

const profileAddress = z
  .string()
  .min(1)
  .max(website.MAX_LENGTH)
  .describe("The address of the LinkedIn profile the caller saw");

export const SendLeadMessageBodySchema = z.object({
  address: profileAddress,
  text: seenText,
  after: lastPress,
});

export type SendLeadMessageBody = z.infer<typeof SendLeadMessageBodySchema>;

export const RequestLeadConnectionBodySchema = z.object({
  address: profileAddress,
  after: lastPress,
});

export type RequestLeadConnectionBody = z.infer<typeof RequestLeadConnectionBodySchema>;

export const AnswerLeadBodySchema = z.object({
  text: z.string().trim().min(1).max(sentText.MAX_LENGTH),
  lastMessageId: z
    .uuid()
    .describe(
      "The last message the caller saw. Nothing is sent when another answer was tried since",
    ),
  sentBefore: z
    .int()
    .nonnegative()
    .describe(
      "How often the caller saw these words sent as an answer on this channel, bounced ones " +
        "included. Nothing is sent when they went out more often since",
    ),
});

export type AnswerLeadBody = z.infer<typeof AnswerLeadBodySchema>;

export const MarkAnswerSentBodySchema = z.object({
  pressId: z.uuid().describe("The `pressId` of the message that couldn't be looked up"),
});

export type MarkAnswerSentBody = z.infer<typeof MarkAnswerSentBodySchema>;
