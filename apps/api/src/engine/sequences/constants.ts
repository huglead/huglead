import { limits, time } from "@huglead/shared/constants";

export const sequenceConstants = {
  answersReadPerRun: 5,
  handedOutForMs: 2 * time.TEN_MINUTES,
  leadsPerRun: 500,
  maxLaterReads: 3,
  maxPutBacks: 5,
  paceMs: 45 * time.ONE_SECOND,
  paceRetrySeconds: time.ONE_MINUTE / time.ONE_SECOND,
  /** The other half of the profiles that an account may read is for the steps themselves. */
  peopleMetLaterPerDay: limits.MAX_LINKEDIN_PROFILES_PER_DAY / 2,
  peopleMetLaterPerRun: 5,
  plannedDays: 14,
  postMaxAgeMs: 3 * time.THIRTY_DAYS,
  quietAfterSignInMs: time.ONE_HOUR,
  runEveryMs: time.FIVE_MINUTES,
  sequencesPerPage: 10,
  settledAfterMs: 2 * time.TEN_MINUTES,
  takenForMs: 2 * time.ONE_DAY,
  wordsGivenUpAfterMs: time.ONE_DAY,
} as const;
