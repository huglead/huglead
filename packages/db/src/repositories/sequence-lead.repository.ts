import {
  LeadMessageDirection,
  LeadRelation,
  LeadStatus,
  LeadStepAnswer,
  LeadStepState,
  SequenceOutcome,
} from "@huglead/storage-values";
import { Prisma, type SequenceLead } from "@prisma/client";
import * as z from "zod";
import { D1DateSchema } from "../d1-columns.js";
import { NEVER_SENT } from "./never-sent.js";
import { parseRawRows } from "./row-page.js";
import {
  goesOnSql,
  hasOpenReply,
  hasReachedSomebody,
  isTakenOver,
  type RunningSteps,
  runsWith,
  TYPES_WITH_REPLY,
} from "./running-sequence.js";

export type SequencePosition = Pick<SequenceLead, "endLine" | "outcome" | "stepId">;

export interface SequenceMove extends SequencePosition {
  /** `null` for a lead whose reply takes them from wherever they are, unless they were stopped. */
  from: string | null;
  leadId: string;
}

const LeadWithoutStepSchema = z.object({ leadId: z.string(), stepId: z.string() });

const PeopleRowSchema = z.object({
  count: z.number(),
  endLine: z.string().nullable(),
  stepId: z.string().nullable(),
});

export type SequencePeople = z.infer<typeof PeopleRowSchema>;

/**
 * Who something is from: an email address in lower case or a member of LinkedIn, or the lead whose
 * text it answers.
 */
export type LeadIdentity = { emailAddress: string } | { leadId: string } | { personId: string };

interface ReachingAccount {
  unipileAccountId: string;
  writtenBefore: Date;
}

const ReachedLeadSchema = z.object({
  leadId: z.string(),
  organizationId: z.string(),
  personAddress: z.string().nullable(),
  reachedAt: D1DateSchema,
  sendingAccountId: z.string(),
  userId: z.string(),
});

export type ReachedLead = z.infer<typeof ReachedLeadSchema>;

interface LeavingLeads {
  behindReply: readonly string[];
  campaignId: string;
}

export interface SequenceLeadRepositoryParams {
  $executeRaw(query: Prisma.Sql): Promise<number>;
  $queryRaw<T = unknown>(query: Prisma.Sql): Promise<T>;
}

const movedLead = Prisma.sql`"sequence_lead"`;

const reachingStep = Prisma.sql`t`;

function hasReached(from: LeadIdentity): Prisma.Sql {
  if ("personId" in from) {
    return Prisma.sql`t."personId" = ${from.personId}`;
  }

  return "emailAddress" in from
    ? Prisma.sql`t."emailAddress" = ${from.emailAddress}`
    : Prisma.sql`t."leadId" = ${from.leadId}`;
}

/** How somebody ended who may have replied on the way, or else got a last text or none. */
const outcomeSql = Prisma.sql`
  CASE
    WHEN r."value"->>'outcome' IS NULL THEN NULL
    WHEN EXISTS (
      SELECT 1 FROM "lead_step" t
      WHERE t."leadId" = "sequence_lead"."leadId" AND t."answer" = ${LeadStepAnswer.replied}
    ) THEN ${SequenceOutcome.replied}
    ELSE coalesce(
      (
        SELECT iif(
          t."state" = ${LeadStepState.skipped}, ${SequenceOutcome.skipped}, ${SequenceOutcome.quiet}
        )
        FROM "lead_step" t
        WHERE t."leadId" = "sequence_lead"."leadId" AND t."type" IN (${Prisma.join(TYPES_WITH_REPLY)})
          AND t."state" IN (${LeadStepState.done}, ${LeadStepState.skipped})
        ORDER BY t."arrivedAt" DESC, t."rowid" DESC
        LIMIT 1
      ),
      r."value"->>'outcome'
    )
  END
`;

function mayEnter(campaignId: string): Prisma.Sql {
  return Prisma.sql`
    (l."campaignId" = ${campaignId} OR (l."campaignId" IS NULL AND l."productId" = ${campaignId}))
    AND l."status" = ${LeadStatus.ready}
    AND l."sentChannel" IS NULL
    AND (
      l."approachedAt" IS NULL
      OR EXISTS (
        SELECT 1 FROM "lead_connection" n
        WHERE n."leadId" = l."id" AND n."relation" = ${LeadRelation.connected}
          AND n."acceptedAt" IS NULL
      )
    )
    AND NOT EXISTS (
      SELECT 1 FROM "lead_message" m
      WHERE m."leadId" = l."id" AND m."direction" = ${LeadMessageDirection.outgoing}
        AND m."state" NOT IN (${Prisma.join(NEVER_SENT)})
    )
    AND NOT EXISTS (SELECT 1 FROM "sequence_lead" q WHERE q."leadId" = l."id")
  `;
}

export class SequenceLeadRepository {
  public constructor(private readonly prisma: SequenceLeadRepositoryParams) {}

  public async enter(
    sequence: RunningSteps,
    { endLine, outcome, stepId }: SequencePosition,
    enteredAt: Date,
    tx: SequenceLeadRepositoryParams = this.prisma,
  ): Promise<void> {
    const { campaignId } = sequence;

    await tx.$executeRaw(Prisma.sql`
      INSERT INTO "sequence_lead" (
        "leadId", "campaignId", "stepId", "endLine", "outcome", "enteredAt"
      )
      SELECT l."id", ${campaignId}, ${stepId}, ${endLine}, ${outcome}, ${enteredAt}
      FROM "lead" l
      WHERE ${mayEnter(campaignId)} AND ${runsWith(sequence)}
      ON CONFLICT DO NOTHING
    `);
  }

  public async countNew(
    campaignId: string,
    tx: SequenceLeadRepositoryParams = this.prisma,
  ): Promise<number> {
    const rows = await tx.$queryRaw(
      Prisma.sql`SELECT count(*) AS "count" FROM "lead" l WHERE ${mayEnter(campaignId)}`,
    );
    const [{ count }] = z.tuple([PeopleRowSchema.pick({ count: true })]).parse(rows);

    return count;
  }

  /** Ends it for who is hidden, rejected or won, who replied, and who a member writes to. */
  public async stop(
    { behindReply, campaignId }: LeavingLeads,
    tx: SequenceLeadRepositoryParams = this.prisma,
  ): Promise<void> {
    const { hidden, meeting, rejected, replied, won } = LeadStatus;
    const hasReplied = Prisma.sql`l."status" IN (${replied}, ${meeting})`;

    await tx.$executeRaw(Prisma.sql`
      UPDATE "sequence_lead" SET
        "stepId" = NULL,
        "outcome" = iif(
          ${hasReplied} AND NOT ${isTakenOver(movedLead)},
          ${SequenceOutcome.replied}, ${SequenceOutcome.stopped}
        )
      FROM "lead" l
      WHERE l."id" = "sequence_lead"."leadId"
        AND "sequence_lead"."campaignId" = ${campaignId}
        AND "sequence_lead"."stepId" IS NOT NULL
        AND (
          l."status" IN (${hidden}, ${rejected}, ${won})
          OR ${isTakenOver(movedLead)}
          OR (
            ${hasReplied} AND NOT ${hasOpenReply(movedLead)}
            AND "sequence_lead"."stepId" NOT IN (
              SELECT "value" FROM json_each(${JSON.stringify(behindReply)})
            )
          )
        )
    `);
  }

  public async listWithoutStep(
    { campaignId, limit }: { campaignId: string; limit: number },
    tx: SequenceLeadRepositoryParams = this.prisma,
  ): Promise<z.infer<typeof LeadWithoutStepSchema>[]> {
    const rows = await tx.$queryRaw(Prisma.sql`
      SELECT q."leadId", q."stepId" FROM "sequence_lead" q
      JOIN "lead" l ON l."id" = q."leadId"
      LEFT JOIN "lead_step" t ON t."leadId" = q."leadId" AND t."stepId" = q."stepId"
      WHERE q."campaignId" = ${campaignId} AND q."stepId" IS NOT NULL AND t."id" IS NULL
      ORDER BY l."topScore" DESC, q."leadId"
      LIMIT ${limit}
    `);

    return parseRawRows("listWithoutStep", LeadWithoutStepSchema, rows);
  }

  public async move(
    sequence: RunningSteps,
    moves: readonly SequenceMove[],
    tx: SequenceLeadRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.$executeRaw(Prisma.sql`
      UPDATE "sequence_lead" SET
        "stepId" = r."value"->>'stepId',
        "endLine" = r."value"->>'endLine',
        "outcome" = ${outcomeSql}
      FROM json_each(${JSON.stringify(moves)}) r
      WHERE "sequence_lead"."leadId" = r."value"->>'leadId'
        AND (
          "sequence_lead"."stepId" = r."value"->>'from'
          OR (
            r."value"->>'from' IS NULL
            AND "sequence_lead"."outcome" IS NOT ${SequenceOutcome.stopped}
            AND ${hasOpenReply(movedLead)}
          )
        )
        AND ${runsWith(sequence)}
    `);
  }

  /**
   * The leads whom a sequence of the member behind an account reached before and still goes on for,
   * whoever was reached last first.
   */
  public async listReached(
    from: LeadIdentity,
    { unipileAccountId, writtenBefore }: ReachingAccount,
    tx: SequenceLeadRepositoryParams = this.prisma,
  ): Promise<ReachedLead[]> {
    const rows = await tx.$queryRaw(Prisma.sql`
      SELECT q."leadId", t."personAddress", a."id" AS "sendingAccountId", a."organizationId",
        a."userId", max(t."claimedAt") AS "reachedAt"
      FROM "sending_account" a
      JOIN "lead_step" t ON t."senderId" = a."userId"
      JOIN "sequence_lead" q ON q."leadId" = t."leadId"
      JOIN "campaign_sequence" s ON s."campaignId" = q."campaignId" AND s."senderId" = a."userId"
      JOIN "lead" l ON l."id" = q."leadId" AND l."organizationId" = a."organizationId"
      WHERE a."unipileAccountId" = ${unipileAccountId}
        AND a."connectedAt" IS NOT NULL AND a."removedAt" IS NULL
        AND ${hasReached(from)} AND ${hasReachedSomebody(reachingStep)}
        AND t."claimedAt" < ${writtenBefore}
        AND ${goesOnSql}
      GROUP BY q."leadId"
      ORDER BY "reachedAt" DESC, q."leadId"
    `);

    return parseRawRows("listReached", ReachedLeadSchema, rows);
  }

  /** Ends it for a lead who replied to something that wasn't a text of their sequence. */
  public async endReplied(
    leadId: string,
    tx: SequenceLeadRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.$executeRaw(Prisma.sql`
      UPDATE "sequence_lead" SET "stepId" = NULL, "outcome" = ${SequenceOutcome.replied}
      WHERE "leadId" = ${leadId} AND "stepId" IS NOT NULL
        AND NOT ${isTakenOver(movedLead)}
        AND EXISTS (
          SELECT 1 FROM "campaign_sequence" s
          WHERE s."campaignId" = "sequence_lead"."campaignId" AND s."editingSince" IS NULL
        )
    `);
  }

  public async countPeople(
    campaignId: string,
    tx: SequenceLeadRepositoryParams = this.prisma,
  ): Promise<SequencePeople[]> {
    const rows = await tx.$queryRaw(Prisma.sql`
      SELECT "stepId", "endLine", count(*) AS "count" FROM "sequence_lead"
      WHERE "campaignId" = ${campaignId}
      GROUP BY "stepId", "endLine"
    `);

    return parseRawRows("countPeople", PeopleRowSchema, rows);
  }
}
