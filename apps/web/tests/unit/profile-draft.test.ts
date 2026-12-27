import { describe, expect, it } from "vitest";
import { profileDraftNote, writtenDraftNote } from "../../src/lib/profile-draft";

describe("writtenDraftNote", () => {
  const outcome = { filled: 4, isSaved: true, kept: 0 };
  const written = { host: "acme.example", isFromWebsite: true, isHeld: false, outcome };
  const KEPT = "Fields changed meanwhile stay as they are.";

  it("says where the text is from, and that it is saved", () => {
    expect(writtenDraftNote(written)).toBe(
      "Written from acme.example and saved. Undo brings back what you had.",
    );
  });

  it("says so when only a part of it was written", () => {
    expect(writtenDraftNote({ ...written, outcome: { ...outcome, filled: 3, kept: 1 } })).toBe(
      `Written from acme.example and saved. Undo brings back what you had. ${KEPT}`,
    );
  });

  it("says that nothing was written when every field was changed meanwhile", () => {
    expect(writtenDraftNote({ ...written, outcome: { ...outcome, filled: 0, kept: 4 } })).toBe(
      `Nothing was filled in. ${KEPT}`,
    );
  });

  it("promises no Undo when the profile already said all of it", () => {
    expect(writtenDraftNote({ ...written, outcome: { ...outcome, filled: 0 } })).toBe(
      "Written from acme.example and saved.",
    );
  });

  it("names no website that Huglead couldn't read", () => {
    const note = writtenDraftNote({ ...written, isFromWebsite: false });

    expect(note).toContain("couldn't read acme.example");
    expect(note).not.toContain("Written from acme.example");
  });

  it.each([
    ["it is still being saved", { outcome: { ...outcome, isSaved: false } }],
    [
      "the description waits for the button",
      { isHeld: true, outcome: { ...outcome, isSaved: false } },
    ],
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
