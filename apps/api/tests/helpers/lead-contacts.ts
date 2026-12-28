import { prisma } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { storedLead } from "./engine-leads.js";
import { answerFetch } from "./fetch-routes.js";
import type { OrganizationRoster } from "./organization-roster.js";
import {
  EMAIL_FINDER_URL,
  LINKEDIN_URL,
  PEOPLE_AT_COMPANY_URL,
  PEOPLE_ENRICH_URL,
  X_URL,
} from "./person-lookups.js";

export const PHOTO = "https://media.context.dev/robin.png";

export const ROBIN_ANSWER = {
  name: { full: "Robin Orbit" },
  avatar_url: PHOTO,
  current_role: {
    title: "Operations Director",
    organization: { name: "Orbit", domain: "orbit.example" },
  },
  email: "robin@orbit.example",
  location: { display: "Lisbon, Portugal" },
  phone: "+351 555 0100",
  social_urls: [LINKEDIN_URL, X_URL],
};

export function answerContact(person: object = {}, score = 95): Request[] {
  return answerFetch(PEOPLE_ENRICH_URL, () =>
    Response.json(
      { match: { status: "candidate", score, person: { ...ROBIN_ANSWER, ...person } } },
      { headers: { "X-Credits-Used": "20" } },
    ),
  );
}

export function answerNobody(): Request[] {
  return answerFetch(PEOPLE_ENRICH_URL, () =>
    Response.json(
      { match: { status: "not_found", score: null, person: null } },
      { headers: { "X-Credits-Used": "0" } },
    ),
  );
}

export function emailAnswer(
  output: object = {},
  { costMicros = 5000, verdict = "valid" }: { costMicros?: number; verdict?: string | null } = {},
): Response {
  const found = { email: "robin@orbit.example", first_name: "Robin", last_name: "Orbit" };

  return Response.json(
    {
      output: { ...found, ...output },
      _treg: { verification: verdict === null ? null : { verdict } },
    },
    { headers: { "X-Treg-Cost-Micro": String(costMicros) } },
  );
}

export function answerEmail(...answer: Parameters<typeof emailAnswer>): Request[] {
  return answerFetch(EMAIL_FINDER_URL, () => emailAnswer(...answer));
}

export function answerNoEmail(): Request[] {
  return answerEmail({ email: null }, { costMicros: 0, verdict: null });
}

export function personAtOrbit(person: object = {}): object {
  return {
    company: "Orbit",
    company_domain: "orbit.example",
    location: "Lisbon, Portugal",
    name: "Robin Orbit",
    profile_url: "https://www.linkedin.com/in/robin-orbit",
    summary: null,
    title: "Founder & CEO",
    title_match: "exact",
    title_since: "2021-04",
    ...person,
  };
}

export function peopleAnswer(people: readonly object[], costMicros = 3650): Response {
  return Response.json(
    { output: { count: people.length, people }, raw: {}, _treg: { outcome: "hit" } },
    { headers: { "X-Treg-Cost-Micro": String(costMicros) } },
  );
}

export function answerPeopleAtOrbit(...people: object[]): Request[] {
  return answerFetch(PEOPLE_AT_COMPANY_URL, () => peopleAnswer(people));
}

export async function ageContactSearches(): Promise<void> {
  const longAgo = new Date(Date.now() - 3 * time.THIRTY_DAYS);
  const leads = await prisma.lead.findMany({ select: { id: true } });
  await prisma.person.updateMany({ data: { contactCheckedAt: longAgo } });

  for (const { id } of leads) {
    const { contactSearches } = await storedLead(id);
    const aged = Object.entries(contactSearches).map(([clues, search]) => [
      clues,
      { ...search, at: longAgo.toISOString() },
    ]);

    await prisma.lead.update({
      data: { contactSearchedAt: longAgo, contactSearches: Object.fromEntries(aged) },
      where: { id },
    });
  }
}

export async function seedReadyProduct({ organizationId }: OrganizationRoster) {
  return prisma.product.create({
    data: {
      organizationId,
      url: `https://${organizationId}.example`,
      name: "Acme",
      icp: "Operations leads in small teams",
      status: "ready",
      competitors: [],
      painPoints: [],
      exclusions: [],
    },
  });
}
