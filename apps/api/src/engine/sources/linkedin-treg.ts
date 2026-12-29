import * as z from "zod";
import { BudgetRefusedError } from "../preview/unpaid-run.js";
import type { TregCaller, TregClient, TregRequest } from "../vendors/treg.js";
import { usableItems } from "../vendors/vendor-answer.js";
import {
  CompetitorPostSchema,
  type EngagerReader,
  LinkedInCommentSchema,
  LinkedInReactionSchema,
  type OwnPost,
  OwnPostSchema,
} from "./linkedin-engager.js";
import { type LinkedInPost, LinkedInPostSchema, type LinkedInSearch } from "./linkedin-post.js";

const MAX_COST_USD = 0.005;
const FIRST_PAGE = 1;
const FIRST_PAGE_AGAIN = `${String(FIRST_PAGE)}:again`;

export const POST_SEARCH_ENDPOINT = "harvestapi.linkedin.post.search";

interface FirstPage<T> extends Pick<TregRequest<T>, "endpoint" | "item" | "params"> {
  itemSchema: z.ZodType<T>;
}

async function readFirstPage<T>(
  treg: TregCaller,
  { endpoint, item, itemSchema, params }: FirstPage<T>,
): Promise<T[]> {
  const items = await treg.request({
    endpoint,
    method: "GET",
    params: { ...params, page: FIRST_PAGE },
    maxCostUsd: MAX_COST_USD,
    item,
    schema: z.object({ elements: usableItems(itemSchema) }).transform(({ elements }) => elements),
  });

  return items ?? [];
}

async function readUnlessRefused<T>(read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch (err) {
    if (err instanceof BudgetRefusedError) {
      return null;
    }

    throw err;
  }
}

function outcomeOf(posts: LinkedInPost[] | null): "empty" | "posts" | "refused" {
  if (posts === null) {
    return "refused";
  }

  return posts.length > 0 ? "posts" : "empty";
}

export async function searchLinkedInThroughTreg(
  { postedLimit, sortBy, words }: LinkedInSearch,
  queryId: string,
  treg: TregClient,
): Promise<LinkedInPost[]> {
  const ask = async (item: number | string) =>
    readFirstPage(treg, {
      endpoint: POST_SEARCH_ENDPOINT,
      item,
      itemSchema: LinkedInPostSchema,
      params: { search: words, sortBy, postedLimit },
    });
  const posts = await ask(FIRST_PAGE);

  if (posts.length > 0) {
    return posts;
  }

  const secondPosts = await readUnlessRefused(async () => ask(FIRST_PAGE_AGAIN));

  if (secondPosts === null || !treg.isReplay()) {
    console.log(
      JSON.stringify({
        message: "linkedin_search_asked_again",
        queryId,
        outcome: outcomeOf(secondPosts),
      }),
    );
  }

  return secondPosts ?? posts;
}

export function tregEngagerReader(treg: TregCaller): EngagerReader {
  return {
    posts: async (linkedinUrl) =>
      readFirstPage(treg, {
        endpoint: "harvestapi.linkedin.company.posts",
        item: FIRST_PAGE,
        itemSchema: CompetitorPostSchema,
        params: { company: linkedinUrl },
      }),
    comments: async ({ id, linkedinUrl }) =>
      readFirstPage(treg, {
        endpoint: "harvestapi.linkedin.post.comments",
        item: id,
        itemSchema: LinkedInCommentSchema,
        params: { post: linkedinUrl, sortBy: "date" },
      }),
    reactions: async ({ id, linkedinUrl }) =>
      readFirstPage(treg, {
        endpoint: "harvestapi.linkedin.post.reactions",
        item: id,
        itemSchema: LinkedInReactionSchema,
        params: { post: linkedinUrl },
      }),
  };
}

export async function readOwnPosts(
  treg: TregCaller,
  { isPersonal, linkedinUrl }: { isPersonal: boolean; linkedinUrl: string },
): Promise<OwnPost[]> {
  return readFirstPage(treg, {
    endpoint: isPersonal ? "harvestapi.linkedin.user.posts" : "harvestapi.linkedin.company.posts",
    item: FIRST_PAGE,
    itemSchema: OwnPostSchema,
    params: isPersonal ? { profile: linkedinUrl } : { company: linkedinUrl },
  });
}
