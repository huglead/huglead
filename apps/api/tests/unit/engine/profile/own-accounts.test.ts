import type { Product } from "@huglead/db";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { savedAccounts, withFoundAccounts } from "../../../../src/engine/profile/own-accounts.js";
import { ownSearches } from "../../../../src/engine/profile/own-searches.js";

type OwnAccounts = Product["ownAccounts"];
type AccountName = Exclude<keyof OwnAccounts, "confirmed">;

const NO_ACCOUNTS: OwnAccounts = {
  companyLinkedinUrl: null,
  companyXHandle: null,
  personalLinkedinUrl: null,
  personalXHandle: null,
  confirmed: [],
};

const account = fc.option(fc.constantFrom("ada", "bea", "cleo", "dora"));
const step = fc.oneof(
  fc.record({
    accounts: fc.record({ companyLinkedinUrl: account, companyXHandle: account }),
    kind: fc.constant("found" as const),
  }),
  fc.record({
    accounts: fc.record(
      {
        companyLinkedinUrl: account,
        companyXHandle: account,
        personalLinkedinUrl: account,
        personalXHandle: account,
      },
      { requiredKeys: [] },
    ),
    kind: fc.constant("saved" as const),
  }),
);

function searched(ownAccounts: OwnAccounts): string[] {
  const names = ownSearches({ id: "product", ownAccounts }).map(({ source, spec }) => {
    const read = "xHandle" in spec ? spec.xHandle : "linkedinUrl" in spec ? spec.linkedinUrl : "";
    return `${source} ${read}`;
  });

  return [...new Set(names)].toSorted();
}

describe("the user's own accounts", () => {
  it("are searched only while the last thing that set them was the user's save", () => {
    fc.assert(
      fc.property(fc.array(step, { maxLength: 6 }), (steps) => {
        const byUser = new Map<AccountName, string | null>();
        let stored = NO_ACCOUNTS;

        for (const { accounts, kind } of steps) {
          if (kind === "found") {
            stored = withFoundAccounts(stored, accounts);
            byUser.delete("companyLinkedinUrl");
            byUser.delete("companyXHandle");
          } else {
            stored = savedAccounts(stored, accounts);

            for (const [name, value] of Object.entries(accounts)) {
              byUser.set(name as AccountName, value);
            }
          }
        }

        const allowed = [...byUser].flatMap(([name, value]) =>
          value === null ? [] : [`${name.endsWith("XHandle") ? "x" : "linkedin"} ${value}`],
        );
        expect(searched(stored)).toEqual([...new Set(allowed)].toSorted());
      }),
    );
  });
});
