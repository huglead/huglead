import {
  LeadMessageDirection,
  LeadMessageKind,
  LeadMessageState,
  type LeadStatus,
  LeadStepAnswer,
  LeadStepAnswerSchema,
  type LeadStepSkip,
  LeadStepSkipSchema,
  LeadStepState,
  LeadStepStateSchema,
  type SequenceStepType,
  SequenceStepTypeSchema,
  type SequenceWait,
} from "@huglead/storage-values";
import { type LeadStep as LeadStepRow, Prisma } from "@prisma/client";
import * as z from "zod";
import { D1DateSchema, toD1Date } from "../d1-columns.js";
import { NEVER_SENT } from "./never-sent.js";
import { IdRowSchema, parseRawRows } from "./row-page.js";
import {
  type AccountOwner,
  accountsOf,
  type RunningSteps,
  runsWith,
  sequencesOfAccountSql,
} from "./running-sequence.js";

const WITHOUT_WAIT = { wait: true } as const satisfies Prisma.LeadStepOmit;

export type LeadStep = Omit<LeadStepRow, "wait">;

export interface LeadArrival extends Pick<
  LeadStep,
  "arrivedAt" | "leadId" | "stepId" | "waitsUntil"
> {
  from: string;
  type: SequenceStepType;
  wait: SequenceWait | null;
}

export type LeadStepChanges = Partial<Omit<LeadStep, "campaignId" | "id" | "leadId" | "stepId">>;

const LeadStepOverSchema = z.object({
  answer: LeadStepAnswerSchema.nullable(),
  id: z.string(),
  leadId: z.string(),
  skippedFor: LeadStepSkipSchema.nullable(),
  state: LeadStepStateSchema,
  stepId: z.string(),
});

export type LeadStepOver = z.infer<typeof LeadStepOverSchema>;

const DueRowSchema = z.object({ id: z.string(), leadId: z.string() });

const PlannableRowSchema = z.object({
  arrivedAt: D1DateSchema,
  dueAt: D1DateSchema,
  handedOutAt: D1DateSchema.nullable(),
  id: z.string(),
  score: z.number(),
  senderId: z.string(),
  timeZone: z.string(),
  type: SequenceStepTypeSchema,
  waitsUntil: D1DateSchema,
});

export type PlannableStep = z.infer<typeof PlannableRowSchema>;

/** How many steps of each type to plan, counted together for types with the same limit. */
export type PlacesToPlan = Readonly<
  Partial<Record<SequenceStepType, { count: number; name: string }>>
>;

interface PlannableSteps {
  now: Date;
  places: PlacesToPlan;
  staleBefore: Date;
}

const TakenRowSchema = z.object({ at: D1DateSchema, type: SequenceStepTypeSchema });

export type TakenPlace = z.infer<typeof TakenRowSchema>;

export type PlannedStep = Pick<LeadStep, "dueAt" | "id">;

interface CampaignPage {
  before: Date;
  campaignId: string;
  limit: number;
}

interface StuckSteps {
  answerDays: Readonly<Record<string, number>>;
  campaignId: string;
  claimedUntil: Date;
}

interface StepClaim extends Pick<LeadStep, "id" | "postId"> {
  claimedAt: Date;
  handsFreeSince: Date;
  leadStatuses: readonly LeadStatus[];
  sendingAccountId: string;
}

export type AcceptedInvitations =
  { campaignId: string } | { personId: string; unipileAccountId: string };

export interface LeadStepDelegate {
  findFirst(args: {
    where: Prisma.LeadStepWhereInput;
    omit: typeof WITHOUT_WAIT;
  }): Promise<LeadStep | null>;
  findMany(args: {
    where: Prisma.LeadStepWhereInput;
    omit: typeof WITHOUT_WAIT;
    orderBy: Prisma.LeadStepOrderByWithRelationInput[];
    take: number;
  }): Promise<LeadStep[]>;
  updateMany(args: {
    where: Prisma.LeadStepWhereInput;
    data: Prisma.LeadStepUncheckedUpdateManyInput;
  }): Promise<{ count: number }>;
}

export interface LeadStepRepositoryParams {
  leadStep: LeadStepDelegate;
  $executeRaw(query: Prisma.Sql): Promise<number>;
  $queryRaw<T = unknown>(query: Prisma.Sql): Promise<T>;
}

const { doing, done, known, skipped, waiting } = LeadStepState;

const isWithLead = Prisma.sql`
  q."leadId" = t."leadId" AND q."stepId" = t."stepId"
`;

/** Joins the planned rows: whoever waits longer than they did when the plan was made stays. */
function mayPlan(staleBefore: Date): Prisma.Sql {
  return Prisma.sql`
    "lead_step"."id" = r."value"->>'id' AND "lead_step"."state" = ${waiting}
    AND "lead_step"."waitsUntil" <= r."value"->>'dueAt'
    AND ("lead_step"."handedOutAt" IS NULL OR "lead_step"."handedOutAt" <= ${staleBefore})
  `;
}

function plannedRows(steps: readonly PlannedStep[]): Prisma.Sql {
  const rows = steps.map(({ dueAt, id }) => ({ dueAt: toD1Date(dueAt), id }));
  return Prisma.sql`json_each(${JSON.stringify(rows)}) r`;
}

function invitedIn(invitations: AcceptedInvitations): Prisma.Sql {
  return "campaignId" in invitations
    ? Prisma.sql`"lead_step"."campaignId" = ${invitations.campaignId}`
    : Prisma.sql`"lead_step"."leadId" IN (
        SELECT c."leadId" FROM "lead_connection" c
        JOIN "sending_account" a ON a."id" = c."sendingAccountId"
        WHERE c."personId" = ${invitations.personId}
          AND a."unipileAccountId" = ${invitations.unipileAccountId}
      )`;
}

export class LeadStepRepository {
  public constructor(private readonly prisma: LeadStepRepositoryParams) {}

  public async findById(
    id: string,
    tx: LeadStepRepositoryParams = this.prisma,
  ): Promise<LeadStep | null> {
    return tx.leadStep.findFirst({ where: { id }, omit: WITHOUT_WAIT });
  }

  public async create(
    sequence: RunningSteps,
    arrivals: readonly LeadArrival[],
    tx: LeadStepRepositoryParams = this.prisma,
  ): Promise<void> {
    const rows = arrivals.map(({ arrivedAt, wait, waitsUntil, ...arrival }) => ({
      ...arrival,
      arrivedAt: toD1Date(arrivedAt),
      id: crypto.randomUUID(),
      wait: wait === null ? null : JSON.stringify(wait),
      waitsUntil: toD1Date(waitsUntil),
    }));

    await tx.$executeRaw(Prisma.sql`
      INSERT INTO "lead_step" (
        "id", "campaignId", "leadId", "stepId", "type", "wait", "arrivedAt", "waitsUntil", "dueAt"
      )
      SELECT r."value"->>'id', q."campaignId", q."leadId", r."value"->>'stepId',
        r."value"->>'type', r."value"->>'wait', r."value"->>'arrivedAt', r."value"->>'waitsUntil',
        r."value"->>'waitsUntil'
      FROM json_each(${JSON.stringify(rows)}) r
      JOIN "sequence_lead" q
        ON q."leadId" = r."value"->>'leadId' AND q."stepId" = r."value"->>'from'
      WHERE ${runsWith(sequence)}
      ON CONFLICT DO NOTHING
    `);
  }

  public async leave(
    sequence: RunningSteps,
    ids: readonly string[],
    leftAt: Date,
    tx: LeadStepRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.$executeRaw(Prisma.sql`
      UPDATE "lead_step" SET "leftAt" = ${leftAt}
      WHERE "id" IN (SELECT "value" FROM json_each(${JSON.stringify(ids)}))
        AND ${runsWith(sequence)}
    `);
  }

  public async listOver(
    { campaignId, limit }: Omit<CampaignPage, "before">,
    tx: LeadStepRepositoryParams = this.prisma,
  ): Promise<LeadStepOver[]> {
    const rows = await tx.$queryRaw(Prisma.sql`
      SELECT t."id", t."leadId", t."stepId", t."state", t."skippedFor", t."answer"
      FROM "sequence_lead" q
      JOIN "lead_step" t ON ${isWithLead}
      WHERE q."campaignId" = ${campaignId}
        AND (
          t."state" IN (${known}, ${skipped})
          OR (t."state" = ${done} AND (t."answerBy" IS NULL OR t."answer" IS NOT NULL))
        )
      LIMIT ${limit}
    `);

    return parseRawRows("listOver", LeadStepOverSchema, rows);
  }

  public async listDue(
    { before, campaignId, limit }: CampaignPage,
    types: readonly SequenceStepType[],
    tx: LeadStepRepositoryParams = this.prisma,
  ): Promise<z.infer<typeof DueRowSchema>[]> {
    const rows = await tx.$queryRaw(Prisma.sql`
      SELECT t."id", t."leadId" FROM "sequence_lead" q
      JOIN "lead_step" t ON ${isWithLead}
      WHERE q."campaignId" = ${campaignId} AND t."state" = ${waiting} AND t."dueAt" <= ${before}
        AND t."type" IN (${Prisma.join(types)})
      ORDER BY t."dueAt", t."id"
      LIMIT ${limit}
    `);

    return parseRawRows("listDue", DueRowSchema, rows);
  }

  public async settleStuck(
    { answerDays, campaignId, claimedUntil }: StuckSteps,
    tx: LeadStepRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.$executeRaw(Prisma.sql`
      UPDATE "lead_step" SET
        "state" = ${done},
        "doneAt" = "claimedAt",
        "answerBy" = strftime(
          '%Y-%m-%dT%H:%M:%f+00:00',
          "claimedAt",
          '+' || (${JSON.stringify(answerDays)} ->> "stepId") || ' days'
        ),
        "tries" = 0
      WHERE "campaignId" = ${campaignId} AND "state" = ${doing}
        AND "claimedAt" <= ${claimedUntil}
    `);
  }

  public async listUnanswered(
    { before, campaignId, limit }: CampaignPage,
    tx: LeadStepRepositoryParams = this.prisma,
  ): Promise<LeadStep[]> {
    return tx.leadStep.findMany({
      where: {
        answer: null,
        answerBy: { lte: before },
        campaignId,
        lead: { sequence: { stepId: { not: null } } },
        state: done,
      },
      omit: WITHOUT_WAIT,
      orderBy: [{ answerBy: "asc" }, { id: "asc" }],
      take: limit,
    });
  }

  /**
   * The steps to plan next for each daily limit, so that no kind of step waits behind another:
   * of those whose wait is over, who came first, and of the others, whose wait ends soonest.
   * Steps that were just handed out are always among them.
   */
  public async listPlannable(
    account: AccountOwner,
    { now, places, staleBefore }: PlannableSteps,
    tx: LeadStepRepositoryParams = this.prisma,
  ): Promise<PlannableStep[]> {
    const hasWaited = Prisma.sql`t."waitsUntil" <= ${now}`;
    const isHandedOut = Prisma.sql`coalesce(t."handedOutAt" > ${staleBefore}, FALSE)`;
    const rows = await tx.$queryRaw(Prisma.sql`
      WITH "plannable" AS (
        SELECT t."id", t."type", t."arrivedAt", t."waitsUntil", t."dueAt", t."handedOutAt",
          s."senderId", s."timeZone", l."topScore" AS "score", ${isHandedOut} AS "isHandedOut",
          p."value"->>'count' AS "count",
          row_number() OVER (
            PARTITION BY s."senderId", p."value"->>'name', ${isHandedOut}, ${hasWaited}
            ORDER BY iif(${hasWaited}, t."arrivedAt", t."waitsUntil"), l."topScore" DESC, t."id"
          ) AS "place"
        FROM "sending_account" a ${sequencesOfAccountSql}
        JOIN "sequence_lead" q ON q."campaignId" = s."campaignId"
        JOIN "lead_step" t ON ${isWithLead}
        JOIN "lead" l ON l."id" = t."leadId"
        JOIN json_each(${JSON.stringify(places)}) p ON p."key" = t."type"
        WHERE ${accountsOf(account)} AND a."status" = 'running'
          AND s."status" = 'running' AND s."editingSince" IS NULL
          AND t."state" = ${waiting}
      )
      SELECT "id", "type", "arrivedAt", "waitsUntil", "dueAt", "handedOutAt", "senderId",
        "timeZone", "score"
      FROM "plannable" WHERE "isHandedOut" OR "place" <= "count"
    `);

    return parseRawRows("listPlannable", PlannableRowSchema, rows);
  }

  public async listTaken(
    account: AccountOwner,
    since: Date,
    tx: LeadStepRepositoryParams = this.prisma,
  ): Promise<TakenPlace[]> {
    const rows = await tx.$queryRaw(Prisma.sql`
      SELECT t."type", t."claimedAt" AS "at" FROM "sending_account" a ${sequencesOfAccountSql}
      JOIN "lead_step" t ON t."campaignId" = s."campaignId"
      WHERE ${accountsOf(account)} AND t."claimedAt" > ${since}
      UNION ALL
      SELECT
        CASE
          WHEN m."kind" = ${LeadMessageKind.request} THEN 'connect'
          WHEN m."channel" = 'direct' THEN 'message'
          WHEN m."channel" = 'reply' THEN 'comment'
          ELSE 'email'
        END,
        m."occurredAt"
      FROM "sending_account" a JOIN "lead_message" m ON m."sendingAccountId" = a."id"
      WHERE ${accountsOf(account)} AND m."occurredAt" > ${since} AND m."leadStepId" IS NULL
        AND m."direction" = ${LeadMessageDirection.outgoing}
        AND m."kind" <> ${LeadMessageKind.answer}
        AND m."state" NOT IN (${Prisma.join(NEVER_SENT)})
    `);

    return parseRawRows("listTaken", TakenRowSchema, rows);
  }

  /** Takes back what was handed out too long ago, so that its old job finds nothing to do. */
  public async plan(
    steps: readonly PlannedStep[],
    staleBefore: Date,
    tx: LeadStepRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.$executeRaw(Prisma.sql`
      UPDATE "lead_step" SET "dueAt" = r."value"->>'dueAt', "handedOutAt" = NULL
      FROM ${plannedRows(steps)}
      WHERE ${mayPlan(staleBefore)}
    `);
  }

  public async handOut(
    steps: readonly PlannedStep[],
    { handedOutAt, staleBefore }: { handedOutAt: Date; staleBefore: Date },
    tx: LeadStepRepositoryParams = this.prisma,
  ): Promise<string[]> {
    const rows = await tx.$queryRaw(Prisma.sql`
      UPDATE "lead_step" SET "dueAt" = r."value"->>'dueAt', "handedOutAt" = ${handedOutAt}
      FROM ${plannedRows(steps)}
      WHERE ${mayPlan(staleBefore)}
      RETURNING "lead_step"."id"
    `);

    return parseRawRows("handOut", IdRowSchema, rows).map(({ id }) => id);
  }

  public async claim(
    { claimedAt, handsFreeSince, id, leadStatuses, postId, sendingAccountId }: StepClaim,
    tx: LeadStepRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const claimed = await tx.$executeRaw(Prisma.sql`
      UPDATE "lead_step" SET "state" = ${doing}, "claimedAt" = ${claimedAt}, "postId" = ${postId}
      WHERE "id" = ${id} AND "state" = ${waiting}
        AND "handedOutAt" IS NOT NULL AND "dueAt" <= ${claimedAt}
        AND EXISTS (
          SELECT 1 FROM "sequence_lead" q
          JOIN "lead" l ON l."id" = q."leadId"
          JOIN "campaign_sequence" s ON s."campaignId" = q."campaignId"
          JOIN "campaign" c ON c."id" = s."campaignId"
          JOIN "sending_account" a
            ON a."organizationId" = c."organizationId" AND a."userId" = s."senderId"
          JOIN "organization_member" m
            ON m."organizationId" = a."organizationId" AND m."userId" = a."userId"
          WHERE q."leadId" = "lead_step"."leadId" AND q."stepId" = "lead_step"."stepId"
            AND l."status" IN (${Prisma.join(leadStatuses)})
            AND s."status" = 'running' AND s."editingSince" IS NULL
            AND a."id" = ${sendingAccountId} AND a."connectedAt" IS NOT NULL
            AND a."status" = 'running'
        )
        AND NOT EXISTS (
          SELECT 1 FROM "lead_message" m
          WHERE m."leadId" = "lead_step"."leadId" AND m."leadStepId" IS NULL
            AND m."direction" = ${LeadMessageDirection.outgoing}
            AND m."state" IN (${LeadMessageState.sending}, ${LeadMessageState.unconfirmed})
            AND m."occurredAt" > ${handsFreeSince}
        )
    `);

    return claimed > 0;
  }

  public async change(
    { answer, id, state }: Pick<LeadStep, "answer" | "id" | "state">,
    data: LeadStepChanges,
    tx: LeadStepRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const { count } = await tx.leadStep.updateMany({ where: { answer, id, state }, data });
    return count > 0;
  }

  public async skip(
    ids: readonly string[],
    skippedFor: LeadStepSkip,
    doneAt: Date,
    tx: LeadStepRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.$executeRaw(Prisma.sql`
      UPDATE "lead_step"
      SET "state" = ${skipped}, "skippedFor" = ${skippedFor}, "doneAt" = ${doneAt}
      WHERE "id" IN (SELECT "value" FROM json_each(${JSON.stringify(ids)}))
        AND "state" = ${waiting}
    `);
  }

  public async acceptInvitation(
    { leadId, stepId }: Pick<LeadStep, "leadId" | "stepId">,
    answeredAt: Date,
    tx: LeadStepRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.leadStep.updateMany({
      where: { leadId, stepId },
      data: { answer: LeadStepAnswer.accepted, answeredAt },
    });
  }

  public async saveAccepted(
    invitations: AcceptedInvitations,
    tx: LeadStepRepositoryParams = this.prisma,
  ): Promise<string[]> {
    const rows = await tx.$queryRaw(Prisma.sql`
      UPDATE "lead_step" SET
        "answer" = ${LeadStepAnswer.accepted},
        "answeredAt" = c."acceptedAt",
        "state" = ${done},
        "doneAt" = coalesce("lead_step"."doneAt", "lead_step"."claimedAt")
      FROM "campaign_sequence" s
      JOIN "sending_account" a ON a."userId" = s."senderId"
      JOIN "lead_message" m
        ON m."sendingAccountId" = a."id" AND m."kind" = ${LeadMessageKind.request}
        AND m."state" NOT IN (${Prisma.join(NEVER_SENT)})
      JOIN "lead_connection" c
        ON c."leadId" = m."leadId" AND c."sendingAccountId" = a."id"
        AND c."acceptedAt" IS NOT NULL
      WHERE ${invitedIn(invitations)}
        AND "lead_step"."type" = 'connect'
        AND "lead_step"."state" IN (${doing}, ${done})
        AND "lead_step"."answer" IS NULL
        AND s."campaignId" = "lead_step"."campaignId"
        AND m."leadId" = "lead_step"."leadId"
      RETURNING "lead_step"."campaignId" AS "id"
    `);

    return [...new Set(parseRawRows("saveAccepted", IdRowSchema, rows).map(({ id }) => id))];
  }
}
