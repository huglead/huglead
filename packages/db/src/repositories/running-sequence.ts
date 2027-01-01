import {
  LeadMessageDirection,
  LeadMessageKind,
  LeadStatus,
  LeadStepAnswer,
  LeadStepState,
  type SendingAccountKind,
  SequenceStepType,
} from "@huglead/storage-values";
import { Prisma } from "@prisma/client";
import { paysSql } from "./live-subscriber.js";
import { NEVER_SENT } from "./never-sent.js";

/** The steps that wait for a reply. */
export const TYPES_WITH_REPLY: readonly SequenceStepType[] = [
  SequenceStepType.message,
  SequenceStepType.email,
  SequenceStepType.followup,
];

export const TEXT_TYPES: readonly SequenceStepType[] = [
  ...TYPES_WITH_REPLY,
  SequenceStepType.comment,
];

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

/** Whether a reply waits for its lead to move. `lead` is a row of `sequence_lead`. */
export function hasOpenReply(lead: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`EXISTS (
    SELECT 1 FROM "lead_step" p
    WHERE p."leadId" = ${lead}."leadId" AND p."answer" = ${LeadStepAnswer.replied}
      AND p."leftAt" IS NULL
  )`;
}

/** Whether a member has written to the lead since it came in. `lead` is a row of `sequence_lead`. */
export function isTakenOver(lead: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`EXISTS (
    SELECT 1 FROM "lead_message" h
    WHERE h."leadId" = ${lead}."leadId" AND h."occurredAt" >= ${lead}."enteredAt"
      AND h."direction" = ${LeadMessageDirection.outgoing}
      AND h."kind" IN (${LeadMessageKind.first}, ${LeadMessageKind.answer})
      AND h."state" NOT IN (${Prisma.join(NEVER_SENT)})
  )`;
}

/** Whether a step reached somebody. `step` is a row of `lead_step`. */
export function hasReachedSomebody(step: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`(
    ${step}."state" IN (${LeadStepState.doing}, ${LeadStepState.done})
    AND ${step}."answer" IS NOT ${LeadStepAnswer.bounced}
  )`;
}

/**
 * Whether the sequence would still go on for a lead, now or once nobody pauses it any more. Takes
 * the rows `l` of `lead`, `q` of `sequence_lead` and `s` of `campaign_sequence`. A reply that waits
 * for its lead to move ends every way there was, and so does a status that a member gave.
 */
export const goesOnSql = Prisma.sql`(
  q."stepId" IS NOT NULL
  AND s."status" IN ('running', 'paused')
  AND (
    l."status" IN (${LeadStatus.ready}, ${LeadStatus.contacted})
    OR (
      l."status" IN (${LeadStatus.replied}, ${LeadStatus.meeting})
      AND EXISTS (
        SELECT 1 FROM "lead_step" p
        WHERE p."leadId" = q."leadId" AND p."answer" = ${LeadStepAnswer.replied}
      )
    )
  )
  AND NOT ${hasOpenReply(Prisma.sql`q`)}
  AND NOT ${isTakenOver(Prisma.sql`q`)}
)`;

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
