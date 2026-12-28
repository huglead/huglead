import { type Campaign, type CampaignProduct, CampaignStatus, repositories } from "@huglead/db";
import { errors, httpStatus } from "@huglead/shared/constants";
import { type CampaignDto, type CampaignListDto, toCampaignDto } from "@huglead/shared/dtos";
import type { UpdateCampaignBody } from "@huglead/shared/validators";
import { HTTPException } from "hono/http-exception";
import {
  type CampaignRename,
  findCampaignOfOrganization,
  otherCampaignsOf,
} from "../engine/campaign-product.js";
import { sendCampaignStart } from "../engine/campaign-starts.js";
import { activeCampaignLimit } from "./campaign-limit.js";
import {
  assertNotBuilding,
  isBeingSetUp,
  saveCampaignChange,
  sendCampaignChange,
  toCampaignSettings,
} from "./campaign-save.js";

const UPDATE_TRIES = 10;

interface StatusChange {
  changed: boolean;
  campaign: Campaign;
}

async function dtoMaker(organizationId: string): Promise<(campaign: Campaign) => CampaignDto> {
  const [leadCounts, searchedIds] = await Promise.all([
    repositories.lead.countFoundByCampaign(organizationId),
    repositories.productQuery.listSearchedCampaignIds(organizationId),
  ]);

  return (campaign) =>
    toCampaignDto(campaign, {
      hasSearches: searchedIds.includes(campaign.id),
      leadCount: leadCounts.get(campaign.id) ?? 0,
    });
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

  if (otherNames.some((other) => other.toLowerCase() === name.toLowerCase())) {
    throw new HTTPException(httpStatus.CONFLICT, { message: errors.CAMPAIGN_NAME_TAKEN });
  }

  return { name, otherNames };
}

export class CampaignService {
  public async listOfOrganization(organizationId: string): Promise<CampaignListDto> {
    const [activeLimit, campaigns, toDto] = await Promise.all([
      activeCampaignLimit(),
      repositories.campaign.listByOrganizationId(organizationId),
      dtoMaker(organizationId),
    ]);

    return { activeLimit, campaigns: campaigns.map(toDto) };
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
        update: toCampaignSettings(changes),
      });

      if (updated !== null) {
        await sendCampaignChange(product, updated, changes);
        const toDto = await dtoMaker(organizationId);

        return toDto(updated.rows.campaign);
      }
    }

    throw new Error(`The campaign ${campaignId} kept changing`);
  }

  public async pause(organizationId: string, campaignId: string): Promise<Campaign> {
    const { campaign } = await this.setStatus(organizationId, campaignId, CampaignStatus.paused);
    return campaign;
  }

  public async resume(organizationId: string, campaignId: string): Promise<Campaign> {
    const { campaign, changed } = await this.setStatus(
      organizationId,
      campaignId,
      CampaignStatus.active,
    );

    if (changed) {
      try {
        await sendCampaignStart({ campaignId, id: campaign.productId });
      } catch (err) {
        await this.setStatus(organizationId, campaignId, CampaignStatus.paused);
        throw err;
      }
    }

    return campaign;
  }

  private async setStatus(
    organizationId: string,
    campaignId: string,
    status: CampaignStatus,
  ): Promise<StatusChange> {
    for (let attempt = 0; attempt < UPDATE_TRIES; attempt += 1) {
      const campaign = await repositories.campaign.findById(campaignId);

      if (campaign?.organizationId !== organizationId) {
        throw new HTTPException(httpStatus.NOT_FOUND, { message: errors.NOT_FOUND });
      }

      if (campaign.status === status) {
        return { campaign, changed: false };
      }

      const updated = await repositories.campaign.updateIfUnchanged(campaign, { status });

      if (updated !== null) {
        return { campaign: updated, changed: true };
      }
    }

    throw new Error(`The campaign ${campaignId} kept changing`);
  }
}
