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
  /** Whether it is the end of an edit that moves leads, which the sequence has to wait for. */
  isEditing?: boolean;
}

/** The types of steps that each kind of account carries out. */
export type TypesOfAccounts = Readonly<Record<SendingAccountKind, readonly SequenceStepType[]>>;

export interface AccountOwner {
  kind: SendingAccountKind;
  owner: string;
}

export function runsWith({ campaignId, changeId, isEditing = false }: RunningSteps): Prisma.Sql {
  const isTurn = isEditing
    ? Prisma.sql`s."editingSince" IS NOT NULL`
    : Prisma.sql`s."status" = 'running' AND s."editingSince" IS NULL`;

  return Prisma.sql`EXISTS (
    SELECT 1 FROM "campaign_sequence" s
    WHERE s."campaignId" = ${campaignId} AND s."changeId" = ${changeId} AND ${isTurn}
  )`;
}

/**
 * Whether a lead came to a step. A lead who just came in can be on one that they have no row for.
 */
export function isPassed(campaignId: string, stepId: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`(
    EXISTS (
      SELECT 1 FROM "lead_step" t
      WHERE t."campaignId" = ${campaignId} AND t."stepId" = ${stepId}
    )
    OR EXISTS (
      SELECT 1 FROM "sequence_lead" q
      WHERE q."campaignId" = ${campaignId} AND q."stepId" = ${stepId}
    )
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

/**
 * Whether a member has written to the lead or invited them since they came in. `lead` is a row of
 * `sequence_lead`.
 */
export function isTakenOver(lead: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`EXISTS (
    SELECT 1 FROM "lead_message" h
    WHERE h."leadId" = ${lead}."leadId" AND h."occurredAt" >= ${lead}."enteredAt"
      AND h."direction" = ${LeadMessageDirection.outgoing}
      AND (
        h."kind" IN (${LeadMessageKind.first}, ${LeadMessageKind.answer})
        OR (h."kind" = ${LeadMessageKind.request} AND h."leadStepId" IS NULL)
      )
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
