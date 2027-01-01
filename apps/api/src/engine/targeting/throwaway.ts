import type { Person, Signal } from "@huglead/db";
import { engineConstants } from "../constants.js";

export type RedditAccount = Pick<Person, "redditJoinedAt" | "redditKarma" | "redditSuspended">;

export interface PostAuthor {
  person: RedditAccount | null;
  topSignal: Pick<Signal, "postedAt"> | null;
}

const { karmaBelow, maxAgeAtPostMs } = engineConstants.throwawayAccounts;

export function accountAfterRead(
  found: RedditAccount,
  stored: RedditAccount | null,
): RedditAccount {
  return {
    redditJoinedAt: found.redditJoinedAt ?? stored?.redditJoinedAt ?? null,
    redditKarma: found.redditKarma ?? stored?.redditKarma ?? null,
    redditSuspended: found.redditSuspended ?? stored?.redditSuspended ?? null,
  };
}

export function isThrowaway({ person, topSignal }: PostAuthor): boolean {
  if (person === null) {
    return false;
  }

  const { redditJoinedAt: joinedAt, redditKarma: karma, redditSuspended: isSuspended } = person;
  const isNewAtPost =
    joinedAt !== null &&
    topSignal !== null &&
    topSignal.postedAt.getTime() - joinedAt.getTime() <= maxAgeAtPostMs;

  return isSuspended === true || (karma !== null && karma < karmaBelow && isNewAtPost);
}
