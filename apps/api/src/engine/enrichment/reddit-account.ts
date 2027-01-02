import * as z from "zod";

export type AccountAnswer = z.infer<typeof AccountAnswerSchema>;

export interface AccountFact<T> {
  state: "known" | "missing" | "unexpected";
  value: T | null;
}

export const AccountAnswerSchema = z.object({
  comment_karma: z.unknown().optional(),
  created_at: z.unknown().optional(),
  post_karma: z.unknown().optional(),
  total_karma: z.unknown().optional(),
});

const SHOWN_KARMA = /\bdata-testid="karma-number"[^>]*>(?<shown>[^<]*)</g;
const SHOWN_JOIN_DAY = /<time\b(?=[^>]*\bdata-testid="cake-day")[^>]*\bdatetime="(?<shown>[^"]*)"/g;
const KARMA_UNITS = new Map([
  ["k", 1000],
  ["m", 1_000_000],
]);

const KarmaSchema = z.int32();
const KarmaPartsSchema = z
  .tuple([KarmaSchema, KarmaSchema])
  .transform(([posts, comments]) => posts + comments)
  .pipe(KarmaSchema);
const ShownKarmaSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^-?(?:\d{1,3}(?:,\d{3})+|\d+(?:(?:\.\d+)?[km])?)$/)
  .transform((shown) =>
    Math.round(
      Number.parseFloat(shown.replaceAll(",", "")) * (KARMA_UNITS.get(shown.slice(-1)) ?? 1),
    ),
  )
  .pipe(KarmaSchema);
const JoinedAtSchema = z.string().pipe(z.coerce.date());
const UNEXPECTED = { state: "unexpected", value: null } as const;

function factOf<T>(schema: z.ZodType<T>, raw: unknown): AccountFact<T> {
  if (raw == null) {
    return { state: "missing", value: null };
  }

  const parsed = schema.safeParse(raw);
  return parsed.success ? { state: "known", value: parsed.data } : UNEXPECTED;
}

function shownFact<T>(schema: z.ZodType<T>, page: string | null, pattern: RegExp): AccountFact<T> {
  const [shown, ...others] = Array.from(
    (page ?? "").matchAll(pattern),
    ({ groups }) => groups?.shown,
  );

  return others.length === 0 ? factOf(schema, shown) : UNEXPECTED;
}

function firstKnown<T>(facts: ReadonlyArray<AccountFact<T>>): AccountFact<T> {
  const known = facts.find(({ state }) => state === "known");
  const unexpected = facts.find(({ state }) => state === "unexpected");

  return {
    state: unexpected?.state ?? known?.state ?? "missing",
    value: known?.value ?? null,
  };
}

export function karmaOf(answer: AccountAnswer, page: string | null): AccountFact<number> {
  const { comment_karma: comments, post_karma: posts, total_karma: total } = answer;

  return firstKnown([
    factOf(KarmaSchema, total),
    factOf(KarmaPartsSchema, posts == null || comments == null ? null : [posts, comments]),
    shownFact(ShownKarmaSchema, page, SHOWN_KARMA),
  ]);
}

export function joinedAtOf(answer: AccountAnswer, page: string | null): AccountFact<Date> {
  return firstKnown([
    factOf(JoinedAtSchema, answer.created_at),
    shownFact(JoinedAtSchema, page, SHOWN_JOIN_DAY),
  ]);
}
