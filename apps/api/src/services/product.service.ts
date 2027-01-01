import {
  type CampaignProduct,
  isOnboarding,
  isSetUp,
  type Product,
  repositories,
} from "@huglead/db";
import { errors, httpStatus, type OnboardingStep } from "@huglead/shared/constants";
import { isPlanningPreview } from "@huglead/shared/dtos";
import type { SaveOnboardingStepBody, UpdateProductBody } from "@huglead/shared/validators";
import { HTTPException } from "hono/http-exception";
import { randomUUID } from "node:crypto";
import {
  type CampaignProductUpdate,
  findFirstCampaignProduct,
  unwrittenCustomer,
  updateCampaignProduct,
} from "../engine/campaign-product.js";
import { createProductIfNone } from "../engine/create-product.js";
import { enqueue } from "../engine/enqueue.js";
import { isBuildStalled, needsDescription } from "../engine/profile/build-stalled.js";
import { savedAccounts } from "../engine/profile/own-accounts.js";
import { startBuild } from "../engine/profile/start-build.js";
import {
  isNamedAfterHost,
  organizationWebsite,
  type OrganizationWebsite,
} from "../engine/profile/website.js";
import {
  assertNotBuilding,
  hasNeverPaid,
  isBeingSetUp,
  saveCampaignChange,
  sendCampaignChange,
  toCampaignSettings,
} from "./campaign-save.js";
import { organizationPlanService } from "./organization-plan.service.js";
import { findRequestedCampaign } from "./requested-campaign.js";
import { requirePublicWebsite } from "./require-public-website.js";

const UPDATE_TRIES = 10;
const MANUAL_STEP: OnboardingStep = "profile";

type ProductChanges = UpdateProductBody | ((product: CampaignProduct) => UpdateProductBody);

interface UpdateOptions {
  campaignId?: string;
  isAsSeen?: (product: CampaignProduct) => boolean;
}

type WebsiteAndName = Partial<Pick<Product, "name" | "url">>;

interface OwedBuild {
  start: CampaignProductUpdate;
  undo: CampaignProductUpdate;
}

interface UpdateMode {
  build: OwedBuild | null;
  isSettingUp: boolean;
  site: WebsiteAndName;
}

export interface ProductServiceDeps {
  nameOrganizationAfter: (organizationId: string, companyName: string) => Promise<void>;
}

async function requireWebsite(
  organizationId: string,
  website: string,
  hasDescription: boolean,
): Promise<OrganizationWebsite> {
  return organizationWebsite(organizationId, await requirePublicWebsite(website, hasDescription));
}

async function requireChangeableWebsite(product: Product, newUrl: string | null): Promise<void> {
  if (product.url !== newUrl && (await hasNeverPaid(product))) {
    throw new HTTPException(httpStatus.PAYMENT_REQUIRED, {
      message: errors.ORGANIZATION_ACCESS_RESTRICTED,
    });
  }
}

function onboardingChanges(
  product: Product,
  { description = product.description }: UpdateProductBody,
  isSettingUp: boolean,
): CampaignProductUpdate {
  const isDescribed = description !== null;
  const isRewritten = isSettingUp && description !== product.description;

  return {
    ...(isRewritten ? { offer: "", icp: "" } : {}),
    ...(isDescribed && product.status === "needs_description" ? { status: "ready" } : {}),
  };
}

function manualUrl(product: Product, site: OrganizationWebsite | null | undefined): string | null {
  return site === undefined ? product.url : (site?.url ?? null);
}

function manualChanges(
  product: Product,
  site: OrganizationWebsite | null | undefined,
): CampaignProductUpdate {
  const url = manualUrl(product, site);
  const isKnown = product.offer !== "" || product.description !== null;
  const status = isKnown ? "ready" : "needs_description";

  return {
    ...(product.onboardingStep === null ? { onboardingStep: MANUAL_STEP } : {}),
    ...(product.status === "building" ? { status } : {}),
    ...(url === product.url
      ? {}
      : {
          url,
          offer: "",
          icp: "",
          ...(isNamedAfterHost(product) ? { name: site?.name ?? "" } : {}),
        }),
  };
}

async function buildFromDescription(product: CampaignProduct): Promise<OwedBuild> {
  const { description, icp, offer, status } = product;
  const isRewritten = status === "building" && !isOnboarding(product);

  return {
    start: { status: "building", ...(isRewritten ? await unwrittenCustomer(product) : {}) },
    undo: { description, icp, offer, status: "needs_description" },
  };
}

async function owedBuild(
  product: CampaignProduct,
  { description }: UpdateProductBody,
  { url = product.url }: WebsiteAndName,
): Promise<OwedBuild | null> {
  const isDescribed = typeof description === "string" && needsDescription(product);
  const isMoved = url !== product.url && isBuildStalled(product);

  if (!isDescribed && !isMoved) {
    return null;
  }

  if ((await repositories.engineAccess.ofProduct(product.id))?.isPaying !== true) {
    return null;
  }

  return isDescribed
    ? buildFromDescription(product)
    : { start: { status: "building" }, undo: { status: "building" } };
}

export class ProductService {
  public constructor(private readonly deps: ProductServiceDeps) {}

  public async saveOnboardingStep(
    organizationId: string,
    save: SaveOnboardingStepBody,
  ): Promise<void> {
    if (await repositories.product.saveOnboardingStep(organizationId, save)) {
      return;
    }

    const product = await repositories.product.findByOrganizationId(organizationId);

    if (product !== null && product.onboardingStep !== null) {
      throw new HTTPException(httpStatus.CONFLICT, { message: errors.CONFLICT });
    }
  }

  public async startManually(
    organizationId: string,
    website: string | null | undefined,
  ): Promise<CampaignProduct> {
    const site =
      typeof website === "string" ? await requireWebsite(organizationId, website, true) : website;

    for (let attempt = 0; attempt < UPDATE_TRIES; attempt += 1) {
      const product = await findFirstCampaignProduct(organizationId);

      if (!(await organizationPlanService.needsOnboarding(organizationId))) {
        throw new HTTPException(httpStatus.CONFLICT, { message: errors.CONFLICT });
      }

      if (product === null) {
        await createProductIfNone({
          id: site?.productId ?? randomUUID(),
          name: site?.name ?? "",
          onboardingStep: MANUAL_STEP,
          organizationId,
          status: "needs_description",
          url: site?.url ?? null,
        });
        continue;
      }

      const isFinished = isSetUp(product);

      const isOtherCompany =
        product.previewEndsAt !== null && product.url !== manualUrl(product, site);

      if (isFinished || isOtherCompany || isPlanningPreview(product)) {
        throw new HTTPException(httpStatus.CONFLICT, { message: errors.CONFLICT });
      }

      const changes = manualChanges(product, site);

      if (Object.keys(changes).length === 0) {
        return product;
      }

      const started = await updateCampaignProduct(product, changes);

      if (started !== null) {
        return started;
      }
    }

    throw new Error(`The product of organization ${organizationId} kept changing`);
  }

  public async updateOfOrganization(
    organizationId: string,
    wanted: ProductChanges,
    { campaignId, isAsSeen }: UpdateOptions = {},
  ): Promise<CampaignProduct> {
    let product = await findRequestedCampaign(organizationId, campaignId);

    for (let attempt = 0; attempt < UPDATE_TRIES; attempt += 1) {
      if (product === null) {
        throw new HTTPException(httpStatus.NOT_FOUND, { message: errors.NOT_FOUND });
      }

      if (isAsSeen?.(product) === false) {
        throw new HTTPException(httpStatus.PRECONDITION_FAILED, {
          message: errors.PRODUCT_CHANGED,
        });
      }

      const changes = typeof wanted === "function" ? wanted(product) : wanted;
      const isSettingUp = await isBeingSetUp(product);
      assertNotBuilding(product, isSettingUp);

      const site = await this.websiteAndName(product, changes);
      const build = await owedBuild(product, changes, site);
      const updated = await this.updateIfUnchanged(product, changes, { build, isSettingUp, site });

      if (updated !== null) {
        await sendCampaignChange(product, updated, changes);

        if (build !== null) {
          await startBuild(updated, build.undo);
        }

        if (changes.ownAccounts !== undefined && !isOnboarding(updated)) {
          await enqueue({ type: "accounts.sync", productId: updated.id });
        }

        if (isSettingUp && changes.name !== undefined) {
          await this.deps.nameOrganizationAfter(organizationId, changes.name);
        }

        return updated;
      }

      product = await findRequestedCampaign(organizationId, campaignId);
    }

    throw new Error(`The product of organization ${organizationId} kept changing`);
  }

  private async updateIfUnchanged(
    product: CampaignProduct,
    changes: UpdateProductBody,
    { build, isSettingUp, site }: UpdateMode,
  ): Promise<CampaignProduct | null> {
    const { offer, voice } = changes;
    const update: CampaignProductUpdate = {
      ...site,
      ...(product.onboardingStep === null ? {} : onboardingChanges(product, changes, isSettingUp)),
      ...build?.start,
      ...(offer === undefined ? {} : { offer }),
      ...toCampaignSettings(product, changes),
      ...(voice === undefined ? {} : { voice }),
      description: changes.description,
      competitors: changes.competitors,
      industry: changes.industry,
      keyFeatures: changes.keyFeatures,
      socialProof: changes.socialProof,
      ownAccounts:
        changes.ownAccounts === undefined
          ? undefined
          : savedAccounts(product.ownAccounts, changes.ownAccounts),
    };

    return saveCampaignChange(product, { changes, startsBuild: build !== null, update });
  }

  private async websiteAndName(
    product: Product,
    { description = product.description, name, website }: UpdateProductBody,
  ): Promise<WebsiteAndName> {
    if (website === undefined) {
      return { name };
    }

    if (website === null) {
      await requireChangeableWebsite(product, null);
      return { name, url: null };
    }

    const site = await requireWebsite(product.organizationId, website, description !== null);
    await requireChangeableWebsite(product, site.url);

    return { name: name ?? (isNamedAfterHost(product) ? site.name : undefined), url: site.url };
  }
}
