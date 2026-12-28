import { type Campaign, CampaignStatus, repositories } from "@huglead/db";
import { errors, httpStatus } from "@huglead/shared/constants";
import { HTTPException } from "hono/http-exception";
import { sendCampaignStart } from "../engine/campaign-starts.js";

const UPDATE_TRIES = 10;

interface StatusChange {
  changed: boolean;
  campaign: Campaign;
}

export class CampaignService {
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
