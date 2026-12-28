import type { CampaignDto } from "@huglead/shared/dtos";
import { HTTPException } from "hono/http-exception";
import { campaignService } from "../../services/index.js";

export function describeSaved({ id, name, state }: CampaignDto) {
  return { status: state === "paused" ? state : "active", campaign_id: id, name };
}

export function isRefusal(err: unknown, message: string): boolean {
  return err instanceof HTTPException && err.message === message;
}

export async function describeActiveCampaigns(organizationId: string) {
  const { activeLimit, campaigns } = await campaignService.listOfOrganization(organizationId);
  const active = campaigns.filter(({ state }) => state !== "paused");
  const names = new Intl.ListFormat("en-GB").format(active.map(({ name }) => `"${name}"`));
  const limit =
    activeLimit === null ? "" : `Only ${String(activeLimit)} campaigns can be active at a time. `;

  return {
    active_campaigns: active.map(({ id, name }) => ({ campaign_id: id, name })),
    text: `${limit}Active now: ${names}.`,
  };
}
