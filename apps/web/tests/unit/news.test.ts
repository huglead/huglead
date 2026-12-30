import type { NewsStoryDto } from "@huglead/shared/dtos";
import { describe, expect, it } from "vitest";
import { frontPageOf, newsPollMs, storyWithId } from "../../src/lib/news";
import { newsStory } from "../support/news-fixture";

const PLAIN = newsStory("plain");
const PENDING = newsStory("pending", { isPhotoPending: true });
const WITH_PHOTO = newsStory("photo", { photoUrl: "https://cdn.example/a.webp" });

describe("newsPollMs", () => {
  it.each<[number | false, string, Parameters<typeof newsPollMs>[0]]>([
    [false, "nothing is there yet", undefined],
    [2000, "a search runs", { status: "searching", stories: [PLAIN] }],
    [2000, "a photo is on its way", { status: "ready", stories: [PLAIN, PENDING] }],
    [false, "everything is there", { status: "ready", stories: [PLAIN, WITH_PHOTO] }],
    [false, "the search failed", { status: "failed", stories: [] }],
  ])("is %s when %s", (expected, _name, news) => {
    expect(newsPollMs(news)).toBe(expected);
  });
});

describe("frontPageOf", () => {
  it.each<[string, NewsStoryDto[], string[]]>([
    ["the first story with a photo", [PLAIN, WITH_PHOTO, PENDING], ["photo", "plain", "pending"]],
    ["a story whose photo may still come", [PLAIN, PENDING], ["pending", "plain"]],
    ["the first story when none has a photo", [PLAIN, newsStory("b")], ["plain", "b"]],
  ])("leads with %s", (_name, stories, expected) => {
    const page = frontPageOf(stories);

    expect([page?.lead, ...(page?.others ?? [])].map((story) => story?.title)).toEqual(expected);
  });

  it("is nothing without stories", () => {
    expect(frontPageOf([])).toBeNull();
  });
});

describe("storyWithId", () => {
  it("finds a story that is still in the news", () => {
    expect(storyWithId(PENDING.id, [PLAIN, PENDING])).toBe(PENDING);
    expect(storyWithId("story-old", [PLAIN, PENDING])).toBeNull();
    expect(storyWithId(null, [PLAIN])).toBeNull();
    expect(storyWithId(PLAIN.id)).toBeNull();
  });
});
