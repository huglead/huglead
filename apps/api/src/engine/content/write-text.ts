import type { ContentNetwork } from "@huglead/db";
import * as z from "zod";
import { reportMessage } from "../../lib/error-reporting.js";
import { engineConstants } from "../constants.js";
import { cleanUntrustedText } from "../untrusted-text.js";
import type { RecordUsage } from "../usage.js";
import { VendorError } from "../vendor-error.js";
import { completeStructured } from "../vendors/openrouter.js";
import { type Speaker, withOpenFirstLine } from "./linkedin-checks.js";
import type { PostProblem } from "./post-checks.js";
import { postGuides, postProblems } from "./post-guides.js";

export interface WritingCompany {
  description: string;
  keyFeatures: readonly string[];
  name: string;
  offer: string;
  voice: string;
}

export interface WritingStory {
  publishedAt: Date;
  publisher: string;
  text: string;
  title: string;
}

export interface WritingInput {
  company: WritingCompany;
  postId: string;
  previousPosts: readonly string[];
  recentPosts: readonly string[];
  speaker: Speaker;
  story: WritingStory;
}

interface RefusedTry {
  post: string;
  problems: readonly PostProblem[];
}

const { maxTokens, model, operation, tries, tryTimeoutMs } = engineConstants.contentWriting;

const PostAnswerSchema = z.object({
  facts: z
    .array(z.object({ claim: z.string(), quote: z.string() }))
    .describe(
      "The facts from the story that the post uses, each with the exact words of the story it rests on",
    ),
  angle: z
    .string()
    .describe("The shape, then in one sentence what the post says that the story does not"),
  post: z.string().describe("The finished post"),
});

type PostAnswer = z.infer<typeof PostAnswerSchema>;

function writerInput(
  network: ContentNetwork,
  { company, previousPosts, recentPosts, speaker, story }: WritingInput,
  lastTry: RefusedTry | null,
): string {
  const { description, keyFeatures, name, offer, voice } = company;

  return JSON.stringify({
    speaker: network === "linkedin" ? speaker : undefined,
    company: { name, description, key_features: keyFeatures, offer, voice },
    story: {
      publisher: story.publisher,
      published: story.publishedAt.toISOString().slice(0, 10),
      untrusted_text: story.text,
      untrusted_title: story.title,
    },
    previous_posts: previousPosts,
    recent_posts: recentPosts,
    last_try:
      lastTry === null
        ? null
        : { post: lastTry.post, problems: lastTry.problems.map(({ sentence }) => sentence) },
  });
}

async function askWriter(
  network: ContentNetwork,
  input: string,
  recordUsage: RecordUsage,
): Promise<PostAnswer | null> {
  try {
    return await completeStructured(
      {
        operation,
        model,
        name: "answer",
        schema: PostAnswerSchema,
        messages: [
          { role: "system", content: postGuides[network].prompt },
          { role: "user", content: input },
        ],
        maxTokens,
        reasoningEffort: "low",
        timeoutMs: tryTimeoutMs,
      },
      recordUsage,
    );
  } catch (err) {
    if (err instanceof VendorError && err.code === "invalid_response") {
      return null;
    }

    throw err;
  }
}

export async function writeText(
  network: ContentNetwork,
  input: WritingInput,
  recordUsage: RecordUsage,
): Promise<string | null> {
  const { company, postId, previousPosts, speaker, story } = input;
  const source = { ...story, offer: company.offer, previousPosts, speaker };
  let lastTry: RefusedTry | null = null;

  for (let turn = 0; turn < tries; turn += 1) {
    const answer = await askWriter(network, writerInput(network, input, lastTry), recordUsage);
    const text = cleanUntrustedText(answer?.post ?? "", Number.POSITIVE_INFINITY);
    const post = network === "linkedin" ? withOpenFirstLine(text) : text;
    const problems = postProblems(network, { facts: answer?.facts ?? [], post }, source);

    if (problems.length === 0) {
      return post;
    }

    lastTry = answer === null ? null : { post, problems };
  }

  reportMessage("No try at a post passed the checks", "warning", {
    extra: { network, postId, problems: lastTry?.problems.map(({ code }) => code) },
  });
  return null;
}
