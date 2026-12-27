import type { MessageStyleDto } from "@huglead/shared/dtos";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  isBlankTemplate,
  knownShare,
  MessageStyleFormSchema,
  savedStyle,
  savedTemplate,
  styleInfo,
  templateCoverage,
  templateFieldProblem,
} from "../../src/lib/message-style";

const AI_STYLE: MessageStyleDto = {
  mode: "ai",
  subject: null,
  text: null,
  senderName: "Ada Lovelace",
  checkedLeads: 40,
  knownFor: { first_name: 2, last_name: 2, company: 0, job_title: 1, sender_name: 40 },
  unsentLeads: 40,
  unwrittenLeads: 0,
};
const REACH = { checkedLeads: 40, missing: [], reachedLeads: 40, tooLongLeads: 0 };

describe("what is saved", () => {
  it("is the choice alone while Huglead writes, though a template is kept", () => {
    const kept = { ...AI_STYLE, subject: "A question", text: "Hi {first_name}" };

    expect(savedStyle(kept)).toStrictEqual({ mode: "ai" });
    expect(savedTemplate(kept)).toStrictEqual({ subject: "A question", text: "Hi {first_name}" });
    expect(savedTemplate(AI_STYLE)).toStrictEqual({ subject: "", text: "" });
  });

  it("is the choice with the subject and the text while a template is used", () => {
    const template = { mode: "template", subject: null, text: "Hi {first_name}" } as const;

    expect(savedStyle({ ...AI_STYLE, ...template })).toStrictEqual(template);
    expect(savedStyle({ ...AI_STYLE, mode: "template" })).toStrictEqual({ ...template, text: "" });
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
      "Huglead writes a message for every new lead. If you switch to your own template, it changes the message of 144 unsent leads right away. Messages you marked as sent stay as they are.",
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
