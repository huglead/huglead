import { errors, httpStatus } from "@huglead/shared/constants";
import type { SequenceSummaryDto } from "@huglead/shared/dtos";
import { describe, expect, it } from "vitest";
import { ApiError } from "../../src/lib/api-response";
import {
  isSequenceOutdated,
  sequenceChip,
  sequenceNumbers,
  sequenceSummaryOf,
} from "../../src/lib/sequences";
import { NOBODY } from "../support/sequence-fixture";

const SUMMARY: SequenceSummaryDto = {
  campaignId: "4d9f6a0e-7c1b-4b59-9a3f-2f6f0f1f7a11",
  channels: ["linkedin", "email"],
  numbers: { accepted: 50, contacted: 98, invited: 94, leads: 98, replied: 22 },
  status: "running",
};

describe("sequenceChip", () => {
  it.each([
    [null, "Draft", "neutral", false],
    ["draft", "Draft", "neutral", false],
    ["running", "Running", "success", true],
    ["paused", "Paused", "warning", false],
  ] as const)("shows %s as %s", (status, label, color, isLive) => {
    expect(sequenceChip(status)).toEqual({ color, isLive, label });
  });
});

describe("sequenceSummaryOf", () => {
  it("is a draft nobody is in, until a sequence was picked", () => {
    expect(sequenceSummaryOf([SUMMARY], SUMMARY.campaignId)).toBe(SUMMARY);
    expect(sequenceSummaryOf([SUMMARY], "1d0b8a92-3c55-4b0e-8d53-6a3f2f4a7c01")).toEqual({
      channels: [],
      numbers: NOBODY,
      status: null,
    });
  });
});

describe("sequenceNumbers", () => {
  it("counts the accepted among the invited, and the replies among the contacted", () => {
    expect(sequenceNumbers(SUMMARY)).toEqual([
      { count: 98, label: "Leads", share: null },
      { count: 98, label: "Contacted", share: null },
      { count: 50, label: "Accepted", share: 53 },
      { count: 22, label: "Replied", share: 22 },
    ]);
  });

  it("has no share of nobody", () => {
    expect(sequenceNumbers({ ...SUMMARY, numbers: NOBODY }).map(({ share }) => share)).toEqual([
      null,
      null,
      null,
      null,
    ]);
  });

  it("has nobody to accept without LinkedIn", () => {
    expect(sequenceNumbers({ ...SUMMARY, channels: ["email"] })[2]).toEqual({
      count: null,
      label: "Accepted",
      share: null,
    });
  });
});

describe("isSequenceOutdated", () => {
  it.each([
    [true, new ApiError(errors.SEQUENCE_CHANGED, httpStatus.CONFLICT)],
    [true, new ApiError(errors.SEQUENCE_STARTED, httpStatus.CONFLICT)],
    [false, new ApiError(errors.FORBIDDEN, httpStatus.FORBIDDEN)],
    [false, new Error("offline")],
  ])("is %s for %s", (expected, error) => {
    expect(isSequenceOutdated(error)).toBe(expected);
  });
});
