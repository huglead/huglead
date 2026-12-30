import { ContentNetworkSchema } from "@huglead/storage-values";
import * as z from "zod";
import { contentLimits } from "../constants/content.constant.js";

const MAX_ID_LENGTH = 200;
const MAX_TEXT_LENGTH = Math.max(...Object.values(contentLimits.MAX_SAVED_TEXT_LENGTH));

const ReturnedIdSchema = z.string().min(1).max(MAX_ID_LENGTH);

export const StartContentAccountBodySchema = z.object({
  network: ContentNetworkSchema,
  storyId: z.uuid().optional().describe("The story the caller wants a post for afterwards"),
});

export type StartContentAccountBody = z.infer<typeof StartContentAccountBodySchema>;

export const CreateContentPostBodySchema = z.object({
  storyId: z.uuid().describe("The news story to write a post from"),
  scheduledAt: z.iso.datetime().describe("The time suggested for the post"),
});

export type CreateContentPostBody = z.infer<typeof CreateContentPostBodySchema>;

export const UpdateContentBodySchema = z.object({
  isOn: z.boolean().describe("Whether news comes in and posts can be written and go out"),
});

export type UpdateContentBody = z.infer<typeof UpdateContentBodySchema>;

export const ScheduleContentPostBodySchema = z.object({
  scheduledAt: z.iso.datetime().describe("When the post goes out: at most a year ahead"),
});

export type ScheduleContentPostBody = z.infer<typeof ScheduleContentPostBodySchema>;

export const UpdateContentPostBodySchema = z.object({
  hasStoryLink: z.boolean().describe("Whether the LinkedIn version carries the story's link"),
});

export type UpdateContentPostBody = z.infer<typeof UpdateContentPostBodySchema>;

export const UpdateContentVersionBodySchema = z.object({
  text: z
    .string()
    .max(MAX_TEXT_LENGTH)
    .describe(
      `At most ${String(contentLimits.MAX_SAVED_TEXT_LENGTH.linkedin)} characters for LinkedIn and ${String(contentLimits.MAX_SAVED_TEXT_LENGTH.x)} for X`,
    ),
});

export type UpdateContentVersionBody = z.infer<typeof UpdateContentVersionBodySchema>;

export const ConfirmContentAccountBodySchema = z.object({
  accountId: ReturnedIdSchema.describe("The `accountId` the login page came back with"),
  state: ReturnedIdSchema.describe("The `state` the login page came back with"),
});

export type ConfirmContentAccountBody = z.infer<typeof ConfirmContentAccountBodySchema>;
