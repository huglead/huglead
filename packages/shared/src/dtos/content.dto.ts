import {
  ContentAccountStatusSchema,
  ContentFailureSchema,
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
  z.object({
    status: z.literal("off").describe("The organization has no plan and no beta"),
  }),
  z.object({
    status: z.literal("on"),
    isOn: z.boolean().describe("Whether the organization's switch for social posts is on"),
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

export const ContentAccountDisconnectedResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({
    scheduledPosts: z
      .int()
      .nonnegative()
      .describe("How many scheduled posts were meant for the account and won't go there"),
  }),
});

export type ContentAccountDisconnectedResponse = z.infer<
  typeof ContentAccountDisconnectedResponseSchema
>;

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
    .enum(["searching", "ready", "failed", "unavailable", "unknown_market"])
    .describe(
      "`failed` and `unknown_market`, which means an empty company profile, come without " +
        "stories. `unavailable` means that Huglead has no key to search with",
    ),
  stories: z.array(NewsStorySchema).describe("Best first, still the old ones while searching"),
});

export type NewsDto = z.infer<typeof NewsSchema>;

export const NewsResponseSchema = z.object({ success: z.literal(true), data: NewsSchema });

export type NewsResponse = z.infer<typeof NewsResponseSchema>;

const ContentVersionStateSchema = z
  .enum(["missing", "writing", "ready", "failed", "sending", "posted", "not_sent", "unsure"])
  .describe(
    "`missing` for a network connected after the post was written, `failed` when it couldn't be " +
      "written. The last four are for posts that are `out`: `not_sent` can be sent again, and " +
      "`unsure` can't, because it may have gone out",
  );

export type ContentVersionState = z.infer<typeof ContentVersionStateSchema>;

const ContentVersionSchema = z.object({
  network: ContentNetworkSchema,
  state: ContentVersionStateSchema,
  text: z.string().describe("Empty unless it is written"),
  failure: ContentFailureSchema.nullable().describe("Why it was `not_sent`"),
  failureDetail: z
    .string()
    .nullable()
    .describe("What the network said about a refused post: plain text only"),
  postUrl: z
    .url({ protocol: /^https?$/ })
    .nullable()
    .describe("Where the network shows the post"),
});

export type ContentVersionDto = z.infer<typeof ContentVersionSchema>;

const ContentPostFieldsSchema = z.object({
  id: z.uuid(),
  status: ContentPostStatusSchema,
  scheduledAt: z.iso
    .datetime()
    .describe("For a draft, the time suggested for it, and for a post that is `out`, when it left"),
  hasStoryLink: z.boolean().describe("Whether the LinkedIn version carries the story's link"),
});

const ContentPostSummarySchema = ContentPostFieldsSchema.extend({
  isMissed: z
    .boolean()
    .describe("Whether it is back in the drafts because it couldn't go out at its time"),
  words: z.string().nullable().describe("How the post starts, null while nothing is written"),
  versions: z.array(ContentVersionSchema.pick({ network: true, state: true })),
  story: NewsStorySchema.pick({ id: true, photoUrl: true, publisher: true, title: true }),
});

export type ContentPostSummaryDto = z.infer<typeof ContentPostSummarySchema>;

const ContentPostSchema = ContentPostFieldsSchema.extend({
  versions: z
    .array(ContentVersionSchema)
    .describe(
      "For a draft, one for each connected network, for a scheduled post, one for each network it " +
        "goes to, and for a post that is `out`, one for each network it was sent to",
    ),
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
