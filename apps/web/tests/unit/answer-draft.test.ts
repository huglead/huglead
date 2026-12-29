// @vitest-environment happy-dom
import fc from "fast-check";
import { afterEach, describe, expect, it } from "vitest";
import { clearAnswerDrafts, readAnswerDraft, saveAnswerDraft } from "../../src/lib/answer-draft";
import { answerDraftKey } from "../../src/lib/storage-keys";

const KEY = "huglead_test_draft";

afterEach(() => sessionStorage.clear());

describe("the answer a member is writing", () => {
  it("is read back as it was typed, and a blank one leaves nothing behind", () => {
    fc.assert(
      fc.property(
        fc.record({ sentBefore: fc.nat(), text: fc.string({ unit: "binary" }) }),
        (draft) => {
          saveAnswerDraft(KEY, { sentBefore: 0, text: "Older words" });
          saveAnswerDraft(KEY, draft);

          expect(readAnswerDraft(KEY)).toEqual(draft.text.trim() === "" ? null : draft);
        },
      ),
    );
  });

  it.each(["Sure", '{"text":"Sure"}', '{"sentBefore":-1,"text":"Sure"}'])(
    "is empty when %s was stored instead",
    (stored) => {
      sessionStorage.setItem(KEY, stored);
      expect(readAnswerDraft(KEY)).toBeNull();
    },
  );

  it("is cleared for every lead at once, and nothing else is", () => {
    const place = { channel: "email", organizationId: "o_1", userId: "u_1" };
    const keys = ["l_1", "l_2", "l_3"].map((leadId) => answerDraftKey({ ...place, leadId }));
    keys.forEach((key) => saveAnswerDraft(key, { sentBefore: 0, text: "Sure" }));
    sessionStorage.setItem(KEY, "1");

    clearAnswerDrafts();
    expect(Object.keys(sessionStorage)).toEqual([KEY]);
  });
});
