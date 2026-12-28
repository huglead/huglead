import { prisma } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { createProduct } from "./campaign-product.js";
import { storedLead } from "./engine-leads.js";
import { answerFetch } from "./fetch-routes.js";
import type { OrganizationRoster } from "./organization-roster.js";
import {
  EMAIL_FINDER_URL,
  LINKEDIN_URL,
  PEOPLE_AT_COMPANY_URL,
  X_ACCOUNT_URL,
} from "./person-lookups.js";
import { SEARCH_URL, webResult } from "./web-answers.js";

export const ROBIN_ON_LINKEDIN = webResult(LINKEDIN_URL, {
  title: "Robin Orbit - Founder - Orbit | LinkedIn",
});

export function xAccountAnswer(account: object = {}): Response {
  const nothing = {
    description: null,
    name: "robin",
    protected: false,
    screen_name: "robin_orbit",
    url: null,
  };
  return Response.json({ ...nothing, ...account });
}

export function answerXAccount(account: object = {}): Request[] {
  return answerFetch(X_ACCOUNT_URL, () => xAccountAnswer(account));
}

export function profilesAnswer(results: readonly object[] = [ROBIN_ON_LINKEDIN]): Response {
  return Response.json({ results }, { headers: { "X-Credits-Used": "1" } });
}

export function answerProfiles(...results: object[]): Request[] {
  return answerFetch(SEARCH_URL, () => profilesAnswer(results));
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
  return createProduct({
    organizationId,
    url: `https://${organizationId}.example`,
    name: "Acme",
    icp: "Operations leads in small teams",
    status: "ready",
    competitors: [],
    painPoints: [],
    exclusions: [],
  });
}
