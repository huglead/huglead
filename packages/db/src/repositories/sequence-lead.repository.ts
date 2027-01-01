import {
  LeadMessageDirection,
  LeadRelation,
  LeadStatus,
  LeadStepAnswer,
  LeadStepState,
  SequenceOutcome,
  SequenceOutcomeSchema,
} from "@huglead/storage-values";
import { Prisma, type SequenceLead } from "@prisma/client";
import * as z from "zod";
import { D1DateSchema } from "../d1-columns.js";
import { NEVER_SENT } from "./never-sent.js";
import { IdRowSchema, parseRawRows } from "./row-page.js";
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

type LeadWithoutStep = z.infer<typeof LeadWithoutStepSchema>;

interface NewSteps {
  campaignId: string;
  limit: number;
  /** Where the steps are on which nobody who finished has to have been. */
  places: ReadonlyArray<{ index: number; line: string; stepId: string }>;
}

const CountRowSchema = z.object({ count: z.number() });

const PlaceRowSchema = z.object({
  campaignId: z.string(),
  endLine: z.string().nullable(),
  endedAt: D1DateSchema.nullable(),
  enteredAt: D1DateSchema,
  leadId: z.string(),
  outcome: SequenceOutcomeSchema.nullable(),
  stepId: z.string().nullable(),
  stoppedStepId: z.string().nullable(),
});

/** Where a lead is in the sequence that it came into. */
export type SequencePlaceOfLead = z.infer<typeof PlaceRowSchema>;

/** The end of a lead's way, on the line where those are who replied to no text of it. */
export interface SequenceEnding {
  endLine: string;
  endedAt: Date;
}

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

interface LeavingLeads extends SequenceEnding {
  behindReply: readonly string[];
}

interface OwnLead {
  leadId: string;
  organizationId: string;
}

interface StopByPress {
  canUndoUntil: Date;
  stoppedAt: Date;
}

export interface SequenceLeadRepositoryParams {
  $executeRaw(query: Prisma.Sql): Promise<number>;
  $queryRaw<T = unknown>(query: Prisma.Sql): Promise<T>;
}

const movedLead = Prisma.sql`"sequence_lead"`;

const reachingStep = Prisma.sql`t`;

/** Whether a lead came to the end of a path, where new steps may follow. */
function hasFinished(lead: Prisma.Sql): Prisma.Sql {
  const { replied, stopped } = SequenceOutcome;
  return Prisma.sql`(
    ${lead}."stepId" IS NULL AND ${lead}."outcome" NOT IN (${replied}, ${stopped})
  )`;
}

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
        "leadId", "campaignId", "stepId", "endLine", "outcome", "enteredAt", "endedAt"
      )
      SELECT l."id", ${campaignId}, ${stepId}, ${endLine}, ${outcome}, ${enteredAt},
        ${stepId === null ? enteredAt : null}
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
    const [{ count }] = z.tuple([CountRowSchema]).parse(rows);

    return count;
  }

  /**
   * Ends it for who is hidden, rejected or won, who replied, and who a member writes to. Only the
   * steps that the sequence has by now say who is behind a reply.
   */
  public async stop(
    sequence: RunningSteps,
    { behindReply, endLine, endedAt }: LeavingLeads,
    tx: SequenceLeadRepositoryParams = this.prisma,
  ): Promise<void> {
    const { hidden, meeting, rejected, replied, won } = LeadStatus;
    const hasReplied = Prisma.sql`l."status" IN (${replied}, ${meeting})`;
    const endsReplied = Prisma.sql`(${hasReplied} AND NOT ${isTakenOver(movedLead)})`;

    await tx.$executeRaw(Prisma.sql`
      UPDATE "sequence_lead" SET
        "stepId" = NULL,
        "stoppedStepId" = iif(${endsReplied}, NULL, "sequence_lead"."stepId"),
        "endLine" = iif(${endsReplied}, ${endLine}, NULL),
        "outcome" = iif(${endsReplied}, ${SequenceOutcome.replied}, ${SequenceOutcome.stopped}),
        "endedAt" = ${endedAt}
      FROM "lead" l
      WHERE l."id" = "sequence_lead"."leadId"
        AND "sequence_lead"."campaignId" = ${sequence.campaignId}
        AND "sequence_lead"."stepId" IS NOT NULL
        AND ${runsWith(sequence)}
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

  /**
   * Ends it for a lead whom a member writes to or decides on by hand. Nobody takes that back, and
   * nobody goes on any more for whom it was stopped just before, or who had finished: new steps
   * would take them on again. Those count as stopped at the last step they came to.
   */
  public async takeOver(
    { leadId, organizationId }: OwnLead,
    takenOverAt: Date,
    tx: SequenceLeadRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.$executeRaw(Prisma.sql`
      UPDATE "sequence_lead" SET
        "stepId" = NULL,
        "stoppedStepId" = coalesce("stepId", "stoppedStepId", (
          SELECT t."stepId" FROM "lead_step" t
          WHERE t."leadId" = "sequence_lead"."leadId"
          ORDER BY t."arrivedAt" DESC, t."rowid" DESC
          LIMIT 1
        )),
        "endLine" = NULL,
        "outcome" = ${SequenceOutcome.stopped},
        "endedAt" = iif("stepId" IS NULL, "endedAt", ${takenOverAt}),
        "canUndoUntil" = NULL
      WHERE "leadId" = ${leadId}
        AND ("stepId" IS NOT NULL OR "canUndoUntil" IS NOT NULL OR ${hasFinished(movedLead)})
        AND EXISTS (
          SELECT 1 FROM "lead" l WHERE l."id" = ${leadId} AND l."organizationId" = ${organizationId}
        )
    `);
  }

  /** Stops it where the lead stands, which no claim of their step gets past any more. */
  public async stopByPress(
    leadId: string,
    { canUndoUntil, stoppedAt }: StopByPress,
    tx: SequenceLeadRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.$executeRaw(Prisma.sql`
      UPDATE "sequence_lead" SET
        "stepId" = NULL,
        "stoppedStepId" = "stepId",
        "outcome" = ${SequenceOutcome.stopped},
        "endedAt" = ${stoppedAt},
        "canUndoUntil" = ${canUndoUntil}
      WHERE "leadId" = ${leadId} AND "stepId" IS NOT NULL
    `);
  }

  /**
   * Brings a lead back to the step where the press stopped them, unless it was taken out of the
   * sequence since. Its times were left as they are.
   */
  public async undoPress(
    leadId: string,
    now: Date,
    tx: SequenceLeadRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const undone = await tx.$executeRaw(Prisma.sql`
      UPDATE "sequence_lead" SET
        "stepId" = "stoppedStepId",
        "stoppedStepId" = NULL,
        "outcome" = NULL,
        "endedAt" = NULL,
        "canUndoUntil" = NULL
      WHERE "leadId" = ${leadId} AND "stepId" IS NULL AND "canUndoUntil" > ${now}
        AND NOT ${isTakenOver(movedLead)}
        AND EXISTS (
          SELECT 1 FROM "campaign_sequence" s
          JOIN "sequence_change" h ON h."id" = s."changeId"
          JOIN json_tree(h."steps") n ON n."key" = 'id'
          WHERE s."campaignId" = "sequence_lead"."campaignId"
            AND n."atom" = "sequence_lead"."stoppedStepId"
        )
    `);

    return undone > 0;
  }

  public async findByLead(
    { leadId, organizationId }: OwnLead,
    tx: SequenceLeadRepositoryParams = this.prisma,
  ): Promise<SequencePlaceOfLead | null> {
    const rows = await tx.$queryRaw(Prisma.sql`
      SELECT q."leadId", q."campaignId", q."stepId", q."endLine", q."outcome", q."enteredAt",
        q."endedAt", q."stoppedStepId"
      FROM "sequence_lead" q
      JOIN "lead" l ON l."id" = q."leadId"
      WHERE q."leadId" = ${leadId} AND l."organizationId" = ${organizationId}
    `);

    return parseRawRows("findByLead", PlaceRowSchema, rows)[0] ?? null;
  }

  /** Whether a step still has its lead. */
  public async isOnStep(
    { leadId, stepId }: { leadId: string; stepId: string },
    tx: SequenceLeadRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const rows = await tx.$queryRaw(Prisma.sql`
      SELECT "leadId" AS "id" FROM "sequence_lead"
      WHERE "leadId" = ${leadId} AND "stepId" = ${stepId}
    `);

    return parseRawRows("isOnStep", IdRowSchema, rows).length > 0;
  }

  public async listWithoutStep(
    { campaignId, limit }: { campaignId: string; limit: number },
    tx: SequenceLeadRepositoryParams = this.prisma,
  ): Promise<LeadWithoutStep[]> {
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
    movedAt: Date,
    tx: SequenceLeadRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.$executeRaw(Prisma.sql`
      UPDATE "sequence_lead" SET
        "stepId" = r."value"->>'stepId',
        "endLine" = r."value"->>'endLine',
        "outcome" = ${outcomeSql},
        "endedAt" = iif(r."value"->>'stepId' IS NULL, ${movedAt}, NULL)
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
   * The leads who had finished a path that goes on by now, each with the first step there that they
   * haven't been through. Nobody who replied, was stopped, or was decided on by hand since.
   */
  public async listBeforeNewSteps(
    { campaignId, limit, places }: NewSteps,
    tx: SequenceLeadRepositoryParams = this.prisma,
  ): Promise<LeadWithoutStep[]> {
    const rows = await tx.$queryRaw(Prisma.sql`
      SELECT q."leadId", p."value"->>'stepId' AS "stepId", min(p."value"->>'index') AS "index"
      FROM "sequence_lead" q
      JOIN "lead" l ON l."id" = q."leadId"
        AND l."status" IN (${LeadStatus.ready}, ${LeadStatus.contacted})
      JOIN json_each(${JSON.stringify(places)}) p ON p."value"->>'line' = q."endLine"
      WHERE q."campaignId" = ${campaignId} AND ${hasFinished(Prisma.sql`q`)}
        AND NOT EXISTS (
          SELECT 1 FROM "lead_step" t
          WHERE t."leadId" = q."leadId" AND t."stepId" = p."value"->>'stepId'
            AND t."leftAt" IS NOT NULL
        )
        AND NOT ${hasOpenReply(Prisma.sql`q`)} AND NOT ${isTakenOver(Prisma.sql`q`)}
      GROUP BY q."leadId"
      LIMIT ${limit}
    `);

    return parseRawRows("listBeforeNewSteps", LeadWithoutStepSchema, rows);
  }

  /** Lets leads who had finished go on with a step. Returns for how many that worked. */
  public async goOn(
    sequence: RunningSteps,
    leads: readonly LeadWithoutStep[],
    tx: SequenceLeadRepositoryParams = this.prisma,
  ): Promise<number> {
    return tx.$executeRaw(Prisma.sql`
      UPDATE "sequence_lead" SET
        "stepId" = r."value"->>'stepId', "endLine" = NULL, "outcome" = NULL, "endedAt" = NULL
      FROM json_each(${JSON.stringify(leads)}) r
      WHERE "sequence_lead"."leadId" = r."value"->>'leadId' AND ${hasFinished(movedLead)}
        AND ${runsWith(sequence)}
    `);
  }

  /**
   * The leads whom a sequence of the member behind an account reached before and still goes on for,
   * whoever was reached last first. Once somebody else sends for it, what comes in here is private.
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
    { endLine, endedAt }: SequenceEnding,
    tx: SequenceLeadRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.$executeRaw(Prisma.sql`
      UPDATE "sequence_lead" SET
        "stepId" = NULL,
        "endLine" = ${endLine},
        "outcome" = ${SequenceOutcome.replied},
        "endedAt" = ${endedAt}
      WHERE "leadId" = ${leadId} AND "stepId" IS NOT NULL
        AND NOT ${isTakenOver(movedLead)}
        AND EXISTS (
          SELECT 1 FROM "campaign_sequence" s
          WHERE s."campaignId" = "sequence_lead"."campaignId" AND s."editingSince" IS NULL
        )
    `);
  }
}
