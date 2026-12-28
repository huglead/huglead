import { answerFetch } from "./fetch-routes.js";

export const LINKEDIN_URL = "https://linkedin.com/in/robin-orbit";
export const MEMBER_URL = "https://linkedin.com/in/ACoAAExampleRobin";
export const X_URL = "https://x.com/robin_orbit";
export const X_ACCOUNT_URL = "https://api.socialdata.tools/twitter/user/robin_orbit";
export const REDDIT_URL = "https://reddit.com/user/robin";
export const COMPANY_URL = "https://treg.to/call/treg.companies.enrich";
export const EMAIL_FINDER_URL = "https://treg.to/call/treg.people.email.find";
export const PROFILE_OPERATION = "harvestapi.linkedin.user.profile.main";

const PEOPLE_API = "https://api.context.dev/v1/people";
const LINKEDIN_COST = { headers: { "X-Treg-Cost-Micro": "4000" } };

export const PEOPLE_ENRICH_URL = `${PEOPLE_API}/enrich`;
export const PEOPLE_SEARCH_URL = `${PEOPLE_API}/search`;
export const PEOPLE_AT_COMPANY_URL = "https://treg.to/call/treg.people.search";

export function linkedInProfileCall(profileUrl = LINKEDIN_URL): string {
  const id = decodeURIComponent(new URL(profileUrl).pathname.slice("/in/".length));
  const name = id.startsWith("AC") ? "profileId" : "publicIdentifier";

  return `https://treg.to/call/${PROFILE_OPERATION}?${new URLSearchParams({ main: "true", [name]: id }).toString()}`;
}

export function linkedInAnswer(element: unknown, init: ResponseInit = LINKEDIN_COST): Response {
  return Response.json({ element }, init);
}

export function answerLinkedIn(element: unknown, profileUrl = LINKEDIN_URL): Request[] {
  return answerFetch(linkedInProfileCall(profileUrl), () => linkedInAnswer(element));
}

export function answerNoPersonSearch(): Request[][] {
  return [PEOPLE_ENRICH_URL, PEOPLE_SEARCH_URL].map((url) =>
    answerFetch(url, () => Response.json({ match: null, results: [] })),
  );
}
