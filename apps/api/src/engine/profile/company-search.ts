import { productLimits } from "@huglead/shared/constants";
import type { CompanyMatchDto } from "@huglead/shared/dtos";
import { externalImageSrc } from "@huglead/shared/utils";
import { ownAccountSchemas } from "@huglead/shared/validators";
import { randomUUID } from "node:crypto";
import * as z from "zod";
import { previewConstants } from "../preview/constants.js";
import { usageRecorder } from "../usage.js";
import { COST_MICROS_PER_USD, type TregClient, tregClient } from "../vendors/treg.js";
import { OptionalTextSchema, usableItems } from "../vendors/vendor-answer.js";
import { cleanProfileText } from "./profile-text.js";

const ENDPOINT = "harvestapi.linkedin.company.search";
const FIRST_PAGE = 1;
const MAX_FACT_LENGTH = 100;
const MAX_SUMMARY_LENGTH = 200;

export const companySearchMaxMicros = 4_000;

const IndustrySchema = z
  .union([z.string(), z.array(z.string()).transform((industries) => industries.join(", "))])
  .nullable()
  .catch(null);

const CompanySchema = z.object({
  universalName: z.string().min(1),
  name: OptionalTextSchema,
  linkedinUrl: OptionalTextSchema,
  industries: IndustrySchema,
  industry: IndustrySchema,
  location: z.object({ linkedinText: OptionalTextSchema }).nullable().catch(null),
  logo: OptionalTextSchema,
  summary: OptionalTextSchema,
});

type FoundCompany = z.infer<typeof CompanySchema>;

const CompaniesAnswerSchema = z
  .object({ elements: usableItems(CompanySchema) })
  .transform(({ elements }) => elements);

function toMatch(company: FoundCompany): CompanyMatchDto[] {
  const { industries, industry, linkedinUrl, location, logo, summary, universalName } = company;
  const name = cleanProfileText(company.name ?? "", productLimits.name.MAX_LENGTH);
  const page = ownAccountSchemas.companyLinkedinUrl.safeParse(
    linkedinUrl ?? `https://linkedin.com/company/${universalName}`,
  );
  const facts = [industries ?? industry, location?.linkedinText]
    .map((fact) => cleanProfileText(fact ?? "", MAX_FACT_LENGTH))
    .filter((fact) => fact !== "")
    .join(" · ");
  const description = cleanProfileText(summary ?? "", MAX_SUMMARY_LENGTH) || facts || null;

  return name === "" || !page.success
    ? []
    : [
        {
          name,
          linkedinUrl: page.data,
          description,
          logoUrl: externalImageSrc(logo, ["linkedin"]),
        },
      ];
}

export async function companyPagesFor(query: string, treg: TregClient): Promise<CompanyMatchDto[]> {
  const companies = await treg.request({
    endpoint: ENDPOINT,
    method: "GET",
    params: { search: query, page: FIRST_PAGE },
    maxCostUsd: companySearchMaxMicros / COST_MICROS_PER_USD,
    item: FIRST_PAGE,
    schema: CompaniesAnswerSchema,
    timeoutMs: previewConstants.setupTimeoutMs,
  });
  const matches = (companies ?? []).flatMap(toMatch);
  const pages = matches.map(({ linkedinUrl }) => linkedinUrl);

  return matches.filter(({ linkedinUrl }, index) => pages.indexOf(linkedinUrl) === index);
}

export async function searchCompanies(
  query: string,
  productId: string,
): Promise<CompanyMatchDto[]> {
  const attempt = { id: randomUUID(), nextRunAt: new Date() };
  return companyPagesFor(query, tregClient(attempt, usageRecorder({ productId })));
}
