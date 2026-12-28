import type { SendingAccountStatus } from "@huglead/storage-values";
import { Prisma, type SendingAccount as SendingAccountRow } from "@prisma/client";

export type SendingAccount = SendingAccountRow;

export type SendingAttempt = Pick<SendingAccount, "attemptedAt" | "kind" | "state"> & {
  organizationId: string;
  userId: string;
};

export type SendingAccountFacts = Pick<SendingAccount, "name" | "provider" | "providerUserId"> & {
  status: SendingAccountStatus;
};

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

export interface SendingAccountDelegate {
  create(args: { data: Prisma.SendingAccountUncheckedCreateInput }): Promise<SendingAccount>;
  deleteMany(args: { where: Prisma.SendingAccountWhereInput }): Promise<{ count: number }>;
  findMany(args: {
    where: Prisma.SendingAccountWhereInput;
    orderBy: Prisma.SendingAccountOrderByWithRelationInput[];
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
        OR: [{ connectedAt: { not: null } }, { attemptedAt: { gt: attemptedSince } }],
      },
      orderBy: [{ attemptedAt: "desc" }, { id: "desc" }],
    });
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

  public async deleteByUnipileAccountId(
    unipileAccountId: string,
    tx: SendingAccountRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.sendingAccount.deleteMany({ where: { unipileAccountId } });
  }
}
