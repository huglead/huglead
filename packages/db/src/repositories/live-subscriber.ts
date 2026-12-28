import {
  accessibleSubscriptionStatuses,
  CampaignStatus,
  launchStage,
} from "@huglead/storage-values";
import { Prisma } from "@prisma/client";

const isBeta = launchStage === "beta";
const accessible = [...accessibleSubscriptionStatuses];
const subscribed = {
  subscription: { status: { in: accessible } },
} satisfies Prisma.OrganizationWhereInput;

export const payingOrganization: Prisma.OrganizationWhereInput = {
  deletedAt: null,
  ...(isBeta ? { OR: [{ betaStartedAt: { not: null } }, subscribed] } : subscribed),
};

const searchingOrganization: Prisma.OrganizationWhereInput = isBeta
  ? { leadLimitReachedAt: null }
  : {};

export const maySearchSql = isBeta
  ? Prisma.sql`(o."leadLimitReachedAt" IS NULL)`
  : Prisma.sql`TRUE`;

export const payingSearchingOrganization: Prisma.OrganizationWhereInput = {
  ...payingOrganization,
  ...searchingOrganization,
};

const neverPaidOrganization: Prisma.OrganizationWhereInput = {
  deletedAt: null,
  ...(isBeta
    ? {
        betaStartedAt: null,
        OR: [{ subscription: { is: null } }, { subscription: { status: { notIn: accessible } } }],
      }
    : { subscription: { is: null } }),
};

export function liveSubscriber(previewEndsAfter: Date) {
  return {
    droppedAt: null,
    campaign: { status: CampaignStatus.active },
    product: { status: { not: "paused" } },
    OR: [
      { organization: payingSearchingOrganization },
      {
        organization: { ...neverPaidOrganization, ...searchingOrganization },
        product: { previewEndsAt: { gt: previewEndsAfter } },
      },
    ],
  } satisfies Prisma.ProductQueryWhereInput;
}

export const hasSubscriptionSql = Prisma.sql`EXISTS (
  SELECT 1 FROM "organization_subscription" os
  WHERE os."organizationId" = o."id"
    AND os."status" IN (${Prisma.join(accessibleSubscriptionStatuses)})
)`;

export const paysSql = isBeta
  ? Prisma.sql`(o."betaStartedAt" IS NOT NULL OR ${hasSubscriptionSql})`
  : hasSubscriptionSql;

export const neverPaidSql = isBeta
  ? Prisma.sql`NOT ${paysSql}`
  : Prisma.sql`NOT EXISTS (
      SELECT 1 FROM "organization_subscription" os WHERE os."organizationId" = o."id"
    )`;

export function hasOpenPreviewSql(previewEndsAfter: Date): Prisma.Sql {
  return Prisma.sql`(${neverPaidSql} AND p."previewEndsAt" > ${previewEndsAfter})`;
}

function subscriberSql(hasAccess: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`(
    pq."droppedAt" IS NULL
    AND EXISTS (
      SELECT 1 FROM "product" p
      JOIN "campaign" c ON c."id" = pq."campaignId" AND c."status" = 'active'
      JOIN "organization" o ON o."id" = pq."organizationId" AND o."deletedAt" IS NULL
      WHERE p."id" = pq."productId" AND p."status" <> 'paused'
        AND ${maySearchSql} AND ${hasAccess}
    )
  )`;
}

export const payingSubscriberSql = subscriberSql(paysSql);

export function liveSubscriberSql(previewEndsAfter: Date): Prisma.Sql {
  return subscriberSql(Prisma.sql`(${paysSql} OR ${hasOpenPreviewSql(previewEndsAfter)})`);
}
