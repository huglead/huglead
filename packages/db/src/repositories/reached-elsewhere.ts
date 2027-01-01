import {
  LeadMessageDirection,
  LeadMessageState,
  LeadStatus,
  LeadStepAnswer,
} from "@huglead/storage-values";
import { Prisma } from "@prisma/client";
import { NEVER_SENT } from "./never-sent.js";
import { hasReachedSomebody } from "./running-sequence.js";

export interface ReachableAddresses {
  emailAddress: string | null;
  profileAddress: string | null;
}

const ANSWERED: readonly LeadStatus[] = [LeadStatus.replied, LeadStatus.meeting, LeadStatus.won];
const NEVER_ARRIVED = [...NEVER_SENT, LeadMessageState.bounced];

const ownStep = Prisma.sql`t`;
const otherStep = Prisma.sql`o`;

function hasReachedThem(
  step: Prisma.Sql,
  { emailAddress, profileAddress }: ReachableAddresses,
): Prisma.Sql {
  return Prisma.sql`(
    (${step}."emailAddress" = ${emailAddress} OR ${step}."personAddress" = ${profileAddress})
    AND ${hasReachedSomebody(step)}
  )`;
}

export function isReachedElsewhere(leadId: Prisma.Sql, person: ReachableAddresses): Prisma.Sql {
  const { emailAddress, profileAddress } = person;

  return Prisma.sql`(
    EXISTS (
      SELECT 1 FROM "lead_step" o
      CROSS JOIN "lead" k ON k."id" = o."leadId"
      CROSS JOIN "lead" l ON l."id" = ${leadId} AND l."organizationId" = k."organizationId"
      WHERE ${hasReachedThem(otherStep, person)} AND o."leadId" <> ${leadId}
        AND NOT EXISTS (
          SELECT 1 FROM "lead_step" t
          WHERE t."leadId" = ${leadId} AND ${hasReachedThem(ownStep, person)}
            AND (
              t."answer" = ${LeadStepAnswer.replied}
              OR (
                k."status" NOT IN (${Prisma.join(ANSWERED)})
                AND (t."claimedAt", t."leadId") < (o."claimedAt", o."leadId")
              )
            )
        )
    )
    OR EXISTS (
      SELECT 1 FROM "lead" l
      JOIN "lead_message" h ON h."organizationId" = l."organizationId" AND h."leadId" <> l."id"
      WHERE l."id" = ${leadId}
        AND h."direction" = ${LeadMessageDirection.outgoing} AND +h."leadStepId" IS NULL
        AND h."state" NOT IN (${Prisma.join(NEVER_ARRIVED)})
        AND (h."sendTo" = ${profileAddress} OR lower(trim(h."sendTo", ' <>')) = ${emailAddress})
    )
  )`;
}
