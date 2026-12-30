import {
  type Company,
  type CompanyFacts,
  type CompanyIdentity,
  type LeadWithContext,
  type Person,
  repositories,
  type Signal,
  SignalKind,
  type SignalQuery,
} from "@huglead/db";
import { time } from "@huglead/shared/constants";
import * as z from "zod";
import { env } from "../../env.js";
import { claimOnce, releaseClaim } from "../../lib/claims.js";
import { reportError } from "../../lib/error-reporting.js";
import { organizationPlanService } from "../../services/organization-plan.service.js";
import { engineConstants } from "../constants.js";
import { competitorDomain, hashOf } from "../fingerprint.js";
import { statedEmployer } from "../grading/headline-jobs.js";
import { reportMissingKey } from "../missing-key.js";
import { isCompanyKey, isLinkedInPerson } from "../person.js";
import { currentUnpaidRun } from "../preview/unpaid-run.js";
import { companyPagesFor, companySearchMaxMicros } from "../profile/company-search.js";
import { companyPageUrl } from "../profile/competitors.js";
import { reservedTreg } from "../reserved-treg.js";
import { companyTerms, isSameCompanyName } from "../targeting/company-name.js";
import { type Employer, statedNameOf } from "../targeting/employer.js";
import { type LookedUpFacts, UNKNOWN_FACTS } from "../targeting/mismatch.js";
import { cleanUntrustedDescription, cleanUntrustedField } from "../untrusted-text.js";
import { usageRecorder } from "../usage.js";
import { VendorError } from "../vendor-error.js";
import { COST_MICROS_PER_USD, type TregClient, tregClient } from "../vendors/treg.js";
import { OptionalTextSchema } from "../vendors/vendor-answer.js";
import { ownDomainOf, sharesName } from "./company-identity.js";

interface KnownCompany {
  domain: string | null;
  /** The company a lookup of the person found, never one that only has the employer's name. */
  id: string | null;
  linkedinUrl: string | null;
  name: string | null;
}

interface NamedEmployer {
  id: string;
  name: string;
}

interface PaidLookup {
  attempt: Pick<SignalQuery, "id" | "nextRunAt">;
  leadId: string;
  maxCostMicros: number;
  productId: string;
  reservation: string;
}

export type CompanyLookup = "asked_by_another_lead" | "named_by_another_lead" | "settled";

interface LeadCompanyFields {
  /** The company that has the employer's name, or the one a headline names, which may be of a past job. */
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

export const COMPANY_CLAIM_MS = time.FIVE_MINUTES;

const ENDPOINT = "treg.companies.enrich";

const CompanyAnswerSchema = z.object({
  output: z.object({
    name: OptionalTextSchema,
    domain: OptionalTextSchema,
    website: OptionalTextSchema,
    linkedin_url: OptionalTextSchema,
    industry: OptionalTextSchema,
    company_type: OptionalTextSchema,
    employees: z
      .union([z.string(), z.number().transform(String)])
      .nullable()
      .catch(null),
    location: OptionalTextSchema,
    country: OptionalTextSchema,
    description: OptionalTextSchema,
  }),
});

type CompanyAnswer = z.infer<typeof CompanyAnswerSchema>["output"];

/**
 * The lead without somebody found through its company's website: that website was only found by the
 * company's name, so whoever works there may work at another company.
 */
export function withoutGuessedPerson<T extends Pick<LeadCompanyFields, "person" | "personKey">>(
  lead: T,
): T {
  return isCompanyKey(lead.personKey) ? { ...lead, person: null } : lead;
}

export function jobHeadlineOf({ person, personKey, topSignal }: LeadCompanyFields): string | null {
  const stored = isLinkedInPerson(personKey) ? person?.headline : null;
  return stored ?? topSignal?.authorHeadline ?? null;
}

/**
 * The new employer a job change names. The change is dated when the profile was read, so it is newer
 * than the stored employer, unless the profile was read again since and names another one.
 */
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

/** The stored company, if a lookup found that very one. Any other was only found by its name. */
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
  // A company's own page is surer than the company of somebody found through its website.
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

/** The company, unless nothing but its name says that the lead works there. */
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

/** Whom a lead works for now: what was looked up, else what its post and headline state. */
export function employerOf(lead: LeadCompanyFields, found?: Company): Employer {
  const ownLead = withoutGuessedPerson(lead);
  const { person, personKey, topSignal } = ownLead;
  const company = provenCompanyOf(lead, found);
  const recorded = recordedCompanyOf(ownLead);
  // A stored employer can be a copy of the one in the post, so the post's website still tells it apart.
  const isOfPost =
    person?.company == null || isSameCompanyName(person.company, topSignal?.companyName ?? "");
  // Beside a page, that website was only found by the company's name.
  const postDomain = isOfPost && recorded.linkedinUrl === null ? topSignal?.companyDomain : null;

  return {
    domain: company?.domain ?? recorded.domain ?? postDomain ?? null,
    guess: company === undefined ? (found ?? null) : null,
    headline: jobHeadlineOf(lead),
    linkedinUrl: company?.linkedinUrl ?? recorded.linkedinUrl,
    name: company?.name ?? recorded.name,
    profileUrl: personKey,
  };
}

/**
 * What a lead may be judged by. A company nobody proved to be the employer has its name for certain
 * and nothing else, and only when that name is not of a past job.
 */
export function judgedFactsOf(
  lead: LeadCompanyFields & Pick<LeadWithContext, "person">,
  found: Company | undefined,
): LookedUpFacts & { employer: Employer } {
  const employer = employerOf(lead, found);
  const named = { ...UNKNOWN_FACTS, domain: null, name: statedNameOf(employer) };

  return {
    company: found && (provenCompanyOf(lead, found) ?? named),
    employer,
    person: withoutGuessedPerson(lead).person,
  };
}

function guessedIdsOf(lead: LeadCompanyFields, name: string | null): string[] {
  const { namedCompanyId, person } = lead;
  const guesses = [name === null ? null : namedCompanyId, person?.companyId ?? null];

  return newJobOf(lead) === null ? guesses.filter((id) => id !== null) : [];
}

/**
 * The companies the leads work for, also those that only have the employer's name: good enough to
 * show, never to judge a lead by (`provenCompanyOf`, `judgedFactsOf`).
 */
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

async function storedCompanyOf(lead: LeadWithContext): Promise<Company | null> {
  const known = knownCompanyOf(lead);
  const identity = identityOf(known);

  if (known.id !== null) {
    return repositories.company.findById(known.id);
  }

  if (identity !== null) {
    return repositories.company.findOrCreate(identity);
  }

  return known.name === null ? null : ((await companiesOf([lead])).get(lead.id) ?? null);
}

function answeredDomain({ domain, website }: CompanyAnswer): string | null {
  return competitorDomain(domain ?? "") ?? competitorDomain(website ?? "");
}

function isAbout(company: Company, answer: CompanyAnswer): boolean {
  return company.domain === null
    ? companyPageUrl(answer.linkedin_url) === company.linkedinUrl
    : answeredDomain(answer) === company.domain;
}

function toFacts(answer: CompanyAnswer): CompanyFacts {
  return {
    country: cleanUntrustedField(answer.country),
    description: cleanUntrustedDescription(answer.description),
    industry: cleanUntrustedField(answer.industry),
    location: cleanUntrustedField(answer.location),
    name: cleanUntrustedField(answer.name),
    size: cleanUntrustedField(answer.employees),
    type: cleanUntrustedField(answer.company_type),
  };
}

async function usableAnswer<T>(company: Company, ask: () => Promise<T>): Promise<T | null> {
  try {
    return await ask();
  } catch (err) {
    if (!(err instanceof VendorError) || err.code !== "invalid_response" || err.retryable) {
      throw err;
    }

    reportError(err, { extra: { phase: "company_answer", companyId: company.id } });
    return null;
  }
}

async function lookupClient({
  leadId,
  productId,
  ...call
}: PaidLookup): Promise<TregClient | null> {
  return currentUnpaidRun() === undefined
    ? reservedTreg({
        ...call,
        calls: 1,
        leadId,
        monthlyMaxMicros: engineConstants.companyLookup.monthlyMaxMicros,
        operation: ENDPOINT,
        productId,
      })
    : tregClient(call.attempt, usageRecorder({ leadId, productId }));
}

async function askAbout(
  company: Company,
  { id: leadId, productId }: LeadWithContext,
): Promise<void> {
  const { maxCostMicros } = engineConstants.companyLookup;
  const treg = await lookupClient({
    attempt: { id: company.id, nextRunAt: company.createdAt },
    leadId,
    maxCostMicros,
    productId,
    reservation: `company:${company.id}:${productId}`,
  });

  if (treg === null) {
    return;
  }

  const answer = await usableAnswer(company, () =>
    treg.request({
      endpoint: ENDPOINT,
      method: "POST",
      params:
        company.domain === null
          ? { linkedin_url: String(company.linkedinUrl) }
          : { domain: company.domain },
      maxCostUsd: maxCostMicros / COST_MICROS_PER_USD,
      item: "company",
      route: "flash",
      schema: CompanyAnswerSchema,
    }),
  );
  const output = answer?.output ?? null;
  const isFound = output !== null && output.name !== null && isAbout(company, output);

  await repositories.company.saveLookup(company.id, {
    domain: isFound ? ownDomainOf({ domain: answeredDomain(output), name: output.name }) : null,
    enrichedAt: new Date(),
    facts: isFound ? toFacts(output) : null,
    linkedinUrl: isFound ? companyPageUrl(output.linkedin_url) : null,
  });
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

async function companyNamed(
  { id: leadId, productId }: LeadWithContext,
  { id, name }: NamedEmployer,
): Promise<Company | null> {
  const day = Math.floor(Date.now() / time.ONE_DAY);
  const treg = await lookupClient({
    attempt: { id, nextRunAt: new Date(day * time.ONE_DAY) },
    leadId,
    maxCostMicros: companySearchMaxMicros,
    productId,
    reservation: `company-name:${id}:${String(day)}`,
  });

  if (treg === null) {
    return null;
  }

  const pages = await companyPagesFor(name, treg);
  const sameName = pages.filter((found) => isSameCompanyName(found.name, name));
  const [page] = sameName;
  const linkedinUrl = companyPageUrl(page?.linkedinUrl);

  if (page === undefined || linkedinUrl === null || sameName.length > 1) {
    console.log(
      JSON.stringify({
        message: "company_name_unclear",
        productId,
        pages: pages.length,
        sameName: sameName.length,
      }),
    );
    return null;
  }

  const company = await repositories.company.findOrCreate({ linkedinUrl });
  await repositories.company.setNameIfNone(company.id, page.name);
  await repositories.lead.linkNamedCompany(leadId, company.id);

  return company;
}

async function inTurnFor(
  claimKey: string,
  whenBusy: CompanyLookup,
  ask: () => Promise<CompanyLookup>,
): Promise<CompanyLookup> {
  if (!(await claimOnce(claimKey, COMPANY_CLAIM_MS))) {
    return whenBusy;
  }

  try {
    return await ask();
  } finally {
    await releaseClaim(claimKey);
  }
}

async function lookUpFacts(company: Company | null, lead: LeadWithContext): Promise<CompanyLookup> {
  if (company === null || company.enrichedAt !== null) {
    return "settled";
  }

  return inTurnFor(`engine:company:${company.id}`, "asked_by_another_lead", async () => {
    await askAbout(company, lead);
    return "settled";
  });
}

export async function lookUpCompany(lead: LeadWithContext): Promise<CompanyLookup> {
  const stored = await storedCompanyOf(lead);
  const employer = stored === null ? namedEmployerOf(lead) : null;

  if (stored === null ? employer === null : stored.enrichedAt !== null) {
    return "settled";
  }

  if (currentUnpaidRun() === undefined) {
    const { accessState } = await organizationPlanService.getPlanView(lead.organizationId);

    if (accessState !== "normal") {
      return "settled";
    }
  }

  if (env.TREG_TOKEN === undefined) {
    await reportMissingKey("TREG_TOKEN");
    return "settled";
  }

  return employer === null
    ? lookUpFacts(stored, lead)
    : inTurnFor(`engine:company-name:${employer.id}`, "named_by_another_lead", async () =>
        lookUpFacts(await companyNamed(lead, employer), lead),
      );
}
