import { describe, expect, it } from "vitest";
import {
  isPage,
  isTelling,
  linkedSitesIn,
  ownNamesIn,
  ownSitesIn,
} from "../../../../src/engine/enrichment/own-claims.js";

const sitesIn = (text: string): string[] => ownSitesIn(text, "robin_orbit");
const namesIn = (text: string): string[] => ownNamesIn(text).map(({ text: name }) => name);

describe("ownSitesIn", () => {
  it.each([
    "I recently built [acme.example](https://acme.example) , it's a multiplayer game",
    "I've been working on my own little project, https://acme.example, an email verification tool.",
    "Check out my site: acme.example",
    "Our new app (acme.example) does that",
    "[My new app](https://acme.example) does that",
    "My app is live at https://www.acme.example/.",
    "My company's website is acme.example",
    "We're building acme.example",
    "I spent 6 months developing a small tool called acme.example",
    "So I decided to build a budget app for students called acme.example",
    "I run a small agency, acme.example",
    "I run acme.example",
    "I'm the founder of acme.example",
    "I'm the founder of Acme (acme.example)",
    "As the solo dev behind acme.example I see this daily",
    "Founder @ acme.example",
    "Founder and CEO of acme.example",
    "Launched acme.example today",
    "I started acme.example",
    "acme.example - my side project",
    "acme.example is our product",
    "acme.example is something I made",
    "acme.example is an app I just finally launched",
    "acme.example, which I built last year",
    "acme.example, I built it myself",
    "The tool I built, [Acme](https://acme.example), does it",
  ])("finds the site somebody calls their own: %s", (text) => {
    expect(sitesIn(text)).toEqual(["acme.example"]);
  });

  it.each([
    ["a tool they use", "I currently use toggl.example but I'm not very happy"],
    ["a tool next to their shop", "I run a shop and use toggl.example"],
    ["a tool it was built with", "I built my store with toggl.example"],
    ["a tool it was built on", "I built my store on toggl.example"],
    ["a competitor", "I built a competitor to toggl.example"],
    ["an alternative", "We made an alternative tool, toggl.example is too expensive"],
    ["an integration", "I built a toggl.example integration"],
    ["a client's site", "I built my client's site toggl.example"],
    ["a friend's app", "I built my friend's app toggl.example"],
    ["a site made for somebody", "I made a site for toggl.example"],
    ["a favorite tool", "my favorite tool toggl.example"],
    ["a rented tool", "our crm tool toggl.example"],
    ["a rented platform", "our newsletter platform is toggl.example"],
    ["a tool their site needs", "My site needs a tool, toggl.example"],
    ["a new clause", "I built a tracker, toggl.example was too slow"],
    ["the page of a page", "I built toggl.example's landing page"],
    ["an article", "Great article about founders: toggl.example/blog/founders"],
    ["a link in another sentence", "I built Acme, a budget app. toggl.example if you want to look"],
    ["a link on another line", "I built a tool\ntoggl.example"],
    ["a wish", "Should I build toggl.example again?"],
    ["a plan", "I want to build toggl.example"],
    ["another founder", "The founder of toggl.example said so"],
    ["somebody known to the founder", "She is the founder of toggl.example"],
    ["a founder without a site", "I'm a founder, toggl.example is great"],
    ["a link after a list", "I built a list, toggl.example is on it"],
    ["thanks", "Thanks to toggl.example, I launched last week"],
    ["a tool of choice", "toggl.example is my tool of choice"],
    ["a tool they put their app on", "toggl.example, which I built my app on"],
    ["a tool that runs often", "toggl.example, which I run every day"],
    ["a mention", "toggl.example which people like"],
    ["work on nothing", "I'm working toggl.example"],
    ["an app store", "My app: https://apps.apple.com/app/acme"],
    ["a shop on a platform", "My shop: https://etsy.com/shop/acme"],
    ["a payment page", "My product: https://buy.stripe.com/abc"],
    ["a bare shared address", "My blog: https://substack.com/@acme"],
    ["a referral link", "My app: https://toggl.example/?ref=robin"],
    ["their page on somebody's site", "My blog: https://toggl.example/@robin_orbit"],
    ["their address", "Write to my business: robin@toggl.example"],
    ["a site named after its owner", "I built a site for my dentist called toggl.example"],
    ["paid work", "I was hired as a contractor and built toggl.example"],
    ["an employer", "I'm a developer at toggl.example"],
    ["a quoted line", "> I built toggl.example"],
    ["an escaped quote", "&gt; I built toggl.example"],
    ["a twice escaped quote", "&amp;gt; I built toggl.example"],
    ["a quote in a quote", "Hi\n >> My site is toggl.example"],
    ["a quote that goes on", "> Hi all\nI built toggl.example"],
    ["a quote in a list", "* > I run toggl.example"],
    ["what somebody said", 'He wrote "I built toggl.example" and left'],
    ["what somebody said in two sentences", "\u201CHi. I built toggl.example\u201D is spam"],
    ["what a quoted name said", '"toggl.example" "is my app"'],
  ])("never takes %s for theirs", (_case, text) => {
    expect(sitesIn(text)).toEqual([]);
  });

  // Whose it is can't be told from single words, so the question decides.
  it.each([
    ["a client in an earlier one", "This one is for my first client. I built toggl.example"],
    ["a site made for a client", "I built toggl.example for a client"],
    ["a site made for a company", "I built toggl.example for Nova Foods"],
    ["a site made for a friend", "I made toggl.example for a friend"],
    ["a tool for a job", "We run toggl.example for time tracking"],
    ["freelance work", "As a freelancer I built toggl.example"],
    ["work at a job", "I built toggl.example at my last job"],
    ["a paid job", "I built toggl.example. Client paid $500"],
    ["something they sold", "I built toggl.example and sold it"],
  ])("leaves %s to the question", (_case, text) => {
    expect(sitesIn(text)).toEqual(["toggl.example"]);
  });

  it.each([
    "I built acme.example for freelancers",
    "I built acme.example for fun",
    "I built acme.example for a while",
    "I've been building acme.example for the last 6 months",
    "I built acme.example and I'm looking for clients",
    "I built acme.example and need clients",
    "I built acme.example, it's for teams who send invoices",
    "I built a budget app for students called acme.example",
    "> What do you do?\n\nI built acme.example",
    'I built "Acme", acme.example',
  ])("still finds the site when the text goes on: %s", (text) => {
    expect(sitesIn(text)).toEqual(["acme.example"]);
  });

  it.each([
    ["My app is live at https://www.acme.example/start.", "acme.example/start"],
    ["My blog: letterfilm.example/ac_films/", "letterfilm.example/ac_films"],
    ["My shop: https://acme.example/?shop=12", "acme.example/?shop=12"],
    ["My game: https://acme.example/#/play", "acme.example/#/play"],
  ])("keeps the page that somebody links: %s", (text, page) => {
    expect(sitesIn(text)).toEqual([page]);
    expect(isPage(page)).toBe(true);
  });

  it("leaves out a page address that is too long to show", () => {
    expect(sitesIn(`My app: https://acme.example/${"a".repeat(80)}`)).toEqual([]);
  });

  it("finds only the own site among others", () => {
    expect(sitesIn("Before I built acme.example I used toggl.example")).toEqual(["acme.example"]);
    expect(sitesIn("I built Acme Labs, acmelabs.example")).toEqual(["acmelabs.example"]);
    expect(sitesIn("My newsletter: https://acme.substack.com")).toEqual(["acme.substack.com"]);
  });

  it("reads a long hostile text quickly", () => {
    const parts = [
      "Founder ",
      "founder and ",
      "Founder of ",
      "my app ",
      "my own ",
      "i built a ",
      "I ",
      "just ",
      "Acme ",
      "Acme is ",
      "a.example ",
      "a.example, ",
      "a.example for ",
      "for a ",
      "[a](b",
      "a's ",
      '"',
      "> ",
      ">\n",
      "a",
      "a.",
      "- ",
    ];

    // A Worker stalls for every other job while one text is read, so the time may only grow with its length.
    for (const part of parts) {
      const text = part.repeat(40_000 / part.length);
      const startedAt = performance.now();
      sitesIn(text);
      namesIn(text);
      expect([part, performance.now() - startedAt < 1_000]).toEqual([part, true]);
    }
  });
});

describe("linkedSitesIn", () => {
  it("lists every site a bio links, except platforms, mailboxes and their own page elsewhere", () => {
    const bio =
      "Building acme.example | comet.example/start | toggl.example/robin_orbit | github.com/robin | " +
      "etsy.com | robin at gmail.com";

    expect(linkedSitesIn(bio, "robin_orbit")).toEqual(["acme.example", "comet.example/start"]);
  });
});

describe("ownNamesIn", () => {
  it.each([
    ["I spent ages building Acmely, a budget app", ["Acmely"]],
    ["I've built a product called ACMELY", ["ACMELY"]],
    ["so I decided to build a compliance automation platform called Acmely.", ["Acmely"]],
    ["I decided to build ACMELY, a reservation auditing tool", ["ACMELY"]],
    ["Founder of Acmely (acmely.example)", ["Acmely"]],
    ["I built Acmely Labs", ["Acmely Labs"]],
    ["My app is called Acmely", ["Acmely"]],
    ["Acmely, which I built last year", ["Acmely"]],
    ["I launched Acmely for freelancers", ["Acmely"]],
    ["Building in public. Launched myAcme today", ["myAcme"]],
  ])("finds the product somebody calls their own: %s", (text, names) => {
    expect(namesIn(text)).toEqual(names);
  });

  // The words of a customer are the same as those of an owner, so the question decides.
  it.each([
    ["We run HubSpot", ["HubSpot"]],
    ["HubSpot, which I run", ["HubSpot"]],
    ["Our software is Salesforce", ["Salesforce"]],
    ["My company is Deloitte", ["Deloitte"]],
    ["I built Acmely for a client", ["Acmely"]],
  ])("leaves to the question whose it is: %s", (text, names) => {
    expect(namesIn(text)).toEqual(names);
  });

  it.each([
    "We're building tools for small service businesses",
    "I'm planning to start a cleaning business",
    "I built a tool for Acmely",
    "I built an Acmely clone",
    "I built Acmely templates",
    "I Built A Tool For Freelancers",
    "I use Acmely daily",
    "I built a tool called Flow",
    "I built Abc",
    "I run Ads",
    `I built ${"A".repeat(61)}`,
    "I built One Two Three Four Five",
    "We launched Shopify stores",
    "I'm a developer at Shopify",
    "&gt; I built Acmely",
  ])("finds none in: %s", (text) => {
    expect(namesIn(text)).toEqual([]);
  });
});

describe("isTelling", () => {
  it.each([
    ["acmely", true],
    ["abc", false],
    ["a1b2c3", false],
    ["flow", false],
    ["linear", false],
  ])("says for %s: %s", (name, isEnough) => {
    expect(isTelling(name)).toBe(isEnough);
  });
});
