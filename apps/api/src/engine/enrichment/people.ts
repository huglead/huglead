import type { PersonData } from "@huglead/db";
import * as z from "zod";
import { canonicalProfileUrl, isPersonProfile } from "../person.js";
import { publicCompetitorDomain } from "../profile/competitors.js";
import { countryName, countryOfPlace } from "../targeting/countries.js";
import type { RedditAccount } from "../targeting/throwaway.js";
import { cleanUntrustedField, cleanUntrustedText, FIELD_MAX_LENGTH } from "../untrusted-text.js";
import type { RecordUsage } from "../usage.js";
import { contextDevClient, maxCredits } from "../vendors/context-dev.js";
import { OptionalTextSchema } from "../vendors/vendor-answer.js";
import type { ContactClues } from "./contact-clues.js";
import { isPersonAskedFor } from "./contact-match.js";
import { type CurrentJob, currentJobOf } from "./current-job.js";

export type PersonDetails = Required<
  Pick<PersonData, "company" | "email" | "location" | "name" | "role">
>;

export interface FoundPerson extends PersonDetails, RedditAccount {
  avatarUrl: string | null;
  companyDomain: string | null;
  companyLinkedinUrl: string | null;
  companyLogoUrl: string | null;
  headline: string | null;
  profileUrls: string[];
}

export const NO_DETAILS: PersonDetails = {
  company: null,
  email: null,
  location: null,
  name: null,
  role: null,
};

export const NOTHING_FOUND: FoundPerson = {
  ...NO_DETAILS,
  avatarUrl: null,
  companyDomain: null,
  companyLinkedinUrl: null,
  companyLogoUrl: null,
  headline: null,
  profileUrls: [],
  redditJoinedAt: null,
  redditKarma: null,
  redditKarmaReadAt: null,
  redditSuspended: null,
};

export interface EmployeeResult {
  details: PersonDetails;
  isFounder: boolean;
  profileUrls: string[];
}

interface Place {
  city?: string | null;
  country?: string | null;
  region?: string | null;
}

interface FoundPlace extends Place {
  country_code?: string | null;
  display?: string | null;
}

const EMPLOYEE_SENIORITIES = ["executive", "director"];

const TextSchema = z.string().nullish();

export const EmailSchema = z
  .string()
  .transform((email) => cleanUntrustedText(email, Number.POSITIVE_INFINITY))
  .pipe(z.email().max(FIELD_MAX_LENGTH))
  .nullable()
  .default(null)
  .catch(null);

const SearchAnswerSchema = z.object({
  results: z.array(
    z.object({
      name: TextSchema,
      profiles: z.array(z.string()),
      location: z
        .object({ city: TextSchema, region: TextSchema, country_code: TextSchema })
        .nullish(),
      role: z
        .object({ title: TextSchema, company: z.object({ name: TextSchema }).nullish() })
        .nullish(),
      is_founder: z.boolean().nullish(),
    }),
  ),
});

const JobSchema = z.object({
  title: TextSchema,
  organization: z.object({ name: TextSchema, domain: TextSchema }).nullish(),
  start_date: z.object({ year: z.int(), month: z.int().nullish() }).nullish().catch(null),
  is_current: z.boolean().nullish(),
});

const JobsSchema = z
  .array(JobSchema.nullable().catch(null))
  .catch([])
  .transform((jobs) => jobs.flatMap((job) => job ?? []));

const EnrichAnswerSchema = z.object({
  match: z.discriminatedUnion("status", [
    z.object({ status: z.literal("not_found") }),
    z.object({
      status: z.literal("candidate"),
      score: z.number(),
      person: z.object({
        name: z.object({ full: TextSchema }).nullish(),
        avatar_url: OptionalTextSchema,
        email: EmailSchema,
        location: z
          .object({
            display: TextSchema,
            city: TextSchema,
            region: TextSchema,
            country: TextSchema,
            country_code: TextSchema,
          })
          .nullish(),
        current_role: JobSchema.nullish().catch(null),
        experience: JobsSchema,
        social_urls: z.array(z.string()).catch([]),
      }),
    }),
  ]),
});

type SearchResult = z.infer<typeof SearchAnswerSchema>["results"][number];
type VendorJob = z.infer<typeof JobSchema>;

function placeName({ city, country, region }: Place): string | null {
  const named = [city, region, countryName(country ?? "")]
    .map(cleanUntrustedField)
    .filter((part) => part !== null);

  return cleanUntrustedField(named.join(", "));
}

function foundPlaceName(place: FoundPlace): string | null {
  const display = cleanUntrustedField(place.display);
  const named = placeName({ ...place, country: place.country || place.country_code });

  return countryOfPlace(display) === null ? (named ?? display) : display;
}

function toJob({ organization, start_date: startedAt = null, title }: VendorJob): CurrentJob {
  return {
    companyDomain: publicCompetitorDomain(organization?.domain ?? ""),
    companyName: cleanUntrustedField(organization?.name),
    startedAt,
    title: cleanUntrustedField(title),
  };
}

function personProfiles(urls: readonly string[]): string[] {
  return urls
    .map(canonicalProfileUrl)
    .filter((url) => url !== null)
    .filter(isPersonProfile);
}

function toEmployee({
  is_founder: isFounder,
  location,
  name,
  profiles,
  role,
}: SearchResult): EmployeeResult {
  return {
    details: {
      company: cleanUntrustedField(role?.company?.name),
      email: null,
      location: placeName({ ...location, country: location?.country_code }),
      name: cleanUntrustedField(name),
      role: cleanUntrustedField(role?.title),
    },
    isFounder: isFounder === true,
    profileUrls: personProfiles(profiles),
  };
}

export async function searchEmployees(
  companyDomain: string,
  recordUsage: RecordUsage,
): Promise<EmployeeResult[]> {
  const { results } = await contextDevClient(recordUsage).request({
    operation: "people.search",
    highestCredits: maxCredits.peopleSearch,
    method: "POST",
    path: "/people/search",
    body: {
      type: "explicit",
      company_domains: [companyDomain],
      seniorities: EMPLOYEE_SENIORITIES,
    },
    schema: SearchAnswerSchema,
  });

  return results.map(toEmployee);
}

function toRequest({ employer, linkedinUrl, name, xUrl }: ContactClues) {
  const urls = [linkedinUrl, xUrl].filter((url) => url !== null);
  const { domain, name: companyName } = employer;
  const company = {
    ...(companyName !== null && { name: companyName }),
    ...(domain !== null && { domain }),
  };

  return {
    ...(urls.length > 0 && { social_urls: urls }),
    ...(name !== null && { name: { first: name.first, last: name.last } }),
    ...(Object.keys(company).length > 0 && { company }),
  };
}

export async function lookUpPerson(
  clues: ContactClues,
  recordUsage: RecordUsage,
): Promise<FoundPerson | null> {
  const { match } = await contextDevClient(recordUsage).request({
    operation: "people.enrich",
    highestCredits: maxCredits.peopleEnrich,
    method: "POST",
    path: "/people/enrich",
    body: toRequest(clues),
    schema: EnrichAnswerSchema,
  });

  if (match.status === "not_found") {
    return null;
  }

  const { person, score } = match;
  const main = person.current_role == null ? null : toJob(person.current_role);
  const jobs = [...(main === null ? [] : [main]), ...person.experience.map(toJob)];
  const name = cleanUntrustedField(person.name?.full);
  const profileUrls = personProfiles(person.social_urls);

  if (!isPersonAskedFor(clues, { jobs, name, profileUrls, score })) {
    return null;
  }

  const others = person.experience
    .filter(({ is_current: isCurrent }) => isCurrent === true)
    .map(toJob);
  const job = currentJobOf({ main, others }, clues.employer);

  return {
    ...NOTHING_FOUND,
    avatarUrl: person.avatar_url,
    company: job?.companyName ?? null,
    companyDomain: job?.companyDomain ?? null,
    email: person.email,
    location: foundPlaceName(person.location ?? {}),
    name,
    profileUrls,
    role: job?.title ?? null,
  };
}
