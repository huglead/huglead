import {
  type Company,
  type CompanyIdentity,
  type LeadWithContext,
  type Person,
  repositories,
  type Signal,
  SignalKind,
} from "@huglead/db";
import { competitorDomain, hashOf } from "../fingerprint.js";
import { statedEmployer } from "../grading/headline-jobs.js";
import { isCompanyKey, isLinkedInPerson } from "../person.js";
import { companyPageUrl } from "../profile/competitors.js";
import { companyTerms, isSameCompanyName } from "../targeting/company-name.js";
import type { Employer } from "../targeting/employer.js";
import type { JudgedFacts } from "../targeting/mismatch.js";
import { isThrowaway, type RedditAccount } from "../targeting/throwaway.js";
import { sharesName } from "./company-identity.js";

interface KnownCompany {
  domain: string | null;
  id: string | null;
  linkedinUrl: string | null;
  name: string | null;
}

export interface NamedEmployer {
  id: string;
  name: string;
}

interface LeadCompanyFields {
  namedCompanyId: string | null;
  person: Pick<
    Person,
    "company" | "companyId" | "enrichedAt" | "foundCompanyId" | "headline"
  > | null;
  personKey: string;
  topSignal: Pick<
    Signal,
    "authorHeadline" | "companyDomain" | "companyName" | "kind" | "parentUrl" | "postedAt"
  > | null;
}

export interface JudgedLead extends LeadCompanyFields {
  contactFromSite: string | null;
  contactPerson: Pick<Person, "headline" | "role"> | null;
  person: (LeadCompanyFields["person"] & Pick<Person, "location" | "role"> & RedditAccount) | null;
}

export function withoutGuessedPerson<T extends Pick<LeadCompanyFields, "person" | "personKey">>(
  lead: T,
): T {
  return isCompanyKey(lead.personKey) ? { ...lead, person: null } : lead;
}

export function jobHeadlineOf({ person, personKey, topSignal }: LeadCompanyFields): string | null {
  const stored = isLinkedInPerson(personKey) ? person?.headline : null;
  return stored ?? topSignal?.authorHeadline ?? null;
}

export function newJobOf({
  person,
  topSignal,
}: Pick<LeadCompanyFields, "person" | "topSignal">): KnownCompany | null {
  if (topSignal?.kind !== SignalKind.job_change) {
    return null;
  }

  const { companyDomain, companyName: name, postedAt } = topSignal;
  const domain = competitorDomain(companyDomain ?? "");
  const isReadSince = (person?.enrichedAt ?? postedAt) > postedAt;
  const isOver = isReadSince && name !== null && !isSameCompanyName(person?.company ?? name, name);
  const id = isReadSince && domain === null ? foundCompanyIdOf(person) : null;

  return isOver || (domain === null && name === null)
    ? null
    : { domain, id, linkedinUrl: null, name };
}

export function foundCompanyIdOf(
  person: Pick<Person, "companyId" | "foundCompanyId"> | null,
): string | null {
  return person !== null && person.companyId === person.foundCompanyId ? person.companyId : null;
}

function recordedCompanyOf(lead: LeadCompanyFields): KnownCompany {
  const { person, personKey, topSignal } = lead;
  const newJob = newJobOf(lead);

  if (newJob !== null) {
    return newJob;
  }

  const hiringPage = topSignal?.kind === SignalKind.hiring ? topSignal.parentUrl : null;
  const linkedinUrl = companyPageUrl(hiringPage) ?? companyPageUrl(personKey);
  const isOwnPage =
    isCompanyKey(personKey) &&
    linkedinUrl !== null &&
    sharesName(person?.company ?? null, topSignal?.companyName ?? null);

  return {
    domain: null,
    id: isOwnPage ? null : foundCompanyIdOf(person),
    linkedinUrl,
    name: person?.company ?? topSignal?.companyName ?? null,
  };
}

export function knownCompanyOf(lead: LeadCompanyFields): KnownCompany {
  const recorded = recordedCompanyOf(lead);

  return recorded.domain === null && recorded.name === null
    ? { ...recorded, name: statedEmployer(jobHeadlineOf(lead)) }
    : recorded;
}

export function provenCompanyOf(
  lead: LeadCompanyFields,
  company: Company | undefined,
): Company | undefined {
  const known = knownCompanyOf(withoutGuessedPerson(lead));
  const isProven =
    company !== undefined &&
    [
      [company.id, known.id],
      [company.domain, known.domain],
      [company.linkedinUrl, known.linkedinUrl],
    ].some(([key, knownKey]) => key !== null && key === knownKey);

  return isProven ? company : undefined;
}

export function employerOf(lead: LeadCompanyFields, found?: Company): Employer {
  const ownLead = withoutGuessedPerson(lead);
  const { person, personKey, topSignal } = ownLead;
  const company = provenCompanyOf(lead, found);
  const recorded = recordedCompanyOf(ownLead);
  const isOfPost =
    person?.company == null || isSameCompanyName(person.company, topSignal?.companyName ?? "");
  const postDomain = isOfPost && recorded.linkedinUrl === null ? topSignal?.companyDomain : null;

  return {
    domain: company?.domain ?? recorded.domain ?? postDomain ?? null,
    guess: company === undefined ? (found ?? null) : null,
    headline: jobHeadlineOf(lead),
    linkedinUrl: company?.linkedinUrl ?? recorded.linkedinUrl,
    name: company?.name ?? recorded.name,
    profileUrl: personKey,
    recordedName: recorded.name,
  };
}

export function judgedFactsOf(lead: JudgedLead, found: Company | undefined): JudgedFacts {
  return {
    account: lead.contactFromSite === null ? null : lead.contactPerson,
    company: provenCompanyOf(lead, found),
    employer: employerOf(lead, found),
    isThrowaway: isThrowaway(lead),
    person: withoutGuessedPerson(lead).person,
  };
}

function guessedIdsOf(lead: LeadCompanyFields, name: string | null): string[] {
  const { namedCompanyId, person } = lead;
  const guesses = [name === null ? null : namedCompanyId, person?.companyId ?? null];

  return newJobOf(lead) === null ? guesses.filter((id) => id !== null) : [];
}

export async function companiesOf(
  leads: ReadonlyArray<LeadCompanyFields & Pick<LeadWithContext, "id">>,
): Promise<Map<string, Company>> {
  const known = leads.map((lead) => {
    const company = knownCompanyOf(lead);
    return { ...company, guessedIds: guessedIdsOf(lead, company.name), leadId: lead.id };
  });
  const companies = await repositories.company.listByKeys({
    domains: [...new Set(known.flatMap(({ domain }) => domain ?? []))],
    ids: [...new Set(known.flatMap(({ guessedIds, id }) => [id ?? [], guessedIds].flat()))],
    linkedinUrls: [...new Set(known.flatMap(({ linkedinUrl }) => linkedinUrl ?? []))],
  });

  return new Map(
    known.flatMap(({ domain, guessedIds, id, leadId, linkedinUrl, name }) => {
      const proven =
        companies.find((candidate) => candidate.id === id) ??
        companies.find((candidate) => domain !== null && candidate.domain === domain) ??
        companies.find(
          (candidate) => linkedinUrl !== null && candidate.linkedinUrl === linkedinUrl,
        );
      const guesses = guessedIds.map((guessedId) =>
        companies.find((candidate) => candidate.id === guessedId && candidate.name !== null),
      );
      const company = [proven, ...guesses].find(
        (candidate) => candidate !== undefined && sharesName(candidate.name, name),
      );

      return company === undefined ? [] : [[leadId, company]];
    }),
  );
}

export function identityOf({
  domain,
  linkedinUrl,
}: Pick<KnownCompany, "domain" | "linkedinUrl">): CompanyIdentity | null {
  if (domain !== null) {
    return { domain };
  }

  return linkedinUrl === null ? null : { linkedinUrl };
}

export function namedEmployerOf(lead: LeadWithContext): NamedEmployer | null {
  const { name } = knownCompanyOf(lead);
  const { person, topSignal } = lead;

  return name === null || person === null || topSignal?.kind === SignalKind.job_change
    ? null
    : {
        id: hashOf([lead.productId, companyTerms(name)]),
        name,
      };
}
