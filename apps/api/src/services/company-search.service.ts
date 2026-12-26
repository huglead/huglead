import { time } from "@huglead/shared/constants";
import {
  type CompanyDetailsAnswerDto,
  CompanyDetailsSchema,
  type CompanyMatchDto,
  CompanyMatchSchema,
  type CompanySearchDto,
} from "@huglead/shared/dtos";
import * as z from "zod";
import { hashOf } from "../engine/preview/limit-keys.js";
import type { CompanyIdentity, CompanyLookup } from "../engine/profile/competitors.js";
import { reportFailure } from "../engine/report-failure.js";
import type { VendorSecret } from "../engine/sources/registry.js";
import { claimOnce, readClaim, releaseClaim } from "../lib/claims.js";
import { reportError } from "../lib/error-reporting.js";
import { JsonTextSchema } from "../lib/json-text.js";
import { askVendor, findSetup, type SetupRefusal, type SetupRequest } from "./setup-request.js";

export interface CompanySearchServiceDeps {
  lookUpCompanyDetails: (company: CompanyIdentity, productId: string) => Promise<CompanyLookup>;
  searchCompanies: (query: string, productId: string) => Promise<CompanyMatchDto[]>;
}

interface Lookup<Answer> {
  ask: (productId: string) => Promise<Answer>;
  cacheKey: string;
  isComplete: (answer: Answer) => boolean;
  schema: z.ZodType<Answer>;
  secret: VendorSecret;
}

type LookupOutcome<Answer> =
  | { answer: Answer; status: "answered" }
  | SetupRefusal<"limit_reached" | "not_allowed" | "unavailable">;

const CACHE_PHASE = "company_search_cache";
const MAX_COMPANIES = 8;

const CompaniesSchema = z.array(CompanyMatchSchema).max(MAX_COMPANIES);
const CompanyLookupSchema = z.object({ details: CompanyDetailsSchema, isComplete: z.boolean() });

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
  { ask, cacheKey, isComplete, schema, secret }: Lookup<Answer>,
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
    name: "companySearch",
    secrets: [secret],
  });

  if (outcome.status === "answered") {
    const { answer } = outcome;
    const lifetimeMs = isComplete(answer) ? time.ONE_WEEK : time.ONE_DAY;
    await reportFailure(CACHE_PHASE, () => writeCache(cacheKey, stored, answer, lifetimeMs));
  }

  return outcome;
}

export class CompanySearchService {
  public constructor(private readonly deps: CompanySearchServiceDeps) {}

  public async search(request: SetupRequest, query: string): Promise<CompanySearchDto> {
    const outcome = await lookUp(request, {
      ask: async (productId) =>
        (await this.deps.searchCompanies(query, productId)).slice(0, MAX_COMPANIES),
      cacheKey: `onboarding:company-matches:${hashOf(query)}`,
      isComplete: (companies) => companies.length > 0,
      schema: CompaniesSchema,
      secret: "TREG_TOKEN",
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
      schema: CompanyLookupSchema,
      secret: "CONTEXT_DEV_API_KEY",
    });

    return outcome.status === "refused"
      ? outcome
      : { details: outcome.answer.details, status: "found" };
  }
}
