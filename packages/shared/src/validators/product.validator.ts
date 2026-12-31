import {
  BuyingEventSchema,
  CampaignGoalSchema,
  CampaignStatusSchema,
  MessageToneSchema,
  type OwnAccountName,
} from "@huglead/storage-values";
import * as z from "zod";
import { industries, productLimits } from "../constants/product.constant.js";
import { onboardingSteps } from "../constants/route.constant.js";
import { companySizes, companyTypes, targetLocations } from "../constants/targeting.constant.js";
import { externalImageSrc } from "../utils/external-image.util.js";
import {
  linkedinCompanyUrl,
  linkedinProfileUrl,
  publicHostName,
  xHandle,
} from "../utils/own-account.util.js";
import { searchWordStarts } from "../utils/search-words.util.js";
import { cleanUntrustedText } from "../utils/untrusted-text.util.js";
import { accountSchema } from "./account-address.validator.js";
import { visibleTextListSchema, visibleTextSchema } from "./visible-text.validator.js";

export const SaveOnboardingStepBodySchema = z.object({
  seen: z.enum(onboardingSteps).optional(),
  step: z.enum(onboardingSteps),
});

export type SaveOnboardingStepBody = z.infer<typeof SaveOnboardingStepBodySchema>;

const WebsiteSchema = z.string().trim().min(1).max(productLimits.website.MAX_LENGTH);

export const StartAnalysisBodySchema = z.object({ website: WebsiteSchema });

export type StartAnalysisBody = z.infer<typeof StartAnalysisBodySchema>;

export const StartManualProfileBodySchema = z.object({
  website: WebsiteSchema.nullable()
    .optional()
    .describe("The website to keep with the profile, null for none. Omit it to change nothing."),
});

export type StartManualProfileBody = z.infer<typeof StartManualProfileBodySchema>;

const LETTER_OR_DIGIT = /[\p{L}\p{N}]/gu;
const { MAX_LENGTH: SEARCH_MAX_LENGTH, MIN_LENGTH: SEARCH_MIN_LENGTH } =
  productLimits.companySearch;

export const CompanySearchQuerySchema = z.object({
  query: z
    .string()
    .overwrite((text) => cleanUntrustedText(text, Infinity).toLowerCase().replace(/\s+/g, " "))
    .min(SEARCH_MIN_LENGTH)
    .max(SEARCH_MAX_LENGTH)
    .refine(
      (text) => [...text.matchAll(LETTER_OR_DIGIT)].length >= SEARCH_MIN_LENGTH,
      `Type at least ${String(SEARCH_MIN_LENGTH)} letters`,
    ),
});

export type CompanySearchQuery = z.infer<typeof CompanySearchQuerySchema>;

export const ownAccountSchemas = {
  companyLinkedinUrl: accountSchema(
    linkedinCompanyUrl,
    "Use a company page, such as linkedin.com/company/acme",
  ),
  companyXHandle: accountSchema(xHandle, "Use a handle, such as @acme"),
  personalLinkedinUrl: accountSchema(
    linkedinProfileUrl,
    "Use a profile, such as linkedin.com/in/jane-doe",
  ),
  personalXHandle: accountSchema(xHandle, "Use a handle, such as @janedoe"),
} as const satisfies Record<OwnAccountName, z.ZodType<string, string>>;

const UpdateOwnAccountsSchema = z
  .object({
    companyLinkedinUrl: ownAccountSchemas.companyLinkedinUrl.nullable(),
    companyXHandle: ownAccountSchemas.companyXHandle.nullable(),
    personalLinkedinUrl: ownAccountSchemas.personalLinkedinUrl.nullable(),
    personalXHandle: ownAccountSchemas.personalXHandle.nullable(),
  })
  .partial();

const CompanyWebsiteSchema = accountSchema(publicHostName, "Use a website, such as acme.com");

export const CompanyDetailsQuerySchema = z.object({
  name: visibleTextSchema(productLimits.name.MAX_LENGTH),
  domain: CompanyWebsiteSchema.optional(),
  linkedinUrl: ownAccountSchemas.companyLinkedinUrl.optional(),
});

export type CompanyDetailsQuery = z.infer<typeof CompanyDetailsQuerySchema>;

export const CompanyLogoQuerySchema = CompanyDetailsQuerySchema.extend({
  xHandle: ownAccountSchemas.companyXHandle.optional(),
}).refine(
  ({ domain, linkedinUrl, xHandle }) => (domain ?? linkedinUrl ?? xHandle) !== undefined,
  "Name a website, a LinkedIn page or an X account",
);

export type CompanyLogoQuery = z.infer<typeof CompanyLogoQuerySchema>;

const CompetitorSchema = z.object({
  name: visibleTextSchema(productLimits.name.MAX_LENGTH),
  domain: CompanyWebsiteSchema.nullable(),
  linkedinUrl: ownAccountSchemas.companyLinkedinUrl.nullable(),
  xHandle: ownAccountSchemas.companyXHandle.nullable(),
  logoUrl: z
    .string()
    .nullable()
    .default(null)
    .transform((logoUrl) => externalImageSrc(logoUrl, ["brand"])),
});

function hasNoRepeat(addresses: readonly (string | null)[]): boolean {
  const known = addresses.filter((address) => address !== null);
  return new Set(known).size === known.length;
}

const CompetitorsSchema = z
  .array(CompetitorSchema)
  .max(productLimits.competitors.MAX_ITEMS)
  .refine(
    (competitors) =>
      hasNoRepeat(competitors.map(({ domain }) => domain)) &&
      hasNoRepeat(competitors.map(({ linkedinUrl }) => linkedinUrl)),
    "Name each competitor once",
  );

function isKeyword(text: string): boolean {
  const { length } = searchWordStarts(text);
  return length > 0 && length <= productLimits.keywords.MAX_WORDS;
}

const KeywordsSchema = visibleTextListSchema(productLimits.keywords).refine(
  (keywords) => keywords.every(isKeyword),
  `Use 1 to ${String(productLimits.keywords.MAX_WORDS)} words for a keyword`,
);

function choicesSchema<Choice extends string>(
  choices: readonly Choice[],
  maxItems: number = choices.length,
) {
  return z
    .array(z.enum(choices, "Choose from the list"))
    .max(maxItems)
    .transform((chosen) => {
      const known: ReadonlySet<string> = new Set(chosen);
      return choices.filter((choice) => known.has(choice));
    });
}

const ProductChangesSchema = z.object({
  name: visibleTextSchema(productLimits.name.MAX_LENGTH).optional(),
  website: WebsiteSchema.nullable().optional(),
  description: visibleTextSchema(productLimits.description.MAX_LENGTH).nullable().optional(),
  offer: visibleTextSchema(productLimits.offer.MAX_LENGTH).optional(),
  idealCustomer: visibleTextSchema(productLimits.idealCustomer.MAX_LENGTH).optional(),
  voice: visibleTextSchema(productLimits.voice.MAX_LENGTH).optional(),
  painPoints: visibleTextListSchema(productLimits.painPoints).optional(),
  exclusions: visibleTextListSchema(productLimits.exclusions).optional(),
  competitors: CompetitorsSchema.optional(),
  industry: visibleTextSchema(productLimits.industry.MAX_LENGTH).nullable().optional(),
  keyFeatures: visibleTextListSchema(productLimits.keyFeatures).optional(),
  socialProof: visibleTextListSchema(productLimits.socialProof).optional(),
  campaignGoal: CampaignGoalSchema.optional(),
  tone: MessageToneSchema.optional(),
  ownAccounts: UpdateOwnAccountsSchema.optional(),
  trackedEvents: choicesSchema(BuyingEventSchema.options).optional(),
  targetTitles: visibleTextListSchema(productLimits.targetTitles).optional(),
  targetIndustries: choicesSchema(industries, productLimits.targetIndustries.MAX_ITEMS).optional(),
  targetLocations: choicesSchema(
    targetLocations,
    productLimits.targetLocations.MAX_ITEMS,
  ).optional(),
  targetCompanyTypes: choicesSchema(companyTypes).optional(),
  targetCompanySizes: choicesSchema(companySizes).optional(),
  keywords: KeywordsSchema.optional(),
});

function hasChange(changes: object): boolean {
  return Object.values(changes).some((value) => value !== undefined);
}

const NO_CHANGE = { error: "Provide at least one field to update" };

export const UpdateProductBodySchema = ProductChangesSchema.refine(hasChange, NO_CHANGE);

export type UpdateProductBody = z.infer<typeof UpdateProductBodySchema>;

const CampaignNameSchema = visibleTextSchema(productLimits.campaignName.MAX_LENGTH);

export const CreateCampaignBodySchema = z.object({
  name: CampaignNameSchema,
  idealCustomer: visibleTextSchema(productLimits.idealCustomer.MAX_LENGTH),
});

export type CreateCampaignBody = z.infer<typeof CreateCampaignBodySchema>;

export const SetCampaignStatusBodySchema = z.object({ status: CampaignStatusSchema });

export type SetCampaignStatusBody = z.infer<typeof SetCampaignStatusBodySchema>;

export const UpdateCampaignBodySchema = ProductChangesSchema.pick({
  idealCustomer: true,
  exclusions: true,
  campaignGoal: true,
  tone: true,
  painPoints: true,
  trackedEvents: true,
  targetTitles: true,
  targetIndustries: true,
  targetLocations: true,
  targetCompanyTypes: true,
  targetCompanySizes: true,
  keywords: true,
})
  .extend({ name: CampaignNameSchema.optional() })
  .refine(hasChange, NO_CHANGE);

export type UpdateCampaignBody = z.infer<typeof UpdateCampaignBodySchema>;

export const WriteProfileDraftBodySchema = z.object({
  description: visibleTextSchema(productLimits.description.MAX_LENGTH)
    .nullable()
    .describe("The description to start from, null to start from the website alone"),
});

export type WriteProfileDraftBody = z.infer<typeof WriteProfileDraftBodySchema>;

export const SeedProductE2eBodySchema = z.object({
  state: z.enum([
    "analyzed",
    "analyzing",
    "failed",
    "finished",
    "previewed",
    "previewing",
    "targeted",
  ]),
});

export type SeedProductE2eBody = z.infer<typeof SeedProductE2eBodySchema>;

export const SeedCampaignE2eBodySchema = z.object({
  name: CampaignNameSchema,
  status: CampaignStatusSchema,
});

export type SeedCampaignE2eBody = z.infer<typeof SeedCampaignE2eBodySchema>;
