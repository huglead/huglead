import {
  LeadMessageFailureSchema,
  LeadMessageStateSchema,
  MessageChannelSchema,
} from "@huglead/storage-values";
import * as z from "zod";

const LeadConversationMessageSchema = z.object({
  channel: MessageChannelSchema,
  subject: z.string().nullable(),
  text: z.string(),
  sendTo: z.string().describe("The address it went to"),
  state: LeadMessageStateSchema.describe(
    "`unconfirmed` while Huglead looks for it at the provider, `not_found` once it wasn't there, " +
      "and `unchecked` when the look-up itself failed",
  ),
  failure: LeadMessageFailureSchema.exclude(["signed_out"])
    .nullable()
    .describe("Why the caller's own last press sent nothing, for as long as that still matters"),
  pressId: z.uuid().describe("The press that made it, to name with the next one"),
  canCheck: z
    .boolean()
    .describe("Whether it went from an account the caller still has, so it can be looked up"),
});

export type LeadConversationMessageDto = z.infer<typeof LeadConversationMessageSchema>;

const LeadConversationSchema = z.object({
  messages: z.array(LeadConversationMessageSchema).describe("Sent with Huglead, oldest first"),
});

export type LeadConversationDto = z.infer<typeof LeadConversationSchema>;

export const LeadConversationResponseSchema = z.object({
  success: z.literal(true),
  data: LeadConversationSchema,
});

export type LeadConversationResponse = z.infer<typeof LeadConversationResponseSchema>;
