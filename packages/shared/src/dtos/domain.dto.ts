import * as z from "zod";

const DomainStateSchema = z.enum(["yours", "registering", "checking", "lost"]);

export type DomainState = z.infer<typeof DomainStateSchema>;

const DomainSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  state: DomainStateSchema.describe(
    "`registering` once it is bought, `yours` once it works, `checking` while nobody knows if the " +
      "order went through, `lost` when it couldn't be registered",
  ),
});

export type DomainDto = z.infer<typeof DomainSchema>;

const CompanyStandingSchema = z.enum(["no_website", "unchecked", "waiting", "passed"]);

export type CompanyStanding = z.infer<typeof CompanyStandingSchema>;

const DomainPurchaseSchema = z.enum(["open", "admins_only", "used"]);

export type DomainPurchase = z.infer<typeof DomainPurchaseSchema>;

const DomainsOnSchema = z.object({
  status: z.literal("on"),
  company: CompanyStandingSchema.describe(
    "Whether the caller's login email is on the organization's website, or a person checked it",
  ),
  domains: z.array(DomainSchema).describe("The organization's domains, newest first"),
  purchase: DomainPurchaseSchema.describe(
    "Whether the caller may buy a domain: `used` when they bought one for another organization",
  ),
  site: z.string().nullable().describe("The host of the organization's website"),
});

export type DomainsOnDto = z.infer<typeof DomainsOnSchema>;

const DomainsSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("off") }),
  z.object({ status: z.literal("unavailable") }),
  DomainsOnSchema,
]);

export type DomainsDto = z.infer<typeof DomainsSchema>;

export const DomainsResponseSchema = z.object({
  success: z.literal(true),
  data: DomainsSchema,
});

export type DomainsResponse = z.infer<typeof DomainsResponseSchema>;

const DomainSearchSchema = z.object({
  asked: z
    .object({ isFree: z.boolean(), name: z.string() })
    .nullable()
    .describe("The domain the caller looked for, and whether it can be bought"),
  suggestions: z
    .array(z.string())
    .describe("Up to three other domains that can be bought, made from the website's name"),
});

export type DomainSearchDto = z.infer<typeof DomainSearchSchema>;

export const DomainSearchResponseSchema = z.object({
  success: z.literal(true),
  data: DomainSearchSchema,
});

export type DomainSearchResponse = z.infer<typeof DomainSearchResponseSchema>;

export const DomainBoughtResponseSchema = z.object({
  success: z.literal(true),
  data: DomainSchema,
});

export type DomainBoughtResponse = z.infer<typeof DomainBoughtResponseSchema>;
