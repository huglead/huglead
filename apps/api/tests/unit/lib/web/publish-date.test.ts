import { time } from "@huglead/shared/constants";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { publishDateIn } from "../../../../src/lib/web/publish-date.js";
import { linkedData } from "../../../helpers/pinned-pages.js";

const DAY = "2017-09-05";

function json(value: unknown, type = 'type="application/ld+json"'): string {
  return `<script ${type}>${JSON.stringify(value)}</script>`;
}

describe("publishDateIn", () => {
  it.each([
    ["a meta tag", `<meta property="article:published_time" content="${DAY}">`],
    [
      "its attributes turned around",
      `<META content='${DAY}' data-rh PROPERTY=article:published_time>`,
    ],
    ["a news article", linkedData("NewsArticle", { datePublished: DAY })],
    ["a post", linkedData("BlogPosting", { datePublished: DAY })],
    ["a job", linkedData("JobPosting", { datePosted: DAY })],
    ["a full type name", linkedData("https://schema.org/Article", { datePublished: DAY })],
    ["one of several types", json({ "@type": ["Thing", "Article"], datePublished: DAY })],
    [
      "a graph",
      json({ "@graph": [{ "@type": "WebPage" }, { "@type": "Article", datePublished: DAY }] }),
    ],
    ["a list", json([null, { "@type": "Article", datePublished: DAY }])],
    [
      "a type with a charset",
      json({ "@type": "Article", datePublished: DAY }, "type='Application/LD+JSON; charset=utf-8'"),
    ],
    [
      "the end of the page",
      `<p>${"Long story. ".repeat(100)}</p>${linkedData("Article", { datePublished: DAY })}`,
    ],
    [
      "a part next to a broken one",
      `${json({}).replace("{}", "{,}")}${linkedData("Article", { datePublished: DAY })}`,
    ],
  ])("reads the date in %s", (_case, html) => {
    expect(publishDateIn(html)).toEqual(new Date(DAY));
  });

  it.each([
    ["2017-09-05T10:00:00&#43;02:00", "2017-09-05T08:00:00.000Z"],
    ["2017-09-05T10:00:00+0200", "2017-09-05T08:00:00.000Z"],
    [" 2017-09 ", "2017-09-01T00:00:00.000Z"],
    ["2017", "2017-01-01T00:00:00.000Z"],
  ])("reads %s as %s", (written, read) => {
    const html = `<meta property="article:published_time" content="${written}">`;
    expect(publishDateIn(html)).toEqual(new Date(read));
  });

  it.each([
    ["nothing", "<title>Orbit</title><p>5 September 2017</p>"],
    [
      "a day of change",
      `<meta property="article:modified_time" content="${DAY}">${linkedData("Article", { dateModified: DAY })}`,
    ],
    ["the day a web page was made", linkedData("WebPage", { datePublished: DAY })],
    ["a time tag", `<time datetime="${DAY}" itemprop="datePublished">${DAY}</time>`],
    [
      "an article that another item names",
      json({ "@type": "WebPage", hasPart: { "@type": "Article", datePublished: DAY } }),
    ],
    [
      "broken linked data",
      `<script type="application/ld+json">{"@type":"Article","datePublished":"${DAY}"`,
    ],
    [
      "a script of another kind",
      `${json({ "@type": "Article", datePublished: DAY }, "async")}<script>"${DAY}"</script>`,
    ],
    ["a comment", `<!-- <meta property="article:published_time" content="${DAY}"> -->`],
    ["a meta tag without a date", '<meta property="article:published_time">'],
    ["words", linkedData("Article", { datePublished: "last week" })],
    ["a day that does not exist", linkedData("Article", { datePublished: "2017-13-40" })],
    ["a day that could be a month", linkedData("Article", { datePublished: "12/01/2026" })],
    ["a number", json({ "@type": "Article", datePublished: 2017 })],
  ])("finds no date in %s", (_case, html) => {
    expect(publishDateIn(html)).toBeNull();
  });

  it("takes the oldest of several dates, wherever each stands", () => {
    const dates = fc.date({
      min: new Date("2000-01-01"),
      max: new Date("2030-01-01"),
      noInvalidDate: true,
    });
    const tags = [
      (date: Date) => `<meta property="article:published_time" content="${date.toISOString()}">`,
      (date: Date) => linkedData("NewsArticle", { datePublished: date }),
      (date: Date) => json({ "@graph": [{ "@type": "JobPosting", datePosted: date }] }),
    ];

    fc.assert(
      fc.property(
        fc.array(fc.record({ date: dates, tag: fc.constantFrom(...tags) }), { minLength: 1 }),
        (stated) => {
          const html = stated.map(({ date, tag }) => tag(date)).join("<p>Orbit</p>");
          const oldest = Math.min(...stated.map(({ date }) => date.getTime()));

          expect(publishDateIn(html)).toEqual(new Date(oldest));
        },
      ),
    );
  });

  it("reads a page made to be slow in a few seconds, whatever it repeats", () => {
    const PAGE_LENGTH = 1024 * 1024;
    const pieces = [
      ...["<meta ", "<meta a", '="', "='", "= ", " ", "<script ", "</script ", "&#", "<", "a"],
      ...["0,", "{},", "[", '{"@graph":', "null,", '{"@type":"Article"},'],
    ];
    const starts = ["", "<meta ", "<meta a", '<script type="application/ld+json">['];

    for (const start of starts) {
      for (const piece of pieces) {
        const html = `${start}${piece.repeat(PAGE_LENGTH / piece.length)}0]</script>`;
        const startedAt = performance.now();
        publishDateIn(html);
        const took = performance.now() - startedAt;

        expect(took, `${start} then ${piece}`).toBeLessThan(4 * time.ONE_SECOND);
      }
    }
  }, 60_000);
});
