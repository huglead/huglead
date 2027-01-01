import {
  type Company,
  type CompanyFacts,
  type LeadWithContext,
  repositories,
  type SignalQuery,
} from "@huglead/db";
import { time } from "@huglead/shared/constants";
import * as z from "zod";
import { env } from "../../env.js";
import { claimOnce, releaseClaim } from "../../lib/claims.js";
import { reportError } from "../../lib/error-reporting.js";
import { organizationPlanService } from "../../services/organization-plan.service.js";
import { engineConstants } from "../constants.js";
import { competitorDomain } from "../fingerprint.js";
import { reportMissingKey } from "../missing-key.js";
import { currentUnpaidRun } from "../preview/unpaid-run.js";
import { companyPagesFor, companySearchMaxMicros } from "../profile/company-search.js";
import { companyPageUrl } from "../profile/competitors.js";
import { reservedTreg } from "../reserved-treg.js";
import { isSameCompanyName } from "../targeting/company-name.js";
import { queueRechecks } from "../targeting/recheck.js";
import { cleanUntrustedDescription, cleanUntrustedField } from "../untrusted-text.js";
import { usageRecorder } from "../usage.js";
import { VendorError } from "../vendor-error.js";
import { COST_MICROS_PER_USD, type TregClient, tregClient } from "../vendors/treg.js";
import { OptionalTextSchema } from "../vendors/vendor-answer.js";
import { ownDomainOf } from "./company-identity.js";
import {
  companiesOf,
  identityOf,
  knownCompanyOf,
  type NamedEmployer,
  namedEmployerOf,
} from "./company.js";

interface PaidLookup {
  attempt: Pick<SignalQuery, "id" | "nextRunAt">;
  leadId: string;
  maxCostMicros: number;
  productId: string;
  reservation: string;
}

export type CompanyLookup = "asked_by_another_lead" | "named_by_another_lead" | "settled";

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

async function recheckStaff(
  company: Company,
  readerId: string,
  found: Pick<Company, "domain" | "linkedinUrl">,
): Promise<void> {
  const keys = [company, found];

  await queueRechecks(
    {
      companyId: company.id,
      domains: keys.flatMap(({ domain }) => domain ?? []),
      linkedinUrls: keys.flatMap(({ linkedinUrl }) => linkedinUrl ?? []),
    },
    { readerId },
  );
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
  const found = {
    domain: isFound ? ownDomainOf({ domain: answeredDomain(output), name: output.name }) : null,
    linkedinUrl: isFound ? companyPageUrl(output.linkedin_url) : null,
  };

  if (isFound) {
    await recheckStaff(company, leadId, found);
  }

  await repositories.company.saveLookup(company.id, {
    ...found,
    enrichedAt: new Date(),
    facts: isFound ? toFacts(output) : null,
  });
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

  if (company.name === null) {
    await recheckStaff(company, leadId, company);
  }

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
