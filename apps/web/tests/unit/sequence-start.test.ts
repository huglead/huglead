import { errors, httpStatus } from "@huglead/shared/constants";
import type {
  SendingAccountState,
  SendingDto,
  SequenceStep,
  SequenceStepType,
} from "@huglead/shared/dtos";
import { insertStep, ROOT_LINE, templateSteps, updateStep } from "@huglead/shared/sequence";
import { describe, expect, it } from "vitest";
import { ApiError } from "../../src/lib/api-response";
import {
  dailyLimitText,
  needsNewStart,
  runErrorText,
  signedOutText,
  stillHeld,
  todayText,
  unavailableText,
} from "../../src/lib/sequence-start";
import { type HeldChannels, NOTHING_HELD } from "../../src/lib/sequences";

function firstStep(
  type: SequenceStepType,
  wait: Partial<SequenceStep["wait"]> = {},
): SequenceStep[] {
  const { id, steps } = insertStep([], { index: 0, line: ROOT_LINE }, type);
  const [step] = steps;

  return step === undefined ? [] : updateStep(steps, id, { wait: { ...step.wait, ...wait } });
}

describe("todayText", () => {
  it.each([
    [0, "No leads yet"],
    [1, "1 lead, 1 profile visit"],
    [26, "26 leads, 26 profile visits"],
    [1200, "1,200 leads, 40 profile visits"],
  ])("tells for %d leads what the first step does today, up to its limit", (leads, text) => {
    expect(todayText(leads, firstStep("visit"))).toBe(text);
  });

  it("tells only about steps that come today", () => {
    expect(todayText(3, firstStep("follow", { kind: "fixed", n: 1, unit: "hours" }))).toBe(
      "3 leads, 3 follows",
    );
    expect(todayText(3, firstStep("follow", { kind: "fixed", n: 2, unit: "hours" }))).toBe(
      "3 leads",
    );
    expect(todayText(3, [])).toBe("3 leads");
  });
});

describe("dailyLimitText", () => {
  it("names each limit of what is sent once, and no limit of the quiet steps", () => {
    const steps = templateSteps("slow");

    expect(dailyLimitText(steps, "linkedin")).toBe("20 comments, 10 invitations, 20 messages");
    expect(dailyLimitText(firstStep("visit"), "linkedin")).toBeNull();
    expect(dailyLimitText(firstStep("visit"), "email")).toBeNull();
  });
});

describe("signedOutText", () => {
  it("says whom LinkedIn or the mailbox signed out", () => {
    expect(signedOutText("linkedin", null)).toBe("LinkedIn signed you out.");
    expect(signedOutText("email", "Anna Berg")).toBe("Email signed Anna out.");
  });
});

describe("unavailableText", () => {
  it("names what doesn't work", () => {
    expect(unavailableText("linkedin")).toBe("LinkedIn isn't available right now.");
    expect(unavailableText("email")).toBe("Email isn't available right now.");
  });
});

describe("stillHeld", () => {
  const HELD: HeldChannels = { signedOut: ["linkedin"], unavailable: ["email"] };

  function sendingWith(linkedin: SendingAccountState, email: SendingAccountState): SendingDto {
    const account = { id: null, isSlow: false, name: null };

    return {
      accepted: [],
      accounts: [
        { ...account, kind: "linkedin", state: linkedin },
        { ...account, kind: "email", state: email },
      ],
      status: "on",
    };
  }

  it.each([
    ["connected", "connected", NOTHING_HELD],
    ["connecting", "unreachable", HELD],
    ["not_connected", "unavailable", HELD],
    ["unreachable", "signed_out", { signedOut: ["email"], unavailable: ["linkedin"] }],
  ] satisfies [SendingAccountState, SendingAccountState, HeldChannels][])(
    "follows LinkedIn that is %s and email that is %s",
    (linkedin, email, held) => {
      expect(stillHeld(HELD, sendingWith(linkedin, email))).toEqual(held);
    },
  );

  it("stays as it was until the accounts are known", () => {
    expect(stillHeld(HELD, undefined)).toEqual(HELD);
    expect(stillHeld(HELD, { status: "unavailable" })).toEqual(HELD);
  });
});

describe("needsNewStart", () => {
  const RESUME = { kind: "switch", status: "running" } as const;

  it.each([
    [errors.SEQUENCE_ACCOUNTS_NEEDED, true],
    [errors.SEQUENCE_OTHER_SENDER, true],
    [errors.SEQUENCE_NOT_STARTED, false],
  ])("is for %s on Resume %s", (message, expected) => {
    expect(needsNewStart(new ApiError(message, httpStatus.CONFLICT), RESUME)).toBe(expected);
  });

  it("is never so for an answer that never came, or for a start", () => {
    const accountsNeeded = new ApiError(errors.SEQUENCE_ACCOUNTS_NEEDED, httpStatus.CONFLICT);

    expect(needsNewStart(new TypeError("Failed to fetch"), RESUME)).toBe(false);
    expect(
      needsNewStart(accountsNeeded, { kind: "start", timeZone: "Europe/Berlin", version: 1 }),
    ).toBe(false);
  });
});

describe("runErrorText", () => {
  it.each([
    [errors.SEQUENCE_ACCOUNTS_NEEDED, "Sign in to your accounts first."],
    [errors.SEQUENCE_CHANGED, "Somebody else changed the steps. This is the newest version."],
    [errors.SEQUENCE_EDITING, "Somebody is editing the steps."],
    [errors.SEQUENCE_HAS_PROBLEMS, "There's something to fix first."],
    [errors.SEQUENCE_NOT_STARTED, "It isn't started yet."],
    [errors.SEQUENCE_OTHER_SENDER, "It sends from somebody else's accounts."],
    [errors.SEQUENCE_STARTED, "Somebody else started it already."],
    [errors.INTERNAL_SERVER_ERROR, "That didn't work. Try again."],
  ])("explains %s", (message, text) => {
    expect(runErrorText(new ApiError(message, httpStatus.CONFLICT))).toBe(text);
  });

  it("explains nothing about an answer that never came", () => {
    expect(runErrorText(new TypeError("Failed to fetch"))).toBe("That didn't work. Try again.");
  });
});
