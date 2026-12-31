import { describe, expect, it } from "vitest";
import { signalBodyOf } from "../../src/lib/signal-body";

const REASON = "Waits weeks for clients to pay";

describe("signalBodyOf", () => {
  it("is the post, and the reason only when there is no post to read", () => {
    expect(signalBodyOf({ text: "Any tips?\n", whyNow: REASON })).toEqual({
      name: "post",
      text: "Any tips?",
    });
    expect(signalBodyOf({ text: " ", whyNow: REASON })).toEqual({ name: "reason", text: REASON });
    expect(signalBodyOf({ text: null, whyNow: null })).toBeNull();
  });
});
