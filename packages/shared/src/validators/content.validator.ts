import { ContentNetworkSchema } from "@huglead/storage-values";
import * as z from "zod";

const MAX_ID_LENGTH = 200;

const ReturnedIdSchema = z.string().min(1).max(MAX_ID_LENGTH);

export const StartContentAccountBodySchema = z.object({
  network: ContentNetworkSchema,
  storyId: z.uuid().optional().describe("The story the caller wants a post for afterwards"),
});

export type StartContentAccountBody = z.infer<typeof StartContentAccountBodySchema>;

export const ConfirmContentAccountBodySchema = z.object({
  accountId: ReturnedIdSchema.describe("The `accountId` the login page came back with"),
  state: ReturnedIdSchema.describe("The `state` the login page came back with"),
});

export type ConfirmContentAccountBody = z.infer<typeof ConfirmContentAccountBodySchema>;
