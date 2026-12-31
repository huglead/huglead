import type { ContentNetwork } from "@huglead/db";
import { httpStatus, time } from "@huglead/shared/constants";
import { setTimeout } from "node:timers/promises";
import * as z from "zod";
import { reportMessage } from "../../lib/error-reporting.js";
import { isBalanceRefusal } from "../balance-refusal.js";
import { engineConstants } from "../constants.js";
import { cleanUntrustedText } from "../untrusted-text.js";
import type { RecordUsage } from "../usage.js";
import { VendorError } from "../vendor-error.js";
import { completeStructured, type StructuredCompletionRequest } from "../vendors/openrouter.js";
import { isRejected } from "../vendors/vendor-request.js";
import { type Speaker, withOpenFirstLine } from "./linkedin-checks.js";
import type { PostProblem } from "./post-checks.js";
import { postGuides, postProblems } from "./post-guides.js";
import { isUnsupported, withModelNamed, writerModel } from "./writer-model.js";
import { writingTimeLeftMs } from "./writing-request.js";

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
  startedAt: Date;
  story: WritingStory;
}

interface TryLimits {
  reservedCostMicros: number;
  timeoutMs: number;
}

interface RefusedTry {
  post: string;
  problems: readonly PostProblem[];
}

const { leastTryMs, maxTokens, operation, pauseMs, tries, tryTimeoutMs, versionMaxCostMicros } =
  engineConstants.contentWriting;
const tryMaxCostMicros = Math.floor(versionMaxCostMicros / tries);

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
  limits: TryLimits,
  recordUsage: RecordUsage,
): Promise<PostAnswer> {
  const request: StructuredCompletionRequest<PostAnswer> = {
    ...writerModel(),
    ...limits,
    operation,
    name: "answer",
    schema: PostAnswerSchema,
    messages: [
      { role: "system", content: postGuides[network].prompt },
      { role: "user", content: input },
    ],
    maxTokens,
  };

  try {
    return await completeStructured({ ...request, reasoningEffort: "low" }, recordUsage);
  } catch (err) {
    if (!isUnsupported(err)) {
      throw err;
    }
  }

  return completeStructured(request, recordUsage);
}

function isLostTry(err: unknown): err is VendorError {
  if (!(err instanceof VendorError) || isBalanceRefusal(err)) {
    return false;
  }

  const { retryable, status } = err;
  const isRefused =
    status !== null && status !== httpStatus.TOO_MANY_REQUESTS && isRejected(status);

  return retryable && !isRefused;
}

function pauseAfter({ retryAfterSeconds, status }: VendorError): number {
  if (retryAfterSeconds !== null) {
    return retryAfterSeconds * time.ONE_SECOND;
  }

  const isBusy =
    status !== null &&
    (status === httpStatus.TOO_MANY_REQUESTS || status >= httpStatus.INTERNAL_SERVER_ERROR);

  return isBusy ? pauseMs : 0;
}

export async function writeText(
  network: ContentNetwork,
  input: WritingInput,
  recordUsage: RecordUsage,
): Promise<string | null> {
  const { company, postId, previousPosts, speaker, startedAt, story } = input;
  const source = { ...story, offer: company.offer, previousPosts, speaker };
  const endings: string[] = [];
  let lastTry: RefusedTry | null = null;
  let highestCostMicros = tryMaxCostMicros;
  let waitMs = 0;
  const recordTry: RecordUsage = async (usage) => {
    highestCostMicros = Math.max(highestCostMicros, usage.costMicros);
    await recordUsage(usage);
  };

  while (endings.length < tries) {
    const timeLeftMs = writingTimeLeftMs(startedAt) - waitMs;

    if (timeLeftMs < leastTryMs) {
      endings.push("no time left");
      break;
    }

    if (waitMs > 0) {
      await setTimeout(waitMs);
      waitMs = 0;
    }

    try {
      const { facts, post: answered } = await askWriter(
        network,
        writerInput(network, input, lastTry),
        {
          reservedCostMicros: highestCostMicros,
          timeoutMs: Math.min(tryTimeoutMs, timeLeftMs),
        },
        recordTry,
      );
      const text = cleanUntrustedText(answered, Number.POSITIVE_INFINITY);
      const post = network === "linkedin" ? withOpenFirstLine(text) : text;
      const problems = postProblems(network, { facts, post }, source);

      if (problems.length === 0) {
        return post;
      }

      lastTry = { post, problems };
      endings.push(`refused: ${problems.map(({ code }) => code).join(", ")}`);
    } catch (err) {
      if (!isLostTry(err)) {
        throw withModelNamed(err);
      }

      endings.push(err.message);
      waitMs = pauseAfter(err);
    }
  }

  reportMessage("No try at a post could be used", "warning", {
    extra: { network, postId, tries: endings },
  });
  return null;
}
