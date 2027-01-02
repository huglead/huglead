import { SendingAccountKindSchema } from "@huglead/storage-values";
import * as z from "zod";

const MAX_ID_LENGTH = 200;

const ReturnedIdSchema = z.string().min(1).max(MAX_ID_LENGTH);

export const StartSendingConnectionBodySchema = z.object({
  campaignId: z
    .uuid()
    .optional()
    .describe("The login ends on this campaign's sequence, not on the sending settings"),
  kind: SendingAccountKindSchema,
});

export type StartSendingConnectionBody = z.infer<typeof StartSendingConnectionBodySchema>;

export const ConfirmSendingConnectionBodySchema = z.object({
  accountId: ReturnedIdSchema.describe("The `account_id` Unipile's page came back with"),
  state: ReturnedIdSchema.describe("The `state` Unipile's page came back with"),
});

export type ConfirmSendingConnectionBody = z.infer<typeof ConfirmSendingConnectionBodySchema>;
