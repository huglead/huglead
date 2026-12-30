import { errors, httpStatus } from "@huglead/shared/constants";
import type { ContentPostDto, ContentVersionDto, ContentVersionState } from "@huglead/shared/dtos";
import { describe, expect, it } from "vitest";
import { ApiError } from "../../src/lib/api-response";
import {
  isAlreadyOut,
  networkNames,
  postingProblem,
  postOutcome,
  publishProblem,
  sendAgainProblem,
  sendingFailure,
  sentNews,
  wasNotSent,
  withPress,
  withPresses,
} from "../../src/lib/content-sending";
import { CLINIC_STORY, postSummary } from "../support/content-fixture";

function versions(...states: ContentVersionState[]): ContentVersionDto[] {
  return states.map((state, index) => ({
    failure: null,
    failureDetail: null,
    network: index === 0 ? "linkedin" : "x",
    postUrl: null,
    state,
    text: "Words.",
  }));
}

function refused(code: string): ApiError {
  return new ApiError(code, httpStatus.CONFLICT);
}

describe("postOutcome", () => {
  it.each<[string, ContentVersionState[]]>([
    ["posting", []],
    ["posting", ["posted", "sending"]],
    ["posting", ["not_sent", "sending"]],
    ["posted", ["posted"]],
    ["posted", ["posted", "posted"]],
    ["partly", ["not_sent", "posted"]],
    ["partly", ["posted", "unsure"]],
    ["failed", ["not_sent", "not_sent"]],
    ["failed", ["unsure", "not_sent"]],
    ["unsure", ["unsure", "unsure"]],
  ])("is %s for %j", (outcome, states) => {
    expect(postOutcome({ status: "out", versions: versions(...states) })).toBe(outcome);
    expect(postOutcome({ status: "draft", versions: versions(...states) })).toBe("draft");
  });
});

describe("wasNotSent", () => {
  it.each<[boolean, ContentVersionState[]]>([
    [true, ["not_sent"]],
    [true, ["not_sent", "not_sent"]],
    [false, []],
    [false, ["not_sent", "posted"]],
    [false, ["not_sent", "sending"]],
    [false, ["not_sent", "unsure"]],
  ])("is %s for %j", (isUnsent, states) => {
    expect(wasNotSent({ versions: versions(...states) })).toBe(isUnsent);
  });
});

describe("postingProblem", () => {
  it("looks only at what would go out", () => {
    const [linkedin, x] = versions("failed", "missing");

    expect(postingProblem([])).toBeNull();
    expect(
      postingProblem(
        [linkedin, x].flatMap((one) => one ?? []).map((one) => ({ ...one, text: "" })),
      ),
    ).toBeNull();
    expect(postingProblem(versions("ready", "not_sent"))).toBeNull();
  });
});

describe("a refusal to post", () => {
  it.each([
    [refused(errors.CONTENT_NOT_READY), "The LinkedIn version is still being written"],
    [refused(errors.CONTENT_ALREADY_OUT), "This post is already going out"],
    [new ApiError(errors.NOT_FOUND, httpStatus.NOT_FOUND), "This post is no longer here."],
    [new TypeError("Failed to fetch"), "The post didn't go out. Try again."],
    [
      new ApiError(errors.TOO_MANY_REQUESTS, httpStatus.TOO_MANY_REQUESTS),
      "The post didn't go out. Try again.",
    ],
  ])("is told as it is: %s", (err, line) => {
    expect(publishProblem(err, versions("writing"))).toBe(line);
    expect(sendAgainProblem(err, "linkedin", versions("writing"))).toBe(line);
  });

  it("names the network when it is about one version", () => {
    const err = refused(errors.CONTENT_ACCOUNT_REQUIRED);

    expect(publishProblem(err, [])).toBe("No account is connected, so the post didn't go out.");
    expect(sendAgainProblem(err, "x", [])).toBe("X isn't connected any more. Connect it first.");
    expect(isAlreadyOut(err)).toBe(false);
    expect(isAlreadyOut(refused(errors.CONTENT_ALREADY_OUT))).toBe(true);
  });
});

describe("how it ended", () => {
  it.each<[ContentVersionState[], string, string]>([
    [["posted", "posted"], "Posted to LinkedIn and X", "success"],
    [["posted"], "Posted to LinkedIn", "success"],
    [["not_sent", "posted"], "Posted to X. LinkedIn didn't take it.", "warning"],
    [["posted", "unsure"], "Posted to LinkedIn. X isn't confirmed.", "warning"],
    [["not_sent", "unsure"], "The post didn't go out.", "error"],
    [["unsure"], "Huglead couldn't find out if the post went out.", "warning"],
  ])("with %j is told as %j", (states, line, tone) => {
    expect(sentNews(versions(...states))).toEqual({ line, tone });
  });

  it("names the networks together", () => {
    expect(networkNames(versions("posted", "posted"))).toBe("LinkedIn and X");
  });
});

describe("sendingFailure", () => {
  it.each<[ContentVersionDto["failure"], ContentVersionState, boolean, string]>([
    ["refused", "not_sent", false, "LinkedIn didn't take this post. Change it, then try again."],
    [
      "signed_out",
      "not_sent",
      true,
      "LinkedIn needs you to sign in again. Reconnect it, then try again.",
    ],
    [
      "signed_out",
      "not_sent",
      false,
      "This didn't reach LinkedIn. It's connected again now, so try again.",
    ],
    ["unavailable", "not_sent", false, "This didn't reach LinkedIn. Try again."],
    [
      null,
      "unsure",
      false,
      "Huglead couldn't find out if this went out. Check LinkedIn before you post it again.",
    ],
  ])("says what to do about %s (%s)", (failure, state, needsAccount, line) => {
    expect(sendingFailure({ failure, network: "linkedin", state }, needsAccount)).toBe(line);
  });
});

describe("a press that isn't answered yet", () => {
  const AT = "2026-12-30T09:00:00.000Z";
  const PRESSES = [{ at: AT, postId: "a" }];
  const draft = postSummary("a", { versions: versions("ready", "failed") });

  it("shows the post as going out, with the versions that are written", () => {
    const other = postSummary("b");
    const full: ContentPostDto = {
      ...draft,
      story: { ...CLINIC_STORY, url: "https://clinictimes.example/a" },
      storyPosts: [],
      versions: versions("ready", "failed"),
    };
    const pressed = { scheduledAt: AT, status: "out", versions: versions("sending") };

    expect(withPresses([other, draft], PRESSES)).toEqual([other, { ...draft, ...pressed }]);
    expect(withPress(full, PRESSES)).toEqual({ ...full, ...pressed });
  });

  it("changes nothing once the server says the post is out, or without a press", () => {
    const out = postSummary("a", { status: "out", versions: versions("posted") });
    const posts = [out];

    expect(withPresses(posts, PRESSES)).toEqual(posts);
    expect(withPresses(posts, [])).toBe(posts);
  });
});
