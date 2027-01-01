import {
  LeadMessageDirection,
  LeadMessageKind,
  LeadMessageState,
  LeadRelation,
  type LeadStatus,
  LeadStepAnswer,
  LeadStepAnswerSchema,
  LeadStepSkip,
  LeadStepSkipSchema,
  LeadStepState,
  LeadStepStateSchema,
  type MessageChannel,
  SequenceOutcome,
  SequenceStepType,
  SequenceStepTypeSchema,
  type SequenceWait,
  SequenceWaitSchema,
} from "@huglead/storage-values";
import { type LeadStep as LeadStepRow, Prisma } from "@prisma/client";
import * as z from "zod";
import { D1DateSchema, decodeJsonColumn, toD1Date } from "../d1-columns.js";
import { NEVER_SENT } from "./never-sent.js";
import { IdRowSchema, parseRawRows } from "./row-page.js";
import {
  type AccountOwner,
  accountsOf,
  goesOnSql,
  hasOpenReply,
  hasReachedSomebody,
  isTakenOver,
  type RunningSteps,
  runsWith,
  sequencesOfAccountSql,
  TEXT_TYPES,
  TYPES_WITH_REPLY,
  type TypesOfAccounts,
} from "./running-sequence.js";

const WITHOUT_WAIT = { wait: true } as const satisfies Prisma.LeadStepOmit;

type StoredStep = Omit<LeadStepRow, "wait">;

const LeadStepWordsSchema = z.object({
  changeId: z.string(),
  lastReplyId: z.string().nullable(),
  reader: z.string(),
  subject: z.string().nullable(),
  target: z.string(),
  text: z.string(),
});

/** What Huglead wrote for a step, and what it was written for. */
export type LeadStepWords = z.infer<typeof LeadStepWordsSchema>;

export type LeadStep = Omit<StoredStep, "words"> & { words: LeadStepWords | null };

export interface LeadArrival extends Pick<
  LeadStep,
  "arrivedAt" | "leadId" | "stepId" | "waitsUntil"
> {
  /** `null` for a lead who comes from wherever they are, unless they were stopped. */
  from: string | null;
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

const AnsweredRowSchema = z.object({ campaignId: z.string(), id: z.string() });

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

interface ReleasedSteps {
  now: Date;
  /** Until when whatever a lead wrote meanwhile may still arrive. */
  quietUntil: Date;
}

/** How many days each step waits for an answer. */
type AnswerDays = Readonly<Record<string, number>>;

interface StuckSteps {
  answerDays: AnswerDays;
  campaignId: string;
  claimedUntil: Date;
}

const PlannedWaitRowSchema = z.object({ stepId: z.string(), stored: z.string() });

/** A wait that somebody on a step was planned with, also as it is stored. */
export type PlannedWait = z.infer<typeof PlannedWaitRowSchema> & { wait: SequenceWait };

export interface ChangedWait extends PlannedWait {
  longestMs: number;
  /** The longest that the wait could be which is stored. */
  longestStoredMs: number;
  shortestMs: number;
}

/** What a text was written for, which must still be so when it goes out. */
export interface ClaimedText {
  emailAddress: string | null;
  lastReplyId: string | null;
}

interface StepClaim extends Pick<LeadStep, "id" | "personAddress" | "postId"> {
  changeId: string;
  claimedAt: Date;
  handsFreeSince: Date;
  leadStatuses: readonly LeadStatus[];
  sendingAccountId: string;
  text: ClaimedText | null;
}

interface AnsweredText extends Pick<LeadStep, "leadId"> {
  answeredAt: Date;
  channel: MessageChannel;
  leadStepId: string | null;
  sentBefore: Date;
}

const UnmetRowSchema = z.object({
  address: z.string(),
  leadId: z.string(),
  leadStepId: z.string(),
});

/** The LinkedIn profile of a lead whom an email reached before anybody read who that is. */
export type UnmetLead = z.infer<typeof UnmetRowSchema>;

interface UnmetPage {
  campaignId: string;
  limit: number;
  /** Who couldn't be read since then has to wait. */
  readBefore: Date;
  sendingAccountId: string;
}

const RepliedRowSchema = z.object({ id: z.string(), leadId: z.string(), stepId: z.string() });

export type RepliedStep = z.infer<typeof RepliedRowSchema>;

export interface RepliedPlace {
  endLine: string | null;
  leadId: string;
  stepId: string | null;
}

export type AcceptedInvitations =
  { campaignId: string } | { personId: string; unipileAccountId: string };

export interface LeadStepDelegate {
  findFirst(args: {
    where: Prisma.LeadStepWhereInput;
    omit: typeof WITHOUT_WAIT;
  }): Promise<StoredStep | null>;
  findMany(args: {
    where: Prisma.LeadStepWhereInput;
    omit: typeof WITHOUT_WAIT;
    orderBy: Prisma.LeadStepOrderByWithRelationInput[];
    take?: number;
  }): Promise<StoredStep[]>;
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

const { replied } = LeadStepAnswer;

const inSequence = Prisma.sql`q`;

const reachingStep = Prisma.sql`t`;

function toLeadStep({ words, ...step }: StoredStep): LeadStep {
  return {
    ...step,
    words: decodeJsonColumn("lead_step.words", LeadStepWordsSchema.nullable(), words),
  };
}

function toColumns({ words, ...changes }: LeadStepChanges) {
  return words === undefined ? changes : { ...changes, words: words ?? Prisma.DbNull };
}

/** The time for an answer ends as many days after the claim as the step says. */
function answerBySql(answerDays: AnswerDays): Prisma.Sql {
  return Prisma.sql`strftime(
    '%Y-%m-%dT%H:%M:%f+00:00', "lead_step"."claimedAt", '+' || ${answerDaysSql(answerDays)} || ' days'
  )`;
}

function answerDaysSql(answerDays: AnswerDays): Prisma.Sql {
  return Prisma.sql`(${JSON.stringify(answerDays)} ->> "lead_step"."stepId")`;
}

/** So many milliseconds after a lead arrived at the step `t`. */
function afterArrivalSql(ms: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`strftime(
    '%Y-%m-%dT%H:%M:%f+00:00', t."arrivedAt", printf('+%.3f seconds', (${ms}) / 1000.0)
  )`;
}

/** The campaigns, each with the types of steps that no account can carry out right now. */
function withoutAccountSql(types: TypesOfAccounts): Prisma.Sql {
  return Prisma.sql`
    SELECT s."campaignId", t."value" FROM "campaign_sequence" s
    JOIN "campaign" c ON c."id" = s."campaignId"
    JOIN json_each(${JSON.stringify(types)}) k
    JOIN json_each(k."value") t
    WHERE s."status" <> 'draft' AND NOT EXISTS (
      SELECT 1 FROM "sending_account" a
      WHERE a."organizationId" = c."organizationId" AND a."userId" = s."senderId"
        AND a."kind" = k."key" AND a."connectedAt" IS NOT NULL AND a."status" = 'running'
    )
  `;
}

function isAsWrittenFor({ emailAddress, lastReplyId }: ClaimedText): Prisma.Sql {
  return Prisma.sql`
    AND ${lastReplyId} IS (
      SELECT m."id" FROM "lead_message" m
      WHERE m."leadId" = "lead_step"."leadId" AND NOT m."isAutomatic"
        AND m."direction" = ${LeadMessageDirection.incoming}
      ORDER BY m."occurredAt" DESC, m."id" DESC
      LIMIT 1
    )
    AND NOT EXISTS (
      SELECT 1 FROM "lead_message" m
      WHERE m."leadId" = "lead_step"."leadId" AND m."state" = ${LeadMessageState.bounced}
        AND lower(m."sendTo") = lower(${emailAddress})
    )
  `;
}

/** Who the LinkedIn account `a` found behind the profile that a step reached. */
const foundPersonSql = Prisma.sql`
  FROM "lead_connection" n
  JOIN "sending_account" a ON a."id" = n."sendingAccountId" AND a."connectedAt" IS NOT NULL
  WHERE n."leadId" = "lead_step"."leadId" AND n."personId" IS NOT NULL
`;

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
    const step = await tx.leadStep.findFirst({ where: { id }, omit: WITHOUT_WAIT });
    return step === null ? null : toLeadStep(step);
  }

  /** Every step that a lead came to, in the order they came to them. */
  public async listByLead(
    leadId: string,
    tx: LeadStepRepositoryParams = this.prisma,
  ): Promise<LeadStep[]> {
    const steps = await tx.leadStep.findMany({
      where: { leadId },
      omit: WITHOUT_WAIT,
      orderBy: [{ arrivedAt: "asc" }, { id: "asc" }],
    });

    return steps.map(toLeadStep);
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
      JOIN "sequence_lead" q ON q."leadId" = r."value"->>'leadId' AND (
        q."stepId" = r."value"->>'from'
        OR (r."value"->>'from' IS NULL AND q."outcome" IS NOT ${SequenceOutcome.stopped})
      )
      WHERE ${runsWith(sequence)}
      ON CONFLICT DO NOTHING
    `);
  }

  public async leave(
    sequence: RunningSteps,
    steps: ReadonlyArray<Pick<LeadStepOver, "answer" | "id">>,
    leftAt: Date,
    tx: LeadStepRepositoryParams = this.prisma,
  ): Promise<void> {
    const rows = steps.map(({ answer, id }) => ({ answer, id }));

    await tx.$executeRaw(Prisma.sql`
      UPDATE "lead_step" SET "leftAt" = ${leftAt}
      FROM json_each(${JSON.stringify(rows)}) r
      WHERE "lead_step"."id" = r."value"->>'id'
        AND "lead_step"."answer" IS r."value"->>'answer'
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
        "answerBy" = ${answerBySql(answerDays)},
        "answerDays" = ${answerDaysSql(answerDays)},
        "tries" = 0
      WHERE "campaignId" = ${campaignId} AND "state" = ${doing}
        AND "type" NOT IN (${Prisma.join(TEXT_TYPES)}) AND "claimedAt" <= ${claimedUntil}
    `);
  }

  /**
   * What became of a text whose job never said so: without a message nobody was called, so the
   * step waits again. With one, only the proof that nothing arrived counts as not sent.
   */
  public async settleStuckTexts(
    { answerDays, campaignId, claimedUntil }: StuckSteps,
    now: Date,
    tx: LeadStepRepositoryParams = this.prisma,
  ): Promise<void> {
    const isUnsent = Prisma.sql`m."id" IS NULL`;
    const isMissing = Prisma.sql`m."state" IS ${LeadMessageState.not_found}`;
    const isBounced = Prisma.sql`m."state" IS ${LeadMessageState.bounced}`;

    await tx.$executeRaw(Prisma.sql`
      UPDATE "lead_step" SET
        "state" = CASE WHEN ${isUnsent} THEN ${waiting} WHEN ${isMissing} THEN ${skipped} ELSE ${done} END,
        "skippedFor" = iif(${isMissing}, ${LeadStepSkip.not_sent}, NULL),
        "handedOutAt" = iif(${isUnsent}, NULL, "lead_step"."handedOutAt"),
        "claimedAt" = iif(${isUnsent}, NULL, "lead_step"."claimedAt"),
        "doneAt" = iif(${isUnsent}, NULL, "lead_step"."claimedAt"),
        "answerBy" = iif(${isUnsent} OR ${isMissing}, NULL, ${answerBySql(answerDays)}),
        "answerDays" = iif(${isUnsent} OR ${isMissing}, NULL, ${answerDaysSql(answerDays)}),
        "answer" = iif(${isBounced}, ${LeadStepAnswer.bounced}, NULL),
        "answeredAt" = iif(${isBounced}, ${now}, NULL)
      FROM "lead_step" t LEFT JOIN "lead_message" m ON m."leadStepId" = t."id"
      WHERE t."id" = "lead_step"."id" AND "lead_step"."campaignId" = ${campaignId}
        AND "lead_step"."state" = ${doing}
        AND "lead_step"."type" IN (${Prisma.join(TEXT_TYPES)})
        AND "lead_step"."claimedAt" <= ${claimedUntil}
    `);
  }

  /** The different waits that the steps were planned with which haven't gone out yet. */
  public async listWaits(
    campaignId: string,
    tx: LeadStepRepositoryParams = this.prisma,
  ): Promise<PlannedWait[]> {
    const rows = await tx.$queryRaw(Prisma.sql`
      SELECT DISTINCT "stepId", "wait" AS "stored" FROM "lead_step"
      WHERE "campaignId" = ${campaignId} AND "state" = ${waiting} AND "wait" IS NOT NULL
    `);

    return parseRawRows("listWaits", PlannedWaitRowSchema, rows).map((row) => ({
      ...row,
      wait: decodeJsonColumn("lead_step.wait", SequenceWaitSchema, JSON.parse(row.stored)),
    }));
  }

  /**
   * Plans the steps anew whose wait changed, counted from when the lead arrived. Whoever was put
   * off for longer than they had to wait, as after a refusal, stays put off.
   */
  public async changeWaits(
    sequence: RunningSteps,
    changes: readonly ChangedWait[],
    now: Date,
    tx: LeadStepRepositoryParams = this.prisma,
  ): Promise<void> {
    const rows = changes.map(({ wait, ...change }) => ({ ...change, wait: JSON.stringify(wait) }));
    const drawnMs = Prisma.sql`
      r."value"->>'shortestMs' + (random() & 4294967295) / 4294967295.0
        * (r."value"->>'longestMs' - r."value"->>'shortestMs')
    `;
    const putOffAfterMs = Prisma.sql`r."value"->>'longestStoredMs' + 1000`;

    await tx.$executeRaw(Prisma.sql`
      WITH "drawn" AS MATERIALIZED (
        SELECT t."id", r."value"->>'wait' AS "wait", ${afterArrivalSql(drawnMs)} AS "until",
          iif(t."waitsUntil" > ${afterArrivalSql(putOffAfterMs)}, t."waitsUntil", '') AS "putOffTo"
        FROM "lead_step" t
        JOIN json_each(${JSON.stringify(rows)}) r
          ON r."value"->>'stepId' = t."stepId" AND r."value"->>'stored' = t."wait"
        WHERE t."campaignId" = ${sequence.campaignId} AND t."state" = ${waiting}
      )
      UPDATE "lead_step" SET
        "wait" = d."wait",
        "waitsUntil" = max(d."until", d."putOffTo"),
        "dueAt" = max(d."until", d."putOffTo", ${toD1Date(now)}),
        "handedOutAt" = NULL
      FROM "drawn" d
      WHERE "lead_step"."id" = d."id" AND ${runsWith(sequence)}
    `);
  }

  /** Gives whoever is asked as many days to answer as their step says by now. */
  public async changeAnswerDays(
    sequence: RunningSteps,
    answerDays: AnswerDays,
    tx: LeadStepRepositoryParams = this.prisma,
  ): Promise<void> {
    const days = answerDaysSql(answerDays);

    await tx.$executeRaw(Prisma.sql`
      UPDATE "lead_step" SET
        "answerBy" = strftime(
          '%Y-%m-%dT%H:%M:%f+00:00', "answerBy", printf('%+d days', ${days} - "answerDays")
        ),
        "answerDays" = ${days}
      WHERE "campaignId" = ${sequence.campaignId} AND "state" = ${done} AND "answer" IS NULL
        AND "answerDays" <> ${days} AND ${runsWith(sequence)}
    `);
  }

  /** Stops the clock of the steps whose account is signed out: nobody hears of a reply then. */
  public async hold(
    types: TypesOfAccounts,
    now: Date,
    tx: LeadStepRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.$executeRaw(Prisma.sql`
      UPDATE "lead_step" SET "heldSince" = ${now}
      WHERE ("campaignId", "type") IN (${withoutAccountSql(types)}) AND "heldSince" IS NULL
        AND (
          "state" = ${waiting}
          OR ("state" = ${done} AND "answerBy" IS NOT NULL AND "answer" IS NULL)
        )
    `);
  }

  /**
   * Lets the clock go on once the account is back. Whoever got something already may have written
   * meanwhile, so nothing ends for them or goes out to them before that had time to arrive.
   */
  public async release(
    types: TypesOfAccounts,
    { now, quietUntil }: ReleasedSteps,
    tx: LeadStepRepositoryParams = this.prisma,
  ): Promise<void> {
    const until = toD1Date(quietUntil);
    const laterBy = Prisma.sql`
      printf('+%.3f seconds', (julianday(${toD1Date(now)}) - julianday("heldSince")) * 86400)
    `;
    const quiet = (column: Prisma.Sql) => Prisma.sql`
      CASE
        WHEN "state" = ${waiting} AND EXISTS (
          SELECT 1 FROM "lead_step" t
          WHERE t."leadId" = "lead_step"."leadId" AND t."state" IN (${doing}, ${done})
        ) THEN max(${column}, ${until})
        ELSE ${column}
      END
    `;

    await tx.$executeRaw(Prisma.sql`
      UPDATE "lead_step" SET
        "heldSince" = NULL,
        "answerBy" = max(strftime('%Y-%m-%dT%H:%M:%f+00:00', "answerBy", ${laterBy}), ${until}),
        "handedOutAt" = iif("state" = ${waiting}, NULL, "handedOutAt"),
        "waitsUntil" = ${quiet(Prisma.sql`"waitsUntil"`)},
        "dueAt" = ${quiet(Prisma.sql`"dueAt"`)}
      WHERE "heldSince" <= ${now}
        AND ("campaignId", "type") NOT IN (${withoutAccountSql(types)})
    `);
  }

  /** Nobody replied in time to these types of texts. */
  public async expireTexts(
    { before, campaignId }: Omit<CampaignPage, "limit">,
    types: readonly SequenceStepType[],
    tx: LeadStepRepositoryParams = this.prisma,
  ): Promise<void> {
    const withReply = TYPES_WITH_REPLY.filter((type) => types.includes(type));

    await tx.$executeRaw(Prisma.sql`
      UPDATE "lead_step" SET "answer" = ${LeadStepAnswer.expired}, "answeredAt" = ${before}
      WHERE "campaignId" = ${campaignId} AND "state" = ${done}
        AND "answer" IS NULL AND "answerBy" <= ${before} AND "heldSince" IS NULL
        AND "type" IN (SELECT "value" FROM json_each(${JSON.stringify(withReply)}))
        AND EXISTS (
          SELECT 1 FROM "sequence_lead" q
          WHERE q."leadId" = "lead_step"."leadId" AND q."stepId" = "lead_step"."stepId"
        )
    `);
  }

  public async listUnansweredInvitations(
    { before, campaignId, limit }: CampaignPage,
    tx: LeadStepRepositoryParams = this.prisma,
  ): Promise<LeadStep[]> {
    const steps = await tx.leadStep.findMany({
      where: {
        answer: null,
        answerBy: { lte: before },
        campaignId,
        heldSince: null,
        lead: { sequence: { stepId: { not: null } } },
        state: done,
        type: SequenceStepType.connect,
      },
      omit: WITHOUT_WAIT,
      orderBy: [{ answerBy: "asc" }, { id: "asc" }],
      take: limit,
    });

    return steps.map(toLeadStep);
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
          AND t."state" = ${waiting} AND t."heldSince" IS NULL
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
      SELECT t."type", t."claimedAt" AS "at" FROM "sending_account" a
      JOIN "campaign" c ON c."organizationId" = a."organizationId"
      JOIN "lead_step" t ON t."campaignId" = c."id" AND t."senderId" = a."userId"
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
    claim: StepClaim,
    tx: LeadStepRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const { changeId, claimedAt, handsFreeSince, id, leadStatuses, personAddress, postId } = claim;
    const { sendingAccountId, text } = claim;
    const sender = Prisma.sql`(
      SELECT o."userId" FROM "sending_account" o WHERE o."id" = ${sendingAccountId}
    )`;
    const claimed = await tx.$executeRaw(Prisma.sql`
      UPDATE "lead_step" SET
        "state" = ${doing},
        "claimedAt" = ${claimedAt},
        "postId" = ${postId},
        "senderId" = ${sender},
        "emailAddress" = lower(${text?.emailAddress ?? null}),
        "personAddress" = ${personAddress},
        "personId" = (
          SELECT n."personId" ${foundPersonSql}
            AND n."address" = ${personAddress} AND a."userId" = ${sender}
        )
      WHERE "id" = ${id} AND "state" = ${waiting} AND "heldSince" IS NULL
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
            AND s."changeId" = ${changeId}
            AND a."id" = ${sendingAccountId} AND a."connectedAt" IS NOT NULL
            AND a."status" = 'running'
            AND NOT ${hasOpenReply(inSequence)} AND NOT ${isTakenOver(inSequence)}
        )
        AND NOT EXISTS (
          SELECT 1 FROM "lead_message" m
          WHERE m."leadId" = "lead_step"."leadId" AND m."leadStepId" IS NULL
            AND m."direction" = ${LeadMessageDirection.outgoing}
            AND m."state" IN (${LeadMessageState.sending}, ${LeadMessageState.unconfirmed})
            AND m."occurredAt" > ${handsFreeSince}
        )
        ${text === null ? Prisma.empty : isAsWrittenFor(text)}
    `);

    return claimed > 0;
  }

  /** Whether a member reached a lead with any step so far. */
  public async hasReached(
    { leadId, senderId }: { leadId: string; senderId: string },
    tx: LeadStepRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const rows = await tx.$queryRaw(Prisma.sql`
      SELECT t."id" FROM "lead_step" t
      WHERE t."leadId" = ${leadId} AND t."senderId" = ${senderId}
        AND ${hasReachedSomebody(reachingStep)}
      LIMIT 1
    `);

    return parseRawRows("hasReached", IdRowSchema, rows).length > 0;
  }

  /** Fills in who is behind the profile that the steps of a lead reached, once that is known. */
  public async savePerson(
    leadId: string,
    tx: LeadStepRepositoryParams = this.prisma,
  ): Promise<void> {
    const person = Prisma.sql`
      ${foundPersonSql}
        AND n."address" = "lead_step"."personAddress" AND a."userId" = "lead_step"."senderId"
    `;

    await tx.$executeRaw(Prisma.sql`
      UPDATE "lead_step" SET "personId" = (SELECT n."personId" ${person})
      WHERE "leadId" = ${leadId} AND "personId" IS NULL AND EXISTS (SELECT 1 ${person})
    `);
  }

  /**
   * The leads that a LinkedIn account still has to read, whoever was reached first first. Nobody
   * whose profile changed since, who has left LinkedIn, or whom it couldn't read just before.
   */
  public async listUnmet(
    { campaignId, limit, readBefore, sendingAccountId }: UnmetPage,
    tx: LeadStepRepositoryParams = this.prisma,
  ): Promise<UnmetLead[]> {
    const rows = await tx.$queryRaw(Prisma.sql`
      SELECT t."leadId", t."id" AS "leadStepId", t."personAddress" AS "address"
      FROM "campaign_sequence" s
      JOIN "sending_account" a ON a."id" = ${sendingAccountId} AND a."userId" = s."senderId"
      JOIN "sequence_lead" q ON q."campaignId" = s."campaignId"
      JOIN "lead" l ON l."id" = q."leadId"
      JOIN "lead_step" t ON t."leadId" = q."leadId" AND t."senderId" = a."userId"
      WHERE s."campaignId" = ${campaignId} AND ${goesOnSql}
        AND ${hasReachedSomebody(reachingStep)}
        AND t."personAddress" IS NOT NULL AND t."personId" IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM "lead_connection" n
          WHERE n."leadId" = t."leadId" AND n."sendingAccountId" = a."id"
            AND (
              n."address" <> t."personAddress"
              OR n."relation" IS ${LeadRelation.unreachable}
              OR (n."personId" IS NULL AND n."readAt" > ${readBefore})
            )
        )
      ORDER BY t."claimedAt", t."id"
      LIMIT ${limit}
    `);

    return parseRawRows("listUnmet", UnmetRowSchema, rows);
  }

  public async change(
    { answer, claimedAt, id, state }: Pick<LeadStep, "answer" | "claimedAt" | "id" | "state">,
    data: LeadStepChanges,
    tx: LeadStepRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const { count } = await tx.leadStep.updateMany({
      where: { answer, claimedAt, id, state },
      data: toColumns(data),
    });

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

  /** The posts a lead got a comment on, or may have got one. */
  public async listCommentedPosts(
    leadId: string,
    tx: LeadStepRepositoryParams = this.prisma,
  ): Promise<string[]> {
    const rows = await tx.$queryRaw(Prisma.sql`
      SELECT "postId" AS "id" FROM "lead_step"
      WHERE "leadId" = ${leadId} AND "type" = ${SequenceStepType.comment}
        AND "postId" IS NOT NULL AND "state" IN (${doing}, ${done})
    `);

    return parseRawRows("listCommentedPosts", IdRowSchema, rows).map(({ id }) => id);
  }

  /**
   * Writes the answer to the text the lead replied to: the one they answered, else the last one
   * they got on that channel, else on the other. Returns its campaign, or `null` without a text.
   */
  public async saveReply(
    { answeredAt, channel, leadId, leadStepId, sentBefore }: AnsweredText,
    tx: LeadStepRepositoryParams = this.prisma,
  ): Promise<string | null> {
    const rows = await tx.$queryRaw(Prisma.sql`
      SELECT t."id", t."campaignId" FROM "lead_step" t
      JOIN "lead_message" m ON m."leadStepId" = t."id"
      WHERE t."leadId" = ${leadId} AND t."type" IN (${Prisma.join(TYPES_WITH_REPLY)})
        AND (
          t."id" = ${leadStepId}
          OR (
            m."state" NOT IN (${LeadMessageState.not_found}, ${LeadMessageState.bounced})
            AND m."occurredAt" < ${sentBefore}
          )
        )
      ORDER BY (t."id" IS ${leadStepId}) DESC, (m."channel" = ${channel}) DESC,
        m."occurredAt" DESC, m."id" DESC
      LIMIT 1
    `);
    const [answered] = parseRawRows("saveReply", AnsweredRowSchema, rows);

    if (answered === undefined) {
      return null;
    }

    await tx.$executeRaw(Prisma.sql`
      UPDATE "lead_step" SET
        "answer" = ${replied},
        "answeredAt" = ${answeredAt},
        "state" = ${done},
        "skippedFor" = NULL,
        "doneAt" = coalesce("doneAt", "claimedAt"),
        "leftAt" = NULL
      WHERE "id" = ${answered.id} AND "answer" IS NOT ${replied}
    `);

    return answered.campaignId;
  }

  /** Writes that a text came back. Returns its campaign, or `null` when that was known. */
  public async saveBounce(
    id: string,
    answeredAt: Date,
    tx: LeadStepRepositoryParams = this.prisma,
  ): Promise<string | null> {
    const rows = await tx.$queryRaw(Prisma.sql`
      UPDATE "lead_step" SET
        "answer" = ${LeadStepAnswer.bounced},
        "answeredAt" = ${answeredAt},
        "state" = ${done},
        "doneAt" = coalesce("doneAt", "claimedAt")
      WHERE "id" = ${id} AND "state" IN (${doing}, ${done})
        AND ("answer" IS NULL OR "answer" = ${LeadStepAnswer.expired})
      RETURNING "id", "campaignId"
    `);

    return parseRawRows("saveBounce", AnsweredRowSchema, rows)[0]?.campaignId ?? null;
  }

  /** The replies whose leads haven't moved yet, the latest last. */
  public async listReplied(
    { campaignId, limit }: Omit<CampaignPage, "before">,
    tx: LeadStepRepositoryParams = this.prisma,
  ): Promise<RepliedStep[]> {
    const rows = await tx.$queryRaw(Prisma.sql`
      SELECT t."id", t."leadId", t."stepId" FROM "sequence_lead" q
      JOIN "lead_step" t ON t."leadId" = q."leadId" AND t."campaignId" = q."campaignId"
      WHERE q."campaignId" = ${campaignId} AND q."outcome" IS NOT ${SequenceOutcome.stopped}
        AND t."answer" = ${replied} AND t."leftAt" IS NULL
        AND NOT ${isTakenOver(inSequence)}
      ORDER BY t."answeredAt", t."id"
      LIMIT ${limit}
    `);

    return parseRawRows("listReplied", RepliedRowSchema, rows);
  }

  /** Ends every other step of the leads who have moved to where their reply took them. */
  public async closeReplied(
    repliedStepIds: readonly string[],
    places: readonly RepliedPlace[],
    leftAt: Date,
    tx: LeadStepRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.$executeRaw(Prisma.sql`
      UPDATE "lead_step" SET "leftAt" = ${leftAt}
      FROM json_each(${JSON.stringify(places)}) r
      JOIN "sequence_lead" q ON q."leadId" = r."value"->>'leadId'
        AND q."stepId" IS r."value"->>'stepId' AND q."endLine" IS r."value"->>'endLine'
      WHERE "lead_step"."leadId" = q."leadId" AND "lead_step"."leftAt" IS NULL
        AND "lead_step"."stepId" IS NOT q."stepId"
        AND (
          "lead_step"."answer" IS NOT ${replied}
          OR "lead_step"."id" IN (SELECT "value" FROM json_each(${JSON.stringify(repliedStepIds)}))
        )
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
      FROM "sending_account" a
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
        AND a."userId" = "lead_step"."senderId"
        AND m."leadId" = "lead_step"."leadId"
      RETURNING "lead_step"."campaignId" AS "id"
    `);

    return [...new Set(parseRawRows("saveAccepted", IdRowSchema, rows).map(({ id }) => id))];
  }
}
