import {
  type LeadStatus,
  type Prisma,
  prisma,
  type Product,
  repositories,
  type SignalKind,
  type SignalSource,
} from "@huglead/db";
import { disconnectDatabase, remoteDatabaseId } from "@huglead/db/node";
import { time } from "@huglead/shared/constants";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { leadKeysOf } from "../src/engine/lead-keys.js";
import { photoFolder } from "../src/engine/person-photos.js";
import { isReadableLinkedIn, isXPerson } from "../src/engine/person.js";
import { env } from "../src/env.js";
import { publicImageUrl } from "../src/lib/web/public-image-url.js";
import { storageService } from "../src/services/storage.service.js";

type Portrait = "bakery" | "greg" | "megan" | "rachel";

interface SeededMail {
  subject: string;
  text: string;
}

interface SeededPerson {
  bio?: string;
  company?: string;
  email?: string;
  handle: string;
  linkedinUrl?: string;
  location?: string;
  mail?: SeededMail;
  name: string;
  photo?: Portrait;
  role?: string;
  signals?: number;
  source: SignalSource;
  status: LeadStatus;
}

interface SeededSignal {
  kind: SignalKind;
  text: string;
  whyNow: string;
}

const USAGE = "Usage: ./dx.sh bun run --cwd apps/api seed:leads <organization slug>";
const PLACEHOLDER_ACCOUNT = "0123456789abcdef0123456789abcdef";
const HIGHEST_SCORE = 97;
const LOWEST_SCORE = 62;
const COMPANY_ONLY = { domain: "tern-logistics.example", name: "Tern Logistics" };

type SeededCompany = Pick<
  Prisma.CompanyUncheckedCreateInput,
  "description" | "industry" | "linkedinUrl" | "location" | "size" | "xUrl"
> & { domain: string };

const COMPANIES: Readonly<Record<string, SeededCompany>> = {
  "Alder Studio": {
    description:
      "Alder Studio designs and builds brands for food companies across Europe. The team runs research, naming, packaging and the shop itself, and stays on after the launch to test what sells.",
    domain: "alder-studio.example",
    industry: "Design Services",
    linkedinUrl: "https://www.linkedin.com/company/alder-studio-seeded",
    location: "Porto, Portugal",
    size: "11-50",
    xUrl: "https://x.com/alderstudio_seeded",
  },
  [COMPANY_ONLY.name]: {
    description: "Moves chilled goods by rail.",
    domain: COMPANY_ONLY.domain,
    industry: "Freight and Logistics",
    size: "1001-5000",
  },
  Larkfield: { domain: "larkfield.example", size: "1" },
  "Okoro Bakes": {
    domain: "okoro-bakes.example",
    linkedinUrl: "https://www.linkedin.com/company/okoro-bakes-seeded",
    location: "Bristol, United Kingdom",
  },
};

const SIGNALS: readonly [SeededSignal, ...SeededSignal[]] = [
  {
    kind: "asking",
    text: [
      "What do you all use to find people who already need your product? \u{1F50E}",
      "I spend two hours a day reading posts and it does not scale.",
      "This is what I tried so far:",
      "1. A bought list. Half of them had left the company, and the other half never asked for anything.",
      "2. Alerts for keywords. Mostly noise \u{1F926}\u{1F3FD}",
      "3. An assistant who reads for me. Great, until she got a better job \u{1F44F}\u{1F3FD}",
      "What I want is simple: the person, what they wrote, and why it matters to us. Every morning, before the first coffee \u2615",
      "Who has solved this? \u{1F64F}",
    ].join("\n\n"),
    whyNow: "Asks for a tool to find buyers, and does it by hand today",
  },
  {
    kind: "complaining",
    text: "Third month in a row our outreach tool sent the same message to everybody. We are done with it.",
    whyNow: "Is about to leave the outreach tool they use",
  },
  {
    kind: "describing",
    text: "Our sales process right now: one spreadsheet, four tabs, and me copying names between them every Friday.",
    whyNow: "Runs sales from a spreadsheet by hand",
  },
  {
    kind: "engaging",
    text: `https://firstten.example/posts/finding-the-first-ten-customers?${"utm_source=newsletter&utm_medium=email&ref=".repeat(9)}end`,
    whyNow: "Is looking for the first ten customers",
  },
  {
    kind: "job_change",
    text: "Started as Head of Growth this month.",
    whyNow: "Started a new role this month",
  },
  {
    kind: "launch",
    text: "We launched today! Two years of work, and now we need people to hear about it.",
    whyNow: "Launched this week and needs an audience",
  },
  {
    kind: "funding",
    text: "Happy to share that we closed our seed round. Hiring for sales next.",
    whyNow: "Closed a seed round and builds a sales team",
  },
];

const PEOPLE: readonly SeededPerson[] = [
  {
    name: "Ines Moreira",
    handle: "ines-moreira",
    source: "linkedin",
    status: "ready",
    photo: "megan",
    role: "Head of Growth",
    company: "Alder Studio",
    location: "Porto, Portugal",
    signals: 7,
  },
  {
    name: "Osric Vane",
    handle: "osricvane",
    source: "x",
    status: "ready",
    photo: "greg",
    bio: "Building sevenhills.example We build products in parallel. Coffee, trains, small teams.",
    signals: 2,
  },
  {
    name: "bakery_owner_tam",
    handle: "bakery_owner_tam",
    source: "reddit",
    status: "ready",
    photo: "bakery",
    bio: "I bake at night and answer mail in the morning",
  },
  {
    name: "Tamsin Okoro",
    handle: "tamsin-okoro",
    source: "linkedin",
    status: "ready",
    photo: "rachel",
    email: "tamsin@okoro-bakes.example",
    mail: {
      subject: "Finding your next wholesale customers",
      text: "Hi Tamsin,\n\nYou wrote that you look for customers by hand. Most cafés say in public when they change their baker: a complaint about a late delivery, a new shop, a question in a local group.\n\nWe built something that reads those posts for you and tells you who to write to.\n\nWant to see a few for Bristol?",
    },
    role: "Founder and CEO",
    company: "Okoro Bakes",
    location: "Bristol, United Kingdom",
    signals: 2,
  },
  {
    name: "Alex Kim",
    handle: "alex-kim-sales",
    source: "linkedin",
    status: "ready",
    photo: "greg",
    role: "VP of Sales",
    company: "Larkfield",
    location: "Seoul, South Korea",
  },
  {
    name: "Alex Kim",
    handle: "alexkim_makes",
    source: "x",
    status: "ready",
    bio: "Indie maker. Two small apps, one large dog.",
    signals: 7,
  },
  {
    name: "Uğur Karaman",
    handle: "ACoAASeedUgurKaraman",
    linkedinUrl: "https://linkedin.com/in/u%c4%9fur-karaman",
    source: "linkedin",
    status: "ready",
    role: "Operations Director",
    company: "Karaman Tekstil",
    location: "Izmir, Türkiye",
    signals: 2,
  },
  {
    name: "Maximiliana Bartholomea von Hohenstaufen-Wittelsbach-Gutmann",
    handle: "maximiliana-von-hohenstaufen",
    source: "linkedin",
    status: "ready",
    photo: "megan",
    role: "Managing Director for Partnerships, Business Development and Special Projects",
    company: "Hohenstaufen Beteiligungsgesellschaft",
    location: "Munich, Bavaria, Germany",
  },
  {
    name: COMPANY_ONLY.name,
    handle: "",
    source: "web",
    status: "ready",
    company: COMPANY_ONLY.name,
  },
  { name: "quietfounder", handle: "quietfounder", source: "reddit", status: "ready" },
  {
    name: "tea_shop_ledger",
    handle: "tea_shop_ledger",
    source: "reddit",
    status: "ready",
    bio: "Tea, spreadsheets and linkedin.com/in/wren-castellan-seeded",
  },
  {
    name: "shipsitdaily",
    handle: "shipsitdaily_seeded",
    source: "x",
    status: "ready",
    bio: "Ships one small thing a day",
  },
  {
    name: "Mara Lindqvist",
    handle: "mara-lindqvist",
    source: "linkedin",
    status: "ready",
    photo: "rachel",
    role: "Marketing Lead",
    company: "Fjord Works",
    location: "Gothenburg, Sweden",
  },
  {
    name: "Dev Patel",
    handle: "devpatel_ships",
    linkedinUrl: "https://linkedin.com/in/dev-patel-ships",
    source: "x",
    status: "ready",
    photo: "greg",
    role: "Co-founder",
    company: "Shipwell",
    location: "Pune, India",
    signals: 2,
  },
  {
    name: "Noor Haddad",
    handle: "noor-haddad",
    source: "linkedin",
    status: "ready",
    bio: "Helping clinics answer the phone | ex-nurse | Mentor",
    location: "Amman, Jordan",
  },
  {
    name: "Piotr Zielinski",
    handle: "ACoAASeededPiotrZielinski",
    source: "linkedin",
    status: "ready",
    role: "Sales Manager",
    company: "Zielinski i Synowie",
  },
  {
    name: "Lena Fischer",
    handle: "lenafischer",
    source: "x",
    status: "new",
    bio: "Runs a two-person design studio",
  },
  {
    name: "Tomás Rivera",
    handle: "tomas-rivera",
    source: "linkedin",
    status: "new",
    photo: "greg",
    role: "Founder",
    company: "Rivera Foods",
    location: "Valencia, Spain",
  },
  { name: "late_invoices_again", handle: "late_invoices_again", source: "reddit", status: "new" },
  {
    name: "Grace Mwangi",
    handle: "grace-mwangi",
    source: "linkedin",
    status: "new",
    role: "Head of Partnerships",
    company: "Savanna Pay",
    location: "Nairobi, Kenya",
    signals: 2,
  },
  {
    name: "Hugo Bernard",
    handle: "hugo-bernard",
    source: "linkedin",
    status: "contacted",
    photo: "greg",
    role: "Owner",
    company: "Atelier Bernard",
    location: "Lyon, France",
    signals: 2,
  },
  {
    name: "Sofia Rossi",
    handle: "sofiarossi_",
    source: "x",
    status: "contacted",
    photo: "megan",
    bio: "Growth at a tiny startup. Notes at rossi.example",
  },
  {
    name: "crm_is_a_spreadsheet",
    handle: "crm_is_a_spreadsheet",
    source: "reddit",
    status: "contacted",
    bio: "Sales ops, slowly",
  },
  {
    name: "Emeka Obi",
    handle: "emeka-obi",
    source: "linkedin",
    status: "contacted",
    role: "Commercial Director",
    company: "Obi Freight",
    location: "Lagos, Nigeria",
  },
  {
    name: "Yuki Tanaka",
    handle: "yuki-tanaka",
    source: "linkedin",
    status: "replied",
    photo: "rachel",
    role: "Product Lead",
    company: "Hinoki Labs",
    location: "Osaka, Japan",
    signals: 7,
  },
  {
    name: "Jonas Weber",
    handle: "jonasweber",
    source: "x",
    status: "replied",
    bio: "CTO, two exits, one bakery",
  },
  {
    name: "Clara Jensen",
    handle: "clara-jensen",
    source: "linkedin",
    status: "meeting",
    photo: "megan",
    role: "Chief Revenue Officer",
    company: "Nordhavn",
    location: "Copenhagen, Denmark",
    signals: 2,
  },
  {
    name: "one_person_agency",
    handle: "one_person_agency",
    source: "reddit",
    status: "meeting",
    photo: "bakery",
  },
  {
    name: "Rafael Costa",
    handle: "rafael-costa",
    source: "linkedin",
    status: "won",
    role: "Founder",
    company: "Costa e Filhos",
    location: "Recife, Brazil",
  },
  {
    name: "Amelia Grant",
    handle: "ameliagrant",
    source: "x",
    status: "won",
    photo: "rachel",
    role: "Head of Marketing",
    company: "Grantwell",
    signals: 2,
  },
  {
    name: "Viktor Novak",
    handle: "viktor-novak",
    source: "linkedin",
    status: "rejected",
    role: "Recruiter",
    company: "Novak Talent",
    location: "Brno, Czechia",
  },
  {
    name: "Priya Nair",
    handle: "priyanair",
    source: "x",
    status: "rejected",
    bio: "Student. Reads about startups",
  },
  { name: "free_tools_only", handle: "free_tools_only", source: "reddit", status: "rejected" },
  {
    name: "Samuel Ortiz",
    handle: "samuel-ortiz",
    source: "linkedin",
    status: "hidden",
    role: "Teacher",
    company: "Ortiz Academy",
    location: "Quito, Ecuador",
  },
];

function profileUrlOf({ handle, source }: SeededPerson): string | null {
  switch (source) {
    case "linkedin":
      return `https://linkedin.com/in/${handle}`;
    case "x":
      return `https://x.com/${handle}`;
    case "reddit":
      return `https://reddit.com/user/${handle}`;
    case "web":
      return null;
  }
}

function pageOf({ handle, source }: SeededPerson, index: number): string {
  const id = String(index);

  switch (source) {
    case "linkedin":
      return `https://www.linkedin.com/posts/${handle}_seeded-activity-${id}`;
    case "x":
      return `https://x.com/${handle}/status/${id}`;
    case "reddit":
      return `https://www.reddit.com/r/smallbusiness/comments/seeded${id}/`;
    case "web":
      return `https://${COMPANY_ONLY.domain}/jobs/sales-manager`;
  }
}

function scoreOf(rank: number): number {
  const step = (HIGHEST_SCORE - LOWEST_SCORE) / (PEOPLE.length - 1);
  return Math.round(HIGHEST_SCORE - rank * step);
}

async function productOf(slug: string): Promise<Pick<Product, "id" | "organizationId">> {
  const organization = await prisma.organization.findUnique({
    where: { slug },
    include: { product: true },
  });

  if (organization === null) {
    throw new Error(`No organization has the slug "${slug}".`);
  }

  if (organization.product !== null) {
    return organization.product;
  }

  const product = await prisma.product.create({
    data: {
      organizationId: organization.id,
      url: "https://seeded.example",
      name: "Seeded",
      offer: "Finds people who already ask for what you sell",
      status: "ready",
      competitors: [],
    },
  });
  await prisma.campaign.update({
    where: { id: product.id },
    data: { icp: "Founders and sales leads of small companies" },
  });

  return product;
}

async function seedCompany(name: string): Promise<string | null> {
  const company = COMPANIES[name];

  if (company === undefined) {
    return null;
  }

  const data = { ...company, brandCheckedAt: new Date(), enrichedAt: new Date(), name };
  const { id } = await repositories.company.findOrCreate({ domain: company.domain });
  await prisma.company.update({ data, where: { id } });

  return id;
}

async function upload(personId: string, portrait: Portrait): Promise<string> {
  const file = `../../web/src/components/landing/photos/portrait-${portrait}.jpg`;
  const key = `${photoFolder(personId)}/${randomUUID()}.jpg`;
  await storageService.putPublicObject(
    key,
    await readFile(new URL(file, import.meta.url)),
    "image/jpeg",
  );

  return publicImageUrl(key);
}

async function seedPerson(person: SeededPerson, profileUrl: string): Promise<string> {
  const { bio, company, email, linkedinUrl = profileUrl, location, name, photo, role } = person;
  const data = {
    company: company ?? null,
    companyId: company === undefined ? null : await seedCompany(company),
    email: email ?? null,
    enrichedAt: new Date(),
    headline: bio ?? null,
    linkedinUrl: isReadableLinkedIn(linkedinUrl) ? linkedinUrl : null,
    location: location ?? null,
    name,
    role: role ?? null,
    xUrl: isXPerson(profileUrl) ? profileUrl : null,
  };
  const { avatarUrl, id } = await prisma.person.upsert({
    where: { profileUrl },
    create: { ...data, profileUrl },
    update: data,
  });
  const hasStorage = env.R2_ACCOUNT_ID !== PLACEHOLDER_ACCOUNT;

  if (photo !== undefined && avatarUrl === null && hasStorage) {
    await prisma.person.update({
      where: { id },
      data: { avatarUrl: await upload(id, photo) },
    });
  }

  return id;
}

async function seedSignals(person: SeededPerson, rank: number) {
  const { bio, handle, name, signals = 1, source } = person;
  const isCompany = source === "web";
  const ids = [];

  for (let index = 0; index < signals; index += 1) {
    const { kind, text } = SIGNALS[(rank + index) % SIGNALS.length] ?? SIGNALS[0];
    const data = {
      kind: isCompany ? "hiring" : kind,
      url: pageOf(person, rank * SIGNALS.length + index),
      authorName: isCompany ? null : name,
      authorHandle: handle || null,
      authorProfileUrl: profileUrlOf(person),
      authorHeadline: bio ?? null,
      companyDomain: isCompany ? COMPANY_ONLY.domain : null,
      companyName: isCompany ? COMPANY_ONLY.name : null,
      text: isCompany ? "Hiring a Sales Manager who finds our next hundred customers." : text,
      postedAt: new Date(Date.now() - (rank + index * 30 + 1) * time.ONE_HOUR),
    } satisfies Partial<Prisma.SignalUncheckedCreateInput>;
    const externalId = `seeded:${String(rank)}:${String(index)}`;
    const { id } = await prisma.signal.upsert({
      where: { source_externalId: { source, externalId } },
      create: { ...data, externalId, source },
      update: data,
    });
    ids.push(id);
  }

  return ids;
}

function messageFields({
  mail,
  name,
  source,
  status,
}: SeededPerson): Partial<Prisma.LeadUncheckedCreateInput> {
  if (status === "new" || status === "hidden" || source === "web") {
    return {};
  }

  const [firstName = name] = name.split(" ");
  const text = `Hi ${firstName}, saw your post about finding customers by hand. We built something that reads those posts for you. Want a short look?`;
  const isSent = ["contacted", "replied", "meeting", "won"].includes(status);

  return {
    channel: "direct",
    messages: {
      direct: { subject: null, templateVersion: 1, text },
      ...(mail !== undefined && { email: { ...mail, templateVersion: 1 } }),
    },
    ...(isSent && { sentChannel: "direct", sentText: text }),
    ...(status === "rejected" && { rejectionCode: "wrong_role" }),
  };
}

function keysOf({
  bio,
  company,
  name,
  role,
  source,
}: SeededPerson): Pick<Prisma.LeadUncheckedCreateInput, "companyKey" | "contactKey" | "searchKey"> {
  return leadKeysOf({
    company: source === "web" ? COMPANY_ONLY.name : (company ?? null),
    contact: name,
    position: role ?? bio ?? null,
  });
}

async function seedLead(
  { id: productId, organizationId }: Pick<Product, "id" | "organizationId">,
  person: SeededPerson,
  rank: number,
): Promise<void> {
  const profileUrl = profileUrlOf(person);
  const personKey = profileUrl ?? `company:${COMPANY_ONLY.domain}`;
  const personId = profileUrl === null ? null : await seedPerson(person, profileUrl);
  const signalIds = await seedSignals(person, rank);
  const score = scoreOf(rank);

  await prisma.signalGrade.deleteMany({ where: { productId, signalId: { in: signalIds } } });
  await prisma.lead.deleteMany({ where: { productId, personKey } });
  const createdAt = new Date(Date.now() - rank * 5 * time.ONE_HOUR);
  const { id: leadId } = await prisma.lead.create({
    data: {
      createdAt,
      ...keysOf(person),
      messages: {},
      organizationId,
      personId,
      personKey,
      productId,
      campaignId: productId,
      status: person.status,
      topScore: score,
      topSignalId: signalIds[0],
      ...messageFields(person),
    },
  });

  if (person.status !== "new" && person.status !== "hidden") {
    await prisma.leadEvent.create({ data: { createdAt, leadId, organizationId, type: "ready" } });
  }

  await prisma.signalGrade.createMany({
    data: signalIds.map((signalId, index) => {
      const { kind, whyNow } = SIGNALS[(rank + index) % SIGNALS.length] ?? SIGNALS[0];
      const isCompany = person.source === "web";

      return {
        gradedAt: new Date(),
        kind: isCompany ? "hiring" : kind,
        leadId,
        organizationId,
        productId,
        campaignId: productId,
        score: Math.max(score - index * 3, 40),
        signalId,
        whyNow: isCompany ? "Hires for sales this month" : whyNow,
      };
    }),
  });
}

async function run([slug]: readonly string[]): Promise<void> {
  if (remoteDatabaseId !== null) {
    throw new Error("This only writes to the local database. Unset the Cloudflare variables.");
  }

  if (slug === undefined) {
    throw new Error(USAGE);
  }

  const product = await productOf(slug);
  await seedCompany(COMPANY_ONLY.name);

  for (const [rank, person] of PEOPLE.entries()) {
    await seedLead(product, person, rank);
  }

  const photos = await prisma.person.count({
    where: { avatarUrl: { not: null }, leads: { some: { productId: product.id } } },
  });
  console.log(
    `Seeded ${String(PEOPLE.length)} leads for "${slug}", ${String(photos)} with a photo.`,
  );
}

try {
  await run(process.argv.slice(2));
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  await disconnectDatabase();
}
