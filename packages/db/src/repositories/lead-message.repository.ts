import {
  LeadMessageDirection,
  LeadMessageFailure,
  LeadMessageFailureSchema,
  LeadMessageKind,
  LeadMessageKindSchema,
  LeadMessageState,
  LeadStepState,
  MessageChannel,
  SequenceStepType,
} from "@huglead/storage-values";
import { type LeadMessage as LeadMessageRow, Prisma, type SendingAccount } from "@prisma/client";
import * as z from "zod";
import { D1DateSchema, decodeJsonColumn } from "../d1-columns.js";
import { NEVER_SENT } from "./never-sent.js";
import { FlagSchema, IdRowSchema, parseRawRows } from "./row-page.js";
import { hasOpenReply, TEXT_TYPES } from "./running-sequence.js";

const WITH_ACCOUNT = {
  sendingAccount: {
    select: {
      id: true,
      removedAt: true,
      unipileAccountId: true,
      userId: true,
    },
  },
} as const;

const LostPressSchema = z.object({
  personId: z.string().nullable(),
  sendTo: z.string(),
  since: D1DateSchema,
  subject: z.string().nullable(),
  text: z.string(),
  until: D1DateSchema,
});

const LostPressesSchema = z.array(LostPressSchema);

export type LostPress = z.infer<typeof LostPressSchema>;

const BounceSchema = z.object({
  failure: LeadMessageFailureSchema.extract(["came_back", "wrong_address"]),
  sendTo: z.string(),
});

const BouncesSchema = z.array(BounceSchema);

type Bounce = z.infer<typeof BounceSchema>;

interface StoredMessage extends LeadMessageRow {
  sendingAccount: Pick<SendingAccount, "id" | "removedAt" | "unipileAccountId" | "userId"> | null;
}

export type LeadMessage = Omit<StoredMessage, "bounces" | "lostPresses"> & {
  bounces: Bounce[];
  lostPresses: LostPress[];
};

function toLeadMessage({ bounces, lostPresses, ...message }: StoredMessage): LeadMessage {
  return {
    ...message,
    bounces: decodeJsonColumn("lead_message.bounces", BouncesSchema, bounces),
    lostPresses: decodeJsonColumn("lead_message.lostPresses", LostPressesSchema, lostPresses),
  };
}

export type PressedMessage = Pick<LeadMessage, "id" | "pressId">;

export type OutgoingMessage = PressedMessage &
  Pick<
    LeadMessage,
    "channel" | "kind" | "leadId" | "organizationId" | "sendTo" | "subject" | "text"
  > &
  Partial<Pick<LeadMessage, "html">>;

export type ProviderIds = Pick<LeadMessage, "messageId" | "threadId" | "unipileMessageId">;

export type SentFacts = ProviderIds & Pick<LeadMessage, "sentFrom">;

interface ClaimedMessage extends OutgoingMessage {
  occurredAt: Date;
  providerUserId: string | null;
  sendingAccountId: string;
  userId: string;
}

interface ByHand {
  sequenceFreeSince: Date;
}

export interface NewAnswer extends ByHand, ClaimedMessage {
  after: string | null;
  sentBefore: number;
  threadId: string | null;
  unsureSince: Date | null;
}

export type PressesBefore = Pick<LeadMessage, "lostPresses" | "personId" | "unsureSince">;

export interface NewStepMessage extends ClaimedMessage, Pick<LeadMessage, "threadId"> {
  claimedAt: Date;
  leadStepId: string;
}

export interface NewPress
  extends ByHand, ClaimedMessage, PressesBefore, Pick<LeadMessage, "leadStepId"> {
  after: Pick<LeadMessage, "pressId" | "state"> | null;
  isElsewhere: boolean;
}

export type ReceivedMessage = ProviderIds &
  Pick<
    LeadMessage,
    | "attachmentCount"
    | "channel"
    | "id"
    | "isAutomatic"
    | "leadId"
    | "occurredAt"
    | "organizationId"
    | "sendTo"
    | "subject"
    | "text"
  > & { sendingAccountId: string; sentFrom: string };

const AnswerableRowSchema = z.object({
  accountId: z.string(),
  accountName: z.string().nullable(),
  accountUserId: z.string().nullable(),
  id: z.string(),
  isHandedOver: FlagSchema,
  kind: LeadMessageKindSchema,
  leadId: z.string(),
  messageId: z.string().nullable(),
  occurredAt: D1DateSchema,
  organizationId: z.string(),
  sendTo: z.string(),
  sentFrom: z.string().nullable(),
  subject: z.string().nullable(),
  takenOverBy: z.string().nullable(),
  threadId: z.string().nullable(),
});

export type AnswerableMessage = z.infer<typeof AnswerableRowSchema>;

export interface AnswerSearch extends Pick<LeadMessage, "sendTo" | "threadId"> {
  messageIds: readonly string[];
  unipileAccountId: string;
}

type LookedUpMessage = PressedMessage & Pick<LeadMessage, "state">;

export type AccountIdentity = Pick<SendingAccount, "id" | "providerUserId">;

export interface FoundPress {
  account: AccountIdentity;
  facts: SentFacts;
  messageIds: readonly string[];
  press: LostPress;
  stillLost: readonly LostPress[];
}

interface HeldIds {
  account: AccountIdentity;
  messageIds: readonly string[];
  unipileMessageId: string | null;
}

interface ChatWriter {
  chatId: string;
  personId: string;
  unipileAccountId: string;
  writtenBefore: Date;
}

interface ListBounceableInput {
  account: AccountIdentity;
  messageIds: readonly string[];
  organizationId: string;
  withoutIdSince: Date;
}

export interface LeadMessageDelegate {
  count(args: { where: Prisma.LeadMessageWhereInput }): Promise<number>;
  findFirst(args: {
    where: Prisma.LeadMessageWhereInput;
    include: typeof WITH_ACCOUNT;
    orderBy?: Prisma.LeadMessageOrderByWithRelationInput[];
  }): Promise<StoredMessage | null>;
  findMany<T extends Prisma.LeadMessageFindManyArgs>(
    args: Prisma.SelectSubset<T, Prisma.LeadMessageFindManyArgs>,
  ): Promise<Prisma.LeadMessageGetPayload<T>[]>;
  updateMany(args: {
    where: Prisma.LeadMessageWhereInput;
    data: Prisma.LeadMessageUncheckedUpdateManyInput;
  }): Promise<{ count: number }>;
}

export interface LeadMessageRepositoryParams {
  leadMessage: LeadMessageDelegate;
  $executeRaw(query: Prisma.Sql): Promise<number>;
  $queryRaw<T = unknown>(query: Prisma.Sql): Promise<T>;
}

const OPEN_STATES = [
  LeadMessageState.sending,
  LeadMessageState.unconfirmed,
  LeadMessageState.not_found,
  LeadMessageState.unchecked,
];

const MAY_BOUNCE = [LeadMessageState.sent, ...OPEN_STATES];

const BOUNCES = [LeadMessageFailure.came_back, LeadMessageFailure.wrong_address];

const HAS_BOUNCED = Prisma.sql`COALESCE("failure" IN (${Prisma.join(BOUNCES)}), FALSE)`;

const BOUNCES_SO_FAR = Prisma.sql`
  CASE
    WHEN ${HAS_BOUNCED}
    THEN json_insert("bounces", '$[#]', json_object('failure', "failure", 'sendTo', "sendTo"))
    ELSE "bounces"
  END
`;

const {
  bounced,
  failed,
  not_found: notFound,
  received,
  sending,
  sent,
  unchecked,
  unconfirmed,
} = LeadMessageState;

const isHandedOver = Prisma.sql`q."senderId" IS NOT a."userId"`;

const isOwnStepFromBefore = Prisma.sql`(
  m."channel" = ${MessageChannel.email} AND m."sendingAccountId" IS NOT a."id"
  AND t."senderId" = a."userId"
  AND ((m."providerUserId" = a."providerUserId") IS NOT TRUE OR ${isHandedOver})
)`;

const lastSender = Prisma.sql`(
  SELECT o."id" FROM "sent" n
  JOIN "sending_account" o ON o."organizationId" = n."organizationId" AND (
    o."id" = n."sendingAccountId"
    OR (o."userId" = n."senderId" AND o."providerUserId" = n."accountUserId")
  )
  WHERE n."leadId" = s."leadId"
    AND o."connectedAt" IS NOT NULL
    AND (o."id" = s."accountId" OR o."status" = 'running')
  ORDER BY n."occurredAt" DESC, n."id" DESC
  LIMIT 1
)`;

const firstOfMailbox = Prisma.sql`(
  SELECT min(o."id") FROM "sending_account" o
  WHERE o."organizationId" = s."organizationId"
    AND o."connectedAt" IS NOT NULL
    AND (
      o."id" = s."accountId" OR (o."providerUserId" = s."accountUserId" AND o."status" = 'running')
    )
)`;

function isFromMailboxOf({
  id: sendingAccountId,
  providerUserId,
}: AccountIdentity): Prisma.LeadMessageWhereInput {
  return { OR: [{ sendingAccountId }, ...(providerUserId === null ? [] : [{ providerUserId }])] };
}

function mayUseAccount({ organizationId, sendingAccountId, userId }: ClaimedMessage) {
  return Prisma.sql`
    EXISTS (
      SELECT 1 FROM "sending_account" a
      WHERE a."id" = ${sendingAccountId}
        AND a."organizationId" = ${organizationId}
        AND a."userId" = ${userId}
        AND a."connectedAt" IS NOT NULL
        AND a."removedAt" IS NULL
        AND a."status" = 'running'
    )
  `;
}

function isLeftBySequence(
  leadId: string,
  sequenceFreeSince: Date,
  leadStepId: string | null = null,
): Prisma.Sql {
  const types = [...TEXT_TYPES, SequenceStepType.connect];

  return Prisma.sql`
    NOT EXISTS (
      SELECT 1 FROM "lead_step" t
      WHERE t."leadId" = ${leadId} AND t."id" IS NOT ${leadStepId}
        AND t."state" = ${LeadStepState.doing} AND t."type" IN (${Prisma.join(types)})
        AND t."claimedAt" > ${sequenceFreeSince}
    )
  `;
}

function isStillOnStep(leadStepId: string | null): Prisma.Sql {
  return leadStepId === null
    ? Prisma.empty
    : Prisma.sql`
        AND EXISTS (
          SELECT 1 FROM "lead_step" t
          JOIN "sequence_lead" q ON q."leadId" = t."leadId" AND q."stepId" = t."stepId"
          WHERE t."id" = ${leadStepId}
        )
      `;
}

function mayBeSent(press: NewPress) {
  const { channel, leadId, leadStepId, organizationId, sequenceFreeSince } = press;

  return Prisma.sql`
    ${mayUseAccount(press)}
    AND EXISTS (
      SELECT 1 FROM "lead" l
      WHERE l."id" = ${leadId}
        AND l."organizationId" = ${organizationId}
        AND l."status" IN ('ready', 'contacted', 'replied', 'meeting')
        AND NOT (l."sentText" IS NOT NULL AND l."sentChannel" = ${channel})
    )
    AND ${isLeftBySequence(leadId, sequenceFreeSince, leadStepId)}
    ${isStillOnStep(leadStepId)}
  `;
}

function mayOverwrite(press: NewPress, before: NonNullable<NewPress["after"]>) {
  const { id, isElsewhere, leadId, sendTo } = press;
  const mayLeaveComment = isElsewhere
    ? Prisma.sql`OR ("kind" = 'first' AND "channel" = 'reply' AND "state" = ${unchecked})`
    : Prisma.empty;

  return Prisma.sql`
    "id" = ${id}
    AND "leadId" = ${leadId}
    AND "pressId" = ${before.pressId}
    AND "state" = ${before.state}
    AND (
      "state" IN (${failed}, ${notFound})
      OR ("state" = ${bounced} AND lower("sendTo") <> lower(${sendTo}))
      OR (
        "kind" = 'request' AND "state" IN (${sent}, ${unchecked})
        AND lower("sendTo") <> lower(${sendTo})
      )
      ${mayLeaveComment}
    )
    AND ${mayBeSent(press)}
  `;
}

export class LeadMessageRepository {
  public constructor(private readonly prisma: LeadMessageRepositoryParams) {}

  public async findById(
    id: string,
    tx: LeadMessageRepositoryParams = this.prisma,
  ): Promise<LeadMessage | null> {
    return this.findOne({ id }, tx);
  }

  public async findFirstTo(
    { channel, leadId }: Pick<LeadMessage, "channel" | "leadId">,
    tx: LeadMessageRepositoryParams = this.prisma,
  ): Promise<LeadMessage | null> {
    return this.findOne({ channel, kind: LeadMessageKind.first, leadId }, tx);
  }

  public async findRequest(
    { leadId, sendingAccountId }: { leadId: string; sendingAccountId: string },
    tx: LeadMessageRepositoryParams = this.prisma,
  ): Promise<LeadMessage | null> {
    return this.findOne({ kind: LeadMessageKind.request, leadId, sendingAccountId }, tx);
  }

  public async findWrittenTo(
    { chatId, personId, unipileAccountId, writtenBefore }: ChatWriter,
    tx: LeadMessageRepositoryParams = this.prisma,
  ): Promise<LeadMessage | null> {
    const ours: Prisma.LeadMessageWhereInput = {
      channel: MessageChannel.direct,
      direction: LeadMessageDirection.outgoing,
      occurredAt: { lt: writtenBefore },
      sendingAccount: { connectedAt: { not: null }, removedAt: null, unipileAccountId },
      state: { notIn: [failed, notFound] },
    };

    return (
      (await this.findOne({ ...ours, threadId: chatId }, tx)) ??
      this.findOne({ ...ours, personId }, tx)
    );
  }

  public async findHandedOver(
    { personId, unipileAccountId, writtenBefore }: Omit<ChatWriter, "chatId">,
    tx: LeadMessageRepositoryParams = this.prisma,
  ): Promise<LeadMessage | null> {
    const rows = await tx.$queryRaw(Prisma.sql`
      SELECT m."id" FROM "sending_account" a
      JOIN "lead_step" t ON t."personId" = ${personId} AND t."senderId" = a."userId"
      JOIN "campaign_sequence" s ON s."campaignId" = t."campaignId"
        AND s."senderId" IS NOT a."userId"
      JOIN "lead_message" m ON m."leadStepId" = t."id" AND m."organizationId" = a."organizationId"
      WHERE a."unipileAccountId" = ${unipileAccountId}
        AND a."connectedAt" IS NOT NULL AND a."removedAt" IS NULL
        AND m."channel" = ${MessageChannel.direct} AND m."state" NOT IN (${failed}, ${notFound})
        AND m."occurredAt" < ${writtenBefore}
      ORDER BY m."occurredAt" DESC, m."id" DESC
      LIMIT 1
    `);
    const [last] = parseRawRows("findHandedOver", IdRowSchema, rows);

    return last === undefined ? null : this.findById(last.id, tx);
  }

  public async findOfStep(
    { leadId, stepId }: { leadId: string; stepId: string },
    tx: LeadMessageRepositoryParams = this.prisma,
  ): Promise<LeadMessage | null> {
    return this.findOne({ leadStep: { is: { leadId, stepId } } }, tx);
  }

  public async hasOtherContact(
    { id, leadId }: Pick<LeadMessage, "id" | "leadId">,
    tx: LeadMessageRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const others = await tx.leadMessage.count({
      where: {
        direction: LeadMessageDirection.outgoing,
        id: { not: id },
        kind: { not: LeadMessageKind.request },
        leadId,
        state: { notIn: [...NEVER_SENT, bounced] },
      },
    });

    return others > 0;
  }

  public async forgetNote(
    { id, pressId }: PressedMessage,
    tx: LeadMessageRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.leadMessage.updateMany({
      where: { id, kind: LeadMessageKind.request, pressId },
      data: { text: "" },
    });
  }

  public async listByLead(
    { leadId, organizationId }: Pick<LeadMessage, "leadId" | "organizationId">,
    tx: LeadMessageRepositoryParams = this.prisma,
  ): Promise<LeadMessage[]> {
    const messages = await tx.leadMessage.findMany({
      where: { leadId, organizationId },
      include: WITH_ACCOUNT,
      orderBy: [{ occurredAt: "asc" }, { id: "asc" }],
    });

    return messages.map(toLeadMessage);
  }

  public async claimFirst(
    press: NewPress,
    tx: LeadMessageRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const { after, channel, id, kind, leadId, occurredAt, organizationId, pressId, sendTo } = press;
    const { lostPresses, personId, providerUserId, sendingAccountId, subject, text } = press;

    if (after !== null && !NEVER_SENT.includes(after.state)) {
      await tx.$executeRaw(Prisma.sql`
        UPDATE "lead" SET "approachedAt" = ${occurredAt}, "updatedAt" = ${occurredAt}
        WHERE "id" = ${leadId}
          AND "approachedAt" IS NULL
          AND EXISTS (SELECT 1 FROM "lead_message" WHERE ${mayOverwrite(press, after)})
      `);
    }

    const claimed = await tx.$executeRaw(
      after === null
        ? Prisma.sql`
            INSERT INTO "lead_message" (
              "id", "organizationId", "leadId", "sendingAccountId", "providerUserId", "direction",
              "kind", "channel", "state", "text", "subject", "sendTo", "pressId", "occurredAt",
              "leadStepId", "updatedAt"
            )
            SELECT
              ${id}, ${organizationId}, ${leadId}, ${sendingAccountId}, ${providerUserId},
              'outgoing', ${kind}, ${channel}, ${sending}, ${text}, ${subject}, ${sendTo},
              ${pressId}, ${occurredAt}, ${press.leadStepId}, ${occurredAt}
            WHERE ${mayBeSent(press)}
            ON CONFLICT DO NOTHING
          `
        : Prisma.sql`
            UPDATE "lead_message"
            SET "sendingAccountId" = ${sendingAccountId}, "providerUserId" = ${providerUserId},
              "state" = ${sending}, "bounces" = ${BOUNCES_SO_FAR}, "failure" = NULL,
              "text" = ${text}, "subject" = ${subject}, "sendTo" = ${sendTo},
              "personId" = ${personId}, "unsureSince" = ${press.unsureSince},
              "lostPresses" = ${JSON.stringify(lostPresses)}, "pressId" = ${pressId},
              "occurredAt" = ${occurredAt}, "recordedAt" = NULL, "unipileMessageId" = NULL,
              "messageId" = NULL, "threadId" = NULL, "sentFrom" = NULL,
              "leadStepId" = ${press.leadStepId}, "updatedAt" = ${occurredAt}
            WHERE ${mayOverwrite(press, after)}
          `,
    );

    return claimed > 0;
  }

  public async claimAnswer(
    answer: NewAnswer,
    tx: LeadMessageRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const { after, channel, id, leadId, occurredAt, organizationId, pressId, sendTo } = answer;
    const { providerUserId, sendingAccountId, sentBefore, subject, text, threadId } = answer;
    const claimed = await tx.$executeRaw(Prisma.sql`
      INSERT INTO "lead_message" (
        "id", "organizationId", "leadId", "sendingAccountId", "providerUserId", "direction",
        "kind", "channel", "state", "text", "subject", "sendTo", "pressId", "threadId",
        "unsureSince", "occurredAt", "updatedAt"
      )
      SELECT
        ${id}, ${organizationId}, ${leadId}, ${sendingAccountId}, ${providerUserId}, 'outgoing',
        'answer', ${channel}, ${sending}, ${text}, ${subject}, ${sendTo}, ${pressId}, ${threadId},
        ${answer.unsureSince}, ${occurredAt}, ${occurredAt}
      WHERE ${mayUseAccount(answer)}
        AND EXISTS (
          SELECT 1 FROM "lead" l
          WHERE l."id" = ${leadId} AND l."organizationId" = ${organizationId}
        )
        AND ${isLeftBySequence(leadId, answer.sequenceFreeSince)}
        AND NOT EXISTS (
          SELECT 1 FROM "lead_message" o
          WHERE o."leadId" = ${leadId}
            AND o."channel" = ${channel}
            AND o."kind" = 'answer'
            AND o."state" IN (${sending}, ${unconfirmed}, ${unchecked})
        )
        AND ${after} IS (
          SELECT o."id" FROM "lead_message" o
          WHERE o."leadId" = ${leadId}
            AND o."channel" = ${channel}
            AND o."kind" = 'answer'
            AND o."direction" = 'outgoing'
          ORDER BY o."occurredAt" DESC, o."id" DESC
          LIMIT 1
        )
        AND ${sentBefore} >= (
          SELECT COUNT(*) FROM "lead_message" o
          WHERE o."leadId" = ${leadId}
            AND o."channel" = ${channel}
            AND o."kind" = 'answer'
            AND o."text" = ${text}
            AND o."state" IN (${sent}, ${bounced})
        )
      ON CONFLICT DO NOTHING
    `);

    return claimed > 0;
  }

  public async isHeldBySequence(
    leadId: string,
    { sequenceFreeSince }: ByHand,
    tx: LeadMessageRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const rows = await tx.$queryRaw(Prisma.sql`
      SELECT "id" FROM "lead"
      WHERE "id" = ${leadId} AND NOT (${isLeftBySequence(leadId, sequenceFreeSince)})
    `);

    return parseRawRows("isHeldBySequence", IdRowSchema, rows).length > 0;
  }

  public async claimStep(
    message: NewStepMessage,
    tx: LeadMessageRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const { channel, claimedAt, html = null, id, leadId, leadStepId, occurredAt } = message;
    const { organizationId, pressId, providerUserId, sendingAccountId, sendTo } = message;
    const { subject, text, threadId } = message;
    const claimed = await tx.$executeRaw(Prisma.sql`
      INSERT INTO "lead_message" (
        "id", "organizationId", "leadId", "sendingAccountId", "providerUserId", "direction",
        "kind", "channel", "state", "text", "html", "subject", "sendTo", "pressId", "threadId",
        "occurredAt", "leadStepId", "updatedAt"
      )
      SELECT
        ${id}, ${organizationId}, ${leadId}, ${sendingAccountId}, ${providerUserId}, 'outgoing',
        ${LeadMessageKind.step}, ${channel}, ${sending}, ${text}, ${html}, ${subject}, ${sendTo},
        ${pressId}, ${threadId}, ${occurredAt}, t."id", ${occurredAt}
      FROM "lead_step" t
      JOIN "sequence_lead" q ON q."leadId" = t."leadId" AND q."stepId" = t."stepId"
      WHERE t."id" = ${leadStepId} AND t."leadId" = ${leadId}
        AND t."state" = ${LeadStepState.doing} AND t."claimedAt" = ${claimedAt}
        AND NOT ${hasOpenReply(Prisma.sql`q`)}
        AND ${mayUseAccount(message)}
      ON CONFLICT DO NOTHING
    `);

    return claimed > 0;
  }

  public async saveReceived(
    message: ReceivedMessage,
    tx: LeadMessageRepositoryParams = this.prisma,
  ): Promise<void> {
    const { attachmentCount, channel, id, isAutomatic, leadId, messageId, occurredAt } = message;
    const { organizationId, sendTo, sendingAccountId, sentFrom, subject, text } = message;
    const { threadId, unipileMessageId } = message;

    await tx.$executeRaw(Prisma.sql`
      INSERT INTO "lead_message" (
        "id", "organizationId", "leadId", "sendingAccountId", "direction", "kind", "channel",
        "state", "text", "subject", "sendTo", "sentFrom", "pressId", "occurredAt", "messageId",
        "threadId", "unipileMessageId", "isAutomatic", "attachmentCount", "updatedAt"
      )
      SELECT
        ${id}, ${organizationId}, ${leadId}, ${sendingAccountId}, 'incoming', 'answer',
        ${channel}, ${received}, ${text}, ${subject}, ${sendTo}, ${sentFrom}, ${id}, ${occurredAt},
        ${messageId}, ${threadId}, ${unipileMessageId}, ${isAutomatic}, ${attachmentCount},
        ${new Date()}
      WHERE EXISTS (
          SELECT 1 FROM "sending_account" a
          WHERE a."id" = ${sendingAccountId}
            AND a."organizationId" = ${organizationId}
            AND a."connectedAt" IS NOT NULL
            AND a."removedAt" IS NULL
        )
        AND EXISTS (
          SELECT 1 FROM "lead" l
          WHERE l."id" = ${leadId} AND l."organizationId" = ${organizationId}
        )
      ON CONFLICT DO NOTHING
    `);
  }

  public async markSent(
    { id, pressId }: PressedMessage,
    { messageId, sentFrom, threadId, unipileMessageId }: SentFacts,
    tx: LeadMessageRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const { count } = await tx.leadMessage.updateMany({
      where: {
        id,
        pressId,
        state: { in: OPEN_STATES },
        OR: [{ failure: null }, { failure: { notIn: BOUNCES } }],
      },
      data: {
        failure: null,
        messageId,
        sentFrom,
        state: sent,
        threadId,
        unipileMessageId,
        unsureSince: null,
      },
    });

    return count > 0;
  }

  public async markFound(
    { id, pressId, state }: LookedUpMessage,
    { account, facts, messageIds, press, stillLost }: FoundPress,
    tx: LeadMessageRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const { messageId, sentFrom, threadId, unipileMessageId } = facts;
    const { personId, sendTo, subject, text } = press;
    const states = state === bounced ? [bounced] : OPEN_STATES;
    const found = await tx.$executeRaw(Prisma.sql`
      UPDATE "lead_message"
      SET "state" = ${sent}, "bounces" = ${BOUNCES_SO_FAR}, "failure" = NULL,
        "text" = ${text}, "subject" = ${subject},
        "sendTo" = ${sendTo}, "personId" = ${personId}, "unsureSince" = NULL,
        "lostPresses" = ${JSON.stringify(stillLost)}, "messageId" = ${messageId},
        "sentFrom" = ${sentFrom}, "threadId" = ${threadId},
        "unipileMessageId" = ${unipileMessageId}, "updatedAt" = ${new Date()}
      WHERE "id" = ${id} AND "pressId" = ${pressId}
        AND "state" IN (${Prisma.join(states)})
        AND NOT EXISTS (
          SELECT 1 FROM "lead_message" o
          WHERE o."organizationId" = "lead_message"."organizationId"
            AND o."id" <> ${id}
            AND (
              o."sendingAccountId" = ${account.id}
              OR o."providerUserId" = ${account.providerUserId}
            )
            AND (
              o."messageId" IN (${Prisma.join([null, ...messageIds])})
              OR o."unipileMessageId" = ${unipileMessageId}
            )
        )
    `);

    return found > 0;
  }

  public async bringBack(
    { id, pressId, state }: LookedUpMessage,
    { personId, sendTo, since, subject, text }: LostPress,
    stillLost: readonly LostPress[],
    tx: LeadMessageRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const broughtBack = await tx.$executeRaw(Prisma.sql`
      UPDATE "lead_message"
      SET "state" = ${unchecked}, "failure" = NULL, "text" = ${text}, "subject" = ${subject},
        "sendTo" = ${sendTo}, "personId" = ${personId}, "unsureSince" = ${since},
        "bounces" = ${BOUNCES_SO_FAR},
        "lostPresses" = ${JSON.stringify(stillLost)}, "updatedAt" = ${new Date()}
      WHERE "id" = ${id} AND "pressId" = ${pressId} AND "state" = ${state}
    `);

    return broughtBack > 0;
  }

  public async isHeldByAnother(
    { id, organizationId }: Pick<LeadMessage, "id" | "organizationId">,
    { account, messageIds, unipileMessageId }: HeldIds,
    tx: LeadMessageRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const holders = await tx.leadMessage.count({
      where: {
        id: { not: id },
        organizationId,
        AND: [
          isFromMailboxOf(account),
          {
            OR: [
              { messageId: { in: [...messageIds] } },
              ...(unipileMessageId === null ? [] : [{ unipileMessageId }]),
            ],
          },
        ],
      },
    });

    return holders > 0;
  }

  public async markFailed(
    { id, pressId }: PressedMessage,
    failure: LeadMessageFailure,
    tx: LeadMessageRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.$executeRaw(Prisma.sql`
      UPDATE "lead_message"
      SET "failure" = ${failure},
        "leadStepId" = NULL,
        "state" = CASE
          WHEN "unsureSince" IS NULL AND "lostPresses" = '[]' THEN ${failed} ELSE ${notFound}
        END,
        "updatedAt" = ${new Date()}
      WHERE "id" = ${id} AND "pressId" = ${pressId} AND "state" = ${sending}
    `);
  }

  public async markUnsure(
    { id, pressId }: PressedMessage,
    state: Extract<LeadMessageState, "not_found" | "unchecked" | "unconfirmed">,
    tx: LeadMessageRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.$executeRaw(Prisma.sql`
      UPDATE "lead_message"
      SET "state" = CASE
          WHEN ${HAS_BOUNCED} AND ${state} = ${notFound} THEN ${bounced}
          ELSE ${state}
        END,
        "failure" = CASE WHEN ${HAS_BOUNCED} THEN "failure" END,
        "unsureSince" = CASE
          WHEN "lostPresses" <> '[]' AND "state" IN (${bounced}, ${notFound}, ${unchecked})
          THEN "unsureSince"
          ELSE COALESCE("unsureSince", "occurredAt")
        END,
        "updatedAt" = ${new Date()}
      WHERE "id" = ${id} AND "pressId" = ${pressId}
        AND (
          "state" IN (${Prisma.join(OPEN_STATES)})
          OR ("state" = ${bounced} AND ${state} = ${unchecked} AND "lostPresses" <> '[]')
        )
    `);
  }

  public async markBounced(
    { id, pressId }: PressedMessage,
    failure: Extract<LeadMessageFailure, "came_back" | "wrong_address">,
    tx: LeadMessageRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.leadMessage.updateMany({
      where: { id, pressId, state: { in: MAY_BOUNCE } },
      data: { failure, state: bounced, unsureSince: null },
    });
  }

  public async markRecorded(
    { id, pressId }: PressedMessage,
    recordedAt: Date,
    tx: LeadMessageRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const { count } = await tx.leadMessage.updateMany({
      where: { id, pressId, state: { in: [sent, received] } },
      data: { recordedAt },
    });

    return count > 0;
  }

  public async forgetRecorded(
    { id, pressId }: PressedMessage,
    tx: LeadMessageRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.leadMessage.updateMany({ where: { id, pressId }, data: { recordedAt: null } });
  }

  public async saveFacts(
    { id, pressId }: PressedMessage,
    { messageId, sentFrom, threadId }: Omit<SentFacts, "unipileMessageId">,
    tx: LeadMessageRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.leadMessage.updateMany({
      where: { id, pressId },
      data: { messageId, sentFrom, threadId },
    });
  }

  public async savePerson(
    { id, pressId }: PressedMessage,
    personId: string,
    tx: LeadMessageRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const { count } = await tx.leadMessage.updateMany({
      where: { id, pressId, state: sending },
      data: { personId },
    });

    return count > 0;
  }

  public async saveMovedId(
    id: string,
    unipileMessageId: string,
    tx: LeadMessageRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.leadMessage.updateMany({ where: { id }, data: { unipileMessageId } });
  }

  public async listAnswerable(
    { messageIds, sendTo, threadId, unipileAccountId }: AnswerSearch,
    tx: LeadMessageRepositoryParams = this.prisma,
  ): Promise<AnswerableMessage[]> {
    const rows = await tx.$queryRaw(Prisma.sql`
      WITH "sent" AS NOT MATERIALIZED (
        SELECT m."id", m."kind", m."leadId", m."messageId", m."occurredAt", m."organizationId",
          m."sendingAccountId", m."sendTo", m."sentFrom", m."subject", m."threadId",
          a."id" AS "accountId", a."name" AS "accountName", a."providerUserId" AS "accountUserId",
          t."senderId", iif(${isOwnStepFromBefore}, a."id", NULL) AS "takenOverBy",
          iif(${isOwnStepFromBefore}, ${isHandedOver}, FALSE) AS "isHandedOver"
        FROM "sending_account" a
        JOIN "lead_message" m ON m."organizationId" = a."organizationId"
        LEFT JOIN "lead_step" t ON t."id" = m."leadStepId"
        LEFT JOIN "campaign_sequence" q ON q."campaignId" = t."campaignId"
        WHERE a."unipileAccountId" = ${unipileAccountId}
          AND a."connectedAt" IS NOT NULL
          AND a."removedAt" IS NULL
          AND m."direction" = 'outgoing'
          AND m."state" <> ${failed}
          AND (
            m."sendingAccountId" = a."id" OR m."providerUserId" = a."providerUserId"
            OR ${isOwnStepFromBefore}
          )
      )
      SELECT s.* FROM (
        SELECT DISTINCT "leadId" FROM "sent"
        WHERE "threadId" = ${threadId}
          OR "messageId" IN (SELECT "value" FROM json_each(${JSON.stringify(messageIds)}))
          OR ("messageId" IS NULL AND "threadId" IS NULL AND lower("sendTo") = ${sendTo})
      ) l
      JOIN "sent" s ON s."leadId" = l."leadId"
      WHERE s."accountId" = COALESCE(${lastSender}, ${firstOfMailbox})
      ORDER BY s."occurredAt" DESC, s."id" DESC
    `);

    return parseRawRows("listAnswerable", AnswerableRowSchema, rows);
  }

  public async listBounceable(
    { account, messageIds, organizationId, withoutIdSince }: ListBounceableInput,
    tx: LeadMessageRepositoryParams = this.prisma,
  ): Promise<LeadMessage[]> {
    const messages = await tx.leadMessage.findMany({
      where: {
        organizationId,
        AND: [
          isFromMailboxOf(account),
          {
            OR: [
              { messageId: { in: [...messageIds] }, state: { in: [bounced, ...MAY_BOUNCE] } },
              {
                messageId: null,
                occurredAt: { gte: withoutIdSince },
                state: { in: MAY_BOUNCE },
              },
            ],
          },
        ],
      },
      include: WITH_ACCOUNT,
      orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
    });

    return messages.map(toLeadMessage);
  }

  private async findOne(
    where: Prisma.LeadMessageWhereInput,
    tx: LeadMessageRepositoryParams,
  ): Promise<LeadMessage | null> {
    const message = await tx.leadMessage.findFirst({
      where,
      include: WITH_ACCOUNT,
      orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
    });

    return message === null ? null : toLeadMessage(message);
  }
}
