import {
  LeadStepAnswer,
  LeadStepState,
  SequenceOutcome,
  type SequencePeopleGroup,
  SequencePeopleGroupSchema,
  SequenceStepType,
} from "@huglead/storage-values";
import { Prisma } from "@prisma/client";
import * as z from "zod";
import { D1DateSchema } from "../d1-columns.js";
import { parseRawRows } from "./row-page.js";

const CountedPlaceSchema = z.enum(["accepted", "declined", "end", "step", "stopped"]);

const CountRowSchema = z.object({
  count: z.number(),
  id: z.string().nullable(),
  place: CountedPlaceSchema,
});

/** How many leads stand on a step, finished on a path, were stopped or answered an invitation. */
export type SequenceCount = z.infer<typeof CountRowSchema>;

const NumbersRowSchema = z.object({
  accepted: z.number(),
  campaignId: z.string(),
  contacted: z.number(),
  invited: z.number(),
  leads: z.number(),
  replied: z.number(),
});

export type SequenceNumbers = z.infer<typeof NumbersRowSchema>;

/** Whose list it is: of a step, of the end of a path, or everybody's. */
export type PeoplePlace = { end: string } | { step: string } | "everybody";

interface PeoplePage {
  campaignId: string;
  group: SequencePeopleGroup | null;
  limit: number;
  place: PeoplePlace;
  skip: number;
}

const PersonRowSchema = z.object({
  at: D1DateSchema.nullable(),
  count: z.number(),
  group: SequencePeopleGroupSchema,
  leadId: z.string(),
});

/** A lead of a group, when the next thing or the last one happens, and how many the group has. */
export type PersonInGroup = z.infer<typeof PersonRowSchema>;

export interface SequencePeopleRepositoryParams {
  $queryRaw<T = unknown>(query: Prisma.Sql): Promise<T>;
}

const { accepted, bounced, expired, replied } = LeadStepAnswer;

const { done, skipped } = LeadStepState;

const isStopped = Prisma.sql`q."outcome" IS ${SequenceOutcome.stopped}`;

const isDone = Prisma.sql`(t."state" = ${done} AND t."answer" IS NOT ${bounced})`;

const isInvitation = Prisma.sql`t."type" = ${SequenceStepType.connect}`;

const isContact = Prisma.sql`t."type" IN (${Prisma.join([
  SequenceStepType.comment,
  SequenceStepType.connect,
  SequenceStepType.email,
  SequenceStepType.followup,
  SequenceStepType.message,
])})`;

const isAsked = Prisma.sql`
  (t."state" = ${done} AND t."answer" IS NULL AND t."answerBy" IS NOT NULL)
`;

function peopleSql(campaignId: string, place: PeoplePlace): Prisma.Sql {
  if (place === "everybody") {
    return Prisma.sql`
      SELECT q."leadId", 'everybody' AS "group", q."enteredAt" AS "at" FROM "sequence_lead" q
      WHERE q."campaignId" = ${campaignId}
    `;
  }

  if ("end" in place) {
    return Prisma.sql`
      SELECT q."leadId", q."outcome" AS "group", q."endedAt" AS "at" FROM "sequence_lead" q
      WHERE q."campaignId" = ${campaignId} AND q."stepId" IS NULL AND q."endLine" = ${place.end}
    `;
  }

  return Prisma.sql`
    SELECT q."leadId", iif(${isAsked}, 'waiting', 'next') AS "group",
      iif(${isAsked}, t."answerBy", t."dueAt") AS "at"
    FROM "sequence_lead" q
    LEFT JOIN "lead_step" t ON t."leadId" = q."leadId" AND t."stepId" = q."stepId"
    WHERE q."campaignId" = ${campaignId} AND q."stepId" = ${place.step}
    UNION ALL
    SELECT q."leadId", 'skipped', t."doneAt" FROM "lead_step" t
    JOIN "sequence_lead" q ON q."leadId" = t."leadId" AND q."campaignId" = t."campaignId"
    WHERE t."campaignId" = ${campaignId} AND t."stepId" = ${place.step} AND t."state" = ${skipped}
    UNION ALL
    SELECT q."leadId", 'stopped', q."endedAt" FROM "sequence_lead" q
    WHERE q."campaignId" = ${campaignId} AND ${isStopped} AND q."stoppedStepId" = ${place.step}
  `;
}

/** Reads who is where in a sequence, for the people who follow it. */
export class SequencePeopleRepository {
  public constructor(private readonly prisma: SequencePeopleRepositoryParams) {}

  /**
   * Everybody who came in stands on one step, finished on one path or was stopped. Who was stopped
   * is in no other count, not even among the answers to an invitation.
   */
  public async count(
    campaignId: string,
    tx: SequencePeopleRepositoryParams = this.prisma,
  ): Promise<SequenceCount[]> {
    const rows = await tx.$queryRaw(Prisma.sql`
      SELECT "place", "id", count(*) AS "count" FROM (
        SELECT
          CASE
            WHEN q."stepId" IS NOT NULL THEN 'step' WHEN ${isStopped} THEN 'stopped' ELSE 'end'
          END AS "place",
          coalesce(q."stepId", q."endLine") AS "id"
        FROM "sequence_lead" q WHERE q."campaignId" = ${campaignId}
        UNION ALL
        SELECT iif(t."answer" = ${accepted}, 'accepted', 'declined'), t."stepId"
        FROM "sequence_lead" q JOIN "lead_step" t ON t."leadId" = q."leadId"
        WHERE q."campaignId" = ${campaignId} AND NOT (${isStopped})
          AND ${isInvitation} AND t."state" = ${done}
          AND t."answer" IN (${accepted}, ${expired})
      )
      GROUP BY "place", "id"
    `);

    return parseRawRows("count", CountRowSchema, rows);
  }

  /** What became of everybody, for each campaign of an organization with somebody in a sequence. */
  public async listNumbers(
    organizationId: string,
    tx: SequencePeopleRepositoryParams = this.prisma,
  ): Promise<SequenceNumbers[]> {
    const rows = await tx.$queryRaw(Prisma.sql`
      SELECT "campaignId", count(*) AS "leads", sum("contacted") AS "contacted",
        sum("invited") AS "invited", sum("accepted") AS "accepted",
        sum("contacted" AND "replied") AS "replied"
      FROM (
        SELECT q."campaignId",
          coalesce(max(${isDone} AND ${isContact}), 0) AS "contacted",
          coalesce(max(${isDone} AND ${isInvitation}), 0) AS "invited",
          coalesce(max(${isDone} AND ${isInvitation} AND t."answer" IS ${accepted}), 0)
            AS "accepted",
          q."outcome" IS ${SequenceOutcome.replied}
            OR coalesce(max(t."answer" IS ${replied}), 0) AS "replied"
        FROM "campaign" c
        JOIN "sequence_lead" q ON q."campaignId" = c."id"
        LEFT JOIN "lead_step" t ON t."leadId" = q."leadId"
        WHERE c."organizationId" = ${organizationId}
        GROUP BY q."leadId"
      )
      GROUP BY "campaignId"
    `);

    return parseRawRows("listNumbers", NumbersRowSchema, rows);
  }

  /**
   * A page of each group, or of one of them. Whoever something happens to next comes first, and
   * where nothing happens any more, whoever came last.
   */
  public async listPage(
    { campaignId, group, limit, place, skip }: PeoplePage,
    tx: SequencePeopleRepositoryParams = this.prisma,
  ): Promise<PersonInGroup[]> {
    const rows = await tx.$queryRaw(Prisma.sql`
      SELECT "leadId", "group", "at", "count" FROM (
        SELECT p.*, count(*) OVER (PARTITION BY p."group") AS "count",
          row_number() OVER (
            PARTITION BY p."group"
            ORDER BY iif(p."group" IN ('next', 'waiting'), p."at", NULL) ASC NULLS LAST,
              p."at" DESC, p."leadId"
          ) AS "position"
        FROM (${peopleSql(campaignId, place)}) p
      )
      WHERE "position" > ${skip} AND "position" <= ${skip + limit}
        AND (${group} IS NULL OR "group" = ${group})
      ORDER BY "group", "position"
    `);

    return parseRawRows("listPage", PersonRowSchema, rows);
  }
}
