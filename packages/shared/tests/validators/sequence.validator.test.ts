import { describe, expect, it } from "vitest";
import {
  SequencePeopleQuerySchema,
  SequenceStatusBodySchema,
  StartSequenceBodySchema,
} from "../../src/validators/index.js";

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

describe("SequencePeopleQuerySchema", () => {
  const id = "9688e1cf-c30f-48ba-a53a-37af100d6c41";

  it.each([{ step: id }, { end: "root" }, { end: id }, { all: "true" }])(
    "asks for the people of one place, from the first page: %o",
    (place) => {
      expect(SequencePeopleQuerySchema.parse(place)).toEqual({ ...place, page: 1 });
    },
  );

  it("takes a later page of one group", () => {
    expect(SequencePeopleQuerySchema.parse({ group: "next", page: "2", step: id })).toEqual({
      group: "next",
      page: 2,
      step: id,
    });
  });

  it.each([
    {},
    { all: "true", step: id },
    { end: "root", step: id },
    { end: "side" },
    { step: "root" },
    { page: "0", step: id },
    { group: "nobody", step: id },
  ])("refuses %o", (query) => {
    expect(SequencePeopleQuerySchema.safeParse(query).success).toBe(false);
  });
});
