import {
  LeadMessageDirection,
  LeadMessageState,
  LeadStatus,
  LeadStepAnswer,
} from "@huglead/storage-values";
import { Prisma } from "@prisma/client";
import { NEVER_SENT } from "./never-sent.js";
import { hasReachedSomebody } from "./running-sequence.js";

export interface LeadOfPerson {
  addresses: readonly string[];
  leadId: string;
  profileAddress: string | null;
}

export interface ReachablePerson extends LeadOfPerson {
  emailAddress: string | null;
  others: readonly LeadOfPerson[];
}

export const ANSWERED: readonly LeadStatus[] = [
  LeadStatus.replied,
  LeadStatus.meeting,
  LeadStatus.won,
];

const NEVER_ARRIVED = [...NEVER_SENT, LeadMessageState.bounced];

const ownStep = Prisma.sql`t`;
const otherStep = Prisma.sql`o`;

const wentToSameAddress = Prisma.sql`(
  t."emailAddress" IS o."emailAddress"
  AND (o."emailAddress" IS NOT NULL OR t."personAddress" = o."personAddress")
)`;

function isMemberLink(link: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`(${link} GLOB 'https://linkedin.com/in/AC[ow]AA*')`;
}

function isAnotherProfile(step: Prisma.Sql, profile: Prisma.Sql): Prisma.Sql {
  const known = Prisma.sql`${step}."knownProfileAddress"`;

  return Prisma.sql`(
    (${known} <> ${profile} AND ${isMemberLink(known)} = ${isMemberLink(profile)}) IS TRUE
  )`;
}

function hasReached(
  step: Prisma.Sql,
  { emailAddress, profileAddress }: ReachablePerson,
): Prisma.Sql {
  return Prisma.sql`(
    (
      ${step}."knownProfileAddress" = ${profileAddress}
      OR (
        ${step}."knownEmailAddress" = ${emailAddress}
        AND (
          ${step}."emailAddress" = ${emailAddress}
          OR NOT ${isAnotherProfile(step, Prisma.sql`${profileAddress}`)}
        )
      )
    )
    AND ${hasReachedSomebody(step)}
  )`;
}

function hasReachedPersonOf(step: Prisma.Sql, lead: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`(
    ${hasReachedSomebody(step)}
    AND (
      NOT ${isAnotherProfile(step, Prisma.sql`${lead}->>'profileAddress'`)}
      OR EXISTS (
        SELECT 1 FROM json_each(${lead}, '$.addresses') a
        WHERE a."value" IN (${step}."knownEmailAddress", ${step}."knownProfileAddress")
      )
    )
  )`;
}

export function isByHand(message: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`(
    ${message}."direction" = ${LeadMessageDirection.outgoing}
    AND +${message}."leadStepId" IS NULL
    AND ${message}."state" NOT IN (${Prisma.join(NEVER_ARRIVED)})
  )`;
}

const isApproachedByHand = Prisma.sql`(
  EXISTS (
    SELECT 1 FROM "lead_message" h WHERE h."leadId" = k."id" AND ${isByHand(Prisma.sql`h`)}
  )
  OR (
    (k."status" = ${LeadStatus.contacted} OR k."sentChannel" IS NOT NULL)
    AND NOT EXISTS (
      SELECT 1 FROM "lead_message" m WHERE m."leadId" = k."id" AND m."leadStepId" IS NOT NULL
    )
  )
)`;

const answeredAtSql = Prisma.sql`coalesce(
  (
    SELECT min(r."answeredAt") FROM "lead_step" r
    WHERE r."leadId" = k."id" AND r."answer" = ${LeadStepAnswer.replied}
  ),
  iif(k."status" IN (${Prisma.join(ANSWERED)}), k."statusChangedAt", NULL)
)`;

function isReachedByOthers(leadId: Prisma.Sql, { others, ...own }: ReachablePerson): Prisma.Sql {
  return Prisma.sql`EXISTS (
    SELECT 1 FROM (
      SELECT k."id", x."value" AS "known", ${answeredAtSql} AS "answeredAt",
        ${isApproachedByHand} AS "isByHand"
      FROM json_each(${JSON.stringify(others)}) x
      CROSS JOIN "lead" k ON k."id" = x."value"->>'leadId'
    ) k
    WHERE (
      k."answeredAt" IS NOT NULL OR k."isByHand"
      OR EXISTS (
        SELECT 1 FROM "lead_step" o
        WHERE o."leadId" = k."id" AND ${hasReachedPersonOf(otherStep, Prisma.sql`k."known"`)}
          AND NOT EXISTS (
            SELECT 1 FROM "lead_step" t
            WHERE t."leadId" = ${leadId}
              AND ${hasReachedPersonOf(ownStep, Prisma.sql`${JSON.stringify(own)}`)}
              AND (t."claimedAt", t."leadId") < (o."claimedAt", o."leadId")
          )
      )
    )
    AND NOT EXISTS (
      SELECT 1 FROM "lead_step" t
      WHERE t."leadId" = ${leadId} AND t."answer" = ${LeadStepAnswer.replied}
        AND (
          k."answeredAt" IS NULL
          OR (t."answeredAt", t."leadId") < (k."answeredAt", k."id")
        )
    )
  )`;
}

export function isReachedElsewhere(leadId: Prisma.Sql, person: ReachablePerson): Prisma.Sql {
  const { emailAddress, profileAddress } = person;

  return Prisma.sql`(
    EXISTS (
      SELECT 1 FROM "lead_step" o
      CROSS JOIN "lead" k ON k."id" = o."leadId"
      CROSS JOIN "lead" l ON l."id" = ${leadId} AND l."organizationId" = k."organizationId"
      WHERE ${hasReached(otherStep, person)} AND o."leadId" <> ${leadId}
        AND NOT EXISTS (
          SELECT 1 FROM "lead_step" t
          WHERE t."leadId" = ${leadId} AND ${hasReached(ownStep, person)}
            AND (
              t."answer" = ${LeadStepAnswer.replied}
              OR (
                ${wentToSameAddress} AND k."status" NOT IN (${Prisma.join(ANSWERED)})
                AND (t."claimedAt", t."leadId") < (o."claimedAt", o."leadId")
              )
            )
        )
    )
    OR EXISTS (
      SELECT 1 FROM "lead" l
      JOIN "lead_message" h ON h."organizationId" = l."organizationId" AND h."leadId" <> l."id"
      WHERE l."id" = ${leadId} AND ${isByHand(Prisma.sql`h`)}
        AND (h."sendTo" = ${profileAddress} OR lower(trim(h."sendTo", ' <>')) = ${emailAddress})
    )
    OR ${isReachedByOthers(leadId, person)}
  )`;
}
