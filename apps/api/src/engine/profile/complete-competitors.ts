import type { CampaignProduct, Product } from "@huglead/db";
import { claimPlaces } from "../../lib/claim-places.js";
import { competitorDomain } from "../fingerprint.js";
import { profileHash } from "../person.js";
import { isSameCompanyName } from "../targeting/company-name.js";
import { lookUpCompanyDomain, lookUpCompetitorPages } from "./competitors.js";
import { profileConstants } from "./constants.js";
import { saveBuild } from "./save-build.js";

type Competitor = Product["competitors"][number];
type CompanyPages = Omit<Competitor, "domain" | "name"> & { domain: string };

interface FoundPages {
  competitor: Competitor;
  pages: CompanyPages;
}

function lacksPages({ linkedinUrl, xHandle }: Pick<Competitor, "linkedinUrl" | "xHandle">) {
  return linkedinUrl === null && xHandle === null;
}

async function domainOf({ domain, name }: Competitor, productId: string): Promise<string | null> {
  return domain ?? lookUpCompanyDomain(name, productId, isSameCompanyName);
}

async function findPages(
  competitor: Competitor,
  { id: productId, url }: Product,
): Promise<FoundPages | null> {
  const domain = await domainOf(competitor, productId);

  if (domain === null || domain === competitorDomain(url)) {
    return null;
  }

  const pages = await lookUpCompetitorPages(domain, productId);

  if (pages === null || lacksPages(pages)) {
    return null;
  }

  const { linkedinUrl, logoUrl, xHandle } = pages;
  return { competitor, pages: { domain, linkedinUrl, logoUrl, xHandle } };
}

function isSameCompany({ domain, linkedinUrl }: Competitor, found: CompanyPages): boolean {
  return domain === found.domain || (linkedinUrl !== null && linkedinUrl === found.linkedinUrl);
}

function isUntouched(now: Competitor, { domain, name }: Competitor): boolean {
  return now.domain === domain && now.name === name && lacksPages(now);
}

function withPages(
  stored: readonly Competitor[],
  found: readonly (FoundPages | null)[],
): Competitor[] {
  const competitors = [...stored];

  for (const { competitor, pages } of found.filter((result) => result !== null)) {
    const index = competitors.findIndex((now) => isUntouched(now, competitor));
    const now = competitors[index];

    if (
      now !== undefined &&
      !competitors.toSpliced(index, 1).some((other) => isSameCompany(other, pages))
    ) {
      competitors.splice(index, 1, { ...now, ...pages, logoUrl: pages.logoUrl ?? now.logoUrl });
    }
  }

  return competitors;
}

async function mayLookUp({ competitors, id }: Product): Promise<boolean> {
  const names = profileHash(JSON.stringify(competitors.map(({ name }) => name)));
  const limit = {
    ...profileConstants.competitorLookups,
    key: `engine:competitor-pages:${id}:${names}`,
  };

  return (await claimPlaces([limit], { id })) !== null;
}

export async function completeCompetitors(
  product: CampaignProduct,
): Promise<CampaignProduct | null> {
  const { competitors } = product;

  if (!competitors.some(lacksPages) || !(await mayLookUp(product))) {
    return product;
  }

  const found = await Promise.all(
    competitors.map(async (competitor) =>
      lacksPages(competitor) ? findPages(competitor, product) : null,
    ),
  );

  const saved = await saveBuild(product, (current) => ({
    competitors: withPages(current.competitors, found),
  }));

  return saved === null ? null : saved.product;
}
