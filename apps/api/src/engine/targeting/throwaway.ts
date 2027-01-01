import type { Person, Signal } from "@huglead/db";
import { engineConstants } from "../constants.js";

export type RedditAccount = Pick<
  Person,
  "redditJoinedAt" | "redditKarma" | "redditKarmaReadAt" | "redditSuspended"
>;

type Post = Pick<Signal, "postedAt">;
type Verdict = "kept" | "outdated" | "throwaway";

export interface PostAuthor {
  person: RedditAccount | null;
  topSignal: Post | null;
}

const { karmaBelow, maxAgeAtPostMs } = engineConstants.throwawayAccounts;

export function accountAfterRead(
  found: RedditAccount,
  stored: RedditAccount | null,
): RedditAccount {
  const withKarma = found.redditKarma === null && stored !== null ? stored : found;

  return {
    redditJoinedAt: found.redditJoinedAt ?? stored?.redditJoinedAt ?? null,
    redditKarma: withKarma.redditKarma,
    redditKarmaReadAt: withKarma.redditKarmaReadAt,
    redditSuspended: found.redditSuspended ?? stored?.redditSuspended ?? null,
  };
}

export function hasLittleKarma({ redditKarma }: RedditAccount): boolean {
  return redditKarma !== null && redditKarma < karmaBelow;
}

export function wasNewAtPost({ redditJoinedAt }: RedditAccount, { postedAt }: Post): boolean {
  return redditJoinedAt !== null && postedAt.getTime() - redditJoinedAt.getTime() <= maxAgeAtPostMs;
}

function verdictOn({ person, topSignal }: PostAuthor): Verdict {
  if (person?.redditSuspended === true) {
    return "throwaway";
  }

  if (
    person === null ||
    topSignal === null ||
    !hasLittleKarma(person) ||
    !wasNewAtPost(person, topSignal)
  ) {
    return "kept";
  }

  const { redditKarmaReadAt: readAt } = person;

  return readAt !== null && readAt >= topSignal.postedAt ? "throwaway" : "outdated";
}

export function isThrowaway(author: PostAuthor): boolean {
  return verdictOn(author) === "throwaway";
}

export function withProvenKarma<T extends RedditAccount>(person: T, posts: readonly Post[]): T {
  const isProven = posts.some((topSignal) => isThrowaway({ person, topSignal }));
  return isProven ? { ...person, redditKarmaReadAt: new Date() } : person;
}

export function isReadTooEarly(
  person: RedditAccount & Pick<Person, "enrichedAt">,
  posts: readonly Post[],
): boolean {
  const { enrichedAt } = person;
  const verdicts = posts.map((topSignal) => verdictOn({ person, topSignal }));

  return (
    !verdicts.includes("kept") &&
    posts.some(
      ({ postedAt }, index) =>
        verdicts[index] === "outdated" && enrichedAt !== null && enrichedAt < postedAt,
    )
  );
}
