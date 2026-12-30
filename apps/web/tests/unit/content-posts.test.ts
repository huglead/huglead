import { errors, httpStatus, time } from "@huglead/shared/constants";
import type {
  ContentPostDto,
  ContentPostSummaryDto,
  ContentVersionState,
} from "@huglead/shared/dtos";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { ApiError } from "../../src/lib/api-response";
import {
  draftsOf,
  firstToShow,
  hasWebAddress,
  needsContentAccount,
  nextFreeTime,
  postNeighbours,
  postProgress,
  postsPollMs,
  postStart,
  showsPhoto,
  siteOf,
  storyProgress,
  withoutPost,
  withPost,
  withVersionText,
  writingProblem,
} from "../../src/lib/content-posts";
import { CLINIC_STORY, DESK_STORY, postSummary } from "../support/content-fixture";

const NOON = new Date(2026, 11, 30, 12);

function post(
  id: string,
  states: readonly ContentVersionState[] = ["ready"],
  changes: Partial<ContentPostSummaryDto> = {},
): ContentPostSummaryDto {
  return postSummary(id, {
    scheduledAt: NOON.toISOString(),
    versions: states.map((state, index) => ({ network: index === 0 ? "linkedin" : "x", state })),
    ...changes,
  });
}

function scheduledOn(day: number, status: ContentPostSummaryDto["status"] = "scheduled") {
  return post(`day-${String(day)}`, ["ready"], {
    scheduledAt: new Date(2026, 11, day, 23, 30).toISOString(),
    status,
  });
}

describe("the progress of a post", () => {
  it.each<[string, ContentVersionState[]]>([
    ["writing", ["ready", "writing"]],
    ["ready", ["failed", "ready"]],
    ["ready", ["ready", "missing"]],
    ["failed", ["failed", "failed"]],
    ["failed", []],
  ])("is %s with the versions %j", (progress, states) => {
    expect(postProgress(post("a", states))).toBe(progress);
  });

  it("is asked for every two seconds, only while something is being written or sent", () => {
    expect(postsPollMs([post("a"), post("b", ["writing"])])).toBe(2 * time.ONE_SECOND);
    expect(postsPollMs([post("b", ["posted", "sending"], { status: "out" })])).toBe(
      2 * time.ONE_SECOND,
    );
    expect(postsPollMs([post("b", ["posted", "not_sent"], { status: "out" })])).toBe(false);
    expect(postsPollMs([post("a"), post("b", ["failed"])])).toBe(false);
    expect(postsPollMs()).toBe(false);
  });
});

describe("storyProgress", () => {
  it.each<[string, ContentPostSummaryDto[] | undefined]>([
    ["none", undefined],
    ["none", [post("a", ["writing"], { story: { ...DESK_STORY } })]],
    ["written", [post("a", ["failed"])]],
    ["writing", [post("a"), post("b", ["ready", "writing"])]],
  ])("is %s", (progress, posts) => {
    expect(storyProgress(CLINIC_STORY.id, posts)).toBe(progress);
  });
});

describe("firstToShow", () => {
  it("opens the first version that is written, or the first one at all", () => {
    const version = (network: "linkedin" | "x", state: ContentVersionState) => ({
      network,
      state,
    });

    expect(firstToShow([version("linkedin", "failed"), version("x", "ready")])).toBe("x");
    expect(firstToShow([version("linkedin", "posted"), version("x", "not_sent")])).toBe("x");
    expect(firstToShow([version("linkedin", "failed"), version("x", "writing")])).toBe("linkedin");
    expect(firstToShow([])).toBeNull();
  });
});

describe("the drafts", () => {
  const DRAFTS = [post("new"), scheduledOn(31), post("middle"), post("old")];

  it("leave out what is scheduled or posted", () => {
    expect(draftsOf([...DRAFTS, scheduledOn(1, "out")]).map(({ id }) => id)).toEqual([
      "new",
      "middle",
      "old",
    ]);
  });

  it.each([
    ["new", { next: "middle", previous: null }],
    ["middle", { next: "old", previous: "new" }],
    ["old", { next: null, previous: "middle" }],
    ["day-31", { next: null, previous: null }],
    ["gone", { next: null, previous: null }],
    [null, { next: null, previous: null }],
  ])("are stepped through from %s", (id, neighbours) => {
    expect(postNeighbours(id, DRAFTS)).toEqual(neighbours);
    expect(postNeighbours(id)).toEqual({ next: null, previous: null });
  });
});

describe("the posts on the calendar", () => {
  it.each([
    ["day-1", { next: "day-2", previous: null }],
    ["day-2", { next: "day-3", previous: "day-1" }],
    ["day-3", { next: null, previous: "day-2" }],
  ])("are stepped through by their day from %s", (id, neighbours) => {
    const posts = [scheduledOn(2, "out"), post("draft"), scheduledOn(3), scheduledOn(1, "out")];

    expect(postNeighbours(id, posts)).toEqual(neighbours);
  });
});

describe("the photo of a post", () => {
  const X_ONLY = [{ network: "x", state: "posted" }] as const;

  it.each<[boolean, string, ContentPostSummaryDto]>([
    [true, "LinkedIn carries the link", post("a", ["not_sent", "posted"])],
    [true, "LinkedIn is being written", post("a", ["writing"])],
    [false, "the link is off", post("a", ["ready"], { hasStoryLink: false })],
    [false, "it goes only to X", post("a", [], { versions: [...X_ONLY] })],
    [false, "LinkedIn couldn't be written", post("a", ["failed", "ready"])],
    [false, "LinkedIn was never written", post("a", ["missing", "ready"])],
    [
      false,
      "the story has none",
      post("a", ["ready"], { story: { ...CLINIC_STORY, photoUrl: null } }),
    ],
  ])("is shown: %s, when %s", (isShown, _case, shown) => {
    expect(showsPhoto(shown)).toBe(isShown);
  });
});

describe("postStart", () => {
  it.each([
    [null, null],
    ["Remind them twice.", "Remind them twice."],
    ["Small dental clinics lose 14 working days", "Small dental clinics lose…"],
  ])("cuts %j to %j", (words, start) => {
    expect(postStart({ words })).toBe(start);
  });
});

describe("nextFreeTime", () => {
  it.each<[string, number, ContentPostSummaryDto[] | undefined]>([
    ["tomorrow", 31, undefined],
    ["tomorrow, whatever the drafts say", 31, [scheduledOn(31, "draft")]],
    ["the first day after the scheduled ones", 33, [scheduledOn(31), scheduledOn(32, "out")]],
    ["a gap between two scheduled days", 32, [scheduledOn(31), scheduledOn(33)]],
  ])("is 10:00 on %s", (_name, day, posts) => {
    expect(nextFreeTime(NOON, posts)).toEqual(new Date(2026, 11, day, 10));
  });

  it("is always at 10:00 on a later day without a post", () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ max: 60, min: 1 })), (days) => {
        const posts = days.map((day) => scheduledOn(day));
        const time = nextFreeTime(NOON, posts);

        expect(time.getHours()).toBe(10);
        expect(time > NOON && time.toDateString() !== NOON.toDateString()).toBe(true);
        expect(posts.map(({ scheduledAt }) => new Date(scheduledAt).toDateString())).not.toContain(
          time.toDateString(),
        );
      }),
    );
  });
});

describe("hasWebAddress", () => {
  it.each([
    "https://clinictimes.example/a",
    "Read www.clinictimes.example",
    "It's on clinictimes.com.",
    "bücher.de has it",
  ])("sees the address in %j", (text) => {
    expect(hasWebAddress(text)).toBe(true);
  });

  it.each(["", "14.5 days a year", "They forgot.We remind them.", "Mr.Smith", "e.g. a reminder"])(
    "sees none in %j",
    (text) => {
      expect(hasWebAddress(text)).toBe(false);
    },
  );
});

describe("siteOf", () => {
  it("names the site of a story", () => {
    expect(siteOf("https://www.clinictimes.example/a?b=1")).toBe("clinictimes.example");
    expect(siteOf("http://news.clinictimes.example:8080/")).toBe("news.clinictimes.example");
  });
});

describe("the stored posts", () => {
  const UNSENT = { failure: null, failureDetail: null, postUrl: null };
  const FULL: ContentPostDto = {
    ...post("b"),
    story: { ...CLINIC_STORY, url: "https://clinictimes.example/a" },
    storyPosts: [post("b", ["writing"]), post("a")],
    versions: [
      { ...UNSENT, network: "linkedin", state: "ready", text: "One" },
      { ...UNSENT, network: "x", state: "ready", text: "Two" },
    ],
  };

  it("take in a new post first, and once", () => {
    expect(withPost(FULL, [post("c"), post("b")])).toEqual([post("b", ["writing"]), post("c")]);
    expect(withPost(FULL)).toEqual([post("b", ["writing"])]);
  });

  it("let go of one post", () => {
    expect(withoutPost([post("a"), post("b")], "a")).toEqual([post("b")]);
  });

  it("change the text of one version only", () => {
    expect(withVersionText(FULL, "x", "Three").versions.map(({ text }) => text)).toEqual([
      "One",
      "Three",
    ]);
  });
});

describe("a refusal to write", () => {
  it.each([
    [
      new ApiError(errors.CONTENT_WRITING_LIMIT_REACHED, httpStatus.TOO_MANY_REQUESTS),
      "That's 30 posts written today. Huglead can write more tomorrow.",
    ],
    [
      new ApiError(errors.CONTENT_OFF, httpStatus.CONFLICT),
      "Free content is off, so no post was written.",
    ],
    [
      new ApiError(errors.NOT_FOUND, httpStatus.NOT_FOUND),
      "This is no longer here. Reload the page.",
    ],
    [
      new ApiError(errors.TOO_MANY_REQUESTS, httpStatus.TOO_MANY_REQUESTS),
      "Huglead couldn't start writing. Try again.",
    ],
    [
      new ApiError(errors.CONTENT_ALREADY_OUT, httpStatus.CONFLICT),
      "This post is already going out",
    ],
    [new TypeError("Failed to fetch"), "Huglead couldn't start writing. Try again."],
  ])("is told as it is: %s", (err, problem) => {
    expect(writingProblem(err)).toBe(problem);
    expect(needsContentAccount(err)).toBe(false);
  });

  it("asks for an account when none is connected", () => {
    const refused = new ApiError(errors.CONTENT_ACCOUNT_REQUIRED, httpStatus.CONFLICT);

    expect(needsContentAccount(refused)).toBe(true);
    expect(needsContentAccount(new Error(errors.CONTENT_ACCOUNT_REQUIRED))).toBe(false);
  });
});
