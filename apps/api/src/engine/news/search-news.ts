import { randomUUID } from "node:crypto";
import * as z from "zod";
import { reportError } from "../../lib/error-reporting.js";
import { isBalanceRefusal, reportEmptyBalance } from "../balance-refusal.js";
import { engineConstants } from "../constants.js";
import { isMissingKey, reportMissingKey } from "../missing-key.js";
import { reserveMonthly, settledRead } from "../monthly-cap.js";
import { VendorDateSchema } from "../sources/web-page.js";
import type { RecordUsage } from "../usage.js";
import { VendorError } from "../vendor-error.js";
import { contextDevClient, maxCredits } from "../vendors/context-dev.js";
import { OptionalTextSchema, usableItems } from "../vendors/vendor-answer.js";
import type { FoundStory } from "./pick-stories.js";

export interface NewsAnswer {
  isFree: boolean;
  stories: FoundStory[] | null;
}

const { cost, lookBackMs, storiesPerQuestion, timeoutMs } = engineConstants.contentNews;

const FoundStorySchema = z
  .object({
    story_id: z.string().min(1),
    url: z.string(),
    title: OptionalTextSchema,
    description: OptionalTextSchema,
    language: OptionalTextSchema,
    image_url: OptionalTextSchema,
    published_at: VendorDateSchema.nullable().catch(null),
    type: OptionalTextSchema,
    source: z.object({ name: OptionalTextSchema }).catch({ name: null }),
  })
  .transform(
    ({ description, image_url, published_at, source, story_id, ...story }): FoundStory => ({
      ...story,
      id: story_id,
      photoUrl: image_url,
      publishedAt: published_at,
      publisher: source.name,
      summary: description,
    }),
  );

const NewsSearchAnswerSchema = z.object({ data: usableItems(FoundStorySchema) });

async function searchNews(query: string, recordUsage: RecordUsage): Promise<FoundStory[]> {
  const now = Date.now();
  const { data } = await contextDevClient(recordUsage).request({
    operation: cost.operation,
    method: "POST",
    path: "/news/search",
    body: {
      searchBy: { type: "natural_language", query },
      filterBy: { articleLanguage: ["en"], date: { from: now - lookBackMs, to: now } },
      limit: storiesPerQuestion,
    },
    highestCredits: maxCredits.search,
    schema: NewsSearchAnswerSchema,
    timeoutMs,
  });

  return data;
}

async function reportNewsFailure(failure: unknown, productId: string): Promise<void> {
  if (isMissingKey(failure)) {
    await reportMissingKey("CONTEXT_DEV_API_KEY");
  } else if (isBalanceRefusal(failure)) {
    await reportEmptyBalance(failure);
  } else {
    reportError(failure, { extra: { phase: "content_news_search", productId } });
  }
}

export async function askForNews(question: string, productId: string): Promise<NewsAnswer> {
  const id = `content-news:${randomUUID()}`;

  if (!(await reserveMonthly({ ...cost, id, productId, provider: "context_dev" }))) {
    return { isFree: true, stories: null };
  }

  try {
    const stories = await settledRead(id, "content_news_cost", async (recordUsage) =>
      searchNews(question, recordUsage),
    );

    return { isFree: false, stories };
  } catch (err) {
    await reportNewsFailure(err, productId);
    const isFree = isMissingKey(err) || (err instanceof VendorError && err.isFree);

    return { isFree, stories: null };
  }
}
