import { describe, expect, it } from "vitest";
import { companySizeLabel } from "../../src/lib/company-size";

describe("companySizeLabel", () => {
  it.each([
    ["11-50", "11 to 50 employees"],
    ["1,001\u20135,000", "1,001 to 5,000 employees"],
    ["10001+", "10,001+ employees"],
    ["42", "42 employees"],
    ["1", "1 employee"],
    ["Self-employed", "Self-employed"],
  ])("writes %s as %s", (size, label) => {
    expect(companySizeLabel(size)).toBe(label);
  });
});
