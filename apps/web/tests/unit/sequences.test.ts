import { errors, httpStatus } from "@huglead/shared/constants";
import type { SequenceStatus, SequenceSummaryDto } from "@huglead/shared/dtos";
import { describe, expect, it } from "vitest";
import { ApiError } from "../../src/lib/api-response";
import {
  type HeldChannels,
  NOTHING_HELD,
  outdatedText,
  sequenceChip,
  sequenceNumbers,
  sequenceSummaryOf,
} from "../../src/lib/sequences";
import { NOBODY } from "../support/sequence-fixture";

const SUMMARY: SequenceSummaryDto = {
  campaignId: "4d9f6a0e-7c1b-4b59-9a3f-2f6f0f1f7a11",
  channels: ["linkedin", "email"],
  isEditing: false,
  numbers: { accepted: 50, contacted: 98, invited: 94, leads: 98, replied: 22 },
  signedOut: [],
  status: "running",
  unavailable: [],
};

describe("sequenceChip", () => {
  it.each([
    [null, NOTHING_HELD, "Draft", "neutral", false],
    ["draft", { signedOut: ["linkedin"], unavailable: ["email"] }, "Draft", "neutral", false],
    ["running", NOTHING_HELD, "Running", "success", true],
    ["running", { signedOut: ["email"], unavailable: [] }, "Signed out", "danger", false],
    ["running", { signedOut: [], unavailable: ["linkedin"] }, "Interrupted", "danger", false],
    ["running", { signedOut: ["email"], unavailable: ["linkedin"] }, "Signed out", "danger", false],
    ["paused", { signedOut: ["linkedin"], unavailable: ["email"] }, "Paused", "warning", false],
  ] satisfies [SequenceStatus | null, HeldChannels, string, string, boolean][])(
    "shows %s with %j as %s",
    (status, held, label, color, isLive) => {
      expect(sequenceChip(status, false, held)).toEqual({ color, isLive, label });
    },
  );

  it.each(["paused", "running"] as const)(
    "shows %s as Editing while somebody edits it",
    (status) => {
      const held: HeldChannels = { signedOut: ["linkedin"], unavailable: ["email"] };

      expect(sequenceChip(status, true, held)).toEqual({
        color: "accent",
        isLive: false,
        label: "Editing",
      });
    },
  );
});

describe("sequenceSummaryOf", () => {
  it("is a draft nobody is in, until a sequence was picked", () => {
    expect(sequenceSummaryOf([SUMMARY], SUMMARY.campaignId)).toBe(SUMMARY);
    expect(sequenceSummaryOf([SUMMARY], "1d0b8a92-3c55-4b0e-8d53-6a3f2f4a7c01")).toEqual({
      channels: [],
      isEditing: false,
      numbers: NOBODY,
      status: null,
      ...NOTHING_HELD,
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

describe("outdatedText", () => {
  const CHANGED = "Somebody else changed the steps. This is the newest version.";
  const PASSED = "Leads already came through here.";

  it.each([
    [errors.SEQUENCE_CHANGED, CHANGED, CHANGED],
    [errors.SEQUENCE_STEP_PASSED, PASSED, PASSED],
    [
      errors.SEQUENCE_STARTED,
      "Somebody else started it already.",
      "Somebody else is done editing.",
    ],
    [errors.SEQUENCE_SENDING, null, null],
  ])("says for %s what happened to a draft, and while it runs", (code, ofDraft, whileEditing) => {
    const error = new ApiError(code, httpStatus.CONFLICT);

    expect([outdatedText(error, false), outdatedText(error, true)]).toEqual([
      ofDraft,
      whileEditing,
    ]);
  });

  it("is nothing when the save failed for another reason", () => {
    expect(outdatedText(new ApiError(errors.FORBIDDEN, httpStatus.FORBIDDEN), true)).toBeNull();
    expect(outdatedText(new Error("offline"), true)).toBeNull();
  });
});
