import { ContentAccountStatusSchema, ContentNetworkSchema } from "@huglead/storage-values";
import * as z from "zod";

export type { ContentNetwork } from "@huglead/storage-values";

const ContentAccountSchema = z.object({
  id: z.uuid(),
  name: z.string().nullable().describe("What the network calls the account"),
  network: ContentNetworkSchema,
  status: ContentAccountStatusSchema.describe(
    "`signed_out` when the network wants somebody to log in again",
  ),
});

export type ContentAccountDto = z.infer<typeof ContentAccountSchema>;

const ContentSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("off") }),
  z.object({
    status: z.literal("on"),
    isOn: z.boolean().describe("Whether the organization's switch for free content is on"),
    connecting: z
      .enum(["available", "unavailable"])
      .describe("Whether Huglead can connect accounts to post from"),
    accounts: z
      .array(ContentAccountSchema)
      .describe("The organization's connected accounts, at most one on each network"),
    draftCount: z.int().nonnegative(),
  }),
]);

export type ContentDto = z.infer<typeof ContentSchema>;

export const ContentResponseSchema = z.object({ success: z.literal(true), data: ContentSchema });

export type ContentResponse = z.infer<typeof ContentResponseSchema>;

export const ContentLinkResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({ link: z.url().describe("The page to log in on, good for an hour") }),
});

export type ContentLinkResponse = z.infer<typeof ContentLinkResponseSchema>;

const NewsStorySchema = z.object({
  id: z.uuid(),
  title: z.string().describe("Written by strangers: plain text only"),
  summary: z.string().describe("Written by strangers: plain text only"),
  publisher: z.string().describe("Written by strangers: plain text only"),
  publishedAt: z.iso.datetime(),
  photoUrl: z.url().nullable().describe("A picture on Huglead's own CDN"),
  isPhotoPending: z.boolean().describe("Whether the photo may still come"),
});

export type NewsStoryDto = z.infer<typeof NewsStorySchema>;

const NewsSchema = z.object({
  status: z
    .enum(["searching", "ready", "failed", "unknown_market"])
    .describe(
      "`failed` and `unknown_market`, which means an empty company profile, come without stories",
    ),
  stories: z.array(NewsStorySchema).describe("Best first, still the old ones while searching"),
});

export type NewsDto = z.infer<typeof NewsSchema>;

export const NewsResponseSchema = z.object({ success: z.literal(true), data: NewsSchema });

export type NewsResponse = z.infer<typeof NewsResponseSchema>;
