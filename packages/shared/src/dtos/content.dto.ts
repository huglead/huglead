import {
  ContentAccountStatusSchema,
  ContentNetworkSchema,
  ContentPostStatusSchema,
} from "@huglead/storage-values";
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

const ContentVersionStateSchema = z
  .enum(["missing", "writing", "ready", "failed"])
  .describe("`missing` for a network connected after the post was written");

export type ContentVersionState = z.infer<typeof ContentVersionStateSchema>;

const ContentVersionSchema = z.object({
  network: ContentNetworkSchema,
  state: ContentVersionStateSchema,
  text: z.string().describe("Empty unless `ready`"),
});

export type ContentVersionDto = z.infer<typeof ContentVersionSchema>;

const ContentPostFieldsSchema = z.object({
  id: z.uuid(),
  status: ContentPostStatusSchema,
  scheduledAt: z.iso.datetime().describe("For a draft, the time suggested for it"),
  hasStoryLink: z.boolean().describe("Whether the LinkedIn version carries the story's link"),
});

const ContentPostSummarySchema = ContentPostFieldsSchema.extend({
  words: z.string().nullable().describe("How the post starts, null while nothing is written"),
  versions: z.array(ContentVersionSchema.omit({ text: true })),
  story: NewsStorySchema.pick({ id: true, photoUrl: true, publisher: true, title: true }),
});

export type ContentPostSummaryDto = z.infer<typeof ContentPostSummarySchema>;

const ContentPostSchema = ContentPostFieldsSchema.extend({
  versions: z
    .array(ContentVersionSchema)
    .describe("For a draft, one for each connected network Huglead writes for"),
  story: NewsStorySchema.extend({
    url: z.url({ protocol: /^https?$/ }).describe("Where the publisher tells the story"),
  }),
  storyPosts: z
    .array(ContentPostSummarySchema)
    .describe("Every post written from the same story, this one included"),
});

export type ContentPostDto = z.infer<typeof ContentPostSchema>;

export const ContentPostResponseSchema = z.object({
  success: z.literal(true),
  data: ContentPostSchema,
});

export type ContentPostResponse = z.infer<typeof ContentPostResponseSchema>;

export const ContentPostListResponseSchema = z.object({
  success: z.literal(true),
  data: z.array(ContentPostSummarySchema).describe("Newest first"),
});

export type ContentPostListResponse = z.infer<typeof ContentPostListResponseSchema>;
