import type { Product } from "@huglead/db";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  savedAccounts,
  withFoundAccounts,
  withoutCompanyAccounts,
} from "../../../../src/engine/profile/own-accounts.js";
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
  fc.record({ kind: fc.constant("started over" as const) }),
);

function searched(ownAccounts: OwnAccounts): string[] {
  const names = ownSearches({ id: "product", ownAccounts }).map(({ source, spec }) => {
    const read = "xHandle" in spec ? spec.xHandle : "linkedinUrl" in spec ? spec.linkedinUrl : "";
    return `${source} ${read}`;
  });

  return [...new Set(names)].toSorted();
}

describe("the user's own accounts", () => {
  it("are searched as the user saved them, whatever a build finds, until a new start", () => {
    fc.assert(
      fc.property(fc.array(step, { maxLength: 6 }), (steps) => {
        const byUser = new Map<AccountName, string | null>();
        let stored = NO_ACCOUNTS;

        for (const change of steps) {
          if (change.kind === "found") {
            stored = withFoundAccounts(stored, change.accounts);
          } else if (change.kind === "started over") {
            stored = withoutCompanyAccounts(stored);
            byUser.delete("companyLinkedinUrl");
            byUser.delete("companyXHandle");
          } else {
            stored = savedAccounts(stored, change.accounts);

            for (const [name, value] of Object.entries(change.accounts)) {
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

  it("stay removed when the user removed them while a build looked them up", () => {
    const found = { companyLinkedinUrl: "acme", companyXHandle: "acme" };
    const read = savedAccounts(NO_ACCOUNTS, { companyXHandle: "acme" });
    const removed = savedAccounts(read, { companyXHandle: null });

    expect(withFoundAccounts(removed, found, read)).toEqual({
      ...NO_ACCOUNTS,
      companyLinkedinUrl: "acme",
    });
  });
});
