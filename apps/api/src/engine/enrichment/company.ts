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
import { onlyEmployerIn, statedEmployer } from "../grading/headline-jobs.js";
import { reportMissingKey } from "../missing-key.js";
import { isLinkedInPerson } from "../person.js";
import { currentUnpaidRun } from "../preview/unpaid-run.js";
import { companyPagesFor, companySearchMaxMicros } from "../profile/company-search.js";
import { companyPageUrl } from "../profile/competitors.js";
import { reservedTreg } from "../reserved-treg.js";
import { companyTerms, isSameCompanyName } from "../targeting/company-name.js";
import type { Employer } from "../targeting/employer.js";
import { cleanUntrustedDescription, cleanUntrustedField } from "../untrusted-text.js";
import { usageRecorder } from "../usage.js";
import { VendorError } from "../vendor-error.js";
import { COST_MICROS_PER_USD, type TregClient, tregClient } from "../vendors/treg.js";
import { OptionalTextSchema } from "../vendors/vendor-answer.js";
import { ownDomainOf, sharesName } from "./company-identity.js";

interface KnownCompany {
  domain: string | null;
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
  /** The company found by the name in the lead's own post or headline, which may be of a past job. */
  namedCompanyId: string | null;
  person: Pick<
    Person,
    "company" | "companyFoundAt" | "companyId" | "enrichedAt" | "headline"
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
  const isOver =
    name !== null &&
    (person?.enrichedAt ?? postedAt) > postedAt &&
    !isSameCompanyName(person?.company ?? name, name);

  return isOver || (domain === null && name === null)
    ? null
    : { domain, id: null, linkedinUrl: null, name };
}

/**
 * Whether the stored employer was looked up. A company used to be stored in the same way when it was
 * only found by a name in a headline, so without a name `companyFoundAt` has to say so.
 */
export function hasLookedUpEmployer<
  T extends Pick<Person, "company" | "companyFoundAt" | "companyId">,
>(person: T | null): person is T {
  return (
    person !== null &&
    (person.company !== null || (person.companyId !== null && person.companyFoundAt !== null))
  );
}

function recordedCompanyOf(lead: LeadCompanyFields): KnownCompany {
  const { namedCompanyId, person, personKey, topSignal } = lead;
  const newJob = newJobOf(lead);

  if (newJob !== null) {
    return newJob;
  }

  const hiringPage = topSignal?.kind === SignalKind.hiring ? topSignal.parentUrl : null;

  return {
    domain: null,
    id: hasLookedUpEmployer(person) ? person.companyId : namedCompanyId,
    linkedinUrl: companyPageUrl(hiringPage) ?? companyPageUrl(personKey),
    name: person?.company ?? topSignal?.companyName ?? null,
  };
}

export function knownCompanyOf(lead: LeadCompanyFields): KnownCompany {
  const recorded = recordedCompanyOf(lead);

  if (recorded.domain !== null || recorded.name !== null) {
    return recorded;
  }

  const name = statedEmployer(jobHeadlineOf(lead));
  const isStillNamed = name !== null || hasLookedUpEmployer(lead.person);

  return { ...recorded, id: isStillNamed ? recorded.id : null, name };
}

/** Whether a company is only known by a name in the headline, which may be of a past job. */
function isGuessedCompany(lead: LeadCompanyFields): boolean {
  const { domain, linkedinUrl, name } = recordedCompanyOf(lead);
  const headline = jobHeadlineOf(lead);

  return (
    !hasLookedUpEmployer(lead.person) &&
    [domain, linkedinUrl, name].every((fact) => fact === null) &&
    !isSameCompanyName(statedEmployer(headline) ?? "", onlyEmployerIn(headline) ?? "")
  );
}

/** Whom a lead works for now: what was looked up, else what its post and headline state. */
export function employerOf(
  lead: LeadCompanyFields,
  found?: Pick<Company, "domain" | "linkedinUrl" | "name">,
): Employer {
  const { person, personKey, topSignal } = lead;
  const company = isGuessedCompany(lead) ? undefined : found;
  const recorded = recordedCompanyOf(lead);
  // A stored employer can be a copy of the one in the post, so the post's website still tells it apart.
  const isOfPost =
    person?.company == null || isSameCompanyName(person.company, topSignal?.companyName ?? "");
  const postDomain = isOfPost ? topSignal?.companyDomain : null;

  return {
    domain: company?.domain ?? recorded.domain ?? postDomain ?? null,
    headline: jobHeadlineOf(lead),
    linkedinUrl: company?.linkedinUrl ?? recorded.linkedinUrl,
    name: company?.name ?? recorded.name,
    profileUrl: personKey,
  };
}

/**
 * The companies the leads work for. With `showsUnproven`, also those stored with a person that nothing
 * proves they work for: good enough to show, never to judge a lead by.
 */
export async function companiesOf(
  leads: ReadonlyArray<LeadCompanyFields & Pick<LeadWithContext, "id">>,
  { showsUnproven = false } = {},
): Promise<Map<string, Company>> {
  const known = leads.map((lead) => {
    const { person } = lead;
    const company = knownCompanyOf(lead);
    const stored = showsUnproven && newJobOf(lead) === null ? (person?.companyId ?? null) : null;
    const id = company.id ?? stored;

    return {
      ...company,
      id,
      isIdProven: id !== null && id === person?.companyId && person.companyFoundAt !== null,
      leadId: lead.id,
    };
  });
  const companies = await repositories.company.listByKeys({
    domains: [...new Set(known.flatMap(({ domain }) => domain ?? []))],
    ids: [...new Set(known.flatMap(({ id }) => id ?? []))],
    linkedinUrls: [...new Set(known.flatMap(({ linkedinUrl }) => linkedinUrl ?? []))],
  });

  return new Map(
    known.flatMap(({ domain, id, isIdProven, leadId, linkedinUrl, name }) => {
      const company =
        companies.find(
          (candidate) => candidate.id === id && (isIdProven || candidate.name !== null),
        ) ??
        companies.find((candidate) => domain !== null && candidate.domain === domain) ??
        companies.find(
          (candidate) => linkedinUrl !== null && candidate.linkedinUrl === linkedinUrl,
        );

      return company !== undefined && sharesName(company.name, name) ? [[leadId, company]] : [];
    }),
  );
}

function identityOf({ domain, linkedinUrl }: KnownCompany): CompanyIdentity | null {
  if (domain !== null) {
    return { domain };
  }

  return linkedinUrl === null ? null : { linkedinUrl };
}

async function storedCompanyOf(lead: LeadWithContext): Promise<Company | null> {
  const known = knownCompanyOf(lead);
  const stored = known.id === null ? null : await repositories.company.findById(known.id);
  const identity = identityOf(known);
  const isStillNamed = stored?.name != null && sharesName(stored.name, known.name);

  if (stored !== null && (isStillNamed || hasLookedUpEmployer(lead.person))) {
    return stored;
  }

  return identity === null ? null : repositories.company.findOrCreate(identity);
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
  { id: leadId, person, productId }: LeadWithContext,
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

  await (person === null || person.company === null
    ? repositories.lead.linkNamedCompany(leadId, company.id)
    : repositories.person.linkCompanyIfNone(person.profileUrl, company.id));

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
