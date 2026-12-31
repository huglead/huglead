import type { ContentNetwork } from "@huglead/db";
import { httpStatus } from "@huglead/shared/constants";
import { expect } from "vitest";
import * as z from "zod";
import { linkedinPrompt } from "../../src/engine/content/linkedin-prompt.js";
import { xPrompt } from "../../src/engine/content/x-prompt.js";
import { answerFetch, routeFetch } from "./fetch-routes.js";
import { completion, CompletionRequestSchema, COMPLETIONS_URL } from "./openrouter.js";
import { answerWith } from "./written-posts.js";

const SCRAPE_URL = "https://api.context.dev/v1/web/scrape";
const WRITE_COST = { cost: 0.0007, total_tokens: 4000 };

const WriterInputSchema = z.looseObject({
  last_try: z.looseObject({ post: z.string(), problems: z.array(z.string()) }).nullable(),
  previous_posts: z.array(z.string()),
  recent_posts: z.array(z.string()),
  story: z.looseObject({ untrusted_text: z.string() }),
});

type WriterInput = z.infer<typeof WriterInputSchema>;

export interface AskedWriter {
  body: unknown;
  input: WriterInput;
  network: ContentNetwork;
}

type WriterAnswer = (input: WriterInput, body: unknown) => Promise<Response> | Response;

export function written(network: ContentNetwork, changes: { post?: string } = {}): Response {
  return completion({ ...answerWith(network, changes), angle: "A view" }, WRITE_COST);
}

export function refusedForFree(): Response {
  return Response.json({ error: { code: 503 } }, { status: httpStatus.SERVICE_UNAVAILABLE });
}

export function answerWriter(
  answers: Partial<Record<ContentNetwork, WriterAnswer>> = {},
): AskedWriter[] {
  const asked: AskedWriter[] = [];

  routeFetch(COMPLETIONS_URL, async (request) => {
    const body = CompletionRequestSchema.parse(await request.json());
    const [system, user] = body.messages;
    const network = system.content === xPrompt ? "x" : "linkedin";
    const input = WriterInputSchema.parse(JSON.parse(user.content));

    expect([linkedinPrompt, xPrompt]).toContain(system.content);
    asked.push({ body, input, network });

    return (await answers[network]?.(input, body)) ?? written(network);
  });

  return asked;
}

export function answerArticle(text: string | null, success = true): Request[] {
  return answerFetch(SCRAPE_URL, () =>
    Response.json({ markdown: { data: text, success } }, { headers: { "X-Credits-Used": "1" } }),
  );
}

export function refuseArticle(): Request[] {
  return answerFetch(SCRAPE_URL, () =>
    Response.json({ error_code: "INVENTED" }, { status: httpStatus.BAD_GATEWAY }),
  );
}
