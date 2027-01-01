import { time } from "@huglead/shared/constants";

const WRITER_TRIES = 2;
const WRITER_CALL_MAX_COST_MICROS = 70_000;

export const draftingConstants = {
  writerModel: "anthropic/claude-sonnet-5.6",
  writerMaxTokens: 4000,
  writerTimeoutMs: time.ONE_MINUTE,
  writerTries: WRITER_TRIES,
  writerCallMaxCostMicros: WRITER_CALL_MAX_COST_MICROS,
  writerPlaces: 8,
  writerPlaceMs: 3 * time.ONE_MINUTE,
  placeWaitSeconds: 5,
  draft: {
    maxCostMicros: WRITER_TRIES * WRITER_CALL_MAX_COST_MICROS,
    monthlyMaxMicros: 15_000_000,
    operation: "lead.draft",
    previewStartsPerDay: 4,
    startsPerDay: 5,
  },
  step: {
    maxCostMicros: WRITER_TRIES * WRITER_CALL_MAX_COST_MICROS,
    monthlyMaxMicros: 15_000_000,
    operation: "sequence.write",
  },
  stepMaxLength: { comment: 400, email: 900, followup: 900, message: 400, note: 200 },
  replyMaxLength: { reddit: 1000, x: 280, linkedin: 1000 },
  directMaxLength: { reddit: 1000, x: 1000, linkedin: 200 },
  unaddressedDirectMaxLength: 200,
  emailMaxLength: 2000,
  untemplatedMaxLength: { reply: 400, direct: 400, email: 900 },
  subjectMaxLength: 100,
  channelReasonMaxLength: 140,
  copiedWordsInARow: 8,
  otherActionsMax: 2,
  templateMaxLength: { reply: 1000, direct: 1000, email: 2000 },
  instructionsMaxLength: 1000,
  templateWriteTries: 3,
  checkedLeads: 500,
  previewCandidates: 25,
  previewsPerDay: 20,
  previewCheckMs: time.ONE_SECOND,
  previewTimeoutMs: 15 * time.ONE_SECOND,
} as const;

export const templatePlaceholders = {
  first_name: "the person's first name",
  signal: "what the person said or did, in a few words",
  offer: "what the product offers, in one short clause",
} as const;

export const placeholderPattern = new RegExp(
  `\\{(?:${Object.keys(templatePlaceholders).join("|")})\\}`,
  "g",
);
