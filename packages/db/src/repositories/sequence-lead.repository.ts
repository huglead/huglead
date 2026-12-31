import {
  LeadMessageDirection,
  LeadRelation,
  LeadStatus,
  SequenceOutcome,
} from "@huglead/storage-values";
import { Prisma, type SequenceLead } from "@prisma/client";
import * as z from "zod";
import { NEVER_SENT } from "./never-sent.js";
import { parseRawRows } from "./row-page.js";
import { type RunningSteps, runsWith } from "./running-sequence.js";

export type SequencePosition = Pick<SequenceLead, "endLine" | "outcome" | "stepId">;

export interface SequenceMove extends SequencePosition {
  from: string;
  leadId: string;
}

const LeadWithoutStepSchema = z.object({ leadId: z.string(), stepId: z.string() });

const PeopleRowSchema = z.object({
  count: z.number(),
  endLine: z.string().nullable(),
  stepId: z.string().nullable(),
});

export type SequencePeople = z.infer<typeof PeopleRowSchema>;

interface LeavingLeads {
  behindReply: readonly string[];
  campaignId: string;
}

export interface SequenceLeadRepositoryParams {
  $executeRaw(query: Prisma.Sql): Promise<number>;
  $queryRaw<T = unknown>(query: Prisma.Sql): Promise<T>;
}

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

  public async stop(
    { behindReply, campaignId }: LeavingLeads,
    tx: SequenceLeadRepositoryParams = this.prisma,
  ): Promise<void> {
    const { hidden, meeting, rejected, replied, won } = LeadStatus;
    const hasReplied = Prisma.sql`l."status" IN (${replied}, ${meeting})`;

    await tx.$executeRaw(Prisma.sql`
      UPDATE "sequence_lead" SET
        "stepId" = NULL,
        "outcome" = iif(${hasReplied}, ${SequenceOutcome.replied}, ${SequenceOutcome.stopped})
      FROM "lead" l
      WHERE l."id" = "sequence_lead"."leadId"
        AND "sequence_lead"."campaignId" = ${campaignId}
        AND "sequence_lead"."stepId" IS NOT NULL
        AND (
          l."status" IN (${hidden}, ${rejected}, ${won})
          OR (
            ${hasReplied} AND "sequence_lead"."stepId" NOT IN (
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
        "outcome" = r."value"->>'outcome'
      FROM json_each(${JSON.stringify(moves)}) r
      WHERE "sequence_lead"."leadId" = r."value"->>'leadId'
        AND "sequence_lead"."stepId" = r."value"->>'from'
        AND ${runsWith(sequence)}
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
