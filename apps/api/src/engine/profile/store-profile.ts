import { type CampaignProduct, isOnboarding, type Product, repositories } from "@huglead/db";
import { time } from "@huglead/shared/constants";
import { claimOnce, readClaim } from "../../lib/claims.js";
import { isBalanceRefusal } from "../balance-refusal.js";
import {
  findCampaignProduct,
  saveCampaignProgress,
  updateCampaignProduct,
} from "../campaign-product.js";
import { profileHash } from "../person.js";
import { forgetSetupFailure, rememberWebsite } from "../preview/setup-failure.js";
import { currentUnpaidRun } from "../preview/unpaid-run.js";
import { lookUpCompetitors, lookUpOwnPages } from "./competitors.js";
import { createTemplates } from "./message-templates.js";
import { withFoundAccounts } from "./own-accounts.js";
import { readSite } from "./read-site.js";
import { saveBuild } from "./save-build.js";
import { isNamedAfterHost } from "./website.js";
import { writeProfile, type WrittenProfile } from "./write-profile.js";

type CompanyProfile = Pick<
  Product,
  "description" | "industry" | "keyFeatures" | "ownAccounts" | "socialProof"
>;

export type ProfileChanges = Partial<CompanyProfile & Pick<Product, "name">> &
  Pick<CampaignProduct, "competitors" | "icp" | "offer" | "painPoints" | "voice">;

export interface StoredProfile {
  hasFoundCompetitors: boolean;
  product: CampaignProduct;
}

export async function isStillCurrent({
  rows: {
    product: { id, updatedAt },
  },
}: CampaignProduct): Promise<boolean> {
  const stored = await repositories.product.findById(id);
  return stored?.updatedAt.getTime() === updatedAt.getTime();
}

export async function findBuilding(
  productId: string,
  startedAt?: string,
): Promise<CampaignProduct | null> {
  const product = await findCampaignProduct(productId);
  const runStartedAt = product?.rows.product.updatedAt.toISOString();
  const isSameRun = startedAt === undefined || runStartedAt === startedAt;

  return product?.status === "building" && isSameRun ? product : null;
}

async function companyProfile(
  product: CampaignProduct,
  profile: WrittenProfile,
): Promise<Partial<CompanyProfile>> {
  const { description, id: productId, industry, keyFeatures, socialProof, url } = product;

  if (!isOnboarding(product) || description !== null || url === null) {
    return {};
  }

  const pages = await lookUpOwnPages(url, productId);

  return {
    description: profile.description || null,
    industry: industry ?? profile.industry,
    keyFeatures: keyFeatures.length > 0 ? keyFeatures : profile.keyFeatures,
    socialProof: socialProof.length > 0 ? socialProof : profile.socialProof,
    ownAccounts: withFoundAccounts(product.ownAccounts, {
      companyLinkedinUrl: pages?.linkedinUrl ?? null,
      companyXHandle: pages?.xHandle ?? null,
    }),
  };
}

function hasChosenLists(product: CampaignProduct): boolean {
  return isOnboarding(product) && product.keywordSuggestions.length > 0;
}

function keepsCompetitors(product: CampaignProduct): boolean {
  return hasChosenLists(product) || product.competitors.length > 0;
}

function keepsPainPoints(product: CampaignProduct): boolean {
  return hasChosenLists(product) || product.painPoints.length > 0;
}

function pageKey({ id, url }: Product): string {
  return `engine:page-text:${id}:${profileHash(url ?? "")}`;
}

async function writeFrom(
  product: CampaignProduct,
  pageText: string | null,
  write: typeof writeProfile,
): Promise<WrittenProfile | null> {
  try {
    return await write(product, pageText);
  } catch (err) {
    if (pageText !== null && isBalanceRefusal(err)) {
      await claimOnce(pageKey(product), time.ONE_DAY, pageText);
    }

    throw err;
  }
}

export async function describeProduct(
  product: CampaignProduct,
  write: typeof writeProfile = writeProfile,
): Promise<ProfileChanges | null> {
  const { description } = product;
  const pageText = (await readClaim(pageKey(product))) ?? (await readSite(product));

  if (!(await isStillCurrent(product))) {
    return null;
  }

  if (currentUnpaidRun() === undefined) {
    await rememberWebsite(product, pageText !== null);
  }

  const profile =
    pageText === null && description === null ? null : await writeFrom(product, pageText, write);

  if (profile === null) {
    return null;
  }

  const [competitors, company] = await Promise.all([
    keepsCompetitors(product)
      ? product.competitors
      : lookUpCompetitors(profile.competitors, product),
    companyProfile(product, profile),
  ]);

  if (!(await isStillCurrent(product))) {
    return null;
  }

  const { icp, name, offer, painPoints, templates, voice } = profile;

  if (isOnboarding(product)) {
    await repositories.messageTemplate.deleteWithoutFixedText(product.campaignId);
  }

  await createTemplates(product, templates);

  return {
    ...company,
    offer: product.offer || offer,
    icp: product.icp || icp,
    voice: product.voice || voice,
    painPoints: keepsPainPoints(product) ? product.painPoints : painPoints,
    ...(isNamedAfterHost(product) ? { name } : {}),
    competitors,
  };
}

function withoutSaved(
  { ownAccounts, ...written }: ProfileChanges,
  read: CampaignProduct,
  current: CampaignProduct,
): Partial<ProfileChanges> {
  const before = new Map<string, unknown>(Object.entries(read));
  const now = new Map<string, unknown>(Object.entries(current));

  const unsaved = Object.entries(written).filter(
    ([column]) => JSON.stringify(before.get(column)) === JSON.stringify(now.get(column)),
  );

  return {
    ...Object.fromEntries(unsaved),
    ...(ownAccounts && {
      ownAccounts: withFoundAccounts(current.ownAccounts, ownAccounts, read.ownAccounts),
    }),
  };
}

export async function storeProfile(
  product: CampaignProduct,
  startedAt: string | undefined,
): Promise<StoredProfile | null> {
  const changes = await describeProduct(product);

  if (changes === null) {
    const current = await findBuilding(product.id, product.rows.product.updatedAt.toISOString());

    if (current !== null && current.offer !== "") {
      return { hasFoundCompetitors: false, product: current };
    }

    const stopped = await updateCampaignProduct(product, {
      status: "needs_description",
    });

    if (stopped !== null && currentUnpaidRun() === undefined) {
      await forgetSetupFailure(product.id);
    }

    return null;
  }

  const saved = await saveBuild(
    product,
    (current) => withoutSaved(changes, product, current),
    startedAt === undefined ? updateCampaignProduct : saveCampaignProgress,
  );

  return saved === null
    ? null
    : {
        hasFoundCompetitors: !keepsCompetitors(product) && saved.written.competitors !== undefined,
        product: saved.product,
      };
}
