import { describe, expect, it } from "vitest";
import {
  generalInboxIn,
  isTheirSite,
  linkedInIn,
  peopleOn,
  personalEmailIn,
  siteEmailIn,
  type SiteOwner,
} from "../../../../src/engine/enrichment/own-site.js";
import type { ReadSite } from "../../../../src/engine/enrichment/site-reader.js";

const X = "https://x.com/robin_orbit";
const NOBODY_NAMED = { first: null, last: null };
const ROBIN: SiteOwner = {
  bio: null,
  companies: [],
  handle: "robin_orbit",
  name: { first: "Robin", last: "Vega" },
  profileUrl: X,
};

function site(data: Partial<ReadSite> = {}): ReadSite {
  return { emails: [], links: [], shown: new Set(), texts: [], title: null, ...data };
}

describe("isTheirSite", () => {
  it.each([
    { because: "it links their X account", read: { links: ["https://twitter.com/Robin_Orbit"] } },
    { because: "it shows their full name", read: { shown: new Set(["Robin Vega"]) } },
    { because: "it is named after their company", owner: { companies: ["Nova Labs", "Acme"] } },
    {
      because: "its title names their company",
      owner: { companies: ["Orbit"] },
      read: { title: "Orbit | Invoices that get paid" },
    },
    { because: "they say they build it", owner: { bio: "Dad of two. Building Acme.example" } },
    { because: "they founded it", owner: { bio: "Founder of Acme, ex Nova" } },
    {
      because: "they run a product of two words",
      domain: "get-paid.example",
      owner: { bio: "Making Get Paid" },
    },
  ])("knows a site as theirs when $because", ({ domain = "acme.example", owner, read }) => {
    expect(isTheirSite(domain, site(read), { ...ROBIN, ...owner })).toBe(true);
  });

  it.each([
    { read: {}, says: "nothing about them" },
    { read: { links: ["https://x.com/nova"] }, says: "another account" },
    {
      owner: { bio: "Acme.example gave me 20% off, tell them I sent you" },
      says: "something they only recommend",
    },
    { owner: { bio: "Building Nova. I pay with Acme" }, says: "a product they only use" },
    {
      owner: { companies: ["Nova"] },
      says: "another company in its title",
      read: { title: "Acme" },
    },
    { owner: { name: NOBODY_NAMED }, read: { title: "Robin Vega" }, says: "a name we don't know" },
  ])("takes a site for somebody else's when it says $says", ({ owner, read }) => {
    expect(isTheirSite("acme.example", site(read), { ...ROBIN, ...owner })).toBe(false);
  });
});

describe("a site whose name stands in the bio", () => {
  it.each([
    ["base.example", "Building on Base base.example"],
    ["solana.example", "Building on Solana. solana.example"],
    ["shopify.example", "Building on Shopify, shopify.example"],
    ["shopify.example", "Building Shopify apps shopify.example"],
    ["base.example", "Building with Base base.example"],
    ["acme.example", "Building trust, one invoice at a time. I pay with acme.example"],
    ["acme.example", "Previously founder of Acme acme.example"],
  ])("does not make %s theirs: %s", (domain, bio) => {
    expect(isTheirSite(domain, site(), { ...ROBIN, bio })).toBe(false);
  });

  it.each([
    "Working on Acme acme.example",
    "Building Acme in public. acme.example",
    "building acme.example",
    "Co-founder & CEO of Acme | acme.example",
    "Founder, Acme. Dad of two",
    "CTO @Acme",
    "Head of Growth @ Acme",
  ])("makes acme.example theirs: %s", (bio) => {
    expect(isTheirSite("acme.example", site(), { ...ROBIN, bio })).toBe(true);
  });

  it("does not make a page on a platform theirs because they work for the platform", () => {
    const owner = { ...ROBIN, companies: ["Substack"] };

    expect(isTheirSite("kim.substack.com", site(), owner)).toBe(false);
    expect(isTheirSite("substack.com", site(), owner)).toBe(true);
  });
});

describe("personalEmailIn", () => {
  it.each([
    "robin@acme.example",
    "vega@acme.example",
    "robin.vega@acme.example",
    "robin.vega+site@gmail.com",
    "vegarobin@gmail.com",
    "robinvega92@gmail.com",
    "robin.q.vega@acme.example",
    "rvega@acme.example",
    "r.vega@acme.example",
    "robin.v@acme.example",
    "vega.r@acme.example",
    "robinorbit@gmail.com",
  ])("knows %s as theirs", (email) => {
    const emails = ["hello@acme.example", "kim@acme.example", email];
    expect(personalEmailIn(site({ emails }), ROBIN)).toBe(email);
  });

  it.each([
    "hello@acme.example",
    "support+robin@acme.example",
    "kim@acme.example",
    "kim.vega@acme.example",
    "robin.comet@acme.example",
    "robina@acme.example",
    "robinv@acme.example",
    "robin2@acme.example",
    "robinvegas@acme.example",
    "r@acme.example",
    "42@acme.example",
    "robin-support@acme.example",
  ])("does not take %s for theirs", (email) => {
    expect(personalEmailIn(site({ emails: [email] }), ROBIN)).toBeNull();
  });

  it.each([
    { email: "robin@acme.example", name: { first: "Robin", last: null }, theirs: true },
    { email: "robin.vega@acme.example", name: { first: "Robin", last: null }, theirs: false },
    { email: "kim@acme.example", name: { first: "Robin", last: null }, theirs: false },
    { email: "robin_orbit@acme.example", name: NOBODY_NAMED, theirs: true },
    { email: "robin@acme.example", name: NOBODY_NAMED, theirs: false },
  ])("knows $email by what is known of $name.first: $theirs", ({ email, name, theirs }) => {
    expect(personalEmailIn(site({ emails: [email] }), { ...ROBIN, name })).toBe(
      theirs ? email : null,
    );
  });

  it.each([
    { handle: "chris_88", name: { first: "Chris", last: "Park" }, others: ["christina"] },
    { handle: "mark_92", name: { first: "Mark", last: "Hill" }, others: ["marketing"] },
    { handle: "bill2020", name: { first: "Bill", last: "Hill" }, others: ["billing"] },
    { handle: "jane_1990", name: { first: "Jane", last: "Tran" }, others: ["janet", "janedoerr"] },
  ])(
    "takes $name.first's own address, and not $others that starts the same",
    ({ handle, name, others }) => {
      const owner = { ...ROBIN, handle, name };
      const longer = others.map((mailbox) => `${mailbox}@acme.example`);
      const own = `${name.first.toLowerCase()}@acme.example`;

      expect(personalEmailIn(site({ emails: longer }), owner)).toBeNull();
      expect(personalEmailIn(site({ emails: [...longer, own] }), owner)).toBe(own);
      expect(
        personalEmailIn(site({ emails: longer }), { ...owner, name: NOBODY_NAMED }),
      ).toBeNull();
    },
  );

  it("prefers the address with the full name to one with only the first", () => {
    const emails = ["robin@acme.example", "robin.vega@acme.example"];
    expect(personalEmailIn(site({ emails }), ROBIN)).toBe("robin.vega@acme.example");
  });

  it("does not take an address for theirs because of a short handle", () => {
    const owner = { ...ROBIN, handle: "bob", name: NOBODY_NAMED };

    expect(personalEmailIn(site({ emails: ["bobbins@acme.example"] }), owner)).toBeNull();
    expect(personalEmailIn(site({ emails: ["bob@acme.example"] }), owner)).toBe("bob@acme.example");
  });
});

describe("generalInboxIn", () => {
  it("takes the friendliest inbox of the site, and never a person's address", () => {
    const emails = ["robin@acme.example", "sales@acme.example", "info@acme.example"];

    expect(generalInboxIn(site({ emails }))).toBe("info@acme.example");
    expect(generalInboxIn(site({ emails: [...emails, "Hello@acme.example"] }))).toBe(
      "Hello@acme.example",
    );
    expect(generalInboxIn(site({ emails: ["contact.us@acme.example"] }))).toBe(
      "contact.us@acme.example",
    );
    expect(generalInboxIn(site({ emails: ["robin@acme.example", "42@acme.example"] }))).toBeNull();
  });
});

describe("linkedInIn", () => {
  const VEGA = "https://linkedin.com/in/robin-vega-1a2b3c";
  const OTHER = "https://linkedin.com/in/vegarobin";

  function found(links: string[], owner: Partial<SiteOwner> = {}, excluded: string[] = []) {
    return linkedInIn(site({ links }), { ...ROBIN, ...owner }, (url) => excluded.includes(url));
  }

  it.each([
    VEGA,
    OTHER,
    "https://linkedin.com/in/rvega",
    "https://linkedin.com/in/robin-q-vega",
    "https://linkedin.com/in/robin_orbit",
  ])("knows %s by their name", (url) => {
    expect(found(["https://www.linkedin.com/company/acme", url])).toBe(url);
  });

  it("reads a name with letters that an address has to encode", () => {
    const name = { first: "Zoé", last: "Vega" };
    const url = "https://linkedin.com/in/zo%C3%A9-vega";
    expect(found([url], { name })).not.toBeNull();
  });

  it.each([
    "https://linkedin.com/in/kim-comet",
    "https://linkedin.com/in/kim-vega",
    "https://linkedin.com/in/ACoAAExampleRobin",
    "https://linkedin.com/in/12345",
    "https://linkedin.com/company/robin-vega",
  ])("does not take %s for theirs", (url) => {
    expect(found([url])).toBeNull();
  });

  it("needs the handle or the bare first name while no last name is known", () => {
    const alex = { handle: "alex_builds", name: { first: "Alex", last: null } };
    const cfo = ["https://linkedin.com/in/alex-smith-cfo"];
    const emails = ["alex.smith@acme.example"];

    expect(found(cfo, alex)).toBeNull();
    expect(personalEmailIn(site({ emails }), { ...ROBIN, ...alex })).toBeNull();
    expect(found(["https://linkedin.com/in/alexbuilds"], alex)).not.toBeNull();
    expect(found(["https://linkedin.com/in/alex"], alex)).not.toBeNull();
  });

  it("chooses nobody when two profiles fit, unless the reader took one of them off", () => {
    expect(found([VEGA, `${VEGA}/`, "https://uk.linkedin.com/in/robin-vega-1a2b3c"])).toBe(VEGA);
    expect(found([VEGA, OTHER])).toBeNull();
    expect(found([VEGA, OTHER], {}, [OTHER])).toBe(VEGA);
  });
});

describe("siteEmailIn", () => {
  it.each([
    { emails: ["kim@acme.example", "hello@acme.example"], is: "hello@acme.example" },
    { emails: ["kim@acme.example"], is: "kim@acme.example" },
    { emails: ["kim@acme.example", "jo@acme.example"], is: null },
    { emails: [], is: null },
  ])("is $is of $emails", ({ emails, is }) => {
    expect(siteEmailIn(site({ emails }), null)).toBe(is);
  });

  it("is never the person's own email", () => {
    const emails = ["robin@acme.example"];
    expect(siteEmailIn(site({ emails }), "robin@acme.example")).toBeNull();
  });
});

describe("peopleOn", () => {
  it("lists each LinkedIn, X and Reddit profile once, also one known only by its id, and no company", () => {
    const links = [
      "https://www.linkedin.com/in/Robin-Vega/",
      "https://de.linkedin.com/in/robin-vega",
      "https://linkedin.com/in/ACoAAExampleKim",
      "https://linkedin.com/company/acme",
      "mailto:hello@acme.example",
      "https://twitter.com/Robin_Orbit/status/1",
      "https://twitter.com/intent/follow?screen_name=robin_orbit",
      "https://x.com/@Robin_Orbit",
      X,
      "https://old.reddit.com/u/Kim_Comet",
      "https://reddit.com/r/invoices",
    ];

    expect(peopleOn(site({ links }))).toEqual([
      "https://linkedin.com/in/robin-vega",
      "https://linkedin.com/in/ACoAAExampleKim",
      X,
      "https://reddit.com/user/kim_comet",
    ]);
  });
});
