import { describe, expect, it } from "vitest";
import { rankEmployees } from "../../../../src/engine/enrichment/find-employee.js";

const ICP = "Heads of support operations at small software companies, and the CEO";

function employee(role: string | null, isFounder = false) {
  return {
    details: { company: null, email: null, location: null, name: null, role },
    isFounder,
  };
}

describe("rankEmployees", () => {
  it.each([
    [
      "the title that shares the most words with the ideal customer",
      [
        employee("Founder", true),
        employee("Director of Support"),
        employee("Director, Support Operations"),
      ],
      [2, 1, 0],
    ],
    [
      "words of 4 letters or more, each counted once",
      [employee("CEO and Head of the Company"), employee("Support, support"), employee("Support")],
      [1, 2, 0],
    ],
    ["a founder when titles match equally", [employee(null), employee("Chair", true)], [1, 0]],
    ["the vendor's order otherwise", [employee("Treasurer"), employee("Chair")], [0, 1]],
  ])("goes by %s", (_, employees, order) => {
    expect(rankEmployees(employees, ICP)).toEqual(order.map((index) => employees[index]));
  });

  it("counts the word founder only for a founder", () => {
    const office = employee("Founders Office, Growth");
    const founder = employee("Co-Founder", true);

    expect(rankEmployees([office, founder], "Founders of design studios")).toEqual([
      founder,
      office,
    ]);
  });
});
