import * as z from "zod";

const ContentNetworkSchema = z.enum(["linkedin", "x", "instagram"]);

export type ContentNetwork = z.infer<typeof ContentNetworkSchema>;

const ContentSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("off") }),
  z.object({
    status: z.literal("on"),
    isOn: z.boolean().describe("Whether the organization's switch for free content is on"),
    connecting: z
      .enum(["available", "unavailable"])
      .describe("Whether Huglead can connect accounts to post from"),
    accounts: z
      .array(z.object({ id: z.uuid(), network: ContentNetworkSchema }))
      .describe("The organization's connected accounts"),
    draftCount: z.int().nonnegative(),
  }),
]);

export type ContentDto = z.infer<typeof ContentSchema>;

export const ContentResponseSchema = z.object({ success: z.literal(true), data: ContentSchema });

export type ContentResponse = z.infer<typeof ContentResponseSchema>;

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
