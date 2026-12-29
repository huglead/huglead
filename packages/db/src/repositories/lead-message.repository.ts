import {
  LeadMessageDirection,
  type LeadMessageFailure,
  LeadMessageKind,
  LeadMessageState,
  MessageChannel,
} from "@huglead/storage-values";
import { type LeadMessage as LeadMessageRow, Prisma, type SendingAccount } from "@prisma/client";

const WITH_ACCOUNT = {
  sendingAccount: {
    select: {
      id: true,
      keepsSentMail: true,
      provider: true,
      removedAt: true,
      unipileAccountId: true,
      userId: true,
    },
  },
} as const;

export type LeadMessage = LeadMessageRow & {
  sendingAccount: Pick<
    SendingAccount,
    "id" | "keepsSentMail" | "provider" | "removedAt" | "unipileAccountId" | "userId"
  > | null;
};

export type PressedMessage = Pick<LeadMessage, "id" | "pressId">;

export type OutgoingMessage = PressedMessage &
  Pick<
    LeadMessage,
    "channel" | "kind" | "leadId" | "organizationId" | "sendTo" | "subject" | "text"
  >;

export type ProviderIds = Pick<LeadMessage, "messageId" | "threadId" | "unipileMessageId">;

export type SentFacts = ProviderIds & Pick<LeadMessage, "sentFrom">;

interface ClaimedMessage extends OutgoingMessage {
  occurredAt: Date;
  sendingAccountId: string;
  userId: string;
}

export interface NewAnswer extends ClaimedMessage {
  threadId: string | null;
  unsureSince: Date | null;
}

export interface NewPress extends ClaimedMessage {
  after: string | null;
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

const SENT_FROM_ACCOUNT = {
  channel: true,
  id: true,
  kind: true,
  leadId: true,
  messageId: true,
  occurredAt: true,
  sendTo: true,
  sendingAccount: { select: { name: true, providerUserId: true } },
  sentFrom: true,
  subject: true,
  threadId: true,
} as const;

export type AnswerableMessage = Pick<
  LeadMessage,
  | "channel"
  | "id"
  | "kind"
  | "leadId"
  | "messageId"
  | "occurredAt"
  | "sendTo"
  | "sentFrom"
  | "subject"
  | "threadId"
> & { sendingAccount: Pick<SendingAccount, "name" | "providerUserId"> | null };

interface HeldIds {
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
  messageIds: readonly string[];
  unipileAccountId: string;
  withoutIdSince: Date;
}

export interface LeadMessageDelegate {
  count(args: { where: Prisma.LeadMessageWhereInput }): Promise<number>;
  findFirst(args: {
    where: Prisma.LeadMessageWhereInput;
    include: typeof WITH_ACCOUNT;
    orderBy?: Prisma.LeadMessageOrderByWithRelationInput[];
  }): Promise<LeadMessage | null>;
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
}

const OPEN_STATES = [
  LeadMessageState.sending,
  LeadMessageState.unconfirmed,
  LeadMessageState.not_found,
  LeadMessageState.unchecked,
];

const MAY_BOUNCE = [LeadMessageState.sent, ...OPEN_STATES];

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

function mayBeSent(press: NewPress) {
  const { channel, leadId, organizationId } = press;

  return Prisma.sql`
    ${mayUseAccount(press)}
    AND EXISTS (
      SELECT 1 FROM "lead" l
      WHERE l."id" = ${leadId}
        AND l."organizationId" = ${organizationId}
        AND l."status" IN ('ready', 'contacted', 'replied', 'meeting')
        AND NOT (l."sentText" IS NOT NULL AND l."sentChannel" = ${channel})
    )
  `;
}

export class LeadMessageRepository {
  public constructor(private readonly prisma: LeadMessageRepositoryParams) {}

  public async findById(
    id: string,
    tx: LeadMessageRepositoryParams = this.prisma,
  ): Promise<LeadMessage | null> {
    return tx.leadMessage.findFirst({ where: { id }, include: WITH_ACCOUNT });
  }

  public async findFirstTo(
    { channel, leadId }: Pick<LeadMessage, "channel" | "leadId">,
    tx: LeadMessageRepositoryParams = this.prisma,
  ): Promise<LeadMessage | null> {
    return tx.leadMessage.findFirst({
      where: { channel, kind: LeadMessageKind.first, leadId },
      include: WITH_ACCOUNT,
    });
  }

  public async findRequest(
    { leadId, sendingAccountId }: { leadId: string; sendingAccountId: string },
    tx: LeadMessageRepositoryParams = this.prisma,
  ): Promise<LeadMessage | null> {
    return tx.leadMessage.findFirst({
      where: { kind: LeadMessageKind.request, leadId, sendingAccountId },
      include: WITH_ACCOUNT,
    });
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
    const newestFirst: Prisma.LeadMessageOrderByWithRelationInput[] = [
      { occurredAt: "desc" },
      { id: "desc" },
    ];
    const inChat = await tx.leadMessage.findFirst({
      where: { ...ours, threadId: chatId },
      include: WITH_ACCOUNT,
      orderBy: newestFirst,
    });

    return (
      inChat ??
      tx.leadMessage.findFirst({
        where: { ...ours, personId },
        include: WITH_ACCOUNT,
        orderBy: newestFirst,
      })
    );
  }

  public async listByLead(
    { leadId, organizationId }: Pick<LeadMessage, "leadId" | "organizationId">,
    tx: LeadMessageRepositoryParams = this.prisma,
  ): Promise<LeadMessage[]> {
    return tx.leadMessage.findMany({
      where: { leadId, organizationId },
      include: WITH_ACCOUNT,
      orderBy: [{ occurredAt: "asc" }, { id: "asc" }],
    });
  }

  public async claimFirst(
    press: NewPress,
    tx: LeadMessageRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const { after, channel, id, kind, leadId, occurredAt, organizationId, pressId, sendTo } = press;
    const { sendingAccountId, subject, text } = press;
    const claimed = await tx.$executeRaw(
      after === null
        ? Prisma.sql`
            INSERT INTO "lead_message" (
              "id", "organizationId", "leadId", "sendingAccountId", "direction", "kind", "channel",
              "state", "text", "subject", "sendTo", "pressId", "occurredAt", "updatedAt"
            )
            SELECT
              ${id}, ${organizationId}, ${leadId}, ${sendingAccountId}, 'outgoing', ${kind},
              ${channel}, ${sending}, ${text}, ${subject}, ${sendTo}, ${pressId}, ${occurredAt},
              ${occurredAt}
            WHERE ${mayBeSent(press)}
            ON CONFLICT DO NOTHING
          `
        : Prisma.sql`
            UPDATE "lead_message"
            SET "sendingAccountId" = ${sendingAccountId}, "state" = ${sending}, "failure" = NULL,
              "text" = ${text}, "subject" = ${subject}, "sendTo" = ${sendTo},
              "personId" = CASE WHEN "sendTo" = ${sendTo} THEN "personId" END,
              "unsureSince" = CASE WHEN "sendTo" = ${sendTo} THEN "unsureSince" END,
              "pressId" = ${pressId}, "occurredAt" = ${occurredAt}, "recordedAt" = NULL,
              "unipileMessageId" = NULL, "messageId" = NULL, "threadId" = NULL, "sentFrom" = NULL,
              "updatedAt" = ${occurredAt}
            WHERE "id" = ${id}
              AND "leadId" = ${leadId}
              AND "pressId" = ${after}
              AND (
                "state" IN (${failed}, ${notFound})
                OR ("state" = ${bounced} AND lower("sendTo") <> lower(${sendTo}))
                OR (
                  "kind" = 'request' AND "state" IN (${sent}, ${unchecked}) AND "sendTo" <> ${sendTo}
                )
              )
              AND ${mayBeSent(press)}
          `,
    );

    return claimed > 0;
  }

  public async claimAnswer(
    answer: NewAnswer,
    tx: LeadMessageRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const { channel, id, leadId, occurredAt, organizationId, pressId, sendTo } = answer;
    const { sendingAccountId, subject, text, threadId, unsureSince } = answer;
    const claimed = await tx.$executeRaw(Prisma.sql`
      INSERT INTO "lead_message" (
        "id", "organizationId", "leadId", "sendingAccountId", "direction", "kind", "channel",
        "state", "text", "subject", "sendTo", "pressId", "threadId", "unsureSince", "occurredAt",
        "updatedAt"
      )
      SELECT
        ${id}, ${organizationId}, ${leadId}, ${sendingAccountId}, 'outgoing', 'answer',
        ${channel}, ${sending}, ${text}, ${subject}, ${sendTo}, ${pressId}, ${threadId},
        ${unsureSince}, ${occurredAt}, ${occurredAt}
      WHERE ${mayUseAccount(answer)}
        AND EXISTS (
          SELECT 1 FROM "lead" l
          WHERE l."id" = ${leadId} AND l."organizationId" = ${organizationId}
        )
        AND NOT EXISTS (
          SELECT 1 FROM "lead_message" o
          WHERE o."leadId" = ${leadId}
            AND o."channel" = ${channel}
            AND o."kind" = 'answer'
            AND o."state" IN (${sending}, ${unconfirmed}, ${unchecked})
        )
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
      where: { id, pressId, state: { in: OPEN_STATES } },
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
    { id, pressId, sendingAccountId }: PressedMessage & Pick<LeadMessage, "sendingAccountId">,
    { messageId, sentFrom, threadId, unipileMessageId }: SentFacts,
    messageIds: readonly string[],
    tx: LeadMessageRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const found = await tx.$executeRaw(Prisma.sql`
      UPDATE "lead_message"
      SET "state" = ${sent}, "failure" = NULL, "unsureSince" = NULL, "messageId" = ${messageId},
        "sentFrom" = ${sentFrom}, "threadId" = ${threadId},
        "unipileMessageId" = ${unipileMessageId}, "updatedAt" = ${new Date()}
      WHERE "id" = ${id} AND "pressId" = ${pressId}
        AND "state" IN (${Prisma.join(OPEN_STATES)})
        AND NOT EXISTS (
          SELECT 1 FROM "lead_message" o
          WHERE o."sendingAccountId" = ${sendingAccountId}
            AND o."id" <> ${id}
            AND (
              o."messageId" IN (${Prisma.join([null, ...messageIds])})
              OR o."unipileMessageId" = ${unipileMessageId}
            )
        )
    `);

    return found > 0;
  }

  public async isHeldByAnother(
    { id, sendingAccountId }: Pick<LeadMessage, "id" | "sendingAccountId">,
    { messageIds, unipileMessageId }: HeldIds,
    tx: LeadMessageRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const holders = await tx.leadMessage.count({
      where: {
        id: { not: id },
        sendingAccountId,
        OR: [
          { messageId: { in: [...messageIds] } },
          ...(unipileMessageId === null ? [] : [{ unipileMessageId }]),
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
        "state" = CASE WHEN "unsureSince" IS NULL THEN ${failed} ELSE ${notFound} END,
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
      SET "state" = ${state}, "failure" = NULL,
        "unsureSince" = COALESCE("unsureSince", "occurredAt"),
        "updatedAt" = ${new Date()}
      WHERE "id" = ${id} AND "pressId" = ${pressId}
        AND "state" IN (${Prisma.join(OPEN_STATES)})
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
      where: { id, pressId, state: sent },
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
    unipileAccountId: string,
    tx: LeadMessageRepositoryParams = this.prisma,
  ): Promise<AnswerableMessage[]> {
    return tx.leadMessage.findMany({
      where: {
        direction: LeadMessageDirection.outgoing,
        sendingAccount: { connectedAt: { not: null }, removedAt: null, unipileAccountId },
        state: { not: failed },
      },
      select: SENT_FROM_ACCOUNT,
      orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
    });
  }

  public async listBounceable(
    { messageIds, unipileAccountId, withoutIdSince }: ListBounceableInput,
    tx: LeadMessageRepositoryParams = this.prisma,
  ): Promise<LeadMessage[]> {
    return tx.leadMessage.findMany({
      where: {
        sendingAccount: { unipileAccountId },
        state: { in: MAY_BOUNCE },
        OR: [
          { messageId: { in: [...messageIds] } },
          { messageId: null, occurredAt: { gte: withoutIdSince } },
        ],
      },
      include: WITH_ACCOUNT,
      orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
    });
  }
}
