import * as z from "zod";
import { routeFetch } from "./fetch-routes.js";
import { completion, CompletionRequestSchema, COMPLETIONS_URL } from "./openrouter.js";

const AuthorMessageSchema = z.strictObject({
  today: z.iso.date(),
  untrusted_bio: z.array(z.string()),
  untrusted_posts: z.array(z.string()),
  items: z.array(
    z.strictObject({ ref: z.int(), kind: z.enum(["name", "site"]), untrusted_value: z.string() }),
  ),
});

type Said = "no" | "unsure" | "yes";
type Whose = "author" | "other" | "unsure";

export interface AuthorRequest {
  settings: Record<string, unknown>;
  system: string;
  user: z.infer<typeof AuthorMessageSchema>;
}

interface Judgement {
  hides: Said;
  mayBeMinor: Said;
  refusesContact: Said;
}

interface AuthorAnswer extends Judgement {
  account: Partial<Judgement>;
  cost: number;
  refs: (refs: number[]) => number[];
  saidBy: Whose;
  whose: (value: string) => Whose;
}

export const QUESTION_MICROS = 50;

// The question about an X account lists no items, and "account" is its answer.
export function answerAuthor({
  account = {},
  cost = QUESTION_MICROS / 1_000_000,
  hides = "no",
  mayBeMinor = "no",
  refs = (listed) => listed,
  refusesContact = "no",
  saidBy = "author",
  whose = () => "author",
}: Partial<AuthorAnswer> = {}): AuthorRequest[] {
  const requests: AuthorRequest[] = [];

  routeFetch(COMPLETIONS_URL, async (request) => {
    const { messages, ...settings } = CompletionRequestSchema.parse(await request.json());
    const [system, { content }] = messages;
    const user = AuthorMessageSchema.parse(JSON.parse(content));
    requests.push({ settings, system: system.content, user });
    const items = refs(user.items.map(({ ref }) => ref)).map((ref) => ({
      ref,
      speaker: "the author",
      saidBy,
      whose: whose(user.items.find((item) => item.ref === ref)?.untrusted_value ?? ""),
    }));

    const said =
      user.items.length > 0
        ? { hides, mayBeMinor, refusesContact }
        : { hides: "no", mayBeMinor: "no", refusesContact: "no", ...account };

    return completion({ ...said, items }, { cost, total_tokens: 1_200 });
  });

  return requests;
}
