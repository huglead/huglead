import { productLimits } from "@huglead/shared/constants";
import { describe, expect, it } from "vitest";
import {
  draftedFields,
  fieldsToKeep,
  profileDraftNote,
  writtenDraftNote,
} from "../../src/lib/profile-draft";

const HELD = {
  description: "We do invoices",
  industry: "",
  keyFeatures: ["Typed by hand"],
  socialProof: ["Used by 12 friends"],
};

describe("draftedFields", () => {
  it("replaces the four fields with the draft", () => {
    const draft = {
      description: "Reminds late payers for small studios.",
      industry: "Software",
      keyFeatures: ["Automatic reminders"],
      socialProof: ["500 studios"],
    };

    expect(draftedFields(HELD, { ...draft, fromWebsite: true })).toEqual(draft);
  });

  it("keeps a list the website says nothing about", () => {
    const draft = {
      description: "Reminds late payers for small studios.",
      industry: "Software",
      keyFeatures: [],
      socialProof: [],
    };

    expect(draftedFields(HELD, { ...draft, fromWebsite: true })).toEqual({
      ...draft,
      keyFeatures: HELD.keyFeatures,
      socialProof: HELD.socialProof,
    });
  });
});

describe("fieldsToKeep", () => {
  const STORED = {
    description: "Reminds late payers.",
    industry: "Software",
    keyFeatures: ["Reminders"],
    socialProof: [],
  };

  it("brings back what was typed, as it would have been saved", () => {
    const typed = {
      description: " We do invoices ",
      industry: "Design",
      keyFeatures: ["Typed by hand", " "],
      socialProof: ["Used by 12 friends"],
    };

    expect(fieldsToKeep(typed, STORED)).toEqual({
      ...typed,
      description: "We do invoices",
      keyFeatures: ["Typed by hand"],
    });
  });

  it("brings back the stored value where what was typed can't be saved", () => {
    const typed = {
      description: " ",
      industry: "",
      keyFeatures: [" "],
      socialProof: ["a".repeat(productLimits.socialProof.ITEM_MAX_LENGTH + 1)],
    };

    expect(fieldsToKeep(typed, STORED)).toEqual(STORED);
  });

  it("brings back an empty profile as it was", () => {
    const nothing = { description: "", industry: "", keyFeatures: [], socialProof: [] };

    expect(fieldsToKeep(nothing, nothing)).toEqual(nothing);
  });
});

describe("writtenDraftNote", () => {
  const written = { host: "acme.example", isFromWebsite: true, isHeld: false, isSaved: true };

  it("says where the text is from, and that it is saved", () => {
    expect(writtenDraftNote(written)).toBe(
      "Written from acme.example and saved. Undo brings back what you had.",
    );
  });

  it("names no website that Huglead couldn't read", () => {
    const note = writtenDraftNote({ ...written, isFromWebsite: false });

    expect(note).toContain("couldn't read acme.example");
    expect(note).not.toContain("Written from acme.example");
  });

  it.each([
    ["it is still being saved", { isSaved: false }],
    ["the description waits for the button", { isHeld: true, isSaved: false }],
  ])("never says it is saved while %s", (_case, state) => {
    const note = writtenDraftNote({ ...written, ...state });

    expect(note).not.toContain("saved");
    expect(note).toContain("Undo brings back what you had.");
  });
});

describe("profileDraftNote", () => {
  const state = { host: "acme.example", isUnread: false, isWriting: false, refusal: null };
  const OFFER = "Huglead can read acme.example";
  const UNREAD = "We couldn't read acme.example";

  it.each([
    { isProblem: false, starts: OFFER, when: {} },
    { isProblem: false, starts: "Reading acme.example", when: { isUnread: true, isWriting: true } },
    { isProblem: true, starts: UNREAD, when: { isUnread: true } },
    {
      isProblem: true,
      starts: UNREAD,
      when: { isUnread: true, refusal: "not_understood" as const },
    },
    {
      isProblem: true,
      starts: "You've reached today's limit",
      when: { isUnread: true, refusal: "limit_reached" as const },
    },
    {
      isProblem: true,
      starts: "Your website doesn't say clearly",
      when: { refusal: "not_understood" as const },
    },
  ])("says $starts for $when", ({ isProblem, starts, when }) => {
    expect(profileDraftNote({ ...state, ...when })).toEqual({
      isProblem,
      text: expect.stringMatching(`^${starts}`),
    });
  });
});
