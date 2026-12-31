import { describe, expect, it } from "vitest";
import { SequenceStatusBodySchema, StartSequenceBodySchema } from "../../src/validators/index.js";

describe("StartSequenceBodySchema", () => {
  it.each(["Europe/Berlin", "UTC"])("takes the time zone %s", (timeZone) => {
    expect(StartSequenceBodySchema.parse({ timeZone, version: 1 })).toEqual({
      timeZone,
      version: 1,
    });
  });

  it.each(["", "Nowhere/Land", "Europe/Berlin; DROP"])("refuses the time zone %j", (timeZone) => {
    expect(StartSequenceBodySchema.safeParse({ timeZone, version: 1 }).success).toBe(false);
  });
});

describe("SequenceStatusBodySchema", () => {
  it("lets nobody turn a sequence back into a draft", () => {
    expect(SequenceStatusBodySchema.safeParse({ status: "draft" }).success).toBe(false);
    expect(SequenceStatusBodySchema.parse({ status: "paused" })).toEqual({ status: "paused" });
  });
});
