import { time } from "@huglead/shared/constants";

export const sequenceConstants = {
  answersReadPerRun: 5,
  handedOutForMs: 2 * time.TEN_MINUTES,
  leadsPerRun: 500,
  likedPostMaxAgeMs: 3 * time.THIRTY_DAYS,
  maxLaterReads: 3,
  maxPutBacks: 5,
  paceMs: 45 * time.ONE_SECOND,
  paceRetrySeconds: time.ONE_MINUTE / time.ONE_SECOND,
  plannedDays: 14,
  runEveryMs: time.FIVE_MINUTES,
  sequencesPerPage: 10,
  settledAfterMs: 2 * time.TEN_MINUTES,
  takenForMs: 2 * time.ONE_DAY,
} as const;
