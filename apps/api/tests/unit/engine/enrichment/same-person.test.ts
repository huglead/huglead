import { describe, expect, it } from "vitest";
import { proofOf, publishedBy } from "../../../../src/engine/enrichment/same-person.js";

const USERNAME = "robin_orbit";

function proof(
  reddit: { bio?: string; post?: string },
  account: { bio?: string; website?: string },
): string | null {
  const published = publishedBy({
    bios: [reddit.bio ?? ""],
    posts: [reddit.post ?? ""],
    username: USERNAME,
  });
  const { bio = null, website = null } = account;

  return proofOf(published, { bio, website }, USERNAME)?.through ?? null;
}

describe("two pages of one site", () => {
  it.each([
    "letterfilm.example",
    "tooting.example",
    "about.example",
    "bookshelves.example",
    "raisemoney.example",
    "replica.example",
  ])("are not one person at %s", (host) => {
    const reddit = { bio: `Me: https://${host}/ac_films` };

    expect(proof(reddit, { website: `https://${host}/someone_else` })).toBeNull();
    expect(proof({ bio: `${host}/?user=ac` }, { website: `${host}/?user=someone` })).toBeNull();
  });
});

describe("publishedBy", () => {
  it("lists the sites of the bio first and each site once", () => {
    const published = publishedBy({
      bios: ["Founder of Acmely, acmely.example"],
      posts: ["I run comet.example", "My site is acmely.example"],
      username: USERNAME,
    });

    expect(published).toEqual({
      names: [{ name: "acmely", text: "Acmely" }],
      sites: ["acmely.example", "comet.example"],
    });
  });
});

describe("proofOf", () => {
  it.each([
    {
      account: { website: "acmely.example" },
      by: "the website of the account",
      reddit: { bio: "Robin acmely.example - self-describing database" },
      through: "acmely.example",
    },
    {
      account: { bio: "Late payers. www.acmely.example/" },
      by: "a site in the bio of the account",
      reddit: { post: "I built app.acmely.example" },
      through: "app.acmely.example",
    },
    {
      account: { bio: "Building Acmely" },
      by: "the name of the site in the bio of the account",
      reddit: { post: "My site is acmely.example" },
      through: "acmely.example",
    },
    {
      account: { website: "acmely.example" },
      by: "the product whose site the account shows",
      reddit: { post: "I spent months developing Acmely, a niche tool" },
      through: "acmely.example",
    },
    {
      account: { bio: "Founder of Acmely Labs" },
      by: "the product that the account calls its own",
      reddit: { post: "I built a tool called Acmely Labs" },
      through: "Acmely Labs",
    },
    {
      account: { bio: "Films. letterfilm.example/ac_films" },
      by: "the same page of a shared site",
      reddit: { bio: "Films: https://letterfilm.example/ac_films/" },
      through: "letterfilm.example/ac_films",
    },
    {
      account: { website: "https://acmely.example/start" },
      by: "a page of their site",
      reddit: { bio: "Robin acmely.example" },
      through: "acmely.example",
    },
    {
      account: { website: "https://acmely.example" },
      by: "the site of the page that they published",
      reddit: { post: "My app: https://app.acmely.example/start" },
      through: "app.acmely.example/start",
    },
    {
      account: { website: "https://acmely.example/?utm_source=x&utm_medium=bio" },
      by: "their site with the marks of a campaign",
      reddit: { bio: "acmely.example/?utm_source=reddit" },
      through: "acmely.example",
    },
    {
      account: { website: "https://films.example/?user=ac&utm_source=x" },
      by: "the same page with the marks of a campaign",
      reddit: { bio: "films.example/?user=ac" },
      through: "films.example/?user=ac",
    },
    {
      account: { bio: "Building acmely.example" },
      by: "the site of the product that its bio says it builds",
      reddit: { post: "I built Acmely" },
      through: "acmely.example",
    },
  ])("proves an account by $by", ({ account, reddit, through }) => {
    expect(proof(reddit, account)).toBe(through);
  });

  it.each([
    { account: { bio: "Building things", website: "comet.example" }, why: "another site" },
    { account: { bio: "Robin, Lisbon. I love invoices" }, why: "the same topic and place" },
    { account: { bio: "I pay with Acmely" }, why: "a product it only uses" },
    { account: {}, why: "nothing" },
  ])("doesn't prove an account that shows $why", ({ account }) => {
    const reddit = { bio: "Robin, Lisbon", post: "I built Acmely, my site is acmely.example" };
    expect(proof(reddit, account)).toBeNull();
  });

  it.each([
    { account: { website: "flow.example" }, post: "I built a tool called Flow" },
    { account: { bio: "Building Flow" }, post: "My site is flow.example" },
    { account: { website: "abc.example" }, post: "I built Abc" },
    { account: { website: "robin.substack.com" }, post: "My blog is kim.substack.com" },
    { account: { website: "acmely.example" }, post: "I built a tool for Acmely" },
    { account: { website: "kim.acmely.example" }, post: "I built Acmely" },
    { account: { website: "acmely.example/kim" }, post: "I built Acmely" },
    { account: { bio: "Engineer at acmely.example" }, post: "I launched Acmely" },
    { account: { bio: "Software Engineer at Google" }, post: "I launched Google Ads for my shop" },
    { account: { bio: "Building Google" }, post: "I launched Google Ads for my shop" },
    { account: { bio: "Account Executive at HubSpot" }, post: "We run HubSpot" },
    { account: { bio: "Engineer at Salesforce" }, post: "Our software is Salesforce" },
    { account: { bio: "Consultant at Deloitte" }, post: "My company is Deloitte" },
    { account: { bio: "Engineer at Tesla" }, post: "I own Tesla stock" },
    { account: { bio: "CTO at Acmely" }, post: "I built Acmely" },
  ])("doesn't count $account for: $post", ({ account, post }) => {
    expect(proof({ post }, account)).toBeNull();
  });
});
