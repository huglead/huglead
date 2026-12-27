import type { MessageStyleDto } from "@huglead/shared/dtos";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  editedParts,
  isBlankTemplate,
  knownShare,
  mergedStyle,
  MessageStyleFormSchema,
  rebasedStyle,
  savedTemplate,
  shownTemplate,
  storedStyle,
  styleChanges,
  styleInfo,
  templateCoverage,
  templateFieldProblem,
  type StyleDraft,
} from "../../src/lib/message-style";

const AI_STYLE: MessageStyleDto = {
  mode: "ai",
  subject: null,
  text: null,
  senderName: "Ada Lovelace",
  checkedLeads: 40,
  knownFor: { first_name: 2, last_name: 2, company: 0, job_title: 1, sender_name: 40 },
  unsentLeads: 40,
};
const REACH = { checkedLeads: 40, missing: [], reachedLeads: 40, tooLongLeads: 0 };

const TEMPLATE = { mode: "template", subject: "A question", text: "Hi {first_name}" } as const;

const written = fc.constantFrom("Hi", "Hello there", "Worth a look?", "Hey {first_name}");
const template = { subject: fc.oneof(written, fc.constant("")), text: written };
const mode = fc.constantFrom("ai", "template");
const storedStyles = fc.record({ mode, ...template });
const drafts = fc.record<StyleDraft>({ mode, ...template }, { requiredKeys: ["mode"] });

describe("what is saved", () => {
  it("is the choice alone while Huglead writes, though a template is kept", () => {
    const kept = { ...AI_STYLE, subject: "A question", text: "Hi {first_name}" };

    expect(styleChanges({ ...TEMPLATE, mode: "ai", text: "Hey" }, TEMPLATE)).toStrictEqual({
      mode: "ai",
    });
    expect(savedTemplate(kept)).toStrictEqual({ subject: "A question", text: "Hi {first_name}" });
    expect(savedTemplate(AI_STYLE)).toStrictEqual({ subject: "", text: "" });
  });

  it("is the choice with only the parts that differ while a template is used", () => {
    expect(styleChanges(TEMPLATE, { ...TEMPLATE, mode: "ai" })).toStrictEqual({ mode: "template" });
    expect(styleChanges({ ...TEMPLATE, text: "Hey" }, TEMPLATE)).toStrictEqual({
      mode: "template",
      text: "Hey",
    });
    expect(styleChanges({ ...TEMPLATE, subject: "" }, TEMPLATE)).toStrictEqual({
      mode: "template",
      subject: null,
    });
    expect(styleChanges(TEMPLATE, storedStyle(AI_STYLE))).toStrictEqual(TEMPLATE);
  });

  it("holds a part only when the person changed it, whatever others stored meanwhile", () => {
    fc.assert(
      fc.property(drafts, drafts, storedStyles, (before, mine, theirs) => {
        const merged = mergedStyle({ before, mine, storedBefore: before, theirs });
        const sent = merged.ok ? styleChanges(merged.value, theirs) : null;

        for (const part of ["subject", "text"] as const) {
          const isSent = sent !== null && part in sent;
          const isTyped = mine[part] !== undefined && mine[part] !== before[part];
          expect(isSent, part).toBe(
            sent?.mode === "template" && isTyped && mine[part] !== theirs[part],
          );
        }
      }),
    );
  });
});

describe("mergedStyle", () => {
  const theirs = { mode: "ai", subject: "Theirs", text: "Their words" } as const;

  it("takes the choice of the others, unless the person chose or wrote something", () => {
    const merge = (mine: Partial<StyleDraft>) =>
      mergedStyle({
        before: TEMPLATE,
        mine: { ...TEMPLATE, ...mine },
        storedBefore: TEMPLATE,
        theirs,
      });

    expect(merge({})).toStrictEqual({ ok: true, value: theirs });
    expect(merge({ text: "Mine " })).toStrictEqual({
      ok: true,
      value: { mode: "template", subject: "Theirs", text: "Mine" },
    });
    expect(merge({ mode: "ai", text: "Mine" })).toStrictEqual({ ok: true, value: theirs });
  });

  it("checks the pair that would be stored, not the one on the page", () => {
    const empty = storedStyle(AI_STYLE);
    const mine: StyleDraft = { mode: "template", subject: "Mine", text: "" };

    expect(mergedStyle({ before: empty, mine, storedBefore: empty, theirs: empty })).toMatchObject({
      ok: false,
    });
    expect(mergedStyle({ before: empty, mine, storedBefore: empty, theirs })).toStrictEqual({
      ok: true,
      value: { mode: "template", subject: "Mine", text: "Their words" },
    });
  });
});

describe("rebasedStyle", () => {
  const theirs = { mode: "ai", subject: "Theirs", text: "Their words" } as const;

  it("moves on to what is stored where the person typed nothing, and keeps their edit", () => {
    const mine: StyleDraft = { ...TEMPLATE, subject: "Mine" };
    const rebased = rebasedStyle({ before: TEMPLATE, mine, storedBefore: TEMPLATE, theirs });

    expect(shownTemplate(theirs, rebased.mine)).toStrictEqual({
      subject: "Mine",
      text: "Their words",
    });
    expect(editedParts(rebased.before, rebased.mine)).toStrictEqual({ subject: "Mine" });
  });

  it("leaves a space that was typed after the stored words", () => {
    const mine: StyleDraft = { mode: "template", text: "Their words " };
    const rebased = rebasedStyle({ before: theirs, mine, storedBefore: theirs, theirs });

    expect(shownTemplate(theirs, rebased.mine).text).toBe("Their words ");
    expect(editedParts(rebased.before, rebased.mine)).toStrictEqual({});
  });

  it("changes nothing that is saved or shown when it is done again", () => {
    fc.assert(
      fc.property(drafts, drafts, storedStyles, (before, mine, stored) => {
        const once = rebasedStyle({ before, mine, storedBefore: before, theirs: stored });
        const twice = rebasedStyle({ ...once, storedBefore: before, theirs: stored });

        expect(editedParts(once.before, once.mine)).toStrictEqual(editedParts(before, mine));
        expect(twice).toStrictEqual(once);
      }),
    );
  });
});

describe("shownTemplate", () => {
  it("shows the typed words over the stored ones, and nothing without either", () => {
    expect(shownTemplate(TEMPLATE, { text: "" })).toStrictEqual({
      subject: TEMPLATE.subject,
      text: "",
    });
    expect(shownTemplate({}, {})).toStrictEqual({ subject: "", text: "" });
  });
});

describe("MessageStyleFormSchema", () => {
  it("saves no spaces around the words, and no subject without any", () => {
    expect(
      MessageStyleFormSchema.parse({ mode: "template", subject: " ", text: " Hi " }),
    ).toStrictEqual({ mode: "template", subject: null, text: "Hi" });
    expect(
      MessageStyleFormSchema.parse({ mode: "template", subject: null, text: "Hi" }),
    ).toStrictEqual({ mode: "template", subject: null, text: "Hi" });
    expect(MessageStyleFormSchema.parse({ mode: "ai" })).toStrictEqual({ mode: "ai" });
  });

  it("puts a problem on the field that has it", () => {
    const { error } = MessageStyleFormSchema.safeParse({
      mode: "template",
      subject: "Your {signal}",
      text: "Hi {signal}",
    });

    expect(error?.issues.map(({ path }) => path).toSorted()).toStrictEqual([["subject"], ["text"]]);
  });
});

describe("isBlankTemplate", () => {
  it.each([
    [{ subject: " ", text: "\n" }, true],
    [{ subject: "Hi", text: "" }, false],
    [{ subject: "", text: "Hi" }, false],
  ])("calls %j blank: %s", (template, isBlank) => {
    expect(isBlankTemplate(template)).toBe(isBlank);
  });
});

describe("templateFieldProblem", () => {
  it("names an unknown variable and accepts a known one", () => {
    const typed = { subject: "Hi {firstname}", text: "Hi {signal}" };

    expect(templateFieldProblem("subject", typed)).toContain("{firstname}");
    expect(templateFieldProblem("text", typed)).toContain("{signal}");
    expect(templateFieldProblem("text", { ...typed, text: "Hi {first_name}" })).toBeNull();
    expect(templateFieldProblem("subject", { ...typed, subject: "" })).toBeNull();
  });
});

describe("templateCoverage", () => {
  it("says how many leads get the message and what the others miss", () => {
    expect(
      templateCoverage(
        {
          checkedLeads: 40,
          missing: [
            { leads: 36, variable: "first_name" },
            { leads: 38, variable: "company" },
          ],
          reachedLeads: 1,
          tooLongLeads: 1,
        },
        40,
      ),
    ).toStrictEqual({
      gaps: ["First name unknown for 36", "Company unknown for 38", "Too long for 1"],
      isReaching: true,
      summary: "1 of 40 unsent leads gets this message.",
    });
  });

  it("names no gap when every lead gets it", () => {
    expect(templateCoverage(REACH, 40)).toStrictEqual({
      gaps: [],
      isReaching: true,
      summary: "40 of 40 unsent leads get this message.",
    });
  });

  it("tells a template that nobody can get from one that works", () => {
    const missing = [{ leads: 40, variable: "company" as const }];

    expect(templateCoverage({ ...REACH, missing, reachedLeads: 0 }, 40)).toMatchObject({
      isReaching: false,
      summary: expect.stringMatching(/^0 of 40/u),
    });
  });

  it("says when only the best leads were checked", () => {
    expect(templateCoverage({ ...REACH, checkedLeads: 500 }, 900)?.summary).toContain(
      "your best 500 unsent leads",
    );
  });

  it("says nothing without leads", () => {
    expect(templateCoverage({ ...REACH, checkedLeads: 0, reachedLeads: 0 }, 0)).toBeNull();
  });
});

describe("styleInfo", () => {
  it("says how many messages the template changes, and that sent ones stay", () => {
    expect(styleInfo({ mode: "template", unsentLeads: 144 })).toBe(
      "What you write here changes the message of 144 unsent leads right away. Messages you marked as sent stay as they are.",
    );
    expect(styleInfo({ mode: "template", unsentLeads: 1 })).toContain("of 1 unsent lead right");
  });

  it("says what switching to a template would change", () => {
    expect(styleInfo({ mode: "ai", unsentLeads: 144 })).toBe(
      "Huglead writes each message when you open the lead. If you switch to your own template, it changes the message of 144 unsent leads right away. Messages you marked as sent stay as they are.",
    );
  });

  it.each(["ai", "template"] as const)("speaks of new leads while none is unsent (%s)", (mode) => {
    expect(styleInfo({ mode, unsentLeads: 0 })).toBe(
      "Every new lead gets the message you choose here.",
    );
  });
});

describe("knownShare", () => {
  it.each([
    [84, 144, "58%"],
    [144, 144, "100%"],
    [499, 500, "99%"],
    [1, 500, "under 1%"],
    [5, 500, "1%"],
    [0, 500, "0%"],
  ])("shows %i of %i as %s", (known, checked, share) => {
    expect(knownShare(known, checked)).toBe(share);
  });

  it("says 100% only when it is known for all, and 0% only when it is known for none", () => {
    fc.assert(
      fc.property(fc.integer({ max: 500, min: 1 }), fc.nat(), (checked, seed) => {
        const known = seed % (checked + 1);
        const share = knownShare(known, checked);

        expect(share === "100%").toBe(known === checked);
        expect(share === "0%").toBe(known === 0);
      }),
    );
  });
});
