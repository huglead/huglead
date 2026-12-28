import { describe, expect, it } from "vitest";
import { isPageOfMinor, mustBeLeftAlone } from "../../../../src/engine/enrichment/left-alone.js";

const NOW = new Date("2026-12-28T12:00:00.000Z");

function isLeftAlone({ bios = [], posts = [] }: { bios?: string[]; posts?: string[] }): boolean {
  return mustBeLeftAlone({ bios, posts, usernames: ["robin_orbit"] }, NOW);
}

describe("mustBeLeftAlone", () => {
  it.each([
    "I\u2019m 15 (based in Lisbon) and I built my first app",
    "Hey, I'm 16 years old and new here",
    "I am only 17, is that a problem?",
    "I'm sixteen and I run a small shop",
    "me 17f, my cofounder 19m",
    "I just turned 16",
    "I turned 17 last week",
    "Turned 15 in June, still learning",
    "I finally hit 17 and my parents let me sell",
    "I'll be 18 next year",
    "I\u2019m going to be 17 soon",
    "When I turn 18 I'll open a bank account",
  ])("leaves out who may be under 18: %s", (text) => {
    expect(isLeftAlone({ posts: ["Late payers, any tips?", text] })).toBe(true);
    expect(isLeftAlone({ bios: [text] })).toBe(true);
  });

  it.each([
    "Throwaway because my team reads this",
    "throw-away account, sorry",
    "This is my burner",
    "Posting from my alt",
    "Writing this on an alt account",
    "this isn't my main",
    "Not on my main for this one",
    "Made this account to ask one thing",
  ])("leaves out who hides behind an account: %s", (text) => {
    expect(isLeftAlone({ posts: [text] })).toBe(true);
    expect(isLeftAlone({ bios: [text] })).toBe(true);
  });

  it.each([
    "Please don't dox me",
    "I changed some identifying details",
    "I don't want to be identified",
    "I'd rather not be contacted about this",
    "I value my privacy",
    "Deliberately vague",
    "I'd rather not have my company attached to this",
    "I don't want people to find me",
    "I don't want anyone to know who I am",
    "Don't want this traced back to me",
  ])("leaves out who doesn't want to be linked: %s", (text) => {
    expect(isLeftAlone({ posts: [text] })).toBe(true);
    expect(isLeftAlone({ bios: [text] })).toBe(true);
  });

  it.each([
    "No DMs please",
    "no unsolicited pitches",
    "No sales calls",
    "Don't DM",
    "Please do not message me",
    "Don't try to sell me anything",
    "I won't reply to DMs",
    "I'm not looking for pitches",
    "Do not contact",
    "Just leave me alone",
    "please don't reach out",
    "Do not reach out to me",
    "Please stop emailing",
    "please no emails",
    "No messages please",
    "Not selling anything, and no emails.",
    "Don't cold email me",
    "Don't cold call",
    "I'm not accepting DMs",
    "Pls don't pitch",
    "Vendors, do not contact.",
  ])("leaves out who doesn't want to be contacted: %s", (text) => {
    expect(isLeftAlone({ posts: [text] })).toBe(true);
    expect(isLeftAlone({ bios: [text] })).toBe(true);
  });

  // In a post these words are often about a product, so there the question decides.
  it.each([
    "As a 14yo I can't open a bank account",
    "16 y/o founder here",
    "A 12 year old can do this. I did.",
    "Age: 17",
    "(16M) Looking for advice",
    "I turn 18 in March",
    "I'm not 18 yet, so no card",
    "Can I sign up when under 18?",
    "I'm a minor, can I register a company?",
    "Is this legal while underage?",
    "Teen founder, two apps so far",
    "Still in high school",
    "High-schooler building games",
    "I was born in 2011",
    "Waiting until I'm 18 to register it",
    "15M founder",
    "17 F, first business",
    "16M in Lisbon, need advice",
    "M15 here",
    "F/16 looking for a mentor",
    "15 male, building games",
    "8th grader here",
    "Ninth grade student with an app",
    "I'm in 10th grade",
    "I'm in grade 9",
    "I'm in year 11 at school",
    "Year 10 student here",
    "Doing my GCSEs while building this",
    "Selling my app as a 15 year old",
    "I started at 14 and I'm still at it",
    "Not posting this with my main account",
    "This is not my usual account",
    "My other account got banned",
    "Staying anonymous for now",
    "I'd like to keep my anonymity",
    "I won't say which product",
    "I'm not going to name the company here",
    "I can't share the link",
    "I'd rather not say",
    "Not naming the app on purpose",
    "Company name withheld",
    "We're in stealth",
    "Keeping the name private until launch",
    "I\u2019m also uncomfortable publicly associating my face with it",
    "I'm not comfortable sharing my name",
    "My boss would find out",
    "I don't want my name attached to this",
    "Please don't try to figure out who I am",
    "No contact outside of this thread",
    "DMs are closed",
    "Pitches get reported, I block DMs",
    "I am not open to messages",
    "I don't want to get any emails",
  ])("leaves out who says in their bio: %s", (bio) => {
    expect(isLeftAlone({ bios: [bio] })).toBe(true);
  });

  it.each([
    "My 15 year old daughter tests it for me",
    "I started at 14 and I'm 36 now",
    "I built it for high school teachers",
    "It finds minor bugs in contracts",
    "A game for teenagers",
    "It collects anonymous feedback from teams",
    "We process 15M events a day",
    "Teachers in grade 10 use it with their class",
    "The app is for 8th graders and their parents",
    "We turned 12 trials into customers",
    "We take the privacy of users seriously and keep names private",
    "The dashboard hides company names, so details are redacted",
    "The client wants to stay anonymous",
    "People don't want to link their bank account",
    "I don't want to share my screen with every lead, any tool for that",
    "I don't want to put my name on the product",
    "My boss knows about it and likes it",
    "Buyers complain that their boss sees everything",
    "I ignore dms from bots",
    "We get no replies to our messages",
    "There's no contact page yet",
    "I don't send cold emails",
    "The inbox is closed on weekends",
    "How do I get past the stealth phase",
    "My other account is the company page",
    "A second account for the team costs extra",
    "I'm not looking for funding",
    "I can't share the numbers yet",
    "We won't mention competitors in the ads",
    "How do I find people who will test it",
    "I am not comfortable sharing revenue on X, is that needed",
    "I am worried about being public with the numbers",
    "Under 18 users need consent, how do you handle it",
    "I'm turning 18 trials into 3 customers a week",
    "Do you verify that users are over 18",
    "I dropped out of high school and never looked back",
    "My first business was at 16 when I sold cards",
  ])("leaves a post about a product or its users to the question: %s", (post) => {
    expect(isLeftAlone({ posts: [post] })).toBe(false);
  });

  it.each([
    "throwaway12345",
    "ThrowRA_invoices",
    "throw_away_99",
    "burner_acc",
    "RobinAlt",
    "alt-robin",
    "robin_alt2",
    "AnonFounder",
    "dox_free",
    "iamaminor",
    "teenbuilder",
    "robin_16yo",
    "robin2011",
  ])("leaves out by the username %s", (username) => {
    expect(mustBeLeftAlone({ bios: [null], posts: [], usernames: ["robin", username] }, NOW)).toBe(
      true,
    );
  });

  it.each([
    "I'm 15 minutes into the setup",
    "I'm 10% done",
    "I'm 12 months in and still at zero",
    "Our 12 year old company needs a new site",
    "I'm 34 and I built Acme",
    "We were born in 2003 as an agency",
    "How do you get customers? I will not promote. I want to share what the name of the game is",
    "They won't share the link with us",
    "I can't tell which ads work",
    "We say no to discounts",
    "People don't open the mail",
    "Founder of Acme (acme.example)",
    "We crossed $15M ARR",
    "15M users can't be wrong",
    "We did 15M in revenue last year",
    "It's a 15m read",
    "I run it on an M15 screw",
    "Clients don't reach out after the first call",
    "I don't cold email",
    "We sent 400 and got no replies",
    "There are no emails in the export",
    "I turned 12 leads into 3 clients",
    "My main problem is churn",
  ])("keeps an ordinary text: %s", (text) => {
    expect(isLeftAlone({ posts: [text] })).toBe(false);
    expect(isLeftAlone({ bios: [text] })).toBe(false);
  });

  it.each([
    "robin_orbit",
    "Robin-Vega",
    "paradox_labs",
    "walter",
    "robin1999",
    "acme2025",
    "r0bin16",
  ])("keeps the ordinary username %s", (username) => {
    expect(mustBeLeftAlone({ bios: [], posts: [], usernames: [username] }, NOW)).toBe(false);
  });

  it("reads a long hostile text quickly", () => {
    const texts = [
      "not ",
      "keep a ",
      "i am only ",
      "uncomfortable a ",
      "(1",
      "born ",
      "please ",
      "dont a ",
      "no a ",
      "i will ",
      "turned ",
      "when i ",
    ].map((part) => part.repeat(40_000 / part.length));
    const startedAt = performance.now();

    expect(isLeftAlone({ bios: texts, posts: texts })).toBe(false);
    expect(performance.now() - startedAt).toBeLessThan(1_000);
  });
});

describe("isPageOfMinor", () => {
  it.each([
    "Hi, I'm Robin, a 15-year-old developer",
    "Robin (15 years old) made this",
    "I'm\n   16 and I built this",
    "Age: 16",
    "I'm not 18 yet, so my mother signs",
    "I'm under 18",
    "I am still a high school student",
    "I'm in 10th grade",
    "I was born in 2011 in Lisbon",
    "I just turned 17",
  ])("knows the page of somebody under 18: %s", (text) => {
    expect(isPageOfMinor(`Late payers? We help. ${text}. Write to us.`, NOW)).toBe(true);
  });

  it.each([
    "This service is not directed to children under 13",
    "We don't collect data from anyone under the age of 18",
    "You must be at least 16 years old to use Acmely",
    "If you are under 18 years of age, ask a parent",
    "Games for 8 year olds",
    "I have been coding since I was 12 years old",
    "I started at 15 and I'm 34 now",
    "I was born in 1990",
    "Acmely was born in 2019",
    "Our 12 year old company",
    "I'm a high school teacher",
    "For teenagers and their parents",
    "I'm 15 minutes away",
  ])("goes on with a page that speaks of others or the past: %s", (text) => {
    expect(isPageOfMinor(`Late payers? We help. ${text}. Write to us.`, NOW)).toBe(false);
  });

  it("reads a long hostile page quickly", () => {
    const parts = ["im ", "im still a ", "for the ", "i was born ", "15 ", "a"];
    const startedAt = performance.now();

    expect(parts.some((part) => isPageOfMinor(part.repeat(400_000 / part.length), NOW))).toBe(
      false,
    );
    expect(performance.now() - startedAt).toBeLessThan(2_000);
  });
});
