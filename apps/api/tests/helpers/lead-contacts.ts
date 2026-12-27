import { prisma } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { storedLead } from "./engine-leads.js";
import { answerFetch } from "./fetch-routes.js";
import type { OrganizationRoster } from "./organization-roster.js";
import { LINKEDIN_URL, PEOPLE_ENRICH_URL, X_URL } from "./person-lookups.js";

export const PHOTO = "https://media.context.dev/robin.png";

/** What the people search says about Robin, with a mobile number nobody asked for. */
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

/** Makes every contact search so old that its answer counts no more. */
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
