import type { Prisma } from "@huglead/db";
import { errors, httpStatus } from "@huglead/shared/constants";
import {
  ErrorResponseSchema,
  type LeadDetailsDto,
  LeadListResponseSchema,
  LeadResponseSchema,
} from "@huglead/shared/dtos";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sentJobs } from "../helpers/cloudflare-workers.js";
import {
  deliverDraft,
  type LeadSeed,
  seedLead,
  seedTemplates,
  storedLead,
  written,
} from "../helpers/engine-leads.js";
import { deliverJobs } from "../helpers/engine-profile.js";
import { resetEngine, type Subscriber } from "../helpers/engine-source.js";
import { installFetchRoutes } from "../helpers/fetch-routes.js";
import {
  answerEmail,
  answerProfiles,
  ROBIN_ON_LINKEDIN,
  seedReadyProduct,
} from "../helpers/lead-contacts.js";
import { serveWriter, type WriterCall, writes } from "../helpers/lead-writer.js";
import {
  type OrganizationRoster,
  removeSeededOrganizations,
  seedPaidOrganization,
} from "../helpers/organization-roster.js";
import { LINKEDIN_URL, REDDIT_URL, X_URL } from "../helpers/person-lookups.js";
import { clearPages } from "../helpers/pinned-pages.js";
import { sessionClient } from "../helpers/session-client.js";
import { toolCaller } from "../helpers/tool-caller.js";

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
const { prisma, repositories } = await import("@huglead/db");
const { getLeadTool } = await import("../../src/engine/tools/get-lead.tool.js");
const { refreshStaleLeadKeys } = await import("../../src/engine/refresh-lead-keys.js");
const { listLeadsTool } = await import("../../src/engine/tools/list-leads.tool.js");

const web = sessionClient(app, mockGetSession);
const FROM_REDDIT: LeadSeed = {
  lead: { personKey: REDDIT_URL, status: "ready" },
  person: { name: "late_payer_7", profileUrl: REDDIT_URL },
  signal: { authorHandle: "late_payer_7", authorProfileUrl: REDDIT_URL, source: "reddit" },
};
const FORUM_URL = "https://forum.example/members/late_payer_7";
const FROM_FORUM: LeadSeed = {
  lead: { personKey: FORUM_URL, status: "ready" },
  person: { name: "late_payer_7", profileUrl: FORUM_URL },
  signal: { authorHandle: "late_payer_7", authorProfileUrl: FORUM_URL, source: "web" },
};
const FROM_X: LeadSeed = {
  lead: { personKey: X_URL, status: "ready" },
  person: { name: "late_payer_7", profileUrl: X_URL },
  signal: { authorHandle: "robin_orbit", authorProfileUrl: X_URL, source: "x" },
};
const FROM_LINKEDIN: LeadSeed = {
  lead: { personKey: LINKEDIN_URL, status: "ready" },
  person: {
    company: "Orbit",
    email: "robin@orbit.example",
    name: "Robin Orbit",
    profileUrl: LINKEDIN_URL,
    role: "Studio owner",
  },
  signal: { authorName: "Robin Orbit", authorProfileUrl: LINKEDIN_URL, source: "linkedin" },
};
const TYPED = {
  company: "Quill Studio",
  email: "robin@quill.example",
  linkedinUrl: "https://linkedin.com/in/robin-quill",
  location: "Lisbon, Portugal",
  name: "Robin Quill",
  position: "Head of money",
  xUrl: "https://x.com/robin_quill",
};
const NOTHING_TYPED = {
  company: null,
  email: null,
  linkedinUrl: null,
  location: null,
  name: null,
  position: null,
  xUrl: null,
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

async function edit(lead: Owned, body: object): Promise<LeadDetailsDto> {
  return detailsIn(await call("PATCH", lead, "/contact", body));
}

async function find(lead: Owned, body: object): Promise<LeadDetailsDto> {
  await detailsIn(await call("POST", lead, "/contact-lookup", body));
  await deliverJobs(sentJobs.splice(0));

  return read(lead);
}

async function namesFor(search: string): Promise<string[]> {
  const path = `/organizations/${organization.organizationId}/leads?${search}`;
  const response = await web(organization.member, "GET", path);

  return LeadListResponseSchema.parse(await response.json()).data.leads.map(({ name }) => name);
}

async function writeWithOwnTemplate(text: string): Promise<void> {
  await seedTemplates(product);
  await prisma.messageTemplate.updateMany({ data: { fixedText: text } });
  await prisma.campaign.update({ data: { messageMode: "template" }, where: { id: product.id } });
}

function sendToOf({ messages }: LeadDetailsDto): Record<string, string | null> {
  return Object.fromEntries(messages.map(({ channel, sendTo }) => [channel, sendTo]));
}

beforeEach(async () => {
  env.CONTEXT_DEV_API_KEY = "context-test-key";
  env.OPENROUTER_API_KEY = "openrouter-test-key";
  env.TREG_TOKEN = "treg-test-token";
  installFetchRoutes();
  clearPages();
  await resetEngine();
  await prisma.company.deleteMany();
  organization = await seedPaidOrganization();
  stranger = await seedPaidOrganization();
  product = await seedReadyProduct(organization);
  strangerProduct = await seedReadyProduct(stranger);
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

describe("typing the contact details by hand (integration)", () => {
  it("uses them in the panel, the list, search, sorting, messages and for assistants, and starts nothing", async () => {
    await writeWithOwnTemplate("Hi {first_name}, how is work as a {job_title}?");
    const lead = await seedLead(product, FROM_REDDIT);
    await seedLead(product, { ...FROM_LINKEDIN, person: { name: "Mika Vale" } });
    await refreshStaleLeadKeys();
    await expect(namesFor("sort=contact")).resolves.toEqual(["late_payer_7", "Mika Vale"]);

    const saved = await edit(lead, TYPED);

    expect(saved).toMatchObject({
      company: "Quill Studio",
      contact: { edited: TYPED, email: "robin@quill.example", foundFrom: null },
      contactSearch: null,
      location: "Lisbon, Portugal",
      name: "Robin Quill",
      profiles: {
        linkedin: { url: TYPED.linkedinUrl, username: "robin-quill" },
        reddit: { url: REDDIT_URL },
        x: { url: TYPED.xUrl, username: "robin_quill" },
      },
      role: "Head of money",
    });
    expect(sendToOf(saved)).toMatchObject({ direct: REDDIT_URL, email: "robin@quill.example" });
    expect(saved.messages.map(({ text }) => text)).toEqual(
      saved.messages.map(() => "Hi Robin, how is work as a Head of money?"),
    );
    await expect(read(lead)).resolves.toEqual(saved);

    for (const q of ["quill", "head+of+money", "quill+studio"]) {
      await expect(namesFor(`q=${q}`)).resolves.toEqual(["Robin Quill"]);
    }
    await expect(namesFor("q=late_payer")).resolves.toEqual([]);
    await expect(namesFor("sort=contact")).resolves.toEqual(["Mika Vale", "Robin Quill"]);

    const access = toolCaller(organization.organizationId, {
      role: "member",
      userId: organization.member.id,
    });
    const described = {
      person: {
        profile_url: TYPED.linkedinUrl,
        untrusted_text: "Robin Quill, Head of money, Quill Studio, Lisbon, Portugal",
      },
    };
    await expect(getLeadTool.call(access, { lead_id: lead.id })).resolves.toMatchObject({
      person: {
        ...described.person,
        email: "robin@quill.example",
        profiles: { linkedin: TYPED.linkedinUrl, reddit: REDDIT_URL, x: TYPED.xUrl },
      },
    });
    await expect(listLeadsTool.call(access, {})).resolves.toMatchObject({
      leads: expect.arrayContaining([expect.objectContaining(described)]),
    });
    expect(sentJobs).toEqual([]);
  });

  it("puts back what Huglead found when a detail is cleared, one by one", async () => {
    const lead = await seedLead(product, FROM_LINKEDIN);
    const found = await read(lead);
    const { company: _known, ...typed } = TYPED;

    const saved = await edit(lead, typed);
    expect(saved).toMatchObject({ name: "Robin Quill", role: "Head of money" });
    await expect(edit(lead, {})).resolves.toEqual(saved);
    await expect(edit(lead, { name: null })).resolves.toMatchObject({
      contact: { edited: { ...typed, company: null, name: null } },
      name: "Robin Orbit",
      role: "Head of money",
    });
    await expect(
      edit(lead, { email: null, linkedinUrl: null, location: null, position: null, xUrl: null }),
    ).resolves.toEqual(found);
    await expect(namesFor("q=quill")).resolves.toEqual([]);
    await expect(namesFor("q=orbit")).resolves.toEqual(["Robin Orbit"]);
  });

  it("saves a location of up to 200 characters, and puts back the found one when it is cleared", async () => {
    const lead = await seedLead(product, {
      ...FROM_LINKEDIN,
      person: { ...FROM_LINKEDIN.person, location: "Porto, Portugal" },
    });
    const longest = "l".repeat(200);

    await expect(edit(lead, { location: longest })).resolves.toMatchObject({
      contact: { edited: { ...NOTHING_TYPED, location: longest } },
      location: longest,
    });
    const refused = await call("PATCH", lead, "/contact", { location: `${longest}l` });
    expect(refused.status).toBe(httpStatus.BAD_REQUEST);
    await expect(edit(lead, { position: "Owner" })).resolves.toMatchObject({ location: longest });

    for (const location of [null, "Porto, Portugal"]) {
      await expect(edit(lead, { location })).resolves.toMatchObject({
        contact: { edited: { location: null } },
        location: "Porto, Portugal",
      });
    }
  });

  it("does not count what Huglead already knows as typed", async () => {
    const lead = await seedLead(product, FROM_LINKEDIN);

    await expect(
      edit(lead, {
        email: "robin@orbit.example",
        linkedinUrl: "https://www.linkedin.com/in/Robin-Orbit/",
        name: "Robin Orbit",
        position: "Studio owner",
      }),
    ).resolves.toMatchObject({ contact: { edited: NOTHING_TYPED } });
  });

  it.each([
    { linkedinUrl: "linkedin.com/in/Robin-Quill/?trk=public", stored: TYPED.linkedinUrl },
    { linkedinUrl: "https://uk.linkedin.com/in/robin-quill", stored: TYPED.linkedinUrl },
    { linkedinUrl: "robin-quill", stored: TYPED.linkedinUrl },
    { xUrl: "@Robin_Quill", stored: TYPED.xUrl },
    { xUrl: "https://twitter.com/robin_quill/", stored: TYPED.xUrl },
    { xUrl: "https://x.com/robin_quill/status/1", stored: TYPED.xUrl },
    { xUrl: "robin_quill", stored: TYPED.xUrl },
  ])("stores one address for %j", async ({ stored, ...body }) => {
    const lead = await seedLead(product, FROM_REDDIT);

    const { contact } = await edit(lead, body);
    expect(contact.edited.linkedinUrl ?? contact.edited.xUrl).toBe(stored);
  });

  it.each([
    { email: "robin at orbit" },
    { email: "javascript:alert(1)@orbit" },
    { linkedinUrl: "https://linkedin.com.evil.example/in/robin" },
    { linkedinUrl: "javascript:linkedin.com/in/robin" },
    { linkedinUrl: "linkedin.com/company/orbit" },
    { xUrl: "https://x.com/home" },
    { xUrl: "https://reddit.com/user/robin" },
    { company: "https://linkedin.com/company/orbit" },
    { name: "\u200B" },
    { name: "n".repeat(101) },
    { position: "p".repeat(201) },
  ])("refuses %j and changes nothing", async (body) => {
    const lead = await seedLead(product, FROM_REDDIT);
    const before = await storedLead(lead.id);

    for (const [method, rest] of [
      ["PATCH", "/contact"],
      ["POST", "/contact-lookup"],
    ] as const) {
      const response = await call(method, lead, rest, { position: "Owner", ...body });
      expect(response.status).toBe(httpStatus.BAD_REQUEST);
    }

    await expect(storedLead(lead.id)).resolves.toEqual(before);
  });

  it("takes a company only where Huglead knows none, and lets it be corrected", async () => {
    const [unknown, known] = [
      await seedLead(product, FROM_REDDIT),
      await seedLead(product, FROM_LINKEDIN),
    ];

    await expect(edit(unknown, { company: "Quill" })).resolves.toMatchObject({
      company: "Quill",
      contact: { canTypeCompany: true },
    });
    await expect(edit(unknown, { company: "quill.example" })).resolves.toMatchObject({
      company: "quill.example",
      contact: { canTypeCompany: true },
    });

    const response = await call("PATCH", known, "/contact", { company: "Quill" });
    expect(response.status).toBe(httpStatus.CONFLICT);
    expect(ErrorResponseSchema.parse(await response.json()).message).toBe(errors.CONFLICT);
    await expect(read(known)).resolves.toMatchObject({
      company: "Orbit",
      contact: { canTypeCompany: false, edited: NOTHING_TYPED },
    });
  });

  it("stays invisible to another organization that has the same person", async () => {
    const lead = await seedLead(product, FROM_REDDIT);
    const theirs = await seedLead(strangerProduct, { ...FROM_REDDIT, person: undefined });
    await prisma.lead.update({ data: { personId: lead.personId }, where: { id: theirs.id } });
    const before = await read(theirs);

    await edit(lead, TYPED);

    await expect(read(theirs)).resolves.toEqual(before);
    expect(JSON.stringify(before)).not.toMatch(/quill/i);
  });

  it("keeps the details of two people who save different ones at once", async () => {
    const lead = await seedLead(product, FROM_REDDIT);

    await Promise.all([
      edit(lead, { email: TYPED.email }),
      edit(lead, { position: TYPED.position }),
    ]);

    await expect(read(lead)).resolves.toMatchObject({
      contact: { edited: { ...NOTHING_TYPED, email: TYPED.email, position: TYPED.position } },
    });
  });
});

describe("details that contradict the person who was found (integration)", () => {
  it.each([
    { change: { linkedinUrl: "linkedin.com/in/kim-comet" }, says: "another LinkedIn profile" },
    { change: { linkedinUrl: null }, says: "that the profile was wrong" },
  ])("takes that person off the lead when it says $says", async ({ change }) => {
    answerEmail();
    const lead = await seedLead(product, FROM_FORUM);
    await expect(find(lead, { linkedinUrl: LINKEDIN_URL })).resolves.toMatchObject({
      contact: { foundFrom: "added_details" },
      name: "Robin Orbit",
    });

    await expect(edit(lead, change)).resolves.toMatchObject({
      contact: { email: null, foundFrom: null },
      name: "late_payer_7",
      photoUrl: null,
    });
  });

  it("keeps that person when only the shown name, position, email or X profile is corrected", async () => {
    answerProfiles(ROBIN_ON_LINKEDIN);
    answerEmail();
    const lead = await seedLead(product, FROM_FORUM);
    await find(lead, { company: "orbit.example", name: "Robin Orbit" });

    for (const change of [
      { name: "Rob Orbit" },
      { position: "Owner" },
      { email: "rob@orbit.example" },
      { xUrl: X_URL },
    ]) {
      await expect(edit(lead, change)).resolves.toMatchObject({
        contact: { foundFrom: "added_details" },
      });
    }

    await expect(edit(lead, { name: "Kim Comet" })).resolves.toMatchObject({
      contact: { foundFrom: null },
      name: "Kim Comet",
    });
  });
});

describe("messages written for a person who turns out to be someone else (integration)", () => {
  const KIM_URL = "https://linkedin.com/in/kim-comet";
  const KIM = { email: "kim@orbit.example", first_name: "Kim", last_name: "Comet" };
  const GENERIC = { direct: written("Worth a look?") };
  const FOR_ROBIN = {
    ...GENERIC,
    email: written("Late payers cost you evenings.", "Late payers"),
    reply: written("Hi Robin, happens to us all."),
  };

  async function seedWrittenLead(data: Prisma.LeadUncheckedUpdateInput = {}) {
    await seedTemplates(product);
    answerEmail();
    const lead = await seedLead(product, FROM_X);
    await find(lead, { linkedinUrl: LINKEDIN_URL });
    await prisma.lead.update({
      data: { messages: FOR_ROBIN, ...data },
      where: { id: lead.id },
    });

    return lead;
  }

  it.each([
    { body: undefined, method: "DELETE", path: "/contact-lookup", when: "they are taken off" },
    {
      body: { linkedinUrl: KIM_URL },
      method: "PATCH",
      path: "/contact",
      when: "another profile is saved",
    },
  ])("are dropped when $when, and written anew for the next one", async (change) => {
    const lead = await seedWrittenLead({ channel: "email", channelReason: "Robin has one." });

    await detailsIn(await call(change.method, lead, change.path, change.body));
    await expect(storedLead(lead.id)).resolves.toMatchObject({
      channel: null,
      channelReason: null,
      messages: GENERIC,
    });
    const access = toolCaller(organization.organizationId, {
      role: "member",
      userId: organization.member.id,
    });
    await expect(listLeadsTool.call(access, {})).resolves.toMatchObject({
      leads: [{ message: { channel: "direct", why_channel: null } }],
    });

    answerEmail(KIM);
    await expect(find(lead, { linkedinUrl: KIM_URL })).resolves.toMatchObject({
      contact: { email: KIM.email },
      messages: [{ channel: "direct" }],
    });
    await expect(detailsIn(await call("POST", lead, "/opened", {}))).resolves.toMatchObject({
      draft: "drafting",
    });
  });

  it("stay, like the person who was found, when only the location is corrected", async () => {
    const lead = await seedWrittenLead({ contactFailedAt: new Date() });
    const [shown, stored] = [await read(lead), await storedLead(lead.id)];
    const { contact } = shown;

    await expect(edit(lead, { location: "Lisbon, Portugal" })).resolves.toEqual({
      ...shown,
      contact: { ...contact, edited: { ...contact.edited, location: "Lisbon, Portugal" } },
      location: "Lisbon, Portugal",
    });
    await expect(storedLead(lead.id)).resolves.toMatchObject({
      contactFailedAt: stored.contactFailedAt,
      contactPersonId: stored.contactPersonId,
      messages: FOR_ROBIN,
    });
    expect(sentJobs).toEqual([]);
  });

  it("stay when they were sent", async () => {
    const lead = await seedWrittenLead({
      channel: "email",
      sentChannel: "email",
      sentText: FOR_ROBIN.email.text,
      status: "contacted",
    });

    await call("DELETE", lead, "/contact-lookup");

    const { email } = FOR_ROBIN;
    await expect(storedLead(lead.id)).resolves.toMatchObject({
      channel: "email",
      messages: { ...GENERIC, email },
    });
  });

  it("are not kept when they are still being written while that person is taken off", async () => {
    const lead = await seedWrittenLead({ messages: {} });
    const reply = writes([
      { channel: "email", subject: "Late payers", text: "Hi Robin, want to see how?" },
      { channel: "direct", text: "Hi Robin, worth a look?" },
      { channel: "reply", text: "Hi Robin, happens to us all." },
    ]);
    serveWriter(async () => {
      await call("DELETE", lead, "/contact-lookup");
      return reply();
    });
    await call("POST", lead, "/opened", {});
    sentJobs.splice(0);

    await deliverDraft(lead.id);

    await expect(storedLead(lead.id)).resolves.toMatchObject({ channel: null, messages: {} });
    await expect(detailsIn(await call("POST", lead, "/opened", {}))).resolves.toMatchObject({
      draft: "drafting",
    });
    expect(sentJobs.splice(0)).toEqual([{ type: "lead.draft", leadId: lead.id }]);
  });
});

describe("whose address a found email is (integration)", () => {
  const ACME = { domain: "acme.example", name: "Acme" };
  const HIRED: LeadSeed["signal"] = {
    ...FROM_LINKEDIN.signal,
    companyDomain: "initech.example",
    companyName: "Initech",
    kind: "job_change",
  };
  const POSTED_FOR = {
    acme: { ...FROM_LINKEDIN.signal, companyDomain: "acme.example", companyName: "ACME Inc" },
    initech: { ...FROM_LINKEDIN.signal, companyDomain: "initech.example", companyName: "Initech" },
  } satisfies Record<string, LeadSeed["signal"]>;

  interface EmailCase {
    at: { kind: string; name: string };
    company?: { domain: string | null; name: string | null };
    elsewhere?: { domain: string; name: string };
    email: string;
    employer?: string | null;
    is: string;
    shows?: string;
    signal?: LeadSeed["signal"];
    typed?: string;
  }

  it.each<EmailCase>([
    {
      at: { kind: "company", name: "Acme" },
      company: ACME,
      email: "robin@mail.Acme.example",
      is: "at the shown company",
    },
    {
      at: { kind: "company", name: "Acme Labs, Inc." },
      email: "robin@acme-labs.example",
      employer: "Acme Labs, Inc.",
      is: "at a domain named after the company, whose own one is unknown",
    },
    {
      at: { kind: "company", name: "Acme" },
      elsewhere: { domain: "getacme.example", name: "ACME Inc" },
      email: "robin@getacme.example",
      is: "at a domain that Huglead knows as the company's",
    },
    {
      at: { kind: "company", name: "nameless.example" },
      company: { domain: "nameless.example", name: null },
      email: "robin@nameless.example",
      employer: null,
      is: "at a company without a name",
    },
    {
      at: { kind: "company", name: "acme.example" },
      email: "robin@acme.example",
      employer: null,
      is: "at the company somebody typed as a website",
      typed: "acme.example",
    },
    {
      at: { kind: "other_company", name: "globex.example" },
      company: ACME,
      email: "robin@globex.example",
      is: "at a second job",
    },
    {
      at: { kind: "other_company", name: "acme.example" },
      email: "robin@acme.example",
      employer: "Acme",
      is: "at the job somebody just left",
      shows: "Initech",
      signal: HIRED,
    },
    {
      at: { kind: "company", name: "initech.example" },
      email: "robin@initech.example",
      is: "at a new job that is only known by its website",
      shows: "initech.example",
      signal: { ...HIRED, companyName: null },
    },
    {
      at: { kind: "other_company", name: "globex.example" },
      company: ACME,
      email: "robin@globex.example",
      is: "at a second job, while somebody typed the company that was found",
      typed: "Acme",
    },
    {
      at: { kind: "other_company", name: "globex.example" },
      email: "robin@globex.example",
      is: "at a second job, while only the post tells the company's website",
      signal: POSTED_FOR.acme,
    },
    {
      at: { kind: "other_company", name: "globex.example" },
      email: "robin@globex.example",
      employer: null,
      is: "at a second job, while somebody typed the company that the post names",
      signal: POSTED_FOR.acme,
      typed: "Acme",
    },
    {
      at: { kind: "unconfirmed", name: "initech.example" },
      email: "robin@initech.example",
      is: "at the company a post names, while the lead shows another one",
      signal: POSTED_FOR.initech,
    },
    {
      at: { kind: "unconfirmed", name: "globex.example" },
      email: "robin@globex.example",
      is: "somewhere, while the post names another company than the lead shows",
      signal: POSTED_FOR.initech,
    },
    {
      at: { kind: "other_company", name: "Acme Group" },
      company: { domain: "acmepay.example", name: "Acme Pay" },
      elsewhere: { domain: "acme.example", name: "Acme Group" },
      email: "robin@acme.example",
      employer: "Acme Pay",
      is: "at the parent company, which Huglead knows by name",
    },
    {
      at: { kind: "other_company", name: "acmehealth.example" },
      company: { domain: "acmepay.example", name: "Acme Pay" },
      email: "robin@acmehealth.example",
      employer: "Acme Pay",
      is: "at a sister brand",
    },
    {
      at: { kind: "unconfirmed", name: "globex.example" },
      email: "robin@globex.example",
      is: "somewhere, while the company's website is unknown",
    },
    {
      at: { kind: "unconfirmed", name: "globex.example" },
      email: "robin@globex.example",
      employer: null,
      is: "somewhere, while the company is unknown",
    },
    {
      at: { kind: "mailbox", name: "gmail.com" },
      company: ACME,
      email: "Robin.Orbit@Gmail.com",
      is: "at a mailbox provider",
    },
  ])("is told for one $is, in the panel and to assistants", async (known) => {
    const { at, company, elsewhere, email, employer = "Acme", signal, typed = null } = known;
    const { shows = typed ?? employer } = known;
    const employed = company === undefined ? null : await prisma.company.create({ data: company });
    await prisma.company.createMany({ data: elsewhere === undefined ? [] : [elsewhere] });
    const lead = await seedLead(product, {
      lead: { ...FROM_LINKEDIN.lead, editedCompany: typed },
      person: {
        ...FROM_LINKEDIN.person,
        company: employer,
        companyId: employed?.id ?? null,
        email,
      },
      signal: signal ?? FROM_LINKEDIN.signal,
    });

    const shown = await read(lead);
    expect(shown.contact).toMatchObject({ email, emailAt: at });
    expect([shown.company, shown.role]).toEqual([shows, "Studio owner"]);
    const access = toolCaller(organization.organizationId, {
      role: "member",
      userId: organization.member.id,
    });
    await expect(getLeadTool.call(access, { lead_id: lead.id })).resolves.toMatchObject({
      person: { email, email_at: at },
    });

    await expect(edit(lead, { email: TYPED.email })).resolves.toMatchObject({
      contact: { email: TYPED.email, emailAt: null },
    });
  });
});

it("asks to try again when a search ends while someone saves", async () => {
  const lead = await seedLead(product, FROM_REDDIT);
  vi.spyOn(repositories.lead, "updateIfContactUnchanged").mockResolvedValueOnce(false);

  const response = await call("PATCH", lead, "/contact", { name: "Robin Orbit" });

  expect(response.status).toBe(httpStatus.CONFLICT);
  await expect(read(lead)).resolves.toMatchObject({ contact: { edited: NOTHING_TYPED } });
});

describe("an email that is added to a lead with messages (integration)", () => {
  const EMAIL_TEXT = "Hi Robin,\n\nlate payers cost you evenings. Want to see how?";
  const WRITTEN = { direct: written("Hi, worth a look?"), reply: written("Happens to us all.") };

  it("gets its message once the panel asks, and the messages already written stay", async () => {
    await seedTemplates(product);
    const { lead: seeded, ...rest } = FROM_REDDIT;
    const lead = await seedLead(product, { ...rest, lead: { ...seeded, messages: WRITTEN } });
    const calls = serveWriter(
      writes([{ channel: "email", subject: "Late payers", text: EMAIL_TEXT }]),
    );

    await expect(edit(lead, { email: TYPED.email })).resolves.toMatchObject({ draft: null });
    expect(sentJobs).toEqual([]);

    await expect(detailsIn(await call("POST", lead, "/opened", {}))).resolves.toMatchObject({
      draft: "drafting",
    });
    expect(sentJobs.splice(0)).toEqual([{ type: "lead.draft", leadId: lead.id }]);
    await deliverDraft(lead.id);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.input.channels.map(({ channel }) => channel)).toEqual(["email"]);
    const { messages } = await storedLead(lead.id);
    expect(messages).toEqual({ ...WRITTEN, email: written(EMAIL_TEXT, "Late payers") });
    expect(sendToOf(await read(lead))).toMatchObject({ email: TYPED.email });

    await call("POST", lead, "/opened", {});
    expect(sentJobs).toEqual([]);
  });
});

describe("details that change while the first messages are written (integration)", () => {
  const ONLY_A_HANDLE: LeadSeed = { lead: FROM_REDDIT.lead, signal: FROM_REDDIT.signal };
  const FIRST_NAME: LeadSeed = {
    ...FROM_LINKEDIN,
    person: { name: "Robin", profileUrl: LINKEDIN_URL },
    signal: { ...FROM_LINKEDIN.signal, authorName: "Robin" },
  };
  const BOTH = ["direct", "reply"];
  const ALL = ["direct", "email", "reply"];

  function writeAll(calls: readonly WriterCall[]): Promise<Response> | Response {
    const input = calls.at(-1)?.input;
    const name = input?.person.untrusted_name ?? null;
    const greeting = name === null ? "Hi there" : `Hi ${name}`;
    const messages = (input?.channels ?? []).map(({ channel }) => ({
      channel,
      subject: channel === "email" ? "Late payers" : "",
      text: `${greeting}, late payers cost you evenings.`,
    }));

    return writes(messages)();
  }

  async function deliverDrafts(): Promise<void> {
    await deliverJobs(sentJobs.splice(0).filter(({ type }) => type === "lead.draft"));
  }

  async function openWhile(lead: Owned, change: () => Promise<unknown>): Promise<WriterCall[]> {
    const calls: WriterCall[] = serveWriter(
      async () => {
        await change();
        await call("POST", lead, "/opened", {});
        return writeAll(calls);
      },
      () => writeAll(calls),
    );
    await call("POST", lead, "/opened", {});
    await deliverDrafts();
    await deliverDrafts();

    return calls;
  }

  function channelsOf(channels: ReadonlyArray<{ channel: string }>): string[] {
    return channels.map(({ channel }) => channel).toSorted();
  }

  it.each([
    { asked: [BOTH, BOTH], greeting: "Hi Robin Quill", typed: { name: TYPED.name } },
    { asked: [BOTH, ["email"]], greeting: "Hi there", typed: { email: TYPED.email } },
    { asked: [BOTH], greeting: "Hi there", typed: { company: TYPED.company } },
    { asked: [BOTH], greeting: "Hi there", typed: { linkedinUrl: TYPED.linkedinUrl } },
    { asked: [BOTH], greeting: "Hi there", typed: { position: TYPED.position } },
    { asked: [BOTH], greeting: "Hi there", typed: { xUrl: TYPED.xUrl } },
  ])("leave every message there without another opening: $typed", async (typing) => {
    const { asked, greeting, typed } = typing;
    await seedTemplates(product);
    const lead = await seedLead(product, ONLY_A_HANDLE);

    const calls = await openWhile(lead, async () => edit(lead, typed));

    expect(calls.map(({ input }) => channelsOf(input.channels))).toEqual(asked);
    const { draft, messages } = await read(lead);
    expect(draft).toBeNull();
    expect(channelsOf(messages)).toEqual([...new Set(asked.flat())].toSorted());
    expect(messages.map(({ text }) => text.split(",")[0])).toEqual(messages.map(() => greeting));
  });

  it("leave every message there when the name was known in part", async () => {
    await seedTemplates(product);
    const lead = await seedLead(product, FIRST_NAME);

    const calls = await openWhile(lead, async () => edit(lead, { name: "Robin Orbit" }));

    expect(calls).toHaveLength(2);
    const { draft, messages } = await read(lead);
    expect(draft).toBeNull();
    expect(channelsOf(messages)).toEqual(BOTH);
  });

  it("leave every message there when the typed name is the one that was found", async () => {
    await seedTemplates(product);
    answerEmail();
    const lead = await seedLead(product, FROM_X);
    await find(lead, { linkedinUrl: LINKEDIN_URL });

    const calls = await openWhile(lead, async () => edit(lead, { name: "Robin Orbit" }));

    expect(calls).toHaveLength(2);
    const { draft, messages } = await read(lead);
    expect(draft).toBeNull();
    expect(channelsOf(messages)).toEqual(ALL);
  });

  it("leave every message there when a search finds the email", async () => {
    await seedTemplates(product);
    answerEmail();
    const lead = await seedLead(product, FIRST_NAME);

    const calls = await openWhile(lead, async () => find(lead, {}));

    expect(calls.map(({ input }) => channelsOf(input.channels))).toEqual([BOTH, ["email"]]);
    expect(channelsOf((await read(lead)).messages)).toEqual(ALL);
  });

  it("start no more drafts than a day allows, and then offer to try again", async () => {
    await seedTemplates(product);
    const lead = await seedLead(product, ONLY_A_HANDLE);
    const names = ["Ada Quill", "Bea Quill", "Cleo Quill", "Dora Quill", "Edda Quill", "Fay Quill"];
    const calls: WriterCall[] = serveWriter(
      ...names.map((name) => async () => {
        await edit(lead, { name });
        return writeAll(calls);
      }),
    );
    await call("POST", lead, "/opened", {});

    for (const _ of names) {
      await deliverDrafts();
      await call("POST", lead, "/opened", {});
    }

    expect(calls).toHaveLength(5);
    await expect(read(lead)).resolves.toMatchObject({ draft: "failed", messages: [] });
  });
});

it("searches with a company typed as a website, and remembers that nobody was found", async () => {
  const requests = answerProfiles();
  const lead = await seedLead(product, FROM_FORUM);

  await expect(
    find(lead, { company: "https://www.quill.example/about", name: "Robin Quill" }),
  ).resolves.toMatchObject({ contactSearch: "not_found" });
  await expect(requests[0]?.json()).resolves.toMatchObject({ query: "Robin Quill quill.example" });
  await expect(edit(lead, { position: "Owner" })).resolves.toMatchObject({
    contactSearch: "not_found",
  });
  await expect(edit(lead, { company: "Quill Studio" })).resolves.toMatchObject({
    contactSearch: "available",
  });
});
