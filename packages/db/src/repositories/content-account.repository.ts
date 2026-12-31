import type { ContentAccountStatus, ContentNetwork } from "@huglead/storage-values";
import { type ContentAccount as ContentAccountRow, Prisma } from "@prisma/client";
import { decodeStringList } from "../d1-columns.js";

export type ContentAccount = Omit<ContentAccountRow, "knownAccountIds"> & {
  knownAccountIds: string[];
};

export type HeldContentAccount = ContentAccount & { adaptlyAccountId: string };

export type ContentAttempt = Pick<
  ContentAccount,
  "attemptedAt" | "id" | "knownAccountIds" | "linkToken" | "network" | "state"
> & {
  organizationId: string;
  userId: string;
};

export type ContentAccountProfile = Pick<ContentAccount, "isCompanyPage" | "name">;

export type ContentAccountFacts = ContentAccountProfile & { status: ContentAccountStatus };

export interface ContentAccountPlace {
  network: ContentNetwork;
  organizationId: string;
}

export interface ContentAccountOfOrganization {
  id: string;
  organizationId: string;
}

export interface ContentAccountOwner {
  organizationId: string;
  userId?: string;
}

export interface ContentClaim {
  at: Date;
  attemptedSince: Date;
  attemptId: string;
  listedSince: Date;
}

export type ReturnedContentAccount = ContentAccountProfile & { adaptlyAccountId: string };

interface ClaimRemovedInput extends Partial<ContentAccountPlace> {
  at: Date;
  removedUntil: Date;
}

interface ListPageInput extends Partial<ContentAccountPlace> {
  after: string;
  limit: number;
}

export interface ContentAccountDelegate {
  create(args: { data: Prisma.ContentAccountUncheckedCreateInput }): Promise<ContentAccountRow>;
  deleteMany(args: { where: Prisma.ContentAccountWhereInput }): Promise<{ count: number }>;
  findFirst(args: { where: Prisma.ContentAccountWhereInput }): Promise<ContentAccountRow | null>;
  findMany(args: {
    where: Prisma.ContentAccountWhereInput;
    orderBy: Prisma.ContentAccountOrderByWithRelationInput[];
    take?: number;
  }): Promise<ContentAccountRow[]>;
  findUnique(args: {
    where: Prisma.ContentAccountWhereUniqueInput;
  }): Promise<ContentAccountRow | null>;
  updateMany(args: {
    where: Prisma.ContentAccountWhereInput;
    data: Prisma.ContentAccountUncheckedUpdateManyInput;
  }): Promise<{ count: number }>;
}

export interface ContentAccountRepositoryParams {
  contentAccount: ContentAccountDelegate;
  $executeRaw(query: Prisma.Sql): Promise<number>;
}

const MEMBER_OF_ROW = Prisma.sql`
  EXISTS (
    SELECT 1 FROM "organization_member" m
    JOIN "organization" o ON o."id" = m."organizationId" AND o."deletedAt" IS NULL
    WHERE m."organizationId" = "content_account"."organizationId"
      AND m."userId" = "content_account"."userId"
  )
`;

const NETWORK_IS_FREE = Prisma.sql`
  NOT EXISTS (
    SELECT 1 FROM "content_account" other
    WHERE other."organizationId" = "content_account"."organizationId"
      AND other."network" = "content_account"."network"
      AND other."connectedAt" IS NOT NULL
  )
`;

function isOpen({ attemptId, attemptedSince }: ContentClaim): Prisma.Sql {
  return Prisma.sql`
    EXISTS (
      SELECT 1 FROM "content_account" attempt
      JOIN "organization_member" m
        ON m."organizationId" = attempt."organizationId" AND m."userId" = attempt."userId"
      JOIN "organization" o ON o."id" = m."organizationId" AND o."deletedAt" IS NULL
      WHERE attempt."id" = ${attemptId}
        AND attempt."confirmedAt" IS NULL
        AND attempt."attemptedAt" > ${attemptedSince}
    )
  `;
}

function isHeldByNobody(adaptlyAccountId: string): Prisma.Sql {
  return Prisma.sql`
    NOT EXISTS (
      SELECT 1 FROM "content_account" holder WHERE holder."adaptlyAccountId" = ${adaptlyAccountId}
    )
  `;
}

function isListUpToDate({ listedSince }: ContentClaim): Prisma.Sql {
  return Prisma.sql`
    NOT EXISTS (
      SELECT 1 FROM "content_account" deleted
      WHERE deleted."network" = "content_account"."network"
        AND deleted."deletingAt" IS NOT NULL
        AND deleted."adaptlyAccountId" IS NULL
        AND deleted."updatedAt" > ${listedSince}
    )
  `;
}

function decode(row: ContentAccountRow): ContentAccount {
  return {
    ...row,
    knownAccountIds: decodeStringList("content_account.knownAccountIds", row.knownAccountIds),
  };
}

function decodeOrNull(row: ContentAccountRow | null): ContentAccount | null {
  return row === null ? null : decode(row);
}

function isHeld(account: ContentAccount): account is HeldContentAccount {
  return account.adaptlyAccountId !== null;
}

function held(rows: readonly ContentAccountRow[]): HeldContentAccount[] {
  return rows.map(decode).filter(isHeld);
}

export class ContentAccountRepository {
  public constructor(private readonly prisma: ContentAccountRepositoryParams) {}

  public async createAttempt(
    attempt: ContentAttempt,
    tx: ContentAccountRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.contentAccount.create({ data: attempt });
  }

  public async findOfOrganization(
    { id, organizationId }: ContentAccountOfOrganization,
    tx: ContentAccountRepositoryParams = this.prisma,
  ): Promise<ContentAccount | null> {
    return decodeOrNull(await tx.contentAccount.findFirst({ where: { id, organizationId } }));
  }

  public async findConnectedById(
    id: string,
    tx: ContentAccountRepositoryParams = this.prisma,
  ): Promise<HeldContentAccount | null> {
    const [account] = held(
      await tx.contentAccount.findMany({
        where: { connectedAt: { not: null }, id },
        orderBy: [{ id: "asc" }],
      }),
    );

    return account ?? null;
  }

  public async findByState(
    state: string,
    tx: ContentAccountRepositoryParams = this.prisma,
  ): Promise<ContentAccount | null> {
    return decodeOrNull(await tx.contentAccount.findUnique({ where: { state } }));
  }

  public async findByAdaptlyAccountId(
    adaptlyAccountId: string,
    tx: ContentAccountRepositoryParams = this.prisma,
  ): Promise<ContentAccount | null> {
    return decodeOrNull(await tx.contentAccount.findUnique({ where: { adaptlyAccountId } }));
  }

  public async findConnected(
    { network, organizationId }: ContentAccountPlace,
    tx: ContentAccountRepositoryParams = this.prisma,
  ): Promise<HeldContentAccount | null> {
    const account = decodeOrNull(
      await tx.contentAccount.findFirst({
        where: { connectedAt: { not: null }, network, organizationId },
      }),
    );

    return account !== null && isHeld(account) ? account : null;
  }

  public async listConnected(
    organizationId: string,
    tx: ContentAccountRepositoryParams = this.prisma,
  ): Promise<ContentAccount[]> {
    const rows = await tx.contentAccount.findMany({
      where: { connectedAt: { not: null }, organizationId },
      orderBy: [{ network: "asc" }],
    });

    return rows.map(decode);
  }

  public async listAllConnected(
    { after, limit }: ListPageInput,
    tx: ContentAccountRepositoryParams = this.prisma,
  ): Promise<HeldContentAccount[]> {
    const rows = await tx.contentAccount.findMany({
      where: { connectedAt: { not: null }, id: { gt: after } },
      orderBy: [{ id: "asc" }],
      take: limit,
    });

    return held(rows);
  }

  public async takeAnswer(
    id: string,
    adaptlyAccountId: string,
    tx: ContentAccountRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const taken = await tx.$executeRaw(Prisma.sql`
      UPDATE "content_account" SET "returnedAccountId" = ${adaptlyAccountId}
      WHERE "id" = ${id}
        AND ("returnedAccountId" IS NULL OR "returnedAccountId" = ${adaptlyAccountId})
    `);

    return taken > 0;
  }

  public async refuse(
    claim: ContentClaim,
    { mayTryAgain }: { mayTryAgain: boolean },
    tx: ContentAccountRepositoryParams = this.prisma,
  ): Promise<boolean> {
    return this.useUp(claim, tx, mayTryAgain ? claim.at : null);
  }

  public async connect(
    { adaptlyAccountId, isCompanyPage, name }: ReturnedContentAccount,
    claim: ContentClaim,
    tx: ContentAccountRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const connected = await tx.$executeRaw(Prisma.sql`
      UPDATE "content_account"
      SET "adaptlyAccountId" = ${adaptlyAccountId}, "name" = ${name},
        "isCompanyPage" = ${isCompanyPage}, "status" = 'active', "knownAccountIds" = '[]',
        "confirmedAt" = ${claim.at}, "connectedAt" = ${claim.at}, "updatedAt" = ${claim.at}
      WHERE "id" = ${claim.attemptId}
        AND ${isOpen(claim)}
        AND ${isHeldByNobody(adaptlyAccountId)}
        AND ${isListUpToDate(claim)}
        AND ${NETWORK_IS_FREE}
    `);

    return connected > 0;
  }

  public async makeRoom(
    id: string,
    claim: ContentClaim,
    tx: ContentAccountRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.$executeRaw(Prisma.sql`
      UPDATE "content_account"
      SET "connectedAt" = NULL, "removedAt" = ${claim.at}, "updatedAt" = ${claim.at}
      WHERE "id" = ${id} AND "connectedAt" IS NOT NULL AND ${isOpen(claim)}
    `);
  }

  public async signInAgain(
    id: string,
    { isCompanyPage, name, userId }: ContentAccountProfile & { userId: string },
    claim: ContentClaim,
    tx: ContentAccountRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const signedIn = await tx.$executeRaw(Prisma.sql`
      UPDATE "content_account"
      SET "status" = 'active', "name" = ${name}, "isCompanyPage" = ${isCompanyPage},
        "userId" = ${userId}, "updatedAt" = ${claim.at}
      WHERE "id" = ${id} AND "connectedAt" IS NOT NULL AND ${isOpen(claim)}
    `);

    return signedIn > 0 && (await this.useUp(claim, tx));
  }

  public async reserveLeftBehind(
    adaptlyAccountId: string,
    claim: ContentClaim,
    tx: ContentAccountRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const reserved = await tx.$executeRaw(Prisma.sql`
      UPDATE "content_account"
      SET "adaptlyAccountId" = ${adaptlyAccountId}, "knownAccountIds" = '[]',
        "confirmedAt" = ${claim.at}, "removedAt" = ${claim.at}, "deletingAt" = ${claim.at},
        "updatedAt" = ${claim.at}
      WHERE "id" = ${claim.attemptId}
        AND ${isOpen(claim)}
        AND ${isHeldByNobody(adaptlyAccountId)}
    `);

    return reserved > 0;
  }

  public async takeAway(
    { adaptlyAccountId, id }: Pick<HeldContentAccount, "adaptlyAccountId" | "id">,
    claim: ContentClaim,
    tx: ContentAccountRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const taken = await tx.$executeRaw(Prisma.sql`
      UPDATE "content_account"
      SET "connectedAt" = NULL, "removedAt" = COALESCE("removedAt", ${claim.at}),
        "deletingAt" = ${claim.at}, "updatedAt" = ${claim.at}
      WHERE "id" = ${id} AND "adaptlyAccountId" = ${adaptlyAccountId} AND ${isOpen(claim)}
    `);

    return taken > 0 && (await this.useUp(claim, tx));
  }

  public async release(
    { organizationId, userId }: ContentAccountOwner,
    removedAt: Date,
    tx: ContentAccountRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.contentAccount.updateMany({
      where: { connectedAt: { not: null }, organizationId, userId },
      data: { connectedAt: null, removedAt },
    });
  }

  public async releaseWithoutMember(
    removedAt: Date,
    tx: ContentAccountRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.$executeRaw(Prisma.sql`
      UPDATE "content_account"
      SET "connectedAt" = NULL, "removedAt" = ${removedAt}, "updatedAt" = ${removedAt}
      WHERE "connectedAt" IS NOT NULL AND NOT ${MEMBER_OF_ROW}
    `);
  }

  public async disconnect(
    { id, organizationId }: ContentAccountOfOrganization,
    removedAt: Date,
    tx: ContentAccountRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.contentAccount.updateMany({
      where: { connectedAt: { not: null }, id, organizationId },
      data: { connectedAt: null, removedAt },
    });
  }

  public async restore(
    { id, organizationId }: ContentAccountOfOrganization,
    connectedAt: Date,
    tx: ContentAccountRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const restored = await tx.$executeRaw(Prisma.sql`
      UPDATE "content_account"
      SET "connectedAt" = ${connectedAt}, "removedAt" = NULL, "updatedAt" = ${connectedAt}
      WHERE "id" = ${id}
        AND "organizationId" = ${organizationId}
        AND "removedAt" IS NOT NULL
        AND "deletingAt" IS NULL
        AND "adaptlyAccountId" IS NOT NULL
        AND ${MEMBER_OF_ROW}
        AND ${NETWORK_IS_FREE}
    `);

    return restored > 0;
  }

  public async claimRemoved(
    { at, network, organizationId, removedUntil }: ClaimRemovedInput,
    tx: ContentAccountRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.contentAccount.updateMany({
      where: {
        adaptlyAccountId: { not: null },
        deletingAt: null,
        network,
        organizationId,
        removedAt: { lte: removedUntil },
      },
      data: { deletingAt: at },
    });
  }

  public async listClaimed(
    { after, limit, network, organizationId }: ListPageInput,
    tx: ContentAccountRepositoryParams = this.prisma,
  ): Promise<HeldContentAccount[]> {
    const rows = await tx.contentAccount.findMany({
      where: {
        adaptlyAccountId: { not: null },
        deletingAt: { not: null },
        id: { gt: after },
        network,
        organizationId,
      },
      orderBy: [{ id: "asc" }],
      take: limit,
    });

    return held(rows);
  }

  public async forget(
    { adaptlyAccountId, id }: Pick<HeldContentAccount, "adaptlyAccountId" | "id">,
    tx: ContentAccountRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.contentAccount.updateMany({
      where: { adaptlyAccountId, id },
      data: { adaptlyAccountId: null, name: null },
    });
  }

  public async saveFacts(
    id: string,
    facts: ContentAccountFacts,
    readSince: Date,
    tx: ContentAccountRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.contentAccount.updateMany({
      where: { connectedAt: { not: null }, id, updatedAt: { lt: readSince } },
      data: facts,
    });
  }

  public async forgetGone(
    id: string,
    readSince: Date,
    tx: ContentAccountRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.contentAccount.updateMany({
      where: { connectedAt: { not: null }, id, updatedAt: { lt: readSince } },
      data: { adaptlyAccountId: null, connectedAt: null, name: null, removedAt: readSince },
    });
  }

  public async forgetKnown(
    attemptedBefore: Date,
    tx: ContentAccountRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.$executeRaw(Prisma.sql`
      UPDATE "content_account" SET "knownAccountIds" = '[]'
      WHERE "attemptedAt" < ${attemptedBefore} AND "knownAccountIds" <> '[]'
    `);
  }

  public async deleteWithoutAccount(
    attemptedBefore: Date,
    tx: ContentAccountRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.contentAccount.deleteMany({
      where: { adaptlyAccountId: null, attemptedAt: { lt: attemptedBefore }, connectedAt: null },
    });
  }

  private async useUp(
    claim: ContentClaim,
    tx: ContentAccountRepositoryParams,
    removedAt: Date | null = null,
  ): Promise<boolean> {
    const used = await tx.$executeRaw(Prisma.sql`
      UPDATE "content_account"
      SET "confirmedAt" = ${claim.at}, "removedAt" = ${removedAt}, "knownAccountIds" = '[]',
        "updatedAt" = ${claim.at}
      WHERE "id" = ${claim.attemptId} AND ${isOpen(claim)}
    `);

    return used > 0;
  }
}
