import type { SequenceEventDto } from "@huglead/shared/dtos";
import { describe, expect, it } from "vitest";
import { eventText } from "../../src/lib/sequence-history";

const WHEN = { at: "2026-12-20T09:00:00.000Z", id: "1" };

const done = (type: Extract<SequenceEventDto, { kind: "done" }>["type"]): SequenceEventDto => ({
  ...WHEN,
  kind: "done",
  subject: null,
  text: null,
  type,
});

describe("eventText", () => {
  it.each([
    [{ ...WHEN, kind: "accepted" }, "Accepted the invitation"],
    [{ ...WHEN, kind: "known" }, "Already connected"],
    [{ ...WHEN, kind: "declined" }, "Didn't accept"],
    [{ ...WHEN, kind: "replied", text: "Sure" }, "Replied"],
    [{ ...WHEN, kind: "bounced" }, "The email came back"],
    [{ ...WHEN, kind: "finished" }, "Finished"],
    [{ ...WHEN, kind: "stopped" }, "Stopped"],
    [done("visit"), "Visited the profile"],
    [done("withdraw"), "Withdrew the invitation"],
    [
      { ...WHEN, kind: "skipped", reason: "no_address", type: "email" },
      "Skipped the email, no address",
    ],
    [
      { ...WHEN, kind: "skipped", reason: "came_back", type: "followup" },
      "Skipped the follow-up, the email came back",
    ],
    [{ ...WHEN, kind: "skipped", reason: "no_post", type: "like" }, "Skipped the like, no post"],
  ] satisfies [SequenceEventDto, string][])("says what happened: %j", (event, text) => {
    expect(eventText(event, [])).toBe(text);
  });

  it("says that a like and a comment went to another post", () => {
    const skipped: SequenceEventDto = { ...WHEN, kind: "skipped", reason: "no_post", type: "like" };

    expect(eventText(done("like"), [skipped, done("comment")])).toBe("Liked a post");
    expect(eventText(done("like"), [done("like")])).toBe("Liked another post");
    expect(eventText(done("comment"), [done("comment")])).toBe("Commented on another post");
    expect(eventText(done("email"), [done("email")])).toBe("Sent an email");
  });
});
