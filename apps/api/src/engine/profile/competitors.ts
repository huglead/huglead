import type { Product } from "@huglead/db";
import { productLimits, time } from "@huglead/shared/constants";
import type { CompanyDetailsDto } from "@huglead/shared/dtos";
import {
  externalImageSrc,
  hostWithoutWww,
  isSvgImage,
  publicHostName,
  xOwnPages,
} from "@huglead/shared/utils";
import * as z from "zod";
import { reportError } from "../../lib/error-reporting.js";
import { competitorDomain, textTerms } from "../fingerprint.js";
import { canonicalProfileUrl } from "../person.js";
import { isSameCompanyName } from "../targeting/company-name.js";
import { type RecordUsage, usageRecorder } from "../usage.js";
import { VendorError } from "../vendor-error.js";
import { contextDevClient, maxCredits } from "../vendors/context-dev.js";
import { OptionalTextSchema, usableItems } from "../vendors/vendor-answer.js";
import { parseWebUrl } from "../web-url.js";
import { profileConstants } from "./constants.js";
import { cleanProfileText } from "./profile-text.js";

export interface ProposedCompetitor {
  domain: string;
  name: string;
}

type BrandPages = Omit<CompanyDetailsDto, "domain">;

interface CompanyPages extends BrandPages {
  name: string | null;
}

export interface CompanyLookup {
  details: CompanyDetailsDto;
  isComplete: boolean;
}

export interface LogoLookup {
  isComplete: boolean;
  logoUrl: string | null;
}

export type CompanyIdentity = Pick<
  Product["competitors"][number],
  "domain" | "linkedinUrl" | "name"
>;

type BrandLookup = { type: "by_domain"; domain: string } | { type: "by_name"; name: string };

interface BrandRequest {
  lookup: BrandLookup;
  operation: string;
  recordUsage: RecordUsage;
  waitMs?: number;
}

type Competitor = Product["competitors"][number];

const LINKEDIN_COMPANY_URL = /^https:\/\/linkedin\.com\/company\/[^/]+$/;
const X_PROFILE_URL = /^https:\/\/x\.com\/(\w+)$/;
const ONE_SEGMENT_PATH = /^\/[^/]+\/?$/;
const ANSWER_MARGIN = 1.2;
const MAX_WIDTH_PER_HEIGHT = 1.5;
const MAX_SQUARE_RATIO = 1.2;
const MIN_SIDE_PX = 32;
const UNKNOWN_BRAND_CODES: ReadonlySet<string | null> = new Set(["NOT_FOUND", "WEBSITE_NOT_FOUND"]);
const BRAND_NAME_MIN_LENGTH = 3;
const BRAND_NAME_MAX_LENGTH = 30;

const NO_DETAILS: CompanyDetailsDto = {
  domain: null,
  linkedinUrl: null,
  logoUrl: null,
  xHandle: null,
};

const AmountSchema = z.number().nonnegative().nullable().catch(null);

const ImageSchema = z.object({ height: AmountSchema, url: z.string(), width: AmountSchema });

const OptionalImageSchema = ImageSchema.nullable().catch(null);
const LightImageSchema = z.object({ light: OptionalImageSchema }).nullable().catch(null);

const LogoSchema = ImageSchema.extend({
  mode: z.enum(["dark", "has_opaque_background", "light"]),
  type: z.enum(["icon", "logo"]),
});

const AddressSchema = z.object({
  city: OptionalTextSchema,
  country: OptionalTextSchema,
  country_code: OptionalTextSchema,
  region: OptionalTextSchema,
});

const EmployeesSchema = z.object({ count: AmountSchema, max: AmountSchema, min: AmountSchema });

const BrandSchema = z.object({
  brand: z
    .object({
      address: AddressSchema.nullable().catch(null),
      description: OptionalTextSchema,
      domain: z.string().nullish(),
      employees: EmployeesSchema.nullable().catch(null),
      favicon: OptionalImageSchema,
      icon: LightImageSchema,
      industries: usableItems(z.object({ industry: z.string() })).catch([]),
      logo: LightImageSchema,
      logos: usableItems(LogoSchema).catch([]),
      name: z.string().nullish(),
      socials: z.object({ linkedin: z.string().nullish(), x: OptionalTextSchema }).nullish(),
    })
    .nullish(),
  partial: z.boolean().nullish(),
});

type BrandAnswer = z.infer<typeof BrandSchema>;
type OptionalBrand = BrandAnswer["brand"];
export type Brand = NonNullable<OptionalBrand>;
export type BrandImage = z.infer<typeof ImageSchema>;
export type BrandLogos = Pick<Brand, "favicon" | "icon" | "logo" | "logos">;

export function companyPageUrl(url: string | null | undefined): string | null {
  const canonicalUrl = canonicalProfileUrl(url ?? "");
  return canonicalUrl !== null && LINKEDIN_COMPANY_URL.test(canonicalUrl) ? canonicalUrl : null;
}

export function xHandleOf(url: string | null | undefined): string | null {
  const isOnePage = ONE_SEGMENT_PATH.test(parseWebUrl(url ?? "")?.pathname ?? "");
  const handle = X_PROFILE_URL.exec(canonicalProfileUrl(url ?? "") ?? "")?.[1];

  return !isOnePage || handle === undefined || xOwnPages.has(handle) ? null : handle;
}

function isCompact({ height, width }: BrandImage): boolean {
  return height !== null && width !== null && width <= height * MAX_WIDTH_PER_HEIGHT;
}

function isNearlySquare({ height, width }: BrandImage): boolean {
  return (
    height !== null &&
    width !== null &&
    Math.max(height, width) <= Math.min(height, width) * MAX_SQUARE_RATIO
  );
}

function isUsableLogo({ height, url, width }: BrandImage): boolean {
  const shortSide = Math.min(height ?? MIN_SIDE_PX, width ?? MIN_SIDE_PX);
  return shortSide >= MIN_SIDE_PX && parseWebUrl(url) !== null && !isSvgImage(url);
}

export function lightLogosOf({ favicon, icon, logo, logos }: BrandLogos): BrandImage[] {
  const { icon: icons = [], logo: wordmarks = [] } = Object.groupBy(
    logos.filter(({ mode }) => mode !== "dark"),
    ({ type }) => type,
  );
  const possiblePhotos = new Set(
    wordmarks.filter(({ mode }) => mode === "has_opaque_background").map(({ url }) => url),
  );
  const compact = [logo?.light, ...wordmarks].filter(
    (image) =>
      image != null && (possiblePhotos.has(image.url) ? isNearlySquare(image) : isCompact(image)),
  );

  return [icon?.light, ...icons, favicon, ...compact]
    .filter((image) => image != null)
    .filter(isUsableLogo);
}

function logoUrlOf(brand: OptionalBrand): string | null {
  const logos = brand == null ? [] : lightLogosOf(brand);
  return (
    logos.map(({ url }) => externalImageSrc(url, ["brand"])).find((url) => url !== null) ?? null
  );
}

function pagesOf(brand: OptionalBrand): BrandPages {
  return {
    linkedinUrl: companyPageUrl(brand?.socials?.linkedin),
    logoUrl: logoUrlOf(brand),
    xHandle: xHandleOf(brand?.socials?.x),
  };
}

async function lookUpBrand({
  lookup,
  operation,
  recordUsage,
  waitMs = time.TEN_SECONDS,
}: BrandRequest): Promise<BrandAnswer> {
  return contextDevClient(recordUsage).request({
    operation,
    highestCredits: maxCredits.brand,
    method: "POST",
    path: "/brand",
    body: {
      ...lookup,
      timeoutOpts: { milliseconds: waitMs, behavior: "return-partial" },
    },
    schema: BrandSchema,
    timeoutMs: waitMs * ANSWER_MARGIN,
  });
}

function isUnknownBrand(err: unknown): boolean {
  return err instanceof VendorError && UNKNOWN_BRAND_CODES.has(err.code);
}

export async function lookUpDomainBrand({
  domain,
  ...request
}: Omit<BrandRequest, "lookup"> & { domain: string }): Promise<Brand | null> {
  try {
    const { brand } = await lookUpBrand({ ...request, lookup: { type: "by_domain", domain } });
    return brand ?? null;
  } catch (err) {
    if (isUnknownBrand(err)) {
      return null;
    }

    throw err;
  }
}

async function lookUpCompanyPages(
  operation: string,
  domain: string,
  productId: string,
): Promise<CompanyPages | null> {
  try {
    const { brand } = await lookUpBrand({
      lookup: { type: "by_domain", domain },
      operation,
      recordUsage: usageRecorder({ productId }),
    });

    return {
      ...pagesOf(brand),
      name: cleanProfileText(brand?.name ?? "", productLimits.name.MAX_LENGTH) || null,
    };
  } catch (err) {
    if (isUnknownBrand(err)) {
      return null;
    }

    reportError(err, { extra: { phase: operation.replace(".", "_"), productId } });
    return { linkedinUrl: null, logoUrl: null, name: null, xHandle: null };
  }
}

export async function lookUpCompetitorPages(
  domain: string,
  productId: string,
): Promise<CompanyPages | null> {
  return lookUpCompanyPages("profile.competitor", domain, productId);
}

export async function lookUpOwnPages(
  website: string,
  productId: string,
): Promise<CompanyPages | null> {
  return lookUpCompanyPages("profile.company", hostWithoutWww(new URL(website)), productId);
}

export function publicCompetitorDomain(website: string): string | null {
  return publicHostName(competitorDomain(website) ?? "");
}

export function hasSameWords(left: string, right: string): boolean {
  return textTerms(left).join(" ") === textTerms(right).join(" ");
}

function hasBrandName(name: string): boolean {
  return name.length >= BRAND_NAME_MIN_LENGTH && name.length <= BRAND_NAME_MAX_LENGTH;
}

function isBrandOf(brand: OptionalBrand, { domain, linkedinUrl, name }: CompanyIdentity): boolean {
  if (domain !== null) {
    return true;
  }

  const page = companyPageUrl(brand?.socials?.linkedin);

  return page === null || linkedinUrl === null
    ? isSameCompanyName(brand?.name ?? "", name)
    : page === linkedinUrl;
}

function detailsOf(brand: OptionalBrand, company: CompanyIdentity): CompanyDetailsDto {
  return brand == null || !isBrandOf(brand, company)
    ? NO_DETAILS
    : {
        ...pagesOf(brand),
        domain: company.domain ?? publicCompetitorDomain(brand.domain ?? ""),
      };
}

export async function lookUpCompanyDetails(
  company: CompanyIdentity,
  productId: string,
): Promise<CompanyLookup> {
  const { domain, name } = company;

  if (domain === null && !hasBrandName(name)) {
    return { details: NO_DETAILS, isComplete: false };
  }

  const lookup: BrandLookup =
    domain === null ? { type: "by_name", name } : { type: "by_domain", domain };

  try {
    const { brand, partial } = await lookUpBrand({
      lookup,
      operation: "profile.company_details",
      recordUsage: usageRecorder({ productId }),
    });
    const details = detailsOf(brand, company);
    const isFound = Object.values(details).some((detail) => detail !== null);

    if (partial === true && !isFound) {
      throw new VendorError(
        "context_dev profile.company_details did not finish the brand in time",
        {
          provider: "context_dev",
          retryable: true,
        },
      );
    }

    return { details, isComplete: isFound && partial !== true };
  } catch (err) {
    if (isUnknownBrand(err)) {
      return { details: NO_DETAILS, isComplete: false };
    }

    throw err;
  }
}

export async function lookUpWebsiteLogo(domain: string, productId: string): Promise<LogoLookup> {
  try {
    const { brand, partial } = await lookUpBrand({
      lookup: { type: "by_domain", domain },
      operation: "profile.company_logo",
      recordUsage: usageRecorder({ productId }),
    });

    return { isComplete: partial !== true, logoUrl: logoUrlOf(brand) };
  } catch (err) {
    if (isUnknownBrand(err)) {
      return { isComplete: true, logoUrl: null };
    }

    throw err;
  }
}

export async function lookUpCompanyDomain(
  name: string,
  productId: string,
  isSameName = hasSameWords,
): Promise<string | null> {
  if (!hasBrandName(name)) {
    return null;
  }

  try {
    const { brand } = await lookUpBrand({
      lookup: { type: "by_name", name },
      operation: "signals.company",
      recordUsage: usageRecorder({ productId }),
    });

    return isSameName(brand?.name ?? "", name) ? publicCompetitorDomain(brand?.domain ?? "") : null;
  } catch (err) {
    if (!isUnknownBrand(err)) {
      reportError(err, { extra: { phase: "signal_company", productId } });
    }

    return null;
  }
}

function usableCompetitors(
  proposed: readonly ProposedCompetitor[],
  productUrl: string | null,
): ProposedCompetitor[] {
  const ownDomain = competitorDomain(productUrl);
  const names = new Map<string, string>();

  for (const competitor of proposed) {
    const domain = publicCompetitorDomain(competitor.domain);
    const name = cleanProfileText(competitor.name, productLimits.name.MAX_LENGTH);

    if (domain !== null && domain !== ownDomain && name !== "" && !names.has(domain)) {
      names.set(domain, name);
    }
  }

  return Array.from(names, ([domain, name]) => ({ domain, name })).slice(
    0,
    profileConstants.maxCompetitors,
  );
}

function withUnsharedPage(
  competitor: Competitor,
  index: number,
  competitors: readonly Competitor[],
): Competitor {
  const { linkedinUrl } = competitor;
  const first = competitors.findIndex((other) => other.linkedinUrl === linkedinUrl);

  return first === index ? competitor : { ...competitor, linkedinUrl: null };
}

export async function lookUpCompetitors(
  proposed: readonly ProposedCompetitor[],
  { id: productId, url }: Pick<Product, "id" | "url">,
): Promise<Competitor[]> {
  const competitors = await Promise.all(
    usableCompetitors(proposed, url).map(async (competitor) => {
      const pages = await lookUpCompetitorPages(competitor.domain, productId);
      return pages === null
        ? []
        : [
            {
              ...competitor,
              linkedinUrl: pages.linkedinUrl,
              logoUrl: pages.logoUrl,
              xHandle: pages.xHandle,
            },
          ];
    }),
  );

  return competitors.flat().map(withUnsharedPage);
}
