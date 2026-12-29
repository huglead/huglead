import { SendingAccountKindSchema } from "@huglead/storage-values";
import * as z from "zod";

export type { SendingAccountKind } from "@huglead/storage-values";

export const SendingAccountStateSchema = z.enum([
  "not_connected",
  "connecting",
  "connected",
  "signed_out",
  "unreachable",
  "unavailable",
]);

export type SendingAccountState = z.infer<typeof SendingAccountStateSchema>;

const SendingAccountSchema = z.object({
  id: z.uuid().nullable().describe("The connection to disconnect, once there is one"),
  kind: SendingAccountKindSchema,
  state: SendingAccountStateSchema,
  name: z.string().nullable().describe("What the provider calls the account, once connected"),
  isSlow: z.boolean().describe("Whether it has been connecting for longer than usual"),
});

export type SendingAccountDto = z.infer<typeof SendingAccountSchema>;

const AcceptedLeadSchema = z.object({ leadId: z.uuid(), name: z.string() });

export type AcceptedLeadDto = z.infer<typeof AcceptedLeadSchema>;

const SendingSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("off") }),
  z.object({ status: z.literal("unavailable") }),
  z.object({
    status: z.literal("on"),
    accounts: z
      .array(SendingAccountSchema)
      .describe("The caller's own accounts, one entry for each kind"),
    accepted: z
      .array(AcceptedLeadSchema)
      .describe(
        "Up to five leads who accepted the caller's connection request and weren't written to " +
          "since, newest first",
      ),
  }),
]);

export type SendingDto = z.infer<typeof SendingSchema>;

export const SendingResponseSchema = z.object({
  success: z.literal(true),
  data: SendingSchema,
});

export type SendingResponse = z.infer<typeof SendingResponseSchema>;

export const SendingLinkResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({ link: z.url().describe("The page to log in on, good for ten minutes") }),
});

export type SendingLinkResponse = z.infer<typeof SendingLinkResponseSchema>;
