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

export const AnswerLeadBodySchema = z.object({
  text: z.string().trim().min(1).max(sentText.MAX_LENGTH),
  lastMessageId: z
    .uuid()
    .describe("The last message the caller saw. The same words after it are sent once"),
});

export type AnswerLeadBody = z.infer<typeof AnswerLeadBodySchema>;
