import type {
  LeadDetailsDto,
  LeadListDto,
  LeadSummaryDto,
  LeadUsageDto,
  OrganizationDto,
  SendingDto,
  SignalKind,
  SignalSource,
  XAccountsNotFoundDto,
} from "@huglead/shared/dtos";
import { hoursAgo } from "./clock";

export { DEMO_NOW, hoursAgo } from "./clock";

export interface PublicPost {
  ask?: string;
  author: string;
  comments: number;
  handle: string;
  hoursOld: number;
  id: string;
  likes: number;
  portrait?: string;
  source: Exclude<SignalSource, "web">;
  text: string;
}

export interface DemoLead {
  details: LeadDetailsDto;
  kind: SignalKind;
  post: PublicPost | null;
  source: SignalSource;
}

interface EarlierSignal {
  hoursOld: number;
  kind: SignalKind;
  text: string;
}

interface LeadInput {
  company: string | null;
  earlier?: readonly EarlierSignal[];
  hoursOld: number;
  industry?: string;
  kind: SignalKind;
  location?: string;
  message: string;
  name: string;
  post: PublicPost | null;
  role: string | null;
  score: number;
  signalText?: string;
  source: SignalSource;
  whyNow: string;
}

const portraits = {
  greg: new URL(
    "../../../../apps/web/src/components/landing/photos/portrait-greg.jpg",
    import.meta.url,
  ).href,
  megan: new URL(
    "../../../../apps/web/src/components/landing/photos/portrait-megan.jpg",
    import.meta.url,
  ).href,
  rachel: new URL(
    "../../../../apps/web/src/components/landing/photos/portrait-rachel.jpg",
    import.meta.url,
  ).href,
};

export const organization: OrganizationDto = {
  accessState: "normal",
  createdAt: hoursAgo(240),
  id: "0d9f5c1e-6a57-4a35-9a5e-5c1a3a5d1f00",
  logoUrl: null,
  name: "Routewell",
  onboardingRequired: false,
  slug: "routewell",
  viewerRole: "owner",
};

export const leadUsage: LeadUsageDto = { found: 7, license: null, limit: null };

export const sending: SendingDto = { status: "off" };

export const xAccountsNotFound: XAccountsNotFoundDto = { competitors: [], own: [] };

const SOURCE_SITES: Record<SignalSource, string> = {
  linkedin: "https://linkedin.com/in/example-",
  reddit: "https://reddit.com/user/",
  web: "https://news.example/",
  x: "https://x.com/",
};

function slugOf(name: string): string {
  return name
    .toLowerCase()
    .replace(/^u\//u, "")
    .replace(/[^a-z_]+/gu, "-");
}

function leadId(index: number, part: number): string {
  const tail = (index * 16 + part).toString(16).padStart(12, "0");
  return `7c2e4b1a-3f60-4d8e-8b21-${tail}`;
}

const campaign: LeadSummaryDto["campaign"] = {
  id: "7c2e4b1a-3f60-4d8e-8b21-0000000fffff",
  name: "Main campaign",
};

function buildLead(input: LeadInput, index: number): DemoLead {
  const { company, earlier = [], hoursOld, industry, kind, location, message, name } = input;
  const { post, role, score, signalText, source, whyNow } = input;
  const username = slugOf(name);
  const profileUrl = `${SOURCE_SITES[source]}${username}`;
  const profile = { url: profileUrl, username };
  const text = post?.text ?? signalText ?? null;

  return {
    details: {
      campaign,
      company,
      companyDetails:
        company === null
          ? null
          : {
              description: null,
              industry: industry ?? null,
              linkedinUrl: null,
              location: null,
              logoUrl: null,
              name: company,
              size: "11-50",
              website: null,
              xUrl: null,
            },
      companyLogoUrl: null,
      companyLookup: null,
      contact: {
        canTypeCompany: company === null,
        edited: {
          company: null,
          email: null,
          linkedinUrl: null,
          location: null,
          name: null,
          position: null,
          xUrl: null,
        },
        email: null,
        emailAt: null,
        foundFrom: null,
        foundThrough: null,
        isCompanyOnly: false,
        site: null,
        suggestedProfileUrl: null,
      },
      contactSearch: null,
      draft: null,
      foundAt: hoursAgo(hoursOld),
      hasPerson: source !== "web",
      id: leadId(index, 0),
      location: location ?? null,
      messages: [
        {
          channel: source === "x" ? "reply" : "direct",
          sendTo: profileUrl,
          sent: false,
          subject: null,
          text: message,
        },
      ],
      name,
      photoUrl: null,
      profiles: {
        linkedin: source === "linkedin" ? profile : null,
        reddit: source === "reddit" ? profile : null,
        x: source === "x" ? profile : null,
      },
      rejectionCode: null,
      rejectionReason: null,
      role,
      score,
      signals: [
        {
          id: leadId(index, 1),
          kind,
          postedAt: hoursAgo(post?.hoursOld ?? hoursOld + 1),
          source,
          text,
          url: `${profileUrl}/post`,
          whyNow,
        },
        ...earlier.map((signal, place) => ({
          id: leadId(index, place + 2),
          kind: signal.kind,
          postedAt: hoursAgo(signal.hoursOld),
          source,
          text: signal.text,
          url: `${profileUrl}/post-${String(place + 2)}`,
          whyNow: null,
        })),
      ],
      status: "ready",
      templateIssue: null,
      whyNow,
    },
    kind,
    post,
    source,
  };
}

const LEAD_INPUTS = {
  rachel: {
    company: "Brindlewick Cargo",
    earlier: [
      {
        hoursOld: 140,
        kind: "describing",
        text: "Two hours of route planning before every shift.",
      },
      { hoursOld: 330, kind: "hiring", text: "We are hiring a dispatcher for our Portland depot." },
    ],
    hoursOld: 2,
    industry: "Logistics and transport",
    kind: "asking",
    location: "Portland, United States",
    message: "Hi Rachel,\nwe can replace that route spreadsheet.\nWant to see how?",
    name: "Rachel Bennett",
    post: {
      ask: "What can replace it?",
      author: "Rachel Bennett",
      comments: 14,
      handle: "Operations manager at Brindlewick Cargo",
      hoursOld: 3,
      id: "rachel",
      likes: 38,
      portrait: portraits.rachel,
      source: "linkedin",
      text: "Our delivery routes live in a spreadsheet and it breaks every Monday. What can replace it?",
    },
    role: "Operations manager",
    score: 94,
    source: "linkedin",
    whyNow: "Asks what can replace the route spreadsheet.",
  },
  greg: {
    company: "Fennimore Flowers",
    hoursOld: 4,
    industry: "Retail",
    kind: "asking",
    location: "Columbus, United States",
    message: "Hi Greg,\nwe plan twelve drops in one go.\nWant to try it?",
    name: "Greg Sullivan",
    post: {
      ask: "simple way to plan twelve drops",
      author: "Greg Sullivan",
      comments: 9,
      handle: "Owner at Fennimore Flowers",
      hoursOld: 5,
      id: "greg",
      likes: 21,
      portrait: portraits.greg,
      source: "linkedin",
      text: "Is there a simple way to plan twelve drops a day?",
    },
    role: "Owner",
    score: 91,
    source: "linkedin",
    whyNow: "Asks for a simple way to plan twelve drops a day.",
  },
  dispatcher: {
    company: null,
    hoursOld: 6,
    kind: "asking",
    message: "Hi, our route planner is made for teams your size. Want to see it?",
    name: "u/example_dispatcher",
    post: {
      ask: "Looking for a route planner that works for just four vans.",
      author: "u/example_dispatcher",
      comments: 27,
      handle: "r/smallbusiness",
      hoursOld: 7,
      id: "dispatcher",
      likes: 46,
      source: "reddit",
      text: "Looking for a route planner that works for just four vans. I text each driver their stops every morning.",
    },
    role: null,
    score: 89,
    source: "reddit",
    whyNow: "Wants to stop texting each driver their stops every morning.",
  },
  megan: {
    company: "Self-employed",
    hoursOld: 9,
    kind: "complaining",
    message: "Hi Megan,\nour price stays flat.\nWant a look?",
    name: "Megan Walsh",
    post: {
      ask: "Open to ideas.",
      author: "Megan Walsh",
      comments: 11,
      handle: "@example_megan",
      hoursOld: 10,
      id: "megan",
      likes: 52,
      portrait: portraits.megan,
      source: "x",
      text: "Our courier app doubled its price. Open to ideas.",
    },
    role: "Courier",
    score: 86,
    source: "x",
    whyNow: "Their courier app doubled its price, so they want a new one.",
  },
  laura: {
    company: "Tidewater Meals",
    hoursOld: 22,
    industry: "Food and drink",
    kind: "describing",
    location: "Charleston, United States",
    message:
      "Hi Laura, you can send every driver their stops at once with our route planner. Want to see it?",
    name: "Laura Chen",
    post: {
      ask: "There has to be a better way.",
      author: "Laura Chen",
      comments: 6,
      handle: "@example_laura",
      hoursOld: 23,
      id: "laura",
      likes: 33,
      source: "x",
      text: "I copy addresses into a map app, one by one, for every driver. There has to be a better way.",
    },
    role: "Founder",
    score: 82,
    source: "x",
    whyNow: "Copies every address into a map app by hand.",
  },
  daniel: {
    company: "Pinecrest Produce",
    hoursOld: 28,
    industry: "Agriculture and food",
    kind: "job_change",
    location: "Fresno, United States",
    message:
      "Hi Daniel, congratulations on the new role. We make a route planner for small delivery teams. Worth a look?",
    name: "Daniel Ortiz",
    post: null,
    role: "Head of logistics",
    score: 79,
    signalText: "Started a new role as Head of logistics at Pinecrest Produce",
    source: "linkedin",
    whyNow: "Started as head of logistics two weeks ago.",
  },
  bakery: {
    company: "Cooper & Lane Bakery",
    hoursOld: 47,
    industry: "Food and drink",
    kind: "hiring",
    location: "Boise, United States",
    message:
      "Hi, I saw you are hiring a dispatcher for a second depot. We make a route planner for small delivery teams. Could it help?",
    name: "Cooper & Lane Bakery",
    post: null,
    role: null,
    score: 74,
    signalText: "Cooper & Lane Bakery is hiring a dispatcher for its second depot.",
    source: "web",
    whyNow: "Is hiring a dispatcher for a second depot.",
  },
} satisfies Record<string, LeadInput>;

export type DemoLeadKey = keyof typeof LEAD_INPUTS;

export const leads: Record<DemoLeadKey, DemoLead> = {
  rachel: buildLead(LEAD_INPUTS.rachel, 1),
  greg: buildLead(LEAD_INPUTS.greg, 2),
  dispatcher: buildLead(LEAD_INPUTS.dispatcher, 3),
  megan: buildLead(LEAD_INPUTS.megan, 4),
  laura: buildLead(LEAD_INPUTS.laura, 5),
  daniel: buildLead(LEAD_INPUTS.daniel, 6),
  bakery: buildLead(LEAD_INPUTS.bakery, 7),
};

export const leadOrder: readonly DemoLead[] = [
  leads.rachel,
  leads.greg,
  leads.dispatcher,
  leads.megan,
  leads.laura,
  leads.daniel,
  leads.bakery,
];

export const noisePosts: readonly PublicPost[] = [
  {
    author: "Peter Hale",
    comments: 4,
    handle: "Product designer",
    hoursOld: 2,
    id: "noise-peter",
    likes: 17,
    source: "linkedin",
    text: "Three things I learned from my first marathon.",
  },
  {
    author: "u/example_gardener",
    comments: 31,
    handle: "r/gardening",
    hoursOld: 4,
    id: "noise-gardener",
    likes: 120,
    source: "reddit",
    text: "My tomatoes finally turned red. In December.",
  },
  {
    author: "Nora Fields",
    comments: 2,
    handle: "@example_nora",
    hoursOld: 1,
    id: "noise-nora",
    likes: 9,
    source: "x",
    text: "Monday needs a second coffee button.",
  },
  {
    author: "u/example_cyclist",
    comments: 18,
    handle: "r/cycling",
    hoursOld: 6,
    id: "noise-cyclist",
    likes: 64,
    source: "reddit",
    text: "Which gloves do you wear below zero?",
  },
  {
    author: "Oscar Reed",
    comments: 5,
    handle: "@example_oscar",
    hoursOld: 3,
    id: "noise-oscar",
    likes: 28,
    source: "x",
    text: "The new season is better than the first one.",
  },
  {
    author: "Hannah Cole",
    comments: 12,
    handle: "Recruiter",
    hoursOld: 8,
    id: "noise-hannah",
    likes: 73,
    source: "linkedin",
    text: "Happy to share that I passed my exam.",
  },
  {
    author: "u/example_baker",
    comments: 22,
    handle: "r/baking",
    hoursOld: 11,
    id: "noise-baker",
    likes: 88,
    source: "reddit",
    text: "First sourdough. Please be kind.",
  },
  {
    author: "Ivan Marsh",
    comments: 1,
    handle: "@example_ivan",
    hoursOld: 5,
    id: "noise-ivan",
    likes: 6,
    source: "x",
    text: "Lost my umbrella again. Third one this year.",
  },
];

export function summaryOf({ details, kind, source }: DemoLead): LeadSummaryDto {
  const { company, companyLogoUrl, foundAt, hasPerson, id, messages, name, photoUrl } = details;
  const { rejectionCode, rejectionReason, role, score, signals, status, whyNow } = details;

  return {
    campaign: details.campaign,
    company,
    companyLogoUrl,
    foundAt,
    hasPerson,
    id,
    lacksMessage: messages.length === 0,
    name,
    photoUrl,
    rejectionCode,
    rejectionReason,
    role,
    score,
    signal: { kind, source },
    signalCount: signals.length,
    status,
    whyNow,
  };
}

export function listOf(shown: readonly DemoLead[]): LeadListDto {
  const counts: LeadListDto["counts"] = {
    contacted: 0,
    hidden: 0,
    meeting: 0,
    new: 0,
    ready: 0,
    rejected: 0,
    replied: 0,
    won: 0,
  };

  for (const { details } of shown) {
    counts[details.status] += 1;
  }

  return {
    activity: "watching",
    campaigns: [campaign],
    counts,
    leads: shown.map(summaryOf),
    matching: counts,
    page: 1,
    pageSize: 25,
    setupIssue: null,
    total: shown.length,
  };
}
