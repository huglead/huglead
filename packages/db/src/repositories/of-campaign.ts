import { Prisma } from "@prisma/client";
import * as z from "zod";

export const CampaignIdsRowSchema = z.object({ campaignId: z.string(), productId: z.string() });

export type CampaignIds = z.infer<typeof CampaignIdsRowSchema>;

export function ofCampaign(campaignId: string) {
  return { OR: [{ campaignId }, { campaignId: null, productId: campaignId }] };
}

export const campaignOfLeadSql = Prisma.sql`coalesce(l."campaignId", l."productId")`;

export const campaignOfGradeSql = Prisma.sql`coalesce(g."campaignId", g."productId")`;
