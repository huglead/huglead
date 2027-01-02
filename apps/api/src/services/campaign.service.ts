import {
  type Campaign,
  type CampaignProduct,
  type CampaignRoom,
  CampaignStatus,
  foundLeadStatuses,
  type Product,
  ProductStatus,
  repositories,
} from "@huglead/db";
import { errors, httpStatus } from "@huglead/shared/constants";
import {
  type CampaignDto,
  type CampaignListDto,
  type CreatedCampaignDto,
  toCampaignDto,
} from "@huglead/shared/dtos";
import type { CreateCampaignBody, UpdateCampaignBody } from "@huglead/shared/validators";
import { HTTPException } from "hono/http-exception";
import {
  type CampaignRename,
  findCampaignOfOrganization,
  findFirstCampaignProduct,
  otherCampaignsOf,
} from "../engine/campaign-product.js";
import { sendCampaignStart, sendNewCampaignStart } from "../engine/campaign-starts.js";
import { unlessLicensedAccount } from "../lib/account-license.js";
import { activeCampaignLimit, campaignLimit } from "./campaign-limit.js";
import {
  assertNotBuilding,
  isBeingSetUp,
  saveCampaignChange,
  sendCampaignChange,
  toCampaignSettings,
} from "./campaign-save.js";
import { type CampaignWriters, suggestCampaign } from "./campaign-suggestions.js";
import type { VendorRequest } from "./setup-request.js";

const UPDATE_TRIES = 10;

interface CampaignPlace {
  first: CampaignProduct;
  room: CampaignRoom;
}

async function dtoMaker(organizationId: string): Promise<(campaign: Campaign) => CampaignDto> {
  const [leadCounts, searchedIds] = await Promise.all([
    repositories.lead.countByCampaign({ organizationId, statuses: foundLeadStatuses }),
    repositories.productQuery.listSearchedCampaignIds(organizationId),
  ]);

  return (campaign) =>
    toCampaignDto(campaign, {
      hasSearches: searchedIds.includes(campaign.id),
      leadCount: leadCounts.get(campaign.id) ?? 0,
    });
}

export async function findOwnCampaign(
  organizationId: string,
  campaignId: string,
): Promise<Campaign> {
  const campaign = await repositories.campaign.findOfOrganization(organizationId, campaignId);

  if (campaign === null) {
    throw new HTTPException(httpStatus.NOT_FOUND, { message: errors.NOT_FOUND });
  }

  return campaign;
}

function assertSetUp(product: Product): void {
  if (product.status === ProductStatus.ready && product.onboardingStep === null) {
    return;
  }

  const isBuilding = product.status === ProductStatus.building;
  const message = isBuilding ? errors.PRODUCT_BUILDING : errors.CONFLICT;
  throw new HTTPException(httpStatus.CONFLICT, { message });
}

function assertNameIsFree(name: string, otherNames: readonly string[]): void {
  if (otherNames.some((other) => other.toLowerCase() === name.toLowerCase())) {
    throw new HTTPException(httpStatus.CONFLICT, { message: errors.CAMPAIGN_NAME_TAKEN });
  }
}

async function findPlaceFor(organizationId: string, name: string): Promise<CampaignPlace> {
  const first = await findFirstCampaignProduct(organizationId);

  if (first === null) {
    throw new HTTPException(httpStatus.CONFLICT, { message: errors.CONFLICT });
  }

  assertSetUp(first.rows.product);

  const [activeLimit, limit, campaigns] = await Promise.all([
    unlessLicensedAccount(organizationId, activeCampaignLimit()),
    unlessLicensedAccount(organizationId, campaignLimit()),
    repositories.campaign.listByProductId(first.id),
  ]);
  const otherNames = campaigns.map((campaign) => campaign.name);
  assertNameIsFree(name, otherNames);

  if (limit !== null && campaigns.length >= limit) {
    throw new HTTPException(httpStatus.CONFLICT, { message: errors.CAMPAIGN_LIMIT_REACHED });
  }

  return { first, room: { activeLimit, limit, otherNames } };
}

async function renameOf(
  product: CampaignProduct,
  name: string | undefined,
): Promise<CampaignRename | undefined> {
  if (name === undefined) {
    return undefined;
  }

  const others = await otherCampaignsOf(product);
  const otherNames = others.map(({ rows }) => rows.campaign.name);
  assertNameIsFree(name, otherNames);

  return { name, otherNames };
}

interface CampaignEdit {
  name?: string;
  status?: CampaignStatus;
}

export class CampaignService {
  public constructor(private readonly writers: CampaignWriters) {}

  public async listOfOrganization(organizationId: string): Promise<CampaignListDto> {
    const [activeLimit, campaigns, toDto] = await Promise.all([
      unlessLicensedAccount(organizationId, activeCampaignLimit()),
      repositories.campaign.listByOrganizationId(organizationId),
      dtoMaker(organizationId),
    ]);

    return { activeLimit, campaigns: campaigns.map(toDto) };
  }

  public async create(
    organizationId: string,
    { idealCustomer, name }: CreateCampaignBody,
    request: VendorRequest,
  ): Promise<CreatedCampaignDto> {
    const { first } = await findPlaceFor(organizationId, name);
    const { hasTargets, settings } = await suggestCampaign(request, first, {
      ...this.writers,
      idealCustomer,
    });

    for (let attempt = 0; attempt < UPDATE_TRIES; attempt += 1) {
      const { room } = await findPlaceFor(organizationId, name);
      const campaign = await repositories.campaign.createIfRoom(
        first.id,
        { ...settings, icp: idealCustomer, name },
        room,
      );

      if (campaign !== null) {
        if (campaign.status === CampaignStatus.active) {
          await sendNewCampaignStart({ campaignId: campaign.id, id: first.id });
        }

        const toDto = await dtoMaker(organizationId);
        return { campaign: toDto(campaign), suggested: hasTargets };
      }
    }

    throw new Error(`The campaigns of ${organizationId} kept changing`);
  }

  public async update(
    organizationId: string,
    campaignId: string,
    { name, ...changes }: UpdateCampaignBody,
    seenVersion?: number,
  ): Promise<CampaignDto> {
    for (let attempt = 0; attempt < UPDATE_TRIES; attempt += 1) {
      const product = await findCampaignOfOrganization(organizationId, campaignId);

      if (product === null) {
        throw new HTTPException(httpStatus.NOT_FOUND, { message: errors.NOT_FOUND });
      }

      if (seenVersion !== undefined && seenVersion !== product.rows.campaign.version) {
        throw new HTTPException(httpStatus.PRECONDITION_FAILED, {
          message: errors.CAMPAIGN_CHANGED,
        });
      }

      assertNotBuilding(product, await isBeingSetUp(product));

      const updated = await saveCampaignChange(product, {
        changes,
        rename: await renameOf(product, name),
        update: toCampaignSettings(product, changes),
      });

      if (updated !== null) {
        await sendCampaignChange(product, updated, changes);
        const toDto = await dtoMaker(organizationId);

        return toDto(updated.rows.campaign);
      }
    }

    throw new Error(`The campaign ${campaignId} kept changing`);
  }

  public async renameAndSetStatus(
    organizationId: string,
    product: CampaignProduct,
    { name, status }: CampaignEdit,
  ): Promise<CampaignDto> {
    const { campaignId } = product;
    await renameOf(product, name);

    if (status !== undefined) {
      await this.changeStatus(organizationId, campaignId, status);
    }

    if (name !== undefined) {
      await this.update(organizationId, campaignId, { name });
    }

    const toDto = await dtoMaker(organizationId);
    return toDto(await findOwnCampaign(organizationId, campaignId));
  }

  public async changeStatus(
    organizationId: string,
    campaignId: string,
    status: CampaignStatus,
  ): Promise<CampaignDto> {
    const product = await findCampaignOfOrganization(organizationId, campaignId);

    if (product === null) {
      throw new HTTPException(httpStatus.NOT_FOUND, { message: errors.NOT_FOUND });
    }

    assertSetUp(product.rows.product);

    const campaign =
      status === CampaignStatus.active
        ? await this.resume(organizationId, campaignId)
        : await this.pause(organizationId, campaignId);
    const toDto = await dtoMaker(organizationId);

    return toDto(campaign);
  }

  public async pause(organizationId: string, campaignId: string): Promise<Campaign> {
    for (let attempt = 0; attempt < UPDATE_TRIES; attempt += 1) {
      const campaign = await findOwnCampaign(organizationId, campaignId);

      if (campaign.status === CampaignStatus.paused) {
        return campaign;
      }

      const paused = await repositories.campaign.updateIfUnchanged(campaign, {
        status: CampaignStatus.paused,
      });

      if (paused !== null) {
        return paused;
      }
    }

    throw new Error(`The campaign ${campaignId} kept changing`);
  }

  public async resume(organizationId: string, campaignId: string): Promise<Campaign> {
    const campaign = await findOwnCampaign(organizationId, campaignId);

    if (campaign.status === CampaignStatus.active) {
      return campaign;
    }

    const limit = await unlessLicensedAccount(organizationId, activeCampaignLimit());
    const resumed = await repositories.campaign.resumeIfRoom(campaign, limit);

    if (resumed === null) {
      const current = await findOwnCampaign(organizationId, campaignId);

      if (current.status === CampaignStatus.paused) {
        throw new HTTPException(httpStatus.CONFLICT, {
          message: errors.ACTIVE_CAMPAIGN_LIMIT_REACHED,
        });
      }

      return current;
    }

    try {
      await sendCampaignStart({ campaignId, id: campaign.productId });
    } catch (err) {
      await this.pause(organizationId, campaignId);
      throw err;
    }

    return resumed;
  }
}
