import { type NewsStory, repositories } from "@huglead/db";
import * as z from "zod";
import { engineConstants } from "../constants.js";
import { cleanUntrustedText } from "../untrusted-text.js";
import type { RecordUsage } from "../usage.js";
import { contextDevClient, COST_MICROS_PER_CREDIT, maxCredits } from "../vendors/context-dev.js";
import { askWithinCap, type CappedCall } from "./capped-call.js";

export interface ReadStory {
  isFree: boolean;
  text: string;
}

const { article: limits, operation } = engineConstants.contentWriting;

const ArticleSchema = z.object({
  markdown: z.object({ data: z.string().nullish(), success: z.boolean().nullable() }),
});

async function scrapeArticle(url: string, recordUsage: RecordUsage): Promise<string> {
  const { markdown } = await contextDevClient(recordUsage).request({
    operation,
    method: "POST",
    path: "/web/scrape",
    body: {
      url,
      formats: { markdown: true },
      sharedParams: { mainContentOnly: true },
      markdownParams: { includeLinks: false },
      timeoutOpts: { milliseconds: limits.readMs, behavior: "return-partial" },
    },
    highestCredits: maxCredits.scrape,
    schema: ArticleSchema,
    timeoutMs: limits.timeoutMs,
  });

  return markdown.success === true ? cleanUntrustedText(markdown.data ?? "", limits.maxLength) : "";
}

export async function readStory(
  { article, id, summary, url }: NewsStory,
  owner: Pick<CappedCall, "postId" | "productId">,
): Promise<ReadStory> {
  const call = {
    ...owner,
    maxCostMicros: maxCredits.scrape * COST_MICROS_PER_CREDIT,
    phase: "content_article",
    provider: "context_dev",
  } as const;
  const read =
    article === null
      ? await askWithinCap(call, async (recordUsage) => {
          const text = await scrapeArticle(url, recordUsage);

          if (text !== "") {
            await repositories.newsStory.saveArticle(id, text);
          }

          return text;
        })
      : { answer: article, isFree: true };
  const text = read.answer ?? "";

  return { isFree: read.isFree, text: text.length > summary.length ? text : summary };
}
