import * as z from "zod";
import { engineConstants } from "../constants.js";
import { canonicalProfileUrl, isReadableLinkedIn } from "../person.js";
import { websiteKey } from "../preview/limit-keys.js";
import { publicCompetitorDomain } from "../profile/competitors.js";
import { isSameCompanyName } from "../targeting/company-name.js";
import { cleanUntrustedField } from "../untrusted-text.js";
import type { RecordUsage } from "../usage.js";
import { COST_MICROS_PER_USD } from "../vendors/treg.js";
import { OptionalTextSchema, usableItems } from "../vendors/vendor-answer.js";
import { isNamedAfter } from "./company-identity.js";
import type { CompanyTarget } from "./contact-clues.js";
import { seatOf } from "./current-job.js";
import { type EmployeeResult, type FoundPerson, NOTHING_FOUND } from "./people.js";
import { type AskedFor, askFinder } from "./treg-finder.js";

export interface PersonAtCompany extends EmployeeResult {
  details: FoundPerson;
}

interface RankedPerson extends PersonAtCompany {
  isCeo: boolean;
}

const TITLES = ["Founder", "CEO", "Co-Founder"];
const MAX_PEOPLE = 2;

const { people: peopleCap, peopleTimeoutMs } = engineConstants.contactSearch;

const PersonSchema = z.object({
  company: OptionalTextSchema,
  company_domain: OptionalTextSchema,
  location: OptionalTextSchema,
  name: OptionalTextSchema,
  profile_url: z.string().nullable(),
  title: OptionalTextSchema,
});

const PeopleAnswerSchema = z.object({
  output: z.object({ people: usableItems(PersonSchema).nullish() }).nullish(),
});

function siteOf(domain: string): string {
  return websiteKey(`https://${domain}`) ?? domain;
}

function toPersonAt(
  { domain, name }: CompanyTarget,
  person: z.infer<typeof PersonSchema>,
): RankedPerson[] {
  const profileUrl = canonicalProfileUrl(person.profile_url ?? "");
  const company = cleanUntrustedField(person.company);
  const companyDomain = publicCompetitorDomain(person.company_domain ?? "");
  const role = cleanUntrustedField(person.title);
  const seat = seatOf(role);
  const worksThere =
    companyDomain === null
      ? isSameCompanyName(company ?? "", name ?? "") || isNamedAfter(domain, company)
      : siteOf(companyDomain) === siteOf(domain);

  if (profileUrl === null || !isReadableLinkedIn(profileUrl) || !worksThere || seat === "side") {
    return [];
  }

  const profileUrls = [profileUrl];
  const details = {
    ...NOTHING_FOUND,
    company,
    companyDomain: domain,
    location: cleanUntrustedField(person.location),
    name: cleanUntrustedField(person.name),
    profileUrls,
    role,
  };

  return [{ details, isCeo: seat === "ceo", isFounder: seat === "founder", profileUrls }];
}

export async function findPeopleAt(
  target: CompanyTarget,
  asked: AskedFor,
  recordUsage: RecordUsage,
): Promise<PersonAtCompany[]> {
  const answer = await askFinder(
    {
      endpoint: "treg.people.search",
      item: "people",
      maxCostUsd: peopleCap.maxCostMicros / COST_MICROS_PER_USD,
      params: { company_domain: target.domain, limit: MAX_PEOPLE, title: TITLES },
      phase: "people_at_company",
      schema: PeopleAnswerSchema,
      subject: target.hash,
      timeoutMs: peopleTimeoutMs,
    },
    asked,
    recordUsage,
  );

  return (answer?.output?.people ?? [])
    .flatMap((person) => toPersonAt(target, person))
    .toSorted((left, right) => Number(right.isCeo) - Number(left.isCeo));
}
