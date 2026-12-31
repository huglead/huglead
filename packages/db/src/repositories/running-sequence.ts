import type { SendingAccountKind } from "@huglead/storage-values";
import { Prisma } from "@prisma/client";
import { paysSql } from "./live-subscriber.js";

export interface RunningSteps {
  campaignId: string;
  changeId: string;
}

export interface AccountOwner {
  kind: SendingAccountKind;
  owner: string;
}

export function runsWith({ campaignId, changeId }: RunningSteps): Prisma.Sql {
  return Prisma.sql`EXISTS (
    SELECT 1 FROM "campaign_sequence" s
    WHERE s."campaignId" = ${campaignId} AND s."changeId" = ${changeId}
      AND s."status" = 'running' AND s."editingSince" IS NULL
  )`;
}

export function accountsOf({ kind, owner }: AccountOwner): Prisma.Sql {
  return Prisma.sql`
    a."kind" = ${kind} AND a."connectedAt" IS NOT NULL
    AND coalesce(a."providerUserId", a."id") = ${owner}
  `;
}

export const sequencesOfAccountSql = Prisma.sql`
  JOIN "campaign" c ON c."organizationId" = a."organizationId"
  JOIN "organization" o ON o."id" = c."organizationId" AND o."deletedAt" IS NULL AND ${paysSql}
  JOIN "campaign_sequence" s ON s."campaignId" = c."id" AND s."senderId" = a."userId"
`;
