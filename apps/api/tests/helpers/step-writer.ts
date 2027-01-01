import { MessageChannel } from "@huglead/db";
import * as z from "zod";
import { env } from "../../src/env.js";
import { routeFetch } from "./fetch-routes.js";
import { completion, CompletionRequestSchema, COMPLETIONS_URL } from "./openrouter.js";

const InputSchema = z.looseObject({
  also_did: z.array(z.looseObject({ untrusted_text: z.string() })),
  earlier: z.array(
    z.strictObject({
      attachments: z.number().optional(),
      channel: z.enum(MessageChannel),
      from: z.enum(["them", "us"]),
      text: z.string().optional(),
      untrusted_text: z.string().optional(),
    }),
  ),
  post: z.looseObject({ untrusted_text: z.string() }).nullable(),
  text: z.strictObject({
    max_length: z.number(),
    own_text: z.string().nullable(),
    problems: z.array(z.string()),
    role: z.string().nullable(),
    type: z.enum(["comment", "email", "followup", "message", "note"]),
  }),
});

type StepWriterInput = z.infer<typeof InputSchema>;

interface StepWriterAnswer {
  disclosure?: string;
  mentions_product?: boolean;
  subject?: string;
  text: string;
}

type StepWriterReply = (input: StepWriterInput) => Promise<Response> | Response;

export function saying(answer: StepWriterAnswer): StepWriterReply {
  return ({ text: { type } }) =>
    completion(
      {
        disclosure: "",
        mentions_product: false,
        subject: type === "email" ? "Your invoices" : "",
        ...answer,
      },
      { cost: 0.01, total_tokens: 700 },
    );
}

/** Writes the words of steps, never the same ones twice unless it is told to. */
export class StepWriter {
  public readonly calls: StepWriterInput[] = [];

  /** Answers whatever has no reply of its own. */
  public otherwise: StepWriterReply = (input) =>
    saying({ text: `Text ${String(this.calls.length)} about invoices.` })(input);

  private readonly replies: StepWriterReply[] = [];

  public constructor() {
    env.OPENROUTER_API_KEY = "openrouter-test-key";
    routeFetch(COMPLETIONS_URL, async (request) => {
      const { messages } = CompletionRequestSchema.parse(await request.json());
      const input = InputSchema.parse(JSON.parse(messages[1].content));
      this.calls.push(input);

      return (this.replies.shift() ?? this.otherwise)(input);
    });
  }

  public replyNext(...replies: readonly StepWriterReply[]): void {
    this.replies.push(...replies);
  }
}
