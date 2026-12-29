import type { Person } from "@huglead/db";
import { errors, httpStatus } from "@huglead/shared/constants";
import { ErrorResponseSchema, type LeadDetailsDto, LeadResponseSchema } from "@huglead/shared/dtos";
import * as fc from "fast-check";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { engineConstants } from "../../src/engine/constants.js";
import { jobDelays, sentJobs } from "../helpers/cloudflare-workers.js";
import { type LeadSeed, seedLead, storedLead } from "../helpers/engine-leads.js";
import { deliverJobs } from "../helpers/engine-profile.js";
import { resetEngine, type Subscriber } from "../helpers/engine-source.js";
import { answerFetch, installFetchRoutes, routeFetch, urlOf } from "../helpers/fetch-routes.js";
import {
  answerEmail,
  answerNoEmail,
  answerProfiles,
  answerXAccount,
  emailAnswer,
  profilesAnswer,
  ROBIN_ON_LINKEDIN,
  seedReadyProduct,
  xAccountAnswer,
} from "../helpers/lead-contacts.js";
import {
  type OrganizationRoster,
  removeSeededOrganizations,
  seedPaidOrganization,
} from "../helpers/organization-roster.js";
import { newPerson } from "../helpers/people.js";
import { EMAIL_FINDER_URL, LINKEDIN_URL, X_ACCOUNT_URL, X_URL } from "../helpers/person-lookups.js";
import { answerHtml, answerImage, answerPage, clearPages } from "../helpers/pinned-pages.js";
import { sessionClient } from "../helpers/session-client.js";
import { SEARCH_URL, webResult } from "../helpers/web-answers.js";

const { mockGetSession, mockReportError, mockReportMessage } = vi.hoisted(() => ({
  mockGetSession: vi.fn<() => Promise<unknown>>(),
  mockReportError: vi.fn(),
  mockReportMessage: vi.fn(),
}));

vi.mock("../../src/lib/auth.js", () => ({
  auth: {
    api: { getSession: async () => ({ headers: new Headers(), response: await mockGetSession() }) },
    handler: vi.fn(),
  },
}));

vi.mock("../../src/lib/error-reporting.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/error-reporting.js")>()),
  reportError: mockReportError,
  reportMessage: mockReportMessage,
}));

vi.mock("node:dns/promises", () => ({
  lookup: async (hostname: string) => [
    { address: hostname === "private.example" ? "10.0.0.1" : "93.184.216.34", family: 4 },
  ],
}));

vi.mock("../../src/lib/web/pinned-agent.js", async (importActual) => ({
  ...(await importActual<typeof import("../../src/lib/web/pinned-agent.js")>()),
  createPinnedAgent: (await import("../helpers/pinned-pages.js")).createPageAgent,
}));

const { app } = await import("../../src/app.js");
const { env } = await import("../../src/env.js");
const { prisma, repositories } = await import("@huglead/db");
const { contactTargetOf } = await import("../../src/engine/enrichment/contact-clues.js");
const { profileHash, removePerson } = await import("../../src/engine/person.js");

const web = sessionClient(app, mockGetSession);
const { contact, requestLifetimeMs, startsPerDay } = engineConstants.contactSearch;
const EMAIL = "robin@orbit.example";
const INBOX = "hello@orbit.example";
const SITE = "https://orbit.example/";
const KIM_URL = "https://linkedin.com/in/kim-comet";
const KIM_ON_X = "https://x.com/kim_comet";
const FORUM_URL = "https://forum.example/members/late_payer_7";
const PHOTO = "https://pbs.twimg.com/profile_images/1/robin_200x200.jpg";
const LINKS_THEIR_ACCOUNT = `<a href="${X_URL}">Me on X</a>`;
const LINKS_THEIR_PROFILE = `<a href="https://www.linkedin.com/in/robin-orbit/">LinkedIn</a>`;

const WITH_SITE: LeadSeed = {
  lead: { personKey: X_URL, status: "ready" },
  person: { headline: "Late payers, mostly. orbit.example", name: "robin", profileUrl: X_URL },
  signal: { authorHandle: "robin_orbit", authorProfileUrl: X_URL, source: "x" },
};
const FROM_X: LeadSeed = { ...WITH_SITE, person: { name: "robin", profileUrl: X_URL } };
const AT_ORBIT: LeadSeed = {
  lead: { personKey: X_URL, status: "ready" },
  person: { company: "Orbit", name: "Robin Orbit", profileUrl: X_URL },
  signal: { ...WITH_SITE.signal, authorName: "Robin Orbit" },
};
const AT_ORBIT_WITH_SITE: LeadSeed = {
  ...AT_ORBIT,
  person: { ...AT_ORBIT.person, headline: "Late payers, mostly. orbit.example" },
};
const NOVA_IN_BIO = {
  ...FROM_X,
  person: {
    headline: "CEO of @nova_labs. Late payers, mostly.",
    name: "Robin Vega",
    profileUrl: X_URL,
  },
};
const FROM_FORUM: LeadSeed = {
  lead: { personKey: FORUM_URL, status: "ready" },
  person: { name: "late_payer_7", profileUrl: FORUM_URL },
  signal: { authorHandle: "late_payer_7", authorProfileUrl: FORUM_URL, source: "web" },
};
const NAME_AND_COMPANY = { company: "Orbit", name: "Robin Orbit" };
const NOBODY = { contact: { email: null, foundFrom: null }, contactSearch: "not_found" };
const NAMED_ROBIN = {
  contact: { email: EMAIL, foundFrom: "name_and_company" },
  contactSearch: null,
  profiles: { linkedin: { url: LINKEDIN_URL }, x: { url: X_URL } },
};

interface Owned {
  id: string;
  organizationId: string;
}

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

async function click(lead: Owned, body: object = {}): Promise<LeadDetailsDto> {
  return detailsIn(await call("POST", lead, "/contact-lookup", body));
}

async function edit(lead: Owned, body: object): Promise<LeadDetailsDto> {
  return detailsIn(await call("PATCH", lead, "/contact", body));
}

async function takeOff(lead: Owned): Promise<LeadDetailsDto> {
  return detailsIn(await call("DELETE", lead, "/contact-lookup"));
}

async function runJobs(): Promise<unknown[]> {
  return deliverJobs(sentJobs.splice(0));
}

async function search(lead: Owned, body?: object): Promise<LeadDetailsDto> {
  await click(lead, body);
  await runJobs();

  return read(lead);
}

function requestedUrls(): string[] {
  return vi.mocked(fetch).mock.calls.map(([input]) => urlOf(input));
}

async function paid(): Promise<number[]> {
  const rows = await prisma.providerUsage.findMany({ where: { operation: contact.operation } });
  return rows.map(({ costMicros }) => costMicros).toSorted((a, b) => a - b);
}

async function personAt(profileUrl: string): Promise<Person | null> {
  return prisma.person.findUnique({ where: { profileUrl } });
}

async function seedElsewhere(lead: Owned & { personId: string | null }, seed: LeadSeed) {
  const elsewhere = await seedLead(strangerProduct, { ...seed, person: undefined });
  await prisma.lead.update({ data: { personId: lead.personId }, where: { id: elsewhere.id } });

  return elsewhere;
}

async function startOver(): Promise<void> {
  clearPages();
  answerXAccount();
  await resetEngine();
  await prisma.company.deleteMany();
  organization = await seedPaidOrganization();
  stranger = await seedPaidOrganization();
  product = await seedReadyProduct(organization);
  strangerProduct = await seedReadyProduct(stranger);
}

beforeEach(async () => {
  env.CONTEXT_DEV_API_KEY = "context-test-key";
  env.SOCIALDATA_API_KEY = "socialdata-test-key";
  env.TREG_TOKEN = "treg-test-token";
  mockReportError.mockClear();
  mockReportMessage.mockClear();
  installFetchRoutes();
  await startOver();
});

afterEach(() => {
  vi.useRealTimers();
  env.SOCIALDATA_API_KEY = undefined;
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

describe("reading the site of somebody on X (integration)", () => {
  it("shows the personal email on it after one click, and asks nobody else", async () => {
    answerHtml(SITE, `${LINKS_THEIR_ACCOUNT} <a href="mailto:${EMAIL}">Write to me</a>`);
    const lead = await seedLead(product, WITH_SITE);
    const elsewhere = await seedElsewhere(lead, WITH_SITE);
    await expect(read(lead)).resolves.toMatchObject({ contactSearch: "available" });

    await expect(search(lead)).resolves.toMatchObject({
      contact: { email: EMAIL, foundFrom: null, site: null },
      contactSearch: null,
      profiles: { linkedin: null, x: { url: X_URL } },
    });
    expect(requestedUrls()).toEqual([X_ACCOUNT_URL]);
    await expect(paid()).resolves.toEqual([200]);
    await expect(personAt(X_URL)).resolves.toMatchObject({ email: EMAIL });
    await expect(read(elsewhere)).resolves.toMatchObject({ contact: { email: EMAIL } });
  });

  it("also stores the photo of the account it paid for, when the lead has none", async () => {
    answerXAccount({ profile_image_url_https: PHOTO });
    const copies = answerImage(PHOTO);
    const lead = await seedLead(product, WITH_SITE);
    await expect(read(lead)).resolves.toMatchObject({ photoUrl: null });

    await expect(search(lead)).resolves.toMatchObject({
      photoUrl: expect.stringMatching(`^${env.CDN_URL}/people/`),
    });
    expect(copies).toHaveLength(1);
    expect(requestedUrls()).toEqual([X_ACCOUNT_URL]);
    await expect(paid()).resolves.toEqual([200]);
  });

  it.each([
    { photo: "https://cdn.example/robin.jpg", when: "the lead has one" },
    {
      account: { name: "Kim Comet", screen_name: "kim_comet" },
      photo: null,
      when: "the account is somebody else's",
    },
    { page: "I'm a 15-year-old developer.", photo: null, when: "they are under 18" },
    { photo: null, typed: { xUrl: KIM_ON_X }, when: "another account is typed meanwhile" },
  ])(
    "takes no photo of the account when $when",
    async ({ account, page = "Invoices", photo, typed }) => {
      const copies = answerImage(PHOTO);
      answerHtml(SITE, `${LINKS_THEIR_ACCOUNT} ${page}`);
      const { person, ...seed } = WITH_SITE;
      const lead = await seedLead(product, { ...seed, person: { ...person, avatarUrl: photo } });
      await click(lead);
      routeFetch(X_ACCOUNT_URL, async () => {
        if (typed !== undefined) {
          await edit(lead, typed);
        }

        return xAccountAnswer({ profile_image_url_https: PHOTO, ...account });
      });
      await runJobs();

      expect(requestedUrls()).toEqual([X_ACCOUNT_URL]);
      expect(copies).toEqual([]);
      await expect(personAt(X_URL)).resolves.toMatchObject({ avatarUrl: photo, name: "robin" });
    },
  );

  it("takes the one LinkedIn profile on it straight to the email finder", async () => {
    answerHtml(SITE, `${LINKS_THEIR_ACCOUNT} ${LINKS_THEIR_PROFILE}`);
    answerXAccount({ name: "Robin Orbit" });
    const finds = answerEmail();
    const lead = await seedLead(product, WITH_SITE);

    await expect(search(lead)).resolves.toMatchObject({
      contact: { email: EMAIL, foundFrom: null },
      contactSearch: null,
      name: "Robin Orbit",
      profiles: { linkedin: { url: LINKEDIN_URL } },
    });
    expect(requestedUrls()).toEqual([X_ACCOUNT_URL, EMAIL_FINDER_URL]);
    await expect(finds[0]?.json()).resolves.toEqual({ linkedin_url: LINKEDIN_URL });
    await expect(paid()).resolves.toEqual([200, 5000]);
  });

  it("finds the site behind a short link in the website field of the account", async () => {
    answerXAccount({ description: "Late payers", name: "Robin Orbit", url: "https://t.co/orbit" });
    answerPage("https://t.co/orbit", () => Response.redirect(`${SITE}welcome`, httpStatus.FOUND));
    answerHtml(SITE, `By Robin Orbit. ${EMAIL}`);

    await expect(search(await seedLead(product, AT_ORBIT))).resolves.toMatchObject({
      contact: { email: EMAIL },
    });
  });

  it("stores the lead's person first when nobody was stored yet", async () => {
    answerHtml(SITE, `${LINKS_THEIR_ACCOUNT} ${EMAIL}`);
    const headline = "Late payers, mostly. orbit.example";
    const lead = await seedLead(product, {
      ...WITH_SITE,
      person: undefined,
      signal: { ...WITH_SITE.signal, authorHeadline: headline },
    });

    await expect(search(lead)).resolves.toMatchObject({
      contact: { email: EMAIL, foundFrom: null },
    });
    await expect(personAt(X_URL)).resolves.toMatchObject({ email: EMAIL });
    await expect(paid()).resolves.toEqual([200]);
  });

  it("does not treat a link to another company as theirs, and shows nothing from it", async () => {
    const page = `<title>Nova, invoices for studios</title> hello@nova.example ${LINKS_THEIR_PROFILE}`;
    const marked = answerHtml("https://nova.example/", page);
    const lead = await seedLead(product, {
      ...AT_ORBIT,
      person: { ...AT_ORBIT.person, headline: "I send invoices with nova.example/?ref=robin" },
    });
    answerProfiles();

    await expect(search(lead)).resolves.toMatchObject({ ...NOBODY, contact: { site: null } });
    expect(marked).toEqual([]);

    await prisma.person.updateMany({ data: { headline: "I send invoices with nova.example" } });
    await expect(search(lead)).resolves.toMatchObject({ ...NOBODY, contact: { site: null } });
    expect(marked).toHaveLength(1);
    await expect(storedLead(lead.id)).resolves.toMatchObject({ siteEmail: null, siteUrl: null });
    await expect(personAt(X_URL)).resolves.toMatchObject({ email: null, linkedinUrl: null });
  });

  it("shows the general inbox of the site as the site's, not as their own email", async () => {
    answerHtml(SITE, `${LINKS_THEIR_ACCOUNT} hello@orbit.example`);
    const lead = await seedLead(product, WITH_SITE);
    const site = { email: "hello@orbit.example", url: SITE };

    const shown = await search(lead);
    expect(shown).toMatchObject({ contact: { email: null, site }, contactSearch: "not_found" });
    expect(shown.messages.filter(({ channel }) => channel === "email")).toEqual([]);
    await expect(personAt(X_URL)).resolves.toMatchObject({ email: null });

    await expect(edit(lead, { email: EMAIL })).resolves.toMatchObject({
      contact: { email: EMAIL, site: null },
    });
    await expect(edit(lead, { email: null })).resolves.toMatchObject({ contact: { site } });
    await expect(edit(lead, { xUrl: "x.com/kim_comet" })).resolves.toMatchObject({
      contact: { site: null },
    });
  });

  it("keeps the address of their site when a later search can't open it", async () => {
    answerHtml(SITE, `${LINKS_THEIR_ACCOUNT} hello@orbit.example`);
    answerProfiles();
    const lead = await seedLead(product, AT_ORBIT_WITH_SITE);
    const site = { email: "hello@orbit.example", url: SITE };
    await expect(search(lead)).resolves.toMatchObject({ contact: { site } });

    clearPages();
    await prisma.person.updateMany({ data: { company: "Nova" } });
    await expect(search(lead)).resolves.toMatchObject({ ...NOBODY, contact: { site } });
    expect(requestedUrls().filter((url) => url === X_ACCOUNT_URL)).toHaveLength(2);
  });

  it("goes on after a general inbox, and hides it once their own email is found", async () => {
    answerHtml(SITE, `${LINKS_THEIR_ACCOUNT} hello@orbit.example`);
    answerProfiles(ROBIN_ON_LINKEDIN);
    answerEmail();
    const lead = await seedLead(product, AT_ORBIT_WITH_SITE);

    await expect(search(lead)).resolves.toMatchObject({
      ...NAMED_ROBIN,
      contact: { ...NAMED_ROBIN.contact, site: null },
    });
    await expect(storedLead(lead.id)).resolves.toMatchObject({
      siteEmail: "hello@orbit.example",
      siteUrl: SITE,
    });
  });

  it.each([
    ["is unreachable", () => undefined],
    ["is not HTML", () => answerHtml(SITE, "{}", "application/json")],
    ["is gone", () => answerPage(SITE, () => new Response(null, { status: httpStatus.GONE }))],
    [
      "redirects to another site",
      () => answerPage(SITE, () => Response.redirect("https://nova.example/", httpStatus.FOUND)),
    ],
  ])("goes on with the web search when their site %s", async (_case, answer) => {
    answer();
    answerProfiles(ROBIN_ON_LINKEDIN);
    answerEmail();

    await expect(search(await seedLead(product, AT_ORBIT_WITH_SITE))).resolves.toMatchObject(
      NAMED_ROBIN,
    );
    expect(mockReportError).not.toHaveBeenCalled();
  });

  it("goes on with the web search when their site is on a private host", async () => {
    const requests = answerHtml("https://private.example/", `${LINKS_THEIR_ACCOUNT} ${EMAIL}`);
    answerXAccount({ url: "https://private.example/" });
    answerProfiles();

    await expect(search(await seedLead(product, AT_ORBIT))).resolves.toMatchObject(NOBODY);
    expect(requests).toEqual([]);
  });

  it.each([
    ["an account that is gone", () => new Response(null, { status: httpStatus.NOT_FOUND })],
    ["an answer that can't be read", () => Response.json({ account: "robin" })],
  ])("reads the site of the known bio after %s", async (_case, answer) => {
    answerFetch(X_ACCOUNT_URL, answer);
    answerHtml(SITE, `${LINKS_THEIR_ACCOUNT} ${EMAIL}`);

    await expect(search(await seedLead(product, WITH_SITE))).resolves.toMatchObject({
      contact: { email: EMAIL },
    });
    await expect(paid()).resolves.toEqual([200]);
  });

  it.each([
    { page: SITE, whose: "on its first page" },
    { page: `${SITE}about`, whose: "on another page" },
    { page: "https://nova.example/", whose: "on a site that isn't proven to be theirs" },
  ])("ends the search when somebody says $whose that they are under 18", async ({ page }) => {
    const site = new URL("/", page).href;
    const theirs =
      site === SITE ? `${LINKS_THEIR_ACCOUNT} ${LINKS_THEIR_PROFILE} ${EMAIL} ${INBOX}` : "";
    answerHtml(site, `${theirs} <a href="/about">About</a>`);
    answerHtml(page, `${theirs} <p>Hi, I'm a 15-year-old developer.</p>`);
    answerXAccount({ name: "Robin Orbit", url: site });
    answerProfiles(ROBIN_ON_LINKEDIN);
    const lead = await seedLead(product, {
      ...AT_ORBIT,
      lead: { ...AT_ORBIT.lead, siteEmail: INBOX, siteUrl: SITE },
    });

    await expect(search(lead)).resolves.toMatchObject({
      ...NOBODY,
      contact: { ...NOBODY.contact, site: null },
      profiles: { linkedin: null },
    });
    await search(lead);

    expect(requestedUrls()).toEqual([X_ACCOUNT_URL]);
    await expect(personAt(X_URL)).resolves.toMatchObject({ email: null, linkedinUrl: null });
  });

  it("reads the site of somebody whose name nobody knows", async () => {
    answerXAccount({ name: null });
    answerHtml(SITE, `${LINKS_THEIR_ACCOUNT} ${EMAIL} robin.orbit@orbit.example`);
    const lead = await seedLead(product, {
      ...WITH_SITE,
      person: { ...WITH_SITE.person, name: null },
      signal: { ...WITH_SITE.signal, authorName: null },
    });

    await expect(search(lead)).resolves.toMatchObject({
      contact: { email: "robin.orbit@orbit.example" },
    });
  });

  it("reads the site of an X account that was typed, for that organization alone", async () => {
    answerXAccount({ name: "Robin Orbit", url: SITE });
    answerHtml(SITE, `${LINKS_THEIR_ACCOUNT} ${EMAIL} ${LINKS_THEIR_PROFILE}`);
    const lead = await seedLead(product, FROM_FORUM);
    const elsewhere = await seedElsewhere(lead, FROM_FORUM);
    const typed = { company: "Orbit Secret Labs", name: "Robin Secret", xUrl: X_URL };

    await expect(search(lead, typed)).resolves.toMatchObject({
      contact: { email: EMAIL, foundFrom: "added_details" },
      profiles: { linkedin: { url: LINKEDIN_URL }, x: { url: X_URL } },
    });
    await expect(read(elsewhere)).resolves.toMatchObject({ contact: { email: null } });
    await expect(personAt(X_URL)).resolves.toMatchObject({ email: EMAIL, name: "Robin Orbit" });
    const shared = [await prisma.person.findMany(), await prisma.signal.findMany()];
    expect(JSON.stringify(shared)).not.toMatch(/secret/iu);

    await expect(takeOff(lead)).resolves.toMatchObject({
      contact: { edited: { xUrl: null }, email: null, foundFrom: null },
      profiles: { linkedin: null, x: null },
    });
  });

  it("keeps the email that is stored, and never replaces it with the one on the site", async () => {
    answerHtml(SITE, `${LINKS_THEIR_ACCOUNT} ${LINKS_THEIR_PROFILE} ${EMAIL}`);
    answerXAccount({ name: "Robin Orbit" });
    const lead = await seedLead(product, WITH_SITE);
    await click(lead);
    routeFetch(X_ACCOUNT_URL, async () => {
      await prisma.person.updateMany({
        data: { email: "robin@nova.example", name: "Robin Comet" },
      });
      return xAccountAnswer({ name: "Robin Orbit" });
    });
    await runJobs();

    await expect(personAt(X_URL)).resolves.toMatchObject({
      email: "robin@nova.example",
      name: "Robin Comet",
    });
  });
});

describe("finding somebody by name and company on the web (integration)", () => {
  it("asks the web once, and shows who carries both, with how they were found", async () => {
    const [searches, finds] = [answerProfiles(ROBIN_ON_LINKEDIN), answerEmail()];
    const lead = await seedLead(product, AT_ORBIT);

    await expect(search(lead)).resolves.toMatchObject(NAMED_ROBIN);
    expect(requestedUrls()).toEqual([X_ACCOUNT_URL, SEARCH_URL, EMAIL_FINDER_URL]);
    await expect(searches[0]?.json()).resolves.toMatchObject({ query: "Robin Orbit Orbit" });
    await expect(finds[0]?.json()).resolves.toEqual({ linkedin_url: LINKEDIN_URL });
    await expect(paid()).resolves.toEqual([200, 2000, 5000]);
    await expect(personAt(X_URL)).resolves.toMatchObject({ email: null, linkedinUrl: null });
    await expect(personAt(LINKEDIN_URL)).resolves.toMatchObject({ email: EMAIL });
  });

  it("searches with the account their bio names after a job, and never shows it as their company", async () => {
    answerXAccount({ name: "Robin Vega" });
    const title = "Robin Vega - CEO - Nova Labs | LinkedIn";
    const searches = answerProfiles(webResult(LINKEDIN_URL, { title }));
    answerEmail({ email: "robin@nova.example", last_name: "Vega" });
    const lead = await seedLead(product, NOVA_IN_BIO);
    const unnamed = { company: null, contact: { canTypeCompany: true } };
    await expect(read(lead)).resolves.toMatchObject({ ...unnamed, contactSearch: "available" });

    await expect(search(lead)).resolves.toMatchObject({
      ...unnamed,
      contact: {
        ...unnamed.contact,
        email: "robin@nova.example",
        emailAt: { kind: "unconfirmed" },
        foundFrom: "name_and_company",
      },
      name: "Robin Vega",
      profiles: { linkedin: { url: LINKEDIN_URL }, x: { url: X_URL } },
    });
    await expect(searches[0]?.json()).resolves.toMatchObject({ query: "Robin Vega nova labs" });
    await expect(personAt(X_URL)).resolves.toMatchObject({ company: null });
    await expect(personAt(LINKEDIN_URL)).resolves.toMatchObject({ company: null });
  });

  it("offers another search when nobody was found before the company in their bio counted", async () => {
    const { person } = NOVA_IN_BIO;
    const lead = await seedLead(product, {
      ...NOVA_IN_BIO,
      person: { ...person, headline: `${person.headline} orbit.example` },
    });
    const before = { ...lead, person: newPerson({ ...person, headline: "orbit.example" }) };
    const hash = contactTargetOf(before, undefined)?.hash ?? "";
    const contactSearches = { [hash]: { at: new Date().toISOString(), personId: null } };
    await prisma.lead.update({ data: { contactSearches }, where: { id: lead.id } });

    await expect(read(lead)).resolves.toMatchObject({ contactSearch: "available" });
    expect(sentJobs).toEqual([]);
    expect(requestedUrls()).toEqual([]);
  });

  it("starts with the web when there is no X account, and shows them also without an email", async () => {
    answerProfiles(ROBIN_ON_LINKEDIN);
    answerNoEmail();
    const lead = await seedLead(product, {
      lead: { personKey: "page:orbit-story", status: "ready" },
      signal: {
        authorName: "Robin Orbit",
        authorProfileUrl: null,
        companyName: "Orbit",
        source: "web",
      },
    });

    await expect(search(lead)).resolves.toMatchObject({
      contact: { email: null, foundFrom: "name_and_company" },
      contactSearch: "no_email",
      profiles: { linkedin: { url: LINKEDIN_URL } },
    });
    expect(requestedUrls()).toEqual([SEARCH_URL, EMAIL_FINDER_URL]);
  });

  it("knows the company by the site they share when they state none", async () => {
    answerXAccount({ name: "Robin Comet" });
    answerHtml(SITE, `${LINKS_THEIR_ACCOUNT} Made with care`);
    const title = "Robin Comet - Founder - Orbit | LinkedIn";
    const searches = answerProfiles(webResult(LINKEDIN_URL, { title }));
    answerEmail();

    await expect(search(await seedLead(product, WITH_SITE))).resolves.toMatchObject(NAMED_ROBIN);
    await expect(searches[0]?.json()).resolves.toMatchObject({
      query: "Robin Comet orbit.example",
    });
  });

  it("searches with a company typed as the website of their handle", async () => {
    answerXAccount();
    const title = "Robin Vega - Founder - Robin Orbit | LinkedIn";
    const searches = answerProfiles(webResult(LINKEDIN_URL, { title }));
    answerEmail();
    const typed = { company: "robin-orbit.example", name: "Robin Vega" };

    await expect(search(await seedLead(product, FROM_X), typed)).resolves.toMatchObject({
      name: "Robin Vega",
      profiles: { linkedin: { url: LINKEDIN_URL } },
    });
    await expect(searches[0]?.json()).resolves.toMatchObject({
      query: "Robin Vega robin-orbit.example",
    });
  });

  it("does not search the web by a company typed as the website of their own name", async () => {
    answerXAccount();
    const typed = { company: "robin-vega.example", name: "Robin Vega" };

    await expect(search(await seedLead(product, FROM_X), typed)).resolves.toMatchObject(NOBODY);
    expect(requestedUrls()).toEqual([X_ACCOUNT_URL]);
  });

  it("does not search the web by a site that isn't proven to be theirs", async () => {
    answerXAccount({ name: "Robin Orbit" });
    answerHtml(SITE, "Invoices that get paid");

    await expect(search(await seedLead(product, WITH_SITE))).resolves.toMatchObject(NOBODY);
    expect(requestedUrls()).toEqual([X_ACCOUNT_URL]);
  });

  it("does not search the web by a site that has only their first name", async () => {
    answerXAccount({ name: "Orbit Vega", url: SITE });
    answerHtml(SITE, LINKS_THEIR_ACCOUNT);
    const lead = await seedLead(product, WITH_SITE);

    await expect(search(lead)).resolves.toMatchObject(NOBODY);
    expect(requestedUrls()).toEqual([X_ACCOUNT_URL]);
  });

  it.each([
    { domain: "kim.substack.com", name: "Robin Orbit", says: "Writes at Substack" },
    { domain: "robin-orbit.example", name: "Robin Orbit", says: "Founder of Robin Orbit" },
    { domain: "robinorbit.example", name: "Robin Comet", says: "Follow @robinorbit" },
  ])(
    "does not search the web by $domain, which names a platform or $name",
    async ({ domain, name, says }) => {
      const title = `${name} - Chef - Nova | LinkedIn`;
      answerXAccount({ name, url: `https://${domain}/` });
      answerHtml(`https://${domain}/`, LINKS_THEIR_ACCOUNT);
      answerProfiles(webResult(LINKEDIN_URL, { description: says, title }));
      const lead = await seedLead(product, WITH_SITE);

      await expect(search(lead)).resolves.toMatchObject(NOBODY);
      expect(requestedUrls()).toEqual([X_ACCOUNT_URL]);
      await expect(storedLead(lead.id)).resolves.toMatchObject({ siteUrl: `https://${domain}/` });
    },
  );

  it.each([
    {
      found: "namesakes at other companies",
      results: [
        webResult(LINKEDIN_URL, { title: "Robin Orbit - Chef - Nova | LinkedIn" }),
        webResult(KIM_URL, { title: "Robin Orbit - Student - Lisbon | LinkedIn" }),
      ],
    },
    {
      found: "two profiles that fit",
      results: [
        ROBIN_ON_LINKEDIN,
        webResult(`${LINKEDIN_URL}-2`, { title: "Robin Orbit - Orbit | LinkedIn" }),
      ],
    },
    { found: "nothing", results: [] },
  ])("shows nobody after $found, calls no email finder and pays once", async ({ results }) => {
    const searches = answerProfiles(...results);
    const lead = await seedLead(product, AT_ORBIT);
    const elsewhere = await seedElsewhere(lead, AT_ORBIT);

    await expect(search(lead)).resolves.toMatchObject(NOBODY);
    await expect(search(lead)).resolves.toMatchObject(NOBODY);
    await expect(search(elsewhere)).resolves.toMatchObject(NOBODY);
    expect(searches).toHaveLength(1);
    expect(requestedUrls()).toEqual([X_ACCOUNT_URL, SEARCH_URL]);
    await expect(prisma.person.count()).resolves.toBe(1);
  });

  it("takes the only one that is left once the other was taken off", async () => {
    answerProfiles(ROBIN_ON_LINKEDIN);
    answerEmail();
    const lead = await seedLead(product, AT_ORBIT);
    await search(lead);
    await takeOff(lead);

    const title = "Robin Orbit - Founder - Nova | LinkedIn";
    const second = `${LINKEDIN_URL}-2`;
    await prisma.person.updateMany({ data: { company: "Nova" }, where: { profileUrl: X_URL } });
    answerProfiles(webResult(LINKEDIN_URL, { title }), webResult(second, { title }));
    answerNoEmail();
    await expect(search(lead)).resolves.toMatchObject({
      contact: { foundFrom: "name_and_company" },
      profiles: { linkedin: { url: second } },
    });
  });

  it("offers no search for a handle of which nothing else is known", async () => {
    const lead = await seedLead(product, {
      ...WITH_SITE,
      person: { headline: "Coffee and invoices", name: "robin", profileUrl: X_URL },
    });
    await expect(read(lead)).resolves.toMatchObject({ contactSearch: "needs_details" });

    for (const body of [{}, { name: "Robin Orbit" }]) {
      const refused = await call("POST", lead, "/contact-lookup", body);
      expect(refused.status).toBe(httpStatus.BAD_REQUEST);
      expect(ErrorResponseSchema.parse(await refused.json()).message).toBe(
        errors.CONTACT_DETAILS_NEEDED,
      );
    }

    expect([requestedUrls(), sentJobs]).toEqual([[], []]);
  });

  it("offers a new search after a miss once something new is known", async () => {
    answerProfiles();
    const lead = await seedLead(product, AT_ORBIT);
    await search(lead);

    await prisma.person.updateMany({ data: { company: "Nova" } });
    await expect(read(lead)).resolves.toMatchObject({ contactSearch: "available" });
  });
});

describe("paying once for each step (integration)", () => {
  it("asks each vendor once on a double click and a job delivered twice", async () => {
    answerProfiles(ROBIN_ON_LINKEDIN);
    answerEmail();
    const lead = await seedLead(product, AT_ORBIT);

    await Promise.all([click(lead), click(lead)]);
    expect(sentJobs).toHaveLength(1);
    const jobs = sentJobs.splice(0);
    await deliverJobs([...jobs, ...jobs]);
    await runJobs();

    expect(requestedUrls()).toEqual([X_ACCOUNT_URL, SEARCH_URL, EMAIL_FINDER_URL]);
    await expect(read(lead)).resolves.toMatchObject(NAMED_ROBIN);
  });

  it("lets a second organization wait for the answer about the same person, and pay nothing", async () => {
    const lead = await seedLead(product, AT_ORBIT);
    const elsewhere = await seedElsewhere(lead, AT_ORBIT);
    answerEmail();
    routeFetch(SEARCH_URL, async () => {
      await click(elsewhere);
      await runJobs();
      return profilesAnswer();
    });

    await search(lead);
    const [waiting] = sentJobs;
    expect(waiting).toEqual({ type: "lead.contact", leadId: elsewhere.id });
    expect(waiting && jobDelays.get(waiting)).toBe(10);
    await runJobs();

    await expect(read(elsewhere)).resolves.toMatchObject(NAMED_ROBIN);
    expect(requestedUrls()).toEqual([X_ACCOUNT_URL, SEARCH_URL, EMAIL_FINDER_URL]);
  });

  it("does not hand a second organization the person whom the first one took off", async () => {
    const searches = answerProfiles(ROBIN_ON_LINKEDIN);
    answerEmail();
    const lead = await seedLead(product, AT_ORBIT);
    const elsewhere = await seedElsewhere(lead, AT_ORBIT);
    await search(lead);
    await search(elsewhere);
    expect(searches).toHaveLength(1);

    await expect(takeOff(elsewhere)).resolves.toMatchObject({ contactSearch: "wrong_person" });
    await expect(search(elsewhere)).resolves.toMatchObject({ contactSearch: "wrong_person" });
    await expect(read(lead)).resolves.toMatchObject(NAMED_ROBIN);
    expect(searches).toHaveLength(1);
  });

  it("reuses for free what is stored about a typed X account", async () => {
    await prisma.person.create({
      data: { linkedinUrl: LINKEDIN_URL, name: "Robin Orbit", profileUrl: X_URL },
    });
    answerEmail();
    const lead = await seedLead(product, FROM_FORUM);

    await expect(search(lead, { ...NAME_AND_COMPANY, xUrl: X_URL })).resolves.toMatchObject({
      contact: { email: EMAIL, foundFrom: "added_details" },
    });
    expect(requestedUrls()).toEqual([EMAIL_FINDER_URL]);
  });

  it("asks no account again whose answer was lost, and goes on with the known bio", async () => {
    answerHtml(SITE, `${LINKS_THEIR_ACCOUNT} ${EMAIL}`);
    const lead = await seedLead(product, WITH_SITE);
    await click(lead);
    const jobs = sentJobs.splice(0);

    vi.spyOn(repositories.lead, "updateIfContactUnchanged")
      .mockImplementationOnce(repositories.lead.updateIfContactUnchanged.bind(repositories.lead))
      .mockRejectedValueOnce(new Error("D1 is down"));
    await expect(deliverJobs(jobs)).resolves.toEqual([{ retryAfterSeconds: expect.anything() }]);
    await expect(read(lead)).resolves.toMatchObject({ contactSearch: "searching" });
    await deliverJobs(jobs);

    await expect(read(lead)).resolves.toMatchObject({ contact: { email: EMAIL } });
    expect(requestedUrls()).toEqual([X_ACCOUNT_URL]);
  });

  it("asks the web again only on a new click when its answer was lost", async () => {
    answerProfiles(ROBIN_ON_LINKEDIN);
    answerEmail();
    const lead = await seedLead(product, AT_ORBIT);
    await click(lead);
    const jobs = sentJobs.splice(0);

    vi.spyOn(repositories.person, "createIfMissing").mockRejectedValueOnce(new Error("D1 is down"));
    await expect(deliverJobs(jobs)).resolves.toEqual([{ retryAfterSeconds: expect.anything() }]);
    await deliverJobs(jobs);
    await expect(read(lead)).resolves.toMatchObject({ contactSearch: "failed" });
    expect(requestedUrls()).toEqual([X_ACCOUNT_URL, SEARCH_URL]);

    await expect(search(lead)).resolves.toMatchObject(NAMED_ROBIN);
    expect(requestedUrls()).toEqual([X_ACCOUNT_URL, SEARCH_URL, SEARCH_URL, EMAIL_FINDER_URL]);
  });

  it.each([
    { charged: 200, step: "the account", url: X_ACCOUNT_URL },
    { charged: 4000, step: "the web search", url: SEARCH_URL },
    { charged: 8000, step: "the email", url: EMAIL_FINDER_URL },
  ])(
    "ends as failed when $step may have been charged, and a retry reuses the earlier steps",
    async ({ charged, url }) => {
      answerHtml(SITE, `${LINKS_THEIR_ACCOUNT} hello@orbit.example`);
      answerProfiles(ROBIN_ON_LINKEDIN);
      answerEmail();
      let calls = 0;
      routeFetch(url, async () => {
        calls += 1;
        throw new Error("socket hang up");
      });
      const lead = await seedLead(product, AT_ORBIT_WITH_SITE);

      await click(lead);
      const jobs = sentJobs.splice(0);
      await deliverJobs([...jobs, ...jobs]);
      await expect(read(lead)).resolves.toMatchObject({
        contact: { email: null },
        contactSearch: "failed",
      });
      expect(calls).toBe(1);
      expect((await paid()).at(-1)).toBe(charged);
      expect(JSON.stringify(mockReportError.mock.calls)).not.toMatch(/robin/iu);

      const before = requestedUrls();
      answerXAccount();
      answerProfiles(ROBIN_ON_LINKEDIN);
      answerEmail();
      await expect(search(lead)).resolves.toMatchObject(NAMED_ROBIN);
      const order = [X_ACCOUNT_URL, SEARCH_URL, EMAIL_FINDER_URL];
      expect(requestedUrls().slice(before.length)).toEqual(order.slice(order.indexOf(url)));
    },
  );

  it.each([
    { status: httpStatus.TOO_MANY_REQUESTS, url: X_ACCOUNT_URL },
    { status: httpStatus.PAYMENT_REQUIRED, url: X_ACCOUNT_URL },
    { status: httpStatus.TOO_MANY_REQUESTS, url: SEARCH_URL },
    { status: httpStatus.PAYMENT_REQUIRED, url: SEARCH_URL },
  ])("offers another try after a free $status from $url", async ({ status, url }) => {
    answerProfiles(ROBIN_ON_LINKEDIN);
    answerEmail();
    answerFetch(url, () => new Response(null, { headers: { "X-Credits-Used": "0" }, status }));
    const lead = await seedLead(product, AT_ORBIT);

    await expect(search(lead)).resolves.toMatchObject({ contactSearch: "failed" });
    expect((await paid())[0]).toBe(0);

    answerXAccount();
    answerProfiles(ROBIN_ON_LINKEDIN);
    await expect(search(lead)).resolves.toMatchObject(NAMED_ROBIN);
  });

  it("counts a charged answer of the web search that can't be read as a miss", async () => {
    const searches = answerFetch(SEARCH_URL, () =>
      Response.json({ pages: [] }, { headers: { "X-Credits-Used": "1" } }),
    );
    const lead = await seedLead(product, AT_ORBIT);

    await expect(search(lead)).resolves.toMatchObject(NOBODY);
    await search(lead);
    expect(searches).toHaveLength(1);
    expect(mockReportError).toHaveBeenCalledOnce();
    await expect(paid()).resolves.toEqual([200, 2000]);
  });

  it("starts at most five searches a day for one lead", async () => {
    const requests = answerFetch(
      X_ACCOUNT_URL,
      () => new Response(null, { status: httpStatus.TOO_MANY_REQUESTS }),
    );
    const lead = await seedLead(product, AT_ORBIT);

    for (let clicks = 0; clicks <= startsPerDay; clicks += 1) {
      await expect(search(lead)).resolves.toMatchObject({ contactSearch: "failed" });
    }

    expect(requests).toHaveLength(startsPerDay);
  });

  it("can be started again when a search never came back", async () => {
    answerProfiles(ROBIN_ON_LINKEDIN);
    answerEmail();
    const lead = await seedLead(product, AT_ORBIT);
    await click(lead);
    sentJobs.length = 0;
    await prisma.lead.updateMany({
      data: { contactRequestedAt: new Date(Date.now() - requestLifetimeMs) },
    });

    await expect(search(lead)).resolves.toMatchObject(NAMED_ROBIN);
  });
});

describe("searching without a vendor key (integration)", () => {
  it("reads the known bio without the key for X, and asks the web", async () => {
    env.SOCIALDATA_API_KEY = undefined;
    answerHtml(SITE, `${LINKS_THEIR_ACCOUNT} hello@orbit.example`);
    answerProfiles(ROBIN_ON_LINKEDIN);
    answerEmail();

    await expect(search(await seedLead(product, AT_ORBIT_WITH_SITE))).resolves.toMatchObject(
      NAMED_ROBIN,
    );
    expect(requestedUrls()).toEqual([SEARCH_URL, EMAIL_FINDER_URL]);
    expect(mockReportMessage).toHaveBeenCalledWith(expect.any(String), "warning", {
      extra: { missing: ["SOCIALDATA_API_KEY"] },
    });
  });

  it.each([
    { seed: AT_ORBIT, searches: 1, what: "nobody on the web" },
    { seed: WITH_SITE, searches: 0, what: "nothing to search the web by" },
  ])(
    "takes $what for no miss while the key for X is missing, and reads the account later",
    async ({ searches, seed }) => {
      env.SOCIALDATA_API_KEY = undefined;
      const asked = answerProfiles();
      const lead = await seedLead(product, seed);
      await expect(search(lead)).resolves.toMatchObject({ contactSearch: "failed" });
      await expect(search(lead)).resolves.toMatchObject({ contactSearch: "failed" });
      expect(asked).toHaveLength(searches);

      env.SOCIALDATA_API_KEY = "socialdata-test-key";
      answerXAccount({ url: SITE });
      answerHtml(SITE, `${LINKS_THEIR_ACCOUNT} ${EMAIL}`);
      await expect(search(lead)).resolves.toMatchObject({ contact: { email: EMAIL } });
    },
  );

  it.each([
    { seed: AT_ORBIT, who: "somebody without a site" },
    { seed: AT_ORBIT_WITH_SITE, who: "somebody whose site was read before" },
  ])("asks the web no second time when the account of $who says nothing new", async ({ seed }) => {
    env.SOCIALDATA_API_KEY = undefined;
    answerHtml(SITE, `${LINKS_THEIR_ACCOUNT} hello@orbit.example`);
    const asked = answerProfiles();
    const lead = await seedLead(product, seed);
    await search(lead);

    env.SOCIALDATA_API_KEY = "socialdata-test-key";
    await expect(search(lead)).resolves.toMatchObject(NOBODY);
    expect(asked).toHaveLength(1);
  });

  it("still reads their site without the key for the web, and searches there later", async () => {
    env.CONTEXT_DEV_API_KEY = undefined;
    const found = answerHtml(SITE, `${LINKS_THEIR_ACCOUNT} hello@orbit.example`);
    const lead = await seedLead(product, AT_ORBIT_WITH_SITE);

    await expect(search(lead)).resolves.toMatchObject({
      contact: { site: { email: "hello@orbit.example" } },
      contactSearch: "failed",
    });

    env.CONTEXT_DEV_API_KEY = "context-test-key";
    answerProfiles(ROBIN_ON_LINKEDIN);
    answerEmail();
    await expect(search(lead)).resolves.toMatchObject(NAMED_ROBIN);
    expect(requestedUrls()).toEqual([X_ACCOUNT_URL, SEARCH_URL, EMAIL_FINDER_URL]);
    expect(found).toHaveLength(1);
  });

  it("keeps who was found without the key for the email, and looks for it later", async () => {
    env.TREG_TOKEN = undefined;
    answerProfiles(ROBIN_ON_LINKEDIN);
    const lead = await seedLead(product, AT_ORBIT);

    await expect(search(lead)).resolves.toMatchObject({
      contact: { email: null, foundFrom: "name_and_company" },
      contactSearch: "failed",
    });

    env.TREG_TOKEN = "treg-test-token";
    answerEmail();
    await expect(search(lead)).resolves.toMatchObject(NAMED_ROBIN);
    expect(requestedUrls()).toEqual([X_ACCOUNT_URL, SEARCH_URL, EMAIL_FINDER_URL]);
  });
});

describe("taking somebody off, and removed people (integration)", () => {
  it("never brings back who was taken off, and pays nothing to find them again", async () => {
    answerProfiles(ROBIN_ON_LINKEDIN);
    answerEmail();
    const lead = await seedLead(product, AT_ORBIT);
    await search(lead);

    const taken = { contact: { email: null, foundFrom: null }, contactSearch: "wrong_person" };
    await expect(takeOff(lead)).resolves.toMatchObject(taken);
    const asked = requestedUrls();
    await expect(search(lead)).resolves.toMatchObject(taken);
    expect(requestedUrls()).toEqual(asked);

    answerXAccount({ url: SITE });
    answerHtml(SITE, `${LINKS_THEIR_ACCOUNT} ${LINKS_THEIR_PROFILE}`);
    await prisma.person.updateMany({ data: { company: "Nova" }, where: { profileUrl: X_URL } });
    await expect(search(lead)).resolves.toMatchObject(taken);
    expect(requestedUrls().slice(asked.length)).toEqual([X_ACCOUNT_URL, SEARCH_URL]);
    await expect(personAt(X_URL)).resolves.toMatchObject({ linkedinUrl: null });
  });

  it("still offers the chain by name after somebody who was typed is taken off", async () => {
    answerEmail({ email: "kim@nova.example", first_name: "Kim", last_name: "Comet" });
    const lead = await seedLead(product, AT_ORBIT);
    await search(lead, { linkedinUrl: KIM_URL });

    await expect(takeOff(lead)).resolves.toMatchObject({ contactSearch: "available" });
    answerProfiles(ROBIN_ON_LINKEDIN);
    answerEmail();
    await expect(search(lead)).resolves.toMatchObject(NAMED_ROBIN);
  });

  it("asks nobody again by an address that leads back to who was taken off", async () => {
    const finds = answerEmail();
    const lead = await seedLead(product, AT_ORBIT);
    await search(lead, { linkedinUrl: LINKEDIN_URL });
    await prisma.person.updateMany({
      data: { linkedinUrl: LINKEDIN_URL },
      where: { profileUrl: X_URL },
    });

    await expect(takeOff(lead)).resolves.toMatchObject({ contactSearch: "no_email" });
    await expect(search(lead)).resolves.toMatchObject({ contact: { email: null } });
    expect(finds).toHaveLength(1);
  });

  it("deletes the lead when their site links the profile of somebody who asked to be removed", async () => {
    answerXAccount({ name: "Robin Orbit" });
    answerHtml(SITE, `${LINKS_THEIR_ACCOUNT} ${LINKS_THEIR_PROFILE}`);
    await repositories.removedPerson.add(profileHash(LINKEDIN_URL));
    const lead = await seedLead(product, WITH_SITE);

    await click(lead);
    await runJobs();

    expect((await call("GET", lead, "")).status).toBe(httpStatus.NOT_FOUND);
    await expect(personAt(X_URL)).resolves.toBeNull();
    expect(requestedUrls()).toEqual([X_ACCOUNT_URL]);
  });

  it.each([
    { link: "https://x.com/kim_comet", removed: KIM_ON_X, seed: WITH_SITE, who: "an X lead" },
    { link: "https://x.com/@kim_comet", removed: KIM_ON_X, seed: WITH_SITE, who: "an X lead" },
    {
      link: "https://twitter.com/intent/follow?screen_name=kim_comet",
      removed: KIM_ON_X,
      seed: WITH_SITE,
      who: "an X lead",
    },
    { link: KIM_URL, removed: KIM_URL, seed: WITH_SITE, who: "an X lead" },
    {
      link: "https://x.com/kim_comet",
      removed: KIM_ON_X,
      seed: FROM_FORUM,
      typed: { ...NAME_AND_COMPANY, xUrl: X_URL },
      who: "a web lead with a typed X profile",
    },
  ])("takes nothing for $who from a site that links $link, who was removed", async (known) => {
    const { link, removed, seed, typed } = known;
    const kim = `<a href="${link}">Kim</a>`;
    answerXAccount({ name: "Robin Orbit", url: SITE });
    answerProfiles();
    answerHtml(SITE, `${LINKS_THEIR_ACCOUNT} ${LINKS_THEIR_PROFILE} ${kim} ${EMAIL} ${INBOX}`);
    const lead = await seedLead(product, seed);
    await prisma.lead.update({
      data: { siteEmail: INBOX, siteUrl: SITE },
      where: { id: lead.id },
    });
    await repositories.removedPerson.add(profileHash(removed));

    await expect(search(lead, typed)).resolves.toMatchObject({
      contact: { email: null, site: null },
      profiles: { linkedin: null },
    });
    await expect(storedLead(lead.id)).resolves.toMatchObject({ siteEmail: null, siteUrl: null });
    const person = await personAt(X_URL);
    expect([person?.email ?? null, person?.linkedinUrl ?? null]).toEqual([null, null]);
  });

  it("takes nothing from a site with more profiles than can be checked", async () => {
    const profiles = Array.from(
      { length: 501 },
      (_, index) => `<a href="https://x.com/kim_${String(index)}">Kim</a>`,
    );
    answerXAccount({ name: "Robin Orbit" });
    answerHtml(SITE, `${LINKS_THEIR_ACCOUNT} ${EMAIL} ${INBOX} ${profiles.join("")}`);
    const lead = await seedLead(product, WITH_SITE);

    await expect(search(lead)).resolves.toMatchObject({ contact: { email: null, site: null } });
    await expect(personAt(X_URL)).resolves.toMatchObject({ email: null });
  });

  it("shows nobody when the web finds a profile of somebody who asked to be removed", async () => {
    answerProfiles(ROBIN_ON_LINKEDIN);
    await repositories.removedPerson.add(profileHash(LINKEDIN_URL));

    await expect(search(await seedLead(product, AT_ORBIT))).resolves.toMatchObject(NOBODY);
    await expect(personAt(LINKEDIN_URL)).resolves.toBeNull();
    expect(requestedUrls()).toEqual([X_ACCOUNT_URL, SEARCH_URL]);
  });

  it("keeps nobody who is removed while they are stored", async () => {
    answerProfiles(ROBIN_ON_LINKEDIN);
    const create = repositories.person.createIfMissing.bind(repositories.person);
    vi.spyOn(repositories.person, "createIfMissing").mockImplementationOnce(async (url, data) => {
      await repositories.removedPerson.add(profileHash(LINKEDIN_URL));
      return create(url, data);
    });

    await expect(search(await seedLead(product, AT_ORBIT))).resolves.toMatchObject(NOBODY);
    await expect(personAt(LINKEDIN_URL)).resolves.toBeNull();
  });

  it.each([
    { seed: AT_ORBIT, who: "somebody who was stored" },
    { seed: { ...AT_ORBIT, person: undefined }, who: "somebody whom nobody had stored yet" },
  ])("asks nobody about $who and was removed after the click", async ({ seed }) => {
    const lead = await seedLead(product, {
      ...seed,
      signal: { ...AT_ORBIT.signal, companyName: "Orbit" },
    });
    await click(lead);
    await repositories.removedPerson.add(profileHash(X_URL));
    await runJobs();

    expect(requestedUrls()).toEqual([]);
    expect((await call("GET", lead, "")).status).toBe(httpStatus.NOT_FOUND);
  });

  it("deletes somebody who is removed while what their site says is stored", async () => {
    answerHtml(SITE, `${LINKS_THEIR_ACCOUNT} ${EMAIL}`);
    const update = repositories.person.update.bind(repositories.person);
    vi.spyOn(repositories.person, "update").mockImplementation(async (id, data) => {
      await repositories.removedPerson.add(profileHash(X_URL));
      return update(id, data);
    });
    const lead = await seedLead(product, WITH_SITE);
    await click(lead);
    await runJobs();

    expect((await call("GET", lead, "")).status).toBe(httpStatus.NOT_FOUND);
    await expect(personAt(X_URL)).resolves.toBeNull();
  });

  it("deletes somebody who is removed while their site is read", async () => {
    answerXAccount({ name: "Robin Orbit" });
    answerHtml(SITE, `${LINKS_THEIR_ACCOUNT} ${EMAIL}`);
    const copies = answerImage(PHOTO);
    const lead = await seedLead(product, WITH_SITE);
    await click(lead);
    routeFetch(X_ACCOUNT_URL, async () => {
      await removePerson(X_URL);
      return xAccountAnswer({ profile_image_url_https: PHOTO });
    });

    await runJobs();

    expect(copies).toEqual([]);
    expect((await call("GET", lead, "")).status).toBe(httpStatus.NOT_FOUND);
    await expect(personAt(X_URL)).resolves.toBeNull();
  });
});

describe("a lead that changes while it is searched (integration)", () => {
  const vendors = [
    { answer: () => xAccountAnswer(), step: "the account", url: X_ACCOUNT_URL },
    { answer: () => profilesAnswer(), step: "the web", url: SEARCH_URL },
  ];

  it.each(vendors)("ends quietly when it is gone once $step has answered", async (vendor) => {
    const lead = await seedLead(product, AT_ORBIT);
    answerProfiles(ROBIN_ON_LINKEDIN);
    routeFetch(vendor.url, async () => {
      await prisma.lead.deleteMany();
      return vendor.answer();
    });
    await click(lead);

    await expect(runJobs()).resolves.toEqual(["acknowledged"]);
    expect(requestedUrls().at(-1)).toBe(vendor.url);
    expect(mockReportError).not.toHaveBeenCalled();
  });

  it.each(vendors)(
    "asks no next vendor once it is put aside while $step answers",
    async (vendor) => {
      const lead = await seedLead(product, AT_ORBIT);
      answerProfiles(ROBIN_ON_LINKEDIN);
      answerEmail();
      routeFetch(vendor.url, async () => {
        await prisma.lead.updateMany({ data: { status: "rejected" } });
        return vendor.answer();
      });
      await click(lead);
      await runJobs();

      expect(requestedUrls().at(-1)).toBe(vendor.url);
      await expect(storedLead(lead.id)).resolves.toMatchObject({ contactRequestedAt: null });
    },
  );

  it.each(vendors)(
    "shows nobody for the old details when others are typed while $step answers",
    async (vendor) => {
      const lead = await seedLead(product, AT_ORBIT);
      answerProfiles(ROBIN_ON_LINKEDIN);
      const finds = answerEmail();
      routeFetch(vendor.url, async () => {
        await edit(lead, { name: "Kim Comet" });
        return vendor.answer();
      });

      await expect(search(lead)).resolves.toMatchObject({
        contact: { edited: { name: "Kim Comet" }, foundFrom: null },
        contactSearch: "available",
      });
      expect(finds).toEqual([]);
    },
  );

  it.each([
    { order: "after", save: 2, saved: "what their site says" },
    { order: "before", save: 3, saved: "that the web search is next" },
  ])("asks no next vendor when others are typed right $order $saved is saved", async (given) => {
    answerProfiles(ROBIN_ON_LINKEDIN);
    const lead = await seedLead(product, AT_ORBIT);
    await click(lead);
    const save = repositories.lead.updateIfContactUnchanged.bind(repositories.lead);
    let saves = 0;
    const typeOthers = async (order: string): Promise<void> => {
      if (given.order === order && given.save === saves) {
        const data = { contactRequestedAt: null, editedName: "Kim Comet" };
        await prisma.lead.updateMany({ data });
      }
    };
    vi.spyOn(repositories.lead, "updateIfContactUnchanged").mockImplementation(async (...args) => {
      saves += 1;
      await typeOthers("before");
      const isSaved = await save(...args);
      await typeOthers("after");

      return isSaved;
    });
    await runJobs();

    expect(requestedUrls()).toEqual([X_ACCOUNT_URL]);
    await expect(read(lead)).resolves.toMatchObject({
      contact: { edited: { name: "Kim Comet" }, foundFrom: null },
    });
  });

  it("asks nobody when somebody is added right before the first request", async () => {
    const lead = await seedLead(product, AT_ORBIT);
    const reserve = repositories.providerUsage.reserveOrganizationCost.bind(
      repositories.providerUsage,
    );
    vi.spyOn(repositories.providerUsage, "reserveOrganizationCost").mockImplementationOnce(
      async (reservation) => {
        await prisma.lead.updateMany({ data: { contactSearchedAt: new Date(0) } });
        return reserve(reservation);
      },
    );

    await search(lead);

    expect(requestedUrls()).toEqual([]);
    await expect(paid()).resolves.toEqual([0]);
  });
});

describe("the limits of a click and of a month (integration)", () => {
  async function spend(costMicros: number): Promise<void> {
    await prisma.providerUsage.create({
      data: {
        costMicros,
        operation: contact.operation,
        productId: product.id,
        provider: "treg",
        units: 1,
      },
    });
  }

  it("says so at the monthly limit, and asks nobody", async () => {
    const lead = await seedLead(product, AT_ORBIT);
    await spend(contact.monthlyMaxMicros - contact.maxCostMicros);
    await expect(read(lead)).resolves.toMatchObject({ contactSearch: "available" });

    await spend(1);
    await expect(search(lead)).resolves.toMatchObject({ contactSearch: "limit_reached" });
    expect(requestedUrls()).toEqual([]);
  });

  it("asks no next vendor once the month is used up during a search", async () => {
    const lead = await seedLead(product, AT_ORBIT);
    await click(lead);
    routeFetch(X_ACCOUNT_URL, async () => {
      await spend(contact.monthlyMaxMicros - contact.maxCostMicros);
      return xAccountAnswer();
    });
    await spend(contact.maxCostMicros - 1000);
    await runJobs();

    expect(requestedUrls()).toEqual([X_ACCOUNT_URL]);
    await expect(read(lead)).resolves.toMatchObject({ contactSearch: "limit_reached" });
  });

  function breakSaving(brokenSave: number): () => void {
    const save = repositories.lead.updateIfContactUnchanged.bind(repositories.lead);
    let saves = 0;
    const saving = vi
      .spyOn(repositories.lead, "updateIfContactUnchanged")
      .mockImplementation(async (...args) => {
        saves += 1;

        if (saves === brokenSave) {
          throw new Error("D1 is down");
        }

        return save(...args);
      });

    return () => saving.mockRestore();
  }

  const answers = fc.record({
    account: fc.constantFrom("answers", "fails", "refuses"),
    brokenSave: fc.integer({ max: 5, min: 0 }),
    email: fc.constantFrom("answers", "fails", "refuses"),
    isRedelivered: fc.boolean(),
    leftMicros: fc.integer({ max: 40_000, min: 0 }),
    web: fc.constantFrom("answers", "fails", "refuses"),
  });

  const STOPPED_AFTER_ACCOUNT = {
    account: "answers",
    brokenSave: 2,
    email: "answers",
    isRedelivered: false,
    leftMicros: 40_000,
    web: "answers",
  };

  it("never reserves more than $0.013 for a click or $3 for an organization in 30 days", async () => {
    const reserve = repositories.providerUsage.reserveOrganizationCost.bind(
      repositories.providerUsage,
    );
    const reserved = new Map<string, number>();
    vi.spyOn(repositories.providerUsage, "reserveOrganizationCost").mockImplementation(
      async (reservation) => {
        const isReserved = await reserve(reservation);

        if (isReserved) {
          reserved.set(reservation.id, reservation.maxCostMicros);
        }

        return isReserved;
      },
    );

    const respond = (how: string, answer: () => Response) => async () => {
      if (how === "fails") {
        throw new Error("socket hang up");
      }

      return how === "answers"
        ? answer()
        : new Response(null, {
            headers: { "X-Credits-Used": "0", "X-Treg-Error": "1" },
            status: httpStatus.TOO_MANY_REQUESTS,
          });
    };

    await fc.assert(
      fc.asyncProperty(answers, async (given) => {
        await startOver();
        await spend(contact.monthlyMaxMicros - given.leftMicros);
        routeFetch(X_ACCOUNT_URL, respond(given.account, xAccountAnswer));
        routeFetch(SEARCH_URL, respond(given.web, profilesAnswer));
        routeFetch(EMAIL_FINDER_URL, respond(given.email, emailAnswer));
        const lead = await seedLead(product, AT_ORBIT);

        for (let clicks = 0; clicks < 3; clicks += 1) {
          reserved.clear();
          await click(lead);
          const jobs = sentJobs.splice(0);
          const restoreSaving = breakSaving(given.brokenSave);
          await deliverJobs(jobs);
          restoreSaving();
          await deliverJobs(given.isRedelivered ? [...jobs, ...jobs] : jobs);

          const clickMicros = [...reserved.values()].reduce((sum, micros) => sum + micros, 0);
          const monthMicros = (await paid()).reduce((sum, micros) => sum + micros, 0);
          expect(clickMicros).toBeLessThanOrEqual(13_000);
          expect(monthMicros).toBeLessThanOrEqual(3_000_000);
        }
      }),
      { examples: [[STOPPED_AFTER_ACCOUNT]], numRuns: 16 },
    );
  }, 120_000);
});
