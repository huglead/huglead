import type { SendingAccountKind, SendingAccountStatus } from "@huglead/storage-values";
import { Prisma, type SendingAccount as SendingAccountRow } from "@prisma/client";
import { type ApproachedLeadDelegate, keepApproaches } from "./approached.js";

export type SendingAccount = SendingAccountRow;

export type SendingAttempt = Pick<SendingAccount, "attemptedAt" | "kind" | "state"> & {
  organizationId: string;
  userId: string;
};

export type SendingAccountFacts = Pick<SendingAccount, "name" | "provider" | "providerUserId"> & {
  status: SendingAccountStatus;
};

export type SendingAccountScope =
  | { organizationId: string }
  | { organizationId: string; userId: string }
  | { kind: SendingAccountKind; organizationId: string; userId: string };

export type AccountAtUnipile = SendingAccount & { unipileAccountId: string };

export interface RemovedAccountFilter {
  kind?: SendingAccountKind;
  organizationId?: string;
  removedSince?: Date;
  userId?: string;
}

type UnwantedAccount = Pick<SendingAccount, "kind" | "organizationId" | "state" | "userId"> & {
  removedAt: Date;
  unipileAccountId: string;
};

interface ListRemovedInput extends RemovedAccountFilter {
  after: string;
  limit: number;
}

interface ListForMemberInput {
  attemptedSince: Date;
  organizationId: string;
  userId: string;
}

interface SaveCheckInput {
  facts: SendingAccountFacts;
  startedAt: Date;
  unipileAccountId: string;
}

function isAtUnipile(account: SendingAccount): account is AccountAtUnipile {
  return account.unipileAccountId !== null;
}

export interface SendingAccountDelegate {
  create(args: { data: Prisma.SendingAccountUncheckedCreateInput }): Promise<SendingAccount>;
  deleteMany(args: { where: Prisma.SendingAccountWhereInput }): Promise<{ count: number }>;
  findFirst(args: { select: { id: true } }): Promise<{ id: string } | null>;
  findMany(args: {
    where: Prisma.SendingAccountWhereInput;
    orderBy: Prisma.SendingAccountOrderByWithRelationInput[];
    take?: number;
  }): Promise<SendingAccount[]>;
  findUnique(args: {
    where: Prisma.SendingAccountWhereUniqueInput;
  }): Promise<SendingAccount | null>;
  updateMany(args: {
    where: Prisma.SendingAccountWhereInput;
    data: Prisma.SendingAccountUncheckedUpdateManyInput;
  }): Promise<{ count: number }>;
}

export interface SendingAccountRepositoryParams {
  lead: ApproachedLeadDelegate;
  sendingAccount: SendingAccountDelegate;
  $executeRaw(query: Prisma.Sql): Promise<number>;
}

export class SendingAccountRepository {
  public constructor(private readonly prisma: SendingAccountRepositoryParams) {}

  public async createAttempt(
    attempt: SendingAttempt,
    tx: SendingAccountRepositoryParams = this.prisma,
  ): Promise<SendingAccount> {
    return tx.sendingAccount.create({ data: attempt });
  }

  public async findById(
    id: string,
    tx: SendingAccountRepositoryParams = this.prisma,
  ): Promise<SendingAccount | null> {
    return tx.sendingAccount.findUnique({ where: { id } });
  }

  public async findByState(
    state: string,
    tx: SendingAccountRepositoryParams = this.prisma,
  ): Promise<SendingAccount | null> {
    return tx.sendingAccount.findUnique({ where: { state } });
  }

  public async findByUnipileAccountId(
    unipileAccountId: string,
    tx: SendingAccountRepositoryParams = this.prisma,
  ): Promise<SendingAccount | null> {
    return tx.sendingAccount.findUnique({ where: { unipileAccountId } });
  }

  public async listForMember(
    { attemptedSince, organizationId, userId }: ListForMemberInput,
    tx: SendingAccountRepositoryParams = this.prisma,
  ): Promise<SendingAccount[]> {
    return tx.sendingAccount.findMany({
      where: {
        organizationId,
        userId,
        removedAt: null,
        OR: [{ connectedAt: { not: null } }, { attemptedAt: { gt: attemptedSince } }],
      },
      orderBy: [{ attemptedAt: "desc" }, { id: "desc" }],
    });
  }

  public async listConnected(
    scope: SendingAccountScope,
    tx: SendingAccountRepositoryParams = this.prisma,
  ): Promise<AccountAtUnipile[]> {
    const connected = await tx.sendingAccount.findMany({
      where: { ...scope, connectedAt: { not: null } },
      orderBy: [{ id: "asc" }],
    });

    return connected.filter(isAtUnipile);
  }

  public async findConnected(
    login: Extract<SendingAccountScope, { kind: SendingAccountKind }>,
    tx: SendingAccountRepositoryParams = this.prisma,
  ): Promise<AccountAtUnipile | null> {
    const [account] = await this.listConnected(login, tx);
    return account ?? null;
  }

  public async startReconnect(
    id: string,
    { attemptedAt, state }: Pick<SendingAttempt, "attemptedAt" | "state">,
    tx: SendingAccountRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const { count } = await tx.sendingAccount.updateMany({
      where: { id, connectedAt: { not: null } },
      data: { attemptedAt, confirmedAt: null, state },
    });

    return count > 0;
  }

  public async confirm(
    id: string,
    { confirmedAt, returnedAccountId }: { confirmedAt: Date; returnedAccountId: string },
    tx: SendingAccountRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.sendingAccount.updateMany({
      where: { id },
      data: { confirmedAt, returnedAccountId },
    });
  }

  public async recordAccount(
    id: string,
    { addedAt, unipileAccountId }: { addedAt: Date; unipileAccountId: string },
    tx: SendingAccountRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const recorded = await tx.$executeRaw(Prisma.sql`
      UPDATE "sending_account"
      SET "unipileAccountId" = ${unipileAccountId}, "addedAt" = ${addedAt}, "updatedAt" = ${addedAt}
      WHERE "id" = ${id}
        AND "unipileAccountId" IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM "sending_account" o WHERE o."unipileAccountId" = ${unipileAccountId}
        )
    `);

    return recorded > 0;
  }

  public async connect(
    id: string,
    { attemptedSince, connectedAt }: { attemptedSince: Date; connectedAt: Date },
    tx: SendingAccountRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const connected = await tx.$executeRaw(Prisma.sql`
      UPDATE "sending_account"
      SET "connectedAt" = ${connectedAt}, "updatedAt" = ${connectedAt}
      WHERE "id" = ${id}
        AND "connectedAt" IS NULL
        AND "removedAt" IS NULL
        AND "addedAt" IS NOT NULL
        AND "confirmedAt" IS NOT NULL
        AND "returnedAccountId" = "unipileAccountId"
        AND "attemptedAt" > ${attemptedSince}
        AND EXISTS (
          SELECT 1 FROM "organization_member" m
          WHERE m."organizationId" = "sending_account"."organizationId"
            AND m."userId" = "sending_account"."userId"
        )
        AND NOT EXISTS (
          SELECT 1 FROM "sending_account" o
          WHERE o."organizationId" = "sending_account"."organizationId"
            AND o."userId" = "sending_account"."userId"
            AND o."kind" = "sending_account"."kind"
            AND o."id" <> "sending_account"."id"
            AND o."removedAt" IS NULL
            AND (
              o."connectedAt" IS NOT NULL
              OR o."attemptedAt" > "sending_account"."attemptedAt"
              OR (
                o."attemptedAt" = "sending_account"."attemptedAt"
                AND o."id" > "sending_account"."id"
              )
            )
        )
    `);

    return connected > 0;
  }

  public async saveCheck(
    id: string,
    { facts, startedAt, unipileAccountId }: SaveCheckInput,
    tx: SendingAccountRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const { count } = await tx.sendingAccount.updateMany({
      where: {
        id,
        unipileAccountId,
        OR: [{ checkedAt: null }, { checkedAt: { lte: startedAt } }],
      },
      data: { ...facts, checkedAt: startedAt },
    });

    return count > 0;
  }

  public async markKeepsSentMail(
    id: string,
    tx: SendingAccountRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.sendingAccount.updateMany({ where: { id }, data: { keepsSentMail: true } });
  }

  public async hasAny(tx: SendingAccountRepositoryParams = this.prisma): Promise<boolean> {
    return (await tx.sendingAccount.findFirst({ select: { id: true } })) !== null;
  }

  public async release(
    scope: SendingAccountScope,
    removedAt: Date,
    tx: SendingAccountRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.sendingAccount.updateMany({
      where: { ...scope, removedAt: null },
      data: { connectedAt: null, removedAt },
    });
  }

  public async releaseAttempts(
    scope: SendingAccountScope,
    removedAt: Date,
    tx: SendingAccountRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.sendingAccount.updateMany({
      where: { ...scope, connectedAt: null, removedAt: null },
      data: { removedAt },
    });
  }

  public async releaseUnproven(
    { attemptedUntil, removedAt }: { attemptedUntil: Date; removedAt: Date },
    tx: SendingAccountRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.sendingAccount.updateMany({
      where: {
        attemptedAt: { lte: attemptedUntil },
        connectedAt: null,
        removedAt: null,
        unipileAccountId: { not: null },
      },
      data: { removedAt },
    });
  }

  public async releaseWithoutMember(
    removedAt: Date,
    tx: SendingAccountRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.$executeRaw(Prisma.sql`
      UPDATE "sending_account"
      SET "connectedAt" = NULL, "removedAt" = ${removedAt}, "updatedAt" = ${removedAt}
      WHERE "removedAt" IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM "organization_member" m
          JOIN "organization" o ON o."id" = m."organizationId" AND o."deletedAt" IS NULL
          WHERE m."organizationId" = "sending_account"."organizationId"
            AND m."userId" = "sending_account"."userId"
        )
    `);
  }

  public async keepUnwanted(
    { kind, organizationId, removedAt, state, unipileAccountId, userId }: UnwantedAccount,
    tx: SendingAccountRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.$executeRaw(Prisma.sql`
      INSERT INTO "sending_account" (
        "id", "organizationId", "userId", "kind", "unipileAccountId", "state",
        "attemptedAt", "removedAt", "updatedAt"
      )
      VALUES (
        ${crypto.randomUUID()}, ${organizationId}, ${userId}, ${kind}, ${unipileAccountId}, ${state},
        ${removedAt}, ${removedAt}, ${removedAt}
      )
      ON CONFLICT ("unipileAccountId") DO NOTHING
    `);
  }

  public async listRemoved(
    { after, limit, removedSince, ...scope }: ListRemovedInput,
    tx: SendingAccountRepositoryParams = this.prisma,
  ): Promise<AccountAtUnipile[]> {
    const rows = await tx.sendingAccount.findMany({
      where: {
        ...scope,
        id: { gt: after },
        removedAt: { not: null, gte: removedSince },
        unipileAccountId: { not: null },
      },
      orderBy: [{ id: "asc" }],
      take: limit,
    });

    return rows.filter(isAtUnipile);
  }

  public async deleteAttemptsWithoutAccount(
    attemptedBefore: Date,
    tx: SendingAccountRepositoryParams = this.prisma,
  ): Promise<void> {
    const where = {
      attemptedAt: { lt: attemptedBefore },
      connectedAt: null,
      unipileAccountId: null,
    } satisfies Prisma.SendingAccountWhereInput;

    await keepApproaches({ sendingAccount: where }, tx);
    await tx.sendingAccount.deleteMany({ where });
  }

  public async forgetAccount(
    unipileAccountId: string,
    removedAt: Date,
    tx: SendingAccountRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.sendingAccount.updateMany({
      where: { unipileAccountId },
      data: {
        addedAt: null,
        checkedAt: null,
        confirmedAt: null,
        connectedAt: null,
        name: null,
        provider: null,
        providerUserId: null,
        removedAt,
        returnedAccountId: null,
        unipileAccountId: null,
      },
    });
  }
}
