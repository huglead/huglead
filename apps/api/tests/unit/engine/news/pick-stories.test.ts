import { describe, expect, it } from "vitest";
import { type FoundStory, pickStories } from "../../../../src/engine/news/pick-stories.js";

const PUBLISHED = new Date("2026-12-28T09:00:00.000Z");
const OWN_URL = "https://www.orbit.example/";

function found(name: string, changes: Partial<FoundStory> = {}): FoundStory {
  return {
    description: `What ${name} means`,
    id: `story_${name}`,
    language: "en",
    photoUrl: `https://ledger.example/${name}.jpg`,
    publishedAt: PUBLISHED,
    publisher: "The Ledger",
    title: name,
    type: "editorial",
    url: `https://ledger.example/${name}`,
    ...changes,
  };
}

function titlesOf(...lists: FoundStory[][]): string[] {
  return pickStories(lists, OWN_URL).map(({ title }) => title);
}

describe("pickStories", () => {
  it("merges the lists in turns and keeps the first twelve", () => {
    const list = (name: string, length: number) =>
      Array.from({ length }, (_, index) => found(`${name}${String(index + 1)}`));

    expect(titlesOf(list("a", 2), [], list("b", 20))).toEqual([
      ...["a1", "b1", "a2", "b2"],
      ...["b3", "b4", "b5", "b6", "b7", "b8", "b9", "b10"],
    ]);
    expect(titlesOf()).toEqual([]);
  });

  it.each<[string, Partial<FoundStory>]>([
    ["a press release", { type: "press_release" }],
    [
      "a press release that calls itself a story",
      {
        description: `${"The clocks run. ".repeat(60)}\nLONDON, Dec. 29, 2026 (GLOBE NEWSWIRE) --`,
      },
    ],
    ["a filing", { type: "regulatory_filing" }],
    ["a story of no known kind", { type: null }],
    ["a story in another language", { language: "de" }],
    ["a story in an unknown language", { language: null }],
    ["a story without a title", { title: null }],
    ["a title without a word", { title: " --- " }],
    ["a story without a date", { publishedAt: null }],
    ["an address that isn't a web page", { url: "javascript:alert(1)" }],
    ["a page of the own site", { url: "https://orbit.example/blog/news" }],
    ["a page on a subdomain of the own site", { url: "https://blog.orbit.example/news" }],
    ["a post on a social network", { url: "https://www.linkedin.com/posts/invented" }],
  ])("drops %s", (_name, changes) => {
    expect(titlesOf([found("unwanted", changes), found("wanted")])).toEqual(["wanted"]);
  });

  it("drops the whole own site when the product is on a subdomain, but not its neighbours on a shared host", () => {
    const urls = [
      "https://app.orbit.example/news",
      "https://orbit.example/news",
      "https://blog.orbit.example/news",
      "https://orbit.vercel.app/news",
      "https://ledger.vercel.app/news",
    ];
    const stories = urls.map((url, index) => found(`story${String(index)}`, { url }));
    const urlsFor = (ownUrl: string) => pickStories([stories], ownUrl).map(({ url }) => url);

    expect(urlsFor("https://app.orbit.example/")).toEqual(urls.slice(3));
    expect(urlsFor("https://orbit.vercel.app/")).toEqual([...urls.slice(0, 3), urls[4]]);
  });

  it.each<[string, Partial<FoundStory>]>([
    ["the same story elsewhere", { id: "story_first" }],
    ["the same address", { url: "https://ledger.example/first#comments" }],
    ["four of five words in common", { title: "Invoices get paid LATER, everywhere" }],
    [
      "the same first four words",
      { title: "Invoices get paid later than ever, and nobody in the city can say why" },
    ],
    ["the same photo", { photoUrl: "https://ledger.example/first.jpg" }],
  ])("drops a repeat: %s", (_name, changes) => {
    const first = found("first", { title: "Invoices get paid later" });

    expect(titlesOf([first], [found("again", changes)])).toEqual([first.title]);
  });

  it("keeps two stories whose titles share fewer words", () => {
    const titles = [
      "Invoices get paid later",
      "Invoices get lost later",
      "Here's what to know about rent",
      "Here's what to do about tax",
    ];
    const stories = titles.map((title, index) => found(String(index), { photoUrl: null, title }));

    expect(titlesOf(stories)).toEqual(titles);
  });

  it.each([
    ["Wool prices rise- Ledger.example", "Wool prices rise"],
    ["Wool prices rise | the ledger", "Wool prices rise"],
    ["Wool prices rise — The Ledger", "Wool prices rise"],
    ["Wool prices rise By Ledger.example", "Wool prices rise"],
    ["Wool prices rise By The Ledger", "Wool prices rise By The Ledger"],
    ["Why nobody reads The Ledger", "Why nobody reads The Ledger"],
    ["Wool prices rise - again", "Wool prices rise - again"],
  ])("takes the publisher's own name off the end of %j", (title, shown) => {
    expect(titlesOf([found("a", { title })])).toEqual([shown]);
  });

  it.each([
    [
      "Clocks run fast, a study says.\nClick to unsubscribe Follow 0 Save",
      "Clocks run fast, a study says.",
    ],
    ["Village keeps its clock wrong\nAdvertisement Add to Favorites", ""],
    ["Village keeps its clock wrong - The Ledger", ""],
    ["\nAdvertisement Add to Favorites", ""],
    ["", ""],
    [null, ""],
  ])("sums a story up with the publisher's own line of %j", (description, summary) => {
    const title = "Village keeps its clock wrong";

    expect(pickStories([[found("a", { description, title })]], null)).toMatchObject([{ summary }]);
  });

  it("keeps texts as plain text, cut to size, and names the site when nobody else is named", () => {
    const title = `<b>Now</b>\u202e ${"longer ".repeat(40)}`;
    const [story] = pickStories(
      [[found("a", { description: "so ".repeat(300), publisher: null, title })]],
      null,
    );

    expect(story?.title).toMatch(/^<b>Now<\/b> longer .*longer\u2026$/);
    expect(story?.title.length).toBeLessThanOrEqual(200);
    expect(story?.summary.length).toBeLessThanOrEqual(400);
    expect(story).toMatchObject({ publisher: "ledger.example", vendorStoryId: "story_a" });
  });

  it("takes photos only over https", () => {
    const photoUrls = ["https://a.example/1.jpg", "http://a.example/1.jpg", "nothing", null];
    const stories = photoUrls.map((photoUrl, index) =>
      found(`story${String(index)}`, { photoUrl }),
    );

    expect(pickStories([stories], null).map(({ photoUrl }) => photoUrl)).toEqual([
      "https://a.example/1.jpg",
      null,
      null,
      null,
    ]);
  });
});
