import type { Signal } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { engineConstants } from "../../../../src/engine/constants.js";
import { STRONG_FIT } from "../../../../src/engine/grading/engagement-fit.js";
import { leadScore } from "../../../../src/engine/grading/lead-score.js";

type Found = Pick<Signal, "authorHeadline" | "companyName" | "externalId" | "kind" | "postedAt">;

const NOW = new Date("2026-12-24T08:00:00.000Z");

const percentage = fc.integer({ min: 0, max: 100 });
const buyingEvent = fc.constantFrom("funding", "hiring", "job_change");
const nameless = fc.constantFrom(null, "", "--", " | ");
const names = fc
  .tuple(
    fc.constantFrom(0, 1, 2),
    fc.constantFrom("Operations lead", "Orbit", "経営者"),
    fc.tuple(nameless, nameless, nameless),
  )
  .map(([known, name, others]) => others.map((other, index) => (index === known ? name : other)));

function weighted(intent: number, fit: number): number {
  return Math.floor((6 * intent + 4 * fit) / 10);
}

function scoreOf(
  kind: Found["kind"],
  [authorHeadline = null, companyName = null, company = null]: readonly (string | null)[],
  intent: number,
  fit: number,
  { daysOld = 0, externalId = "post" }: { daysOld?: number; externalId?: string } = {},
): number {
  const postedAt = new Date(NOW.getTime() - daysOld * time.ONE_DAY);
  const signal: Found = { authorHeadline, companyName, externalId, kind, postedAt };

  return leadScore({ company, fit, intent }, signal, NOW);
}

describe("leadScore", () => {
  it("is six parts intent and four parts fit, rounded down, for a post of the last week", () => {
    const kind = fc.constantFrom("asking", "complaining", "describing", "launch");
    const daysOld = fc.integer({ min: 0, max: 7 });

    fc.assert(
      fc.property(kind, names, percentage, percentage, daysOld, (...input) => {
        const [found, known, intent, fit, days] = input;
        expect(scoreOf(found, known, intent, fit, { daysOld: days })).toBe(weighted(intent, fit));
      }),
      { numRuns: 2000 },
    );
  });

  it("counts an event of someone known as a described need when the intent is over 10", () => {
    const intentOver10 = fc.integer({ min: 11, max: 100 });

    fc.assert(
      fc.property(buyingEvent, names, intentOver10, percentage, (...input) => {
        const [, , intent, fit] = input;
        expect(scoreOf(...input)).toBe(weighted(Math.max(intent, 70), fit));
      }),
      { numRuns: 2000 },
    );
  });

  it("changes nothing for an event of someone unknown or with an intent of 10 or less", () => {
    const unknown = fc.tuple(buyingEvent, fc.tuple(nameless, nameless, nameless), percentage);
    const notBuyer = fc.tuple(buyingEvent, names, fc.integer({ min: 0, max: 10 }));

    fc.assert(
      fc.property(fc.oneof(unknown, notBuyer), percentage, ([kind, known, intent], fit) => {
        expect(scoreOf(kind, known, intent, fit)).toBe(weighted(intent, fit));
      }),
      { numRuns: 2000 },
    );
  });

  it("never makes a lead of one like, and of a follow or a second action only with a strong fit", () => {
    const { describedNeedIntent, leadScoreThreshold } = engineConstants;
    const alone = fc.integer({ min: 0, max: describedNeedIntent - 1 });
    const ending = fc.constantFrom("", ":employee");
    const passes = (id: string, known: readonly (string | null)[], intent: number, fit: number) =>
      scoreOf("engaging", known, intent, fit, { externalId: id }) >= leadScoreThreshold;

    fc.assert(
      fc.property(names, ending, alone, percentage, (known, end, intent, fit) => {
        const isKnown = known.slice(0, 2).some((name) => /\p{L}/u.test(name ?? ""));
        const like = `reaction:post:person${end}`;

        expect(passes(like, known, intent, fit)).toBe(false);
        expect(passes(like, known, describedNeedIntent, fit)).toBe(isKnown && fit >= STRONG_FIT);
        expect(passes("follow:orbit:1:orbit.example", known, intent, fit)).toBe(
          isKnown && fit >= STRONG_FIT,
        );
      }),
      { numRuns: 5000 },
    );
  });

  it("counts a comment on a competitor's post with the intent of its own words", () => {
    const id = fc.constantFrom("comment:1", "comment:1:employee");

    fc.assert(
      fc.property(id, names, percentage, percentage, (externalId, known, intent, fit) => {
        expect(scoreOf("engaging", known, intent, fit, { externalId })).toBe(weighted(intent, fit));
      }),
    );
  });

  it("counts engagement with an own account as a described need, or more when words show more", () => {
    const wordless = fc.constantFrom("reaction:1:2:own:p", "follow:orbit:1:own:p");
    const worded = fc.constantFrom("comment:1:own:p", "mention:orbit:1:own:p", "reply:1:own:p");
    const own = (externalId: string, known: string | null, intent: number, fit: number) =>
      scoreOf("engaging_own", [known], intent, fit, { externalId });

    fc.assert(
      fc.property(wordless, worded, percentage, percentage, (silent, said, intent, fit) => {
        expect(own(silent, "Operations lead", intent, fit)).toBe(weighted(70, fit));
        expect(own(silent, null, intent, fit)).toBe(weighted(0, fit));
        expect(own(said, "Operations lead", intent, fit)).toBe(weighted(Math.max(intent, 70), fit));
        expect(own(said, null, intent, fit)).toBe(weighted(intent, fit));
      }),
    );
  });

  it("takes up to 15 points off a post that is older than a week, evenly until it is 30 days old", () => {
    const at = (daysOld: number) => scoreOf("asking", [], 90, 90, { daysOld });

    expect([7, 18.5, 30, 45].map(at)).toEqual([90, 82, 75, 75]);
    expect(scoreOf("asking", [], 0, 10, { daysOld: 30 })).toBe(0);
  });

  it("does not hold the age of news or a reaction against it", () => {
    expect(scoreOf("funding", ["Orbit"], 80, 80, { daysOld: 30 })).toBe(80);
    expect(
      scoreOf("engaging", ["Orbit"], 0, 85, { daysOld: 30, externalId: "follow:orbit:1" }),
    ).toBe(70);
  });
});
