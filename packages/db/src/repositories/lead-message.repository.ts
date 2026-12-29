import {
  type LeadMessageFailure,
  LeadMessageKind,
  LeadMessageState,
} from "@huglead/storage-values";
import { type LeadMessage as LeadMessageRow, Prisma, type SendingAccount } from "@prisma/client";

const WITH_ACCOUNT = {
  sendingAccount: {
    select: { id: true, removedAt: true, unipileAccountId: true, userId: true },
  },
} as const;

export type LeadMessage = LeadMessageRow & {
  sendingAccount: Pick<SendingAccount, "id" | "removedAt" | "unipileAccountId" | "userId"> | null;
};

export type PressedMessage = Pick<LeadMessage, "id" | "pressId">;

export type OutgoingMessage = PressedMessage &
  Pick<LeadMessage, "channel" | "leadId" | "organizationId" | "sendTo" | "subject" | "text">;

export interface ProviderIds {
  messageId: string | null;
  threadId: string | null;
  unipileMessageId: string | null;
}

export interface NewPress extends OutgoingMessage {
  after: string | null;
  occurredAt: Date;
  sendingAccountId: string;
  userId: string;
}

interface ListBounceableInput {
  messageIds: readonly string[];
  unipileAccountId: string;
  withoutIdSince: Date;
}

export interface LeadMessageDelegate {
  findFirst(args: {
    where: Prisma.LeadMessageWhereInput;
    include: typeof WITH_ACCOUNT;
  }): Promise<LeadMessage | null>;
  findMany(args: {
    where: Prisma.LeadMessageWhereInput;
    include: typeof WITH_ACCOUNT;
    orderBy: Prisma.LeadMessageOrderByWithRelationInput[];
  }): Promise<LeadMessage[]>;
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

const { bounced, failed, not_found: notFound, sending, sent } = LeadMessageState;

function mayBeSent({ channel, leadId, organizationId, sendingAccountId, userId }: NewPress) {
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
    const { after, channel, id, leadId, occurredAt, organizationId, pressId, sendTo } = press;
    const { sendingAccountId, subject, text } = press;
    const claimed = await tx.$executeRaw(
      after === null
        ? Prisma.sql`
            INSERT INTO "lead_message" (
              "id", "organizationId", "leadId", "sendingAccountId", "direction", "kind", "channel",
              "state", "text", "subject", "sendTo", "pressId", "occurredAt", "updatedAt"
            )
            SELECT
              ${id}, ${organizationId}, ${leadId}, ${sendingAccountId}, 'outgoing', 'first',
              ${channel}, ${sending}, ${text}, ${subject}, ${sendTo}, ${pressId}, ${occurredAt},
              ${occurredAt}
            WHERE ${mayBeSent(press)}
            ON CONFLICT DO NOTHING
          `
        : Prisma.sql`
            UPDATE "lead_message"
            SET "sendingAccountId" = ${sendingAccountId}, "state" = ${sending}, "failure" = NULL,
              "text" = ${text}, "subject" = ${subject}, "sendTo" = ${sendTo},
              "pressId" = ${pressId}, "occurredAt" = ${occurredAt}, "recordedAt" = NULL,
              "unipileMessageId" = NULL, "messageId" = NULL, "threadId" = NULL,
              "updatedAt" = ${occurredAt}
            WHERE "id" = ${id}
              AND "leadId" = ${leadId}
              AND "pressId" = ${after}
              AND (
                "state" IN (${failed}, ${notFound})
                OR ("state" = ${bounced} AND lower("sendTo") <> lower(${sendTo}))
              )
              AND ${mayBeSent(press)}
          `,
    );

    return claimed > 0;
  }

  public async markSent(
    { id, pressId }: PressedMessage,
    ids: ProviderIds,
    tx: LeadMessageRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const { count } = await tx.leadMessage.updateMany({
      where: { id, pressId, state: { in: OPEN_STATES } },
      data: { ...ids, failure: null, state: sent, unsureSince: null },
    });

    return count > 0;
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
    tx: LeadMessageRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.leadMessage.updateMany({
      where: { id, pressId, state: { in: MAY_BOUNCE } },
      data: { failure: null, state: bounced, unsureSince: null },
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

  public async saveIds(
    { id, pressId }: PressedMessage,
    { messageId, threadId }: Pick<ProviderIds, "messageId" | "threadId">,
    tx: LeadMessageRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.leadMessage.updateMany({ where: { id, pressId }, data: { messageId, threadId } });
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
