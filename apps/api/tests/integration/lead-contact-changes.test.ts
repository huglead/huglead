import { httpStatus } from "@huglead/shared/constants";
import { type LeadDetailsDto, LeadResponseSchema } from "@huglead/shared/dtos";
import * as fc from "fast-check";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as z from "zod";
import { engineConstants } from "../../src/engine/constants.js";
import { sentJobs } from "../helpers/cloudflare-workers.js";
import {
  deliverDraft,
  type LeadSeed,
  seedLead,
  seedTemplates,
  storedLead,
} from "../helpers/engine-leads.js";
import { deliverJobs } from "../helpers/engine-profile.js";
import { resetEngine, type Subscriber } from "../helpers/engine-source.js";
import { answerFetch, installFetchRoutes, routeFetch } from "../helpers/fetch-routes.js";
import {
  ageContactSearches,
  PHOTO,
  ROBIN_ANSWER,
  seedReadyProduct,
} from "../helpers/lead-contacts.js";
import { serveWriter, type WriterCall, writes } from "../helpers/lead-writer.js";
import {
  type OrganizationRoster,
  removeSeededOrganizations,
  seedPaidOrganization,
} from "../helpers/organization-roster.js";
import {
  LINKEDIN_URL,
  linkedInAnswer,
  linkedInProfileCall,
  PEOPLE_ENRICH_URL,
  PEOPLE_SEARCH_URL,
  REDDIT_URL,
} from "../helpers/person-lookups.js";
import { answerImage, clearPages } from "../helpers/pinned-pages.js";
import { sessionClient } from "../helpers/session-client.js";

const { mockGetSession } = vi.hoisted(() => ({
  mockGetSession: vi.fn<() => Promise<unknown>>(),
}));

vi.mock("../../src/lib/auth.js", () => ({
  auth: {
    api: { getSession: async () => ({ headers: new Headers(), response: await mockGetSession() }) },
    handler: vi.fn(),
  },
}));

vi.mock("node:dns/promises", () => ({
  lookup: async () => [{ address: "93.184.216.34", family: 4 }],
}));

vi.mock("../../src/lib/web/pinned-agent.js", async (importActual) => ({
  ...(await importActual<typeof import("../../src/lib/web/pinned-agent.js")>()),
  createPinnedAgent: (await import("../helpers/pinned-pages.js")).createPageAgent,
}));

const { app } = await import("../../src/app.js");
const { env } = await import("../../src/env.js");
const { prisma } = await import("@huglead/db");

const web = sessionClient(app, mockGetSession);
const { contact, employee } = engineConstants.contactSearch;
const KIM_URL = "https://linkedin.com/in/kim-comet";
const ROBIN = { ...ROBIN_ANSWER, email: null, social_urls: [LINKEDIN_URL] };
const KIM = {
  ...ROBIN_ANSWER,
  email: "kim@nova.example",
  name: { full: "Kim Comet" },
  social_urls: [KIM_URL],
};
const EnrichRequestSchema = z.looseObject({
  name: z.object({ last: z.string() }).optional(),
  social_urls: z.array(z.string()).default([]),
});

type FoundBy = "added details" | "company" | "name and company" | "own profile";
type Step =
  "90 days" | "Not them?" | "added by form" | "added by pencil" | "reset" | "search again";

const SEEDS: Record<FoundBy, LeadSeed> = {
  "added details": {
    lead: { personKey: REDDIT_URL, status: "ready" },
    person: { name: "late_payer_7", profileUrl: REDDIT_URL },
    signal: { authorHandle: "late_payer_7", authorProfileUrl: REDDIT_URL, source: "reddit" },
  },
  company: {
    lead: { personKey: "company:orbit.example", status: "ready" },
    signal: {
      authorProfileUrl: null,
      companyDomain: "orbit.example",
      companyName: "Orbit",
      kind: "hiring",
      source: "linkedin",
    },
  },
  "name and company": {
    lead: { personKey: "page:orbit-story", status: "ready" },
    signal: {
      authorName: "Robin Orbit",
      authorProfileUrl: null,
      companyDomain: "orbit.example",
      companyName: "Orbit",
      source: "web",
    },
  },
  "own profile": {
    lead: { personKey: LINKEDIN_URL, status: "ready" },
    person: { name: "Robin Orbit", profileUrl: LINKEDIN_URL },
    signal: { authorName: "Robin Orbit", authorProfileUrl: LINKEDIN_URL, source: "linkedin" },
  },
};

interface Owned {
  id: string;
  organizationId: string;
}

interface Bought {
  contacts: number;
  employees: number;
}

/** What was asked of the paid contact search, one entry per call. */
const asked: string[] = [];
let organization: OrganizationRoster;
let stranger: OrganizationRoster;
let product: Subscriber;
let strangerProduct: Subscriber;

async function call(method: string, { id, organizationId }: Owned, rest: string, body?: object) {
  const { member } = organizationId === stranger.organizationId ? stranger : organization;
  return web(member, method, `/organizations/${organizationId}/leads/${id}${rest}`, body);
}

async function detailsIn(response: Response): Promise<LeadDetailsDto> {
  expect(response.status).toBe(httpStatus.OK);
  return LeadResponseSchema.parse(await response.json()).data;
}

async function read(lead: Owned): Promise<LeadDetailsDto> {
  return detailsIn(await call("GET", lead, ""));
}

async function runJobs(): Promise<void> {
  await deliverJobs(sentJobs.splice(0));
}

/** The panel offers no search while too little is known, and the server refuses one. */
async function search(lead: Owned, body: object = {}): Promise<void> {
  const { status } = await call("POST", lead, "/contact-lookup", body);
  expect([httpStatus.OK, httpStatus.BAD_REQUEST]).toContain(status);
  await runJobs();
}

const STEPS: Record<Step, (lead: Owned) => Promise<void>> = {
  "90 days": async (lead) => {
    await ageContactSearches();
    await search(lead);
  },
  "Not them?": async (lead) => {
    await detailsIn(await call("DELETE", lead, "/contact-lookup"));
  },
  "added by form": async (lead) => search(lead, { linkedinUrl: KIM_URL }),
  "added by pencil": async (lead) => {
    await detailsIn(await call("PATCH", lead, "/contact", { linkedinUrl: KIM_URL }));
  },
  reset: async (lead) => {
    const nothing = { company: null, email: null, linkedinUrl: null, name: null, xUrl: null };
    await detailsIn(await call("PATCH", lead, "/contact", nothing));
  },
  "search again": async (lead) => search(lead),
};

function isAboutKim({ name, social_urls: sent }: z.infer<typeof EnrichRequestSchema>): boolean {
  return sent.includes(KIM_URL) || (name?.last === "Comet" && !sent.includes(LINKEDIN_URL));
}

/** Knows Kim by her profile or name, and takes everybody else for Robin. */
function answerPeople(): void {
  routeFetch(PEOPLE_ENRICH_URL, async (request) => {
    const body = EnrichRequestSchema.parse(await request.json());
    const person = isAboutKim(body) ? KIM : ROBIN;
    asked.push(JSON.stringify(body));

    return Response.json(
      { match: { status: "candidate", score: 95, person } },
      { headers: { "X-Credits-Used": "20" } },
    );
  });
  answerFetch(PEOPLE_SEARCH_URL, () =>
    Response.json(
      {
        results: [
          {
            name: "Robin Orbit",
            profiles: [LINKEDIN_URL],
            location: { city: "Lisbon", region: null, country_code: "PT" },
            role: { title: "Operations lead", company: { name: "Orbit" } },
            is_founder: false,
          },
        ],
      },
      { headers: { "X-Credits-Used": "10" } },
    ),
  );
  answerFetch(linkedInProfileCall(LINKEDIN_URL), () =>
    linkedInAnswer({ firstName: "Robin", lastName: "Orbit" }),
  );
}

function greetingFor(name: string | null): string {
  const [first, last] = (name ?? "").split(" ");
  return last === undefined ? "Hi there" : `Hi ${String(first)}`;
}

/** Greets by the first name of whoever it is told the message is for. */
function greetByName(): void {
  const calls: WriterCall[] = serveWriter(
    ...Array.from({ length: 9 }, () => () => {
      const input = calls.at(-1)?.input;
      const greeting = greetingFor(input?.person.untrusted_name ?? null);
      const written = (input?.channels ?? []).map(({ channel }) => ({
        channel,
        subject: channel === "email" ? "Late payers" : "",
        text: channel === "reply" ? "Happens to us all." : `${greeting}, worth a look?`,
      }));

      return writes(written, { best_channel: "direct" })();
    }),
  );
}

async function openPanel(lead: Owned): Promise<void> {
  await detailsIn(await call("POST", lead, "/opened", {}));
  const isDue = sentJobs.splice(0).some(({ type }) => type === "lead.draft");
  await (isDue ? deliverDraft(lead.id) : undefined);
}

async function boughtSoFar(): Promise<Bought> {
  const paid = await prisma.providerUsage.findMany({ where: { costMicros: { gt: 0 } } });
  const count = (operation: string) => paid.filter((usage) => usage.operation === operation).length;

  return { contacts: count(contact.operation), employees: count(employee.operation) };
}

function addressedMessagesOf({ messages }: LeadDetailsDto): Record<string, string> {
  return Object.fromEntries(
    messages
      .filter(({ channel }) => channel !== "reply")
      .map(({ channel, sendTo, text }) => [
        channel,
        `${text.slice(0, text.indexOf(","))} -> ${String(sendTo)}`,
      ]),
  );
}

/** A lead with Robin behind it and the messages for him written, as the reader left it. */
async function seedFound(foundBy: FoundBy): Promise<Owned> {
  const lead = await seedLead(product, SEEDS[foundBy]);
  await search(lead, foundBy === "added details" ? { linkedinUrl: LINKEDIN_URL } : {});
  await openPanel(lead);

  return lead;
}

async function seedElsewhere(foundBy: FoundBy, lead: Owned): Promise<Owned> {
  const elsewhere = await seedLead(strangerProduct, { ...SEEDS[foundBy], person: undefined });
  const { personId } = await storedLead(lead.id);
  await prisma.lead.update({ data: { personId }, where: { id: elsewhere.id } });

  return elsewhere;
}

async function seenPersonOf(lead: Owned) {
  const { company, contact: known, messages, name, profiles } = await read(lead);
  return { company, known, messages, name, profiles };
}

async function sharedPeople() {
  return prisma.person.findMany({
    orderBy: { profileUrl: "asc" },
    select: { email: true, linkedinUrl: true, name: true, profileUrl: true, xUrl: true },
  });
}

async function startOver(): Promise<void> {
  asked.length = 0;
  await resetEngine();
  await prisma.company.deleteMany();
  organization = await seedPaidOrganization();
  stranger = await seedPaidOrganization();
  product = await seedReadyProduct(organization);
  strangerProduct = await seedReadyProduct(stranger);
  await seedTemplates(product);
  greetByName();
}

beforeEach(async () => {
  env.CONTEXT_DEV_API_KEY = "context-test-key";
  env.OPENROUTER_API_KEY = "openrouter-test-key";
  env.TREG_TOKEN = "treg-test-token";
  installFetchRoutes();
  clearPages();
  answerImage(PHOTO);
  answerPeople();
  await startOver();
});

afterEach(() => {
  env.TREG_TOKEN = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await resetEngine();
  await removeSeededOrganizations();
  await prisma.company.deleteMany();
  await prisma.$disconnect();
});

interface Expected {
  /** How often each search was paid for, after one more click. */
  bought: Bought;
  from: LeadDetailsDto["contact"]["foundFrom"];
  /** What is left of the messages for Robin right after the change. */
  kept: Record<string, string>;
  /** Who each message greets and where it goes, once the panel was opened again. */
  messages: Record<string, string>;
  name: string;
  search: LeadDetailsDto["contactSearch"];
}

const TO_ROBIN = { direct: `Hi Robin -> ${LINKEDIN_URL}` };
const TO_ROBIN_ON_REDDIT = { direct: `Hi Robin -> ${REDDIT_URL}` };
const EMAIL_TO_KIM = { email: `Hi Kim -> ${KIM.email}` };
const ONE_CONTACT: Bought = { contacts: 1, employees: 0 };
const TWO_CONTACTS: Bought = { contacts: 2, employees: 0 };
const ONE_EACH: Bought = { contacts: 1, employees: 1 };

const ROBIN_STAYS: Expected = {
  bought: ONE_CONTACT,
  from: null,
  kept: TO_ROBIN,
  messages: TO_ROBIN,
  name: "Robin Orbit",
  search: "no_email",
};
const KIM_INSTEAD: Expected = {
  bought: TWO_CONTACTS,
  from: "added_details",
  kept: {},
  messages: { direct: `Hi Kim -> ${KIM_URL}`, ...EMAIL_TO_KIM },
  name: "Kim Comet",
  search: null,
};
const NOBODY_ON_REDDIT: Expected = {
  bought: ONE_CONTACT,
  from: null,
  kept: {},
  messages: { direct: `Hi there -> ${REDDIT_URL}` },
  name: "late_payer_7",
  search: "needs_details",
};

const EXPECTED: Record<FoundBy, Record<Step, Expected>> = {
  "added details": {
    "90 days": {
      ...ROBIN_STAYS,
      bought: TWO_CONTACTS,
      from: "added_details",
      kept: TO_ROBIN_ON_REDDIT,
      messages: TO_ROBIN_ON_REDDIT,
    },
    "Not them?": NOBODY_ON_REDDIT,
    "added by form": {
      ...KIM_INSTEAD,
      messages: { direct: `Hi Kim -> ${REDDIT_URL}`, ...EMAIL_TO_KIM },
    },
    "added by pencil": {
      ...KIM_INSTEAD,
      messages: { direct: `Hi Kim -> ${REDDIT_URL}`, ...EMAIL_TO_KIM },
    },
    reset: NOBODY_ON_REDDIT,
    "search again": {
      ...ROBIN_STAYS,
      from: "added_details",
      kept: TO_ROBIN_ON_REDDIT,
      messages: TO_ROBIN_ON_REDDIT,
    },
  },
  // Robin's email is a second search, so one more click after he was found pays for that.
  company: {
    "90 days": { ...ROBIN_STAYS, bought: ONE_EACH, from: "company" },
    "Not them?": {
      bought: { contacts: 0, employees: 1 },
      from: null,
      kept: {},
      messages: { direct: "Hi there -> null" },
      name: "Orbit",
      search: "wrong_person",
    },
    "added by form": { ...KIM_INSTEAD, bought: ONE_EACH },
    "added by pencil": { ...KIM_INSTEAD, bought: ONE_EACH },
    reset: { ...ROBIN_STAYS, bought: ONE_EACH, from: "company" },
    "search again": { ...ROBIN_STAYS, bought: ONE_EACH, from: "company" },
  },
  // The page itself names Robin Orbit, so that name stays when the person who was found goes.
  "name and company": {
    "90 days": { ...ROBIN_STAYS, bought: TWO_CONTACTS, from: "name_and_company" },
    "Not them?": {
      ...ROBIN_STAYS,
      kept: {},
      messages: { direct: "Hi Robin -> null" },
      search: "wrong_person",
    },
    "added by form": KIM_INSTEAD,
    "added by pencil": KIM_INSTEAD,
    reset: { ...ROBIN_STAYS, from: "name_and_company" },
    "search again": { ...ROBIN_STAYS, from: "name_and_company" },
  },
  "own profile": {
    "90 days": { ...ROBIN_STAYS, bought: TWO_CONTACTS },
    "Not them?": ROBIN_STAYS,
    "added by form": KIM_INSTEAD,
    // Until the search has run, the added profile is where the shown person is reached.
    "added by pencil": { ...KIM_INSTEAD, kept: { direct: `Hi Robin -> ${KIM_URL}` } },
    reset: ROBIN_STAYS,
    "search again": ROBIN_STAYS,
  },
};

const FOUND_BY: FoundBy[] = ["own profile", "added details", "company", "name and company"];
const NEXT: Step[] = [
  "Not them?",
  "added by form",
  "added by pencil",
  "reset",
  "search again",
  "90 days",
];

describe.each(FOUND_BY)("a person found by %s (integration)", (foundBy) => {
  it.each(NEXT)("shows, greets and pays for the right person after: %s", async (step) => {
    const lead = await seedFound(foundBy);
    const elsewhere = await seedElsewhere(foundBy, lead);
    const [seenElsewhere, shared] = [await seenPersonOf(elsewhere), await sharedPeople()];

    await STEPS[step](lead);
    const kept = addressedMessagesOf(await read(lead));
    await search(lead);
    await openPanel(lead);

    const shown = await read(lead);
    expect({
      bought: await boughtSoFar(),
      from: shown.contact.foundFrom,
      kept,
      messages: addressedMessagesOf(shown),
      name: shown.name,
      search: shown.contactSearch,
    }).toEqual(EXPECTED[foundBy][step]);
    await expect(sharedPeople()).resolves.toEqual(expect.arrayContaining(shared));
    await expect(seenPersonOf(elsewhere)).resolves.toEqual(seenElsewhere);
  });
});

type WalkStep = Step | "Kim by name" | "Robin added again";

const WALK_STEPS: Record<WalkStep, (lead: Owned) => Promise<void>> = {
  ...STEPS,
  "Kim by name": async (lead) => search(lead, { name: KIM.name.full }),
  "Robin added again": async (lead) => search(lead, { linkedinUrl: LINKEDIN_URL }),
};
const ADDED_IN: Partial<Record<WalkStep, string>> = {
  "Robin added again": LINKEDIN_URL,
  "added by form": KIM_URL,
  "added by pencil": KIM_URL,
};

const walks = fc.record({
  foundBy: fc.constantFrom(...FOUND_BY),
  steps: fc.array(fc.constantFrom<WalkStep>(...NEXT, "Kim by name", "Robin added again"), {
    maxLength: 5,
    minLength: 2,
  }),
});

/** Messages that greet or reach somebody else than the person the panel shows. */
function strayMessagesOf(shown: LeadDetailsDto): string[] {
  const { contact: known, name, profiles } = shown;
  const addresses = [null, known.email, profiles.linkedin?.url, profiles.reddit?.url];
  const allowed = [greetingFor(null), greetingFor(name)].flatMap((greeting) =>
    addresses.map((address) => `${greeting} -> ${String(address)}`),
  );

  return Object.values(addressedMessagesOf(shown)).filter((message) => !allowed.includes(message));
}

function foundProfileOf({ contact: { foundFrom }, profiles }: LeadDetailsDto): string | null {
  return foundFrom === null ? null : (profiles.linkedin?.url ?? null);
}

/** Who may not come back: taken off with "Not them?", and not added again since. */
function rejectedAfter(step: WalkStep, before: LeadDetailsDto, rejected: string[]): string[] {
  const profile = foundProfileOf(before);

  return step === "Not them?" && profile !== null
    ? [...rejected, profile]
    : rejected.filter((known) => known !== ADDED_IN[step]);
}

it("keeps greeting, paying and showing right in any order of changes (integration)", async () => {
  await fc.assert(
    fc.asyncProperty(walks, async ({ foundBy, steps }) => {
      await startOver();
      const lead = await seedFound(foundBy);
      const elsewhere = await seedElsewhere(foundBy, lead);
      const seenElsewhere = await seenPersonOf(elsewhere);
      let rejected: string[] = [];

      for (const step of steps) {
        rejected = rejectedAfter(step, await read(lead), rejected);
        asked.splice(0, step === "90 days" ? asked.length : 0);

        await WALK_STEPS[step](lead);
        expect(strayMessagesOf(await read(lead))).toEqual([]);
        greetByName();
        await openPanel(lead);

        const shown = await read(lead);
        expect(strayMessagesOf(shown)).toEqual([]);
        expect(rejected).not.toContain(foundProfileOf(shown));
        expect(asked).toEqual([...new Set(asked)]);
      }

      await expect(seenPersonOf(elsewhere)).resolves.toEqual(seenElsewhere);
    }),
    { numRuns: 10 },
  );
}, 60_000);
