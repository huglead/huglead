import { time } from "@huglead/shared/constants";
import {
  type CompanyDetailsAnswerDto,
  CompanyDetailsSchema,
  type CompanyLogoAnswerDto,
  type CompanyMatchDto,
  CompanyMatchSchema,
  type CompanySearchDto,
} from "@huglead/shared/dtos";
import * as z from "zod";
import { hasUsableKey } from "../engine/missing-key.js";
import type { DailyCount } from "../engine/preview/daily-counts.js";
import { hashOf } from "../engine/preview/limit-keys.js";
import type { LogoOwner } from "../engine/profile/company-logo.js";
import type { CompanyIdentity, CompanyLookup, LogoLookup } from "../engine/profile/competitors.js";
import { reportFailure } from "../engine/report-failure.js";
import type { VendorSecret } from "../engine/sources/registry.js";
import { claimOnce, readClaim, releaseClaim } from "../lib/claims.js";
import { reportError } from "../lib/error-reporting.js";
import { JsonTextSchema } from "../lib/json-text.js";
import { askVendor, findSetup, type SetupRefusal, type SetupRequest } from "./setup-request.js";

export interface CompanySearchServiceDeps {
  lookUpCompanyDetails: (company: CompanyIdentity, productId: string) => Promise<CompanyLookup>;
  lookUpCompanyLogo: (company: LogoOwner, productId: string) => Promise<LogoLookup | null>;
  searchCompanies: (query: string, productId: string) => Promise<CompanyMatchDto[]>;
}

interface Lookup<Answer> {
  ask: (productId: string) => Promise<Answer | null>;
  cacheKey: string;
  isComplete: (answer: Answer) => boolean;
  name: DailyCount;
  schema: z.ZodType<Answer>;
  secrets: readonly VendorSecret[];
}

type LookupOutcome<Answer> =
  | { answer: Answer; status: "answered" }
  | SetupRefusal<"limit_reached" | "not_allowed" | "unavailable">;

const CACHE_PHASE = "company_search_cache";
const MAX_COMPANIES = 8;

const CompaniesSchema = z.array(CompanyMatchSchema).max(MAX_COMPANIES);
const CompanyLookupSchema = z.object({ details: CompanyDetailsSchema, isComplete: z.boolean() });
const LogoLookupSchema = z.object({ isComplete: z.boolean(), logoUrl: z.url().nullable() });

const logoSecrets = [
  ["xHandle", "SOCIALDATA_API_KEY"],
  ["linkedinUrl", "TREG_TOKEN"],
  ["domain", "CONTEXT_DEV_API_KEY"],
] as const satisfies readonly (readonly [keyof LogoOwner, VendorSecret])[];

async function readCache(key: string): Promise<string | null> {
  try {
    return await readClaim(key);
  } catch (err) {
    reportError(err, { extra: { phase: CACHE_PHASE } });
    return null;
  }
}

async function writeCache(
  key: string,
  unusable: string | null,
  answer: unknown,
  lifetimeMs: number,
): Promise<void> {
  if (unusable !== null) {
    await releaseClaim(key, unusable);
  }

  await claimOnce(key, lifetimeMs, JSON.stringify(answer));
}

async function lookUp<Answer>(
  request: SetupRequest,
  { ask, cacheKey, isComplete, name, schema, secrets }: Lookup<Answer>,
): Promise<LookupOutcome<Answer>> {
  const setup = await findSetup(request);

  if (setup === null) {
    return { reason: "not_allowed", status: "refused" };
  }

  const stored = await readCache(cacheKey);
  const cached = JsonTextSchema.pipe(schema).safeParse(stored);

  if (cached.success) {
    return { answer: cached.data, status: "answered" };
  }

  const outcome = await askVendor(request, setup, {
    ask: () => ask(setup.product.id),
    name,
    secrets,
  });

  if (outcome.status === "refused") {
    return outcome;
  }

  const { answer } = outcome;

  if (answer === null) {
    return { reason: "unavailable", status: "refused" };
  }

  const lifetimeMs = isComplete(answer) ? time.ONE_WEEK : time.ONE_DAY;
  await reportFailure(CACHE_PHASE, () => writeCache(cacheKey, stored, answer, lifetimeMs));

  return { answer, status: "answered" };
}

export class CompanySearchService {
  public constructor(private readonly deps: CompanySearchServiceDeps) {}

  public async search(request: SetupRequest, query: string): Promise<CompanySearchDto> {
    const outcome = await lookUp(request, {
      ask: async (productId) =>
        (await this.deps.searchCompanies(query, productId)).slice(0, MAX_COMPANIES),
      cacheKey: `onboarding:company-matches:${hashOf(query)}`,
      isComplete: (companies) => companies.length > 0,
      name: "companySearch",
      schema: CompaniesSchema,
      secrets: ["TREG_TOKEN"],
    });

    return outcome.status === "refused" ? outcome : { companies: outcome.answer, status: "found" };
  }

  public async findDetails(
    request: SetupRequest,
    company: CompanyIdentity,
  ): Promise<CompanyDetailsAnswerDto> {
    const { domain, linkedinUrl, name } = company;
    const outcome = await lookUp(request, {
      ask: async (productId) => this.deps.lookUpCompanyDetails(company, productId),
      cacheKey: `onboarding:company-details:${hashOf(JSON.stringify([name.toLowerCase(), domain, linkedinUrl]))}`,
      isComplete: ({ isComplete }) => isComplete,
      name: "companySearch",
      schema: CompanyLookupSchema,
      secrets: ["CONTEXT_DEV_API_KEY"],
    });

    return outcome.status === "refused"
      ? outcome
      : { details: outcome.answer.details, status: "found" };
  }

  public async findLogo(request: SetupRequest, company: LogoOwner): Promise<CompanyLogoAnswerDto> {
    const { domain, linkedinUrl, name, xHandle } = company;
    const sources = logoSecrets.filter(([source]) => company[source] !== null);
    const unusable = sources.filter(([, secret]) => !hasUsableKey(secret));
    const askable: LogoOwner = {
      ...company,
      ...Object.fromEntries(unusable.map(([source]) => [source, null])),
    };
    const outcome = await lookUp(request, {
      ask: async (productId) => this.deps.lookUpCompanyLogo(askable, productId),
      cacheKey: `onboarding:company-logo:${hashOf(JSON.stringify([name.toLowerCase(), domain, linkedinUrl, xHandle?.toLowerCase()]))}`,
      isComplete: ({ isComplete }) => isComplete,
      name: "companyLogo",
      schema: LogoLookupSchema,
      secrets: unusable.length === sources.length ? unusable.map(([, secret]) => secret) : [],
    });

    return outcome.status === "refused"
      ? outcome
      : { logoUrl: outcome.answer.logoUrl, status: "found" };
  }
}
