import {
  LeadMessageDirection,
  LeadMessageKind,
  LeadRelation,
  LeadStatus,
  MessageChannel,
} from "@huglead/storage-values";
import { type LeadConnection as LeadConnectionRow, Prisma } from "@prisma/client";
import { type ApproachedLeadDelegate, keepApproaches } from "./approached.js";
import { NEVER_SENT } from "./never-sent.js";

export type LeadConnection = LeadConnectionRow;

export type ConnectionRead = Pick<
  LeadConnection,
  "address" | "id" | "leadId" | "organizationId" | "readAt" | "sendingAccountId"
>;

export type FoundConnection = Pick<LeadConnection, "acceptedAt" | "personId"> & {
  relation: LeadRelation | null;
};

type LeadAtAccount = Pick<LeadConnection, "leadId" | "sendingAccountId">;

type ConnectionOwner = Pick<LeadConnection, "organizationId"> & { userId: string };

interface AcceptedConnections extends ConnectionOwner {
  /** Whether the leads are left out whose sequence goes on by itself. */
  leavesOutSequences: boolean;
  limit: number;
}

interface AcceptInput {
  acceptedAt: Date;
  personId: string;
  unipileAccountId: string;
}

const MAY_BE_WRITTEN_TO = [
  LeadStatus.ready,
  LeadStatus.contacted,
  LeadStatus.replied,
  LeadStatus.meeting,
];

export interface LeadConnectionDelegate {
  findFirst(args: { where: Prisma.LeadConnectionWhereInput }): Promise<LeadConnection | null>;
  findMany(args: {
    where: Prisma.LeadConnectionWhereInput;
    orderBy: Prisma.LeadConnectionOrderByWithRelationInput[];
    take: number;
  }): Promise<LeadConnection[]>;
  updateMany(args: {
    where: Prisma.LeadConnectionWhereInput;
    data: Prisma.LeadConnectionUncheckedUpdateManyInput;
  }): Promise<{ count: number }>;
}

export interface LeadConnectionRepositoryParams {
  lead: ApproachedLeadDelegate;
  leadConnection: LeadConnectionDelegate;
  $executeRaw(query: Prisma.Sql): Promise<number>;
}

function connectedAccountOf(userId: string): Prisma.SendingAccountWhereInput {
  return { connectedAt: { not: null }, removedAt: null, userId };
}

export class LeadConnectionRepository {
  public constructor(private readonly prisma: LeadConnectionRepositoryParams) {}

  public async find(
    { leadId, sendingAccountId }: LeadAtAccount,
    tx: LeadConnectionRepositoryParams = this.prisma,
  ): Promise<LeadConnection | null> {
    return tx.leadConnection.findFirst({ where: { leadId, sendingAccountId } });
  }

  public async findForMember(
    { leadId, organizationId, userId }: ConnectionOwner & Pick<LeadConnection, "leadId">,
    tx: LeadConnectionRepositoryParams = this.prisma,
  ): Promise<LeadConnection | null> {
    return tx.leadConnection.findFirst({
      where: { leadId, organizationId, sendingAccount: connectedAccountOf(userId) },
    });
  }

  public async claimRead(
    { address, id, leadId, organizationId, readAt, sendingAccountId }: ConnectionRead,
    before: Pick<LeadConnection, "readAt"> | null,
    tx: LeadConnectionRepositoryParams = this.prisma,
  ): Promise<boolean> {
    await keepApproaches({ leadId, sendingAccountId }, tx);
    const claimed = await tx.$executeRaw(Prisma.sql`
      INSERT INTO "lead_connection" (
        "id", "organizationId", "leadId", "sendingAccountId", "address", "readAt", "updatedAt"
      )
      VALUES (
        ${id}, ${organizationId}, ${leadId}, ${sendingAccountId}, ${address}, ${readAt}, ${readAt}
      )
      ON CONFLICT ("leadId", "sendingAccountId") DO UPDATE
      SET "address" = excluded."address", "readAt" = excluded."readAt",
        "updatedAt" = excluded."updatedAt",
        "personId" = CASE WHEN "address" = excluded."address" THEN "personId" END,
        "relation" = CASE WHEN "address" = excluded."address" THEN "relation" END,
        "acceptedAt" = CASE WHEN "address" = excluded."address" THEN "acceptedAt" END
      WHERE "readAt" = ${before?.readAt ?? null}
    `);

    return claimed > 0;
  }

  public async saveFound(
    { leadId, readAt, sendingAccountId }: ConnectionRead,
    { acceptedAt, personId, relation }: FoundConnection,
    tx: LeadConnectionRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.leadConnection.updateMany({
      where: { leadId, readAt, sendingAccountId },
      data: { acceptedAt, personId, relation },
    });
  }

  public async accept(
    { acceptedAt, personId, unipileAccountId }: AcceptInput,
    tx: LeadConnectionRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.$executeRaw(Prisma.sql`
      UPDATE "lead_connection"
      SET "relation" = ${LeadRelation.connected}, "readAt" = ${acceptedAt},
        "acceptedAt" = COALESCE("acceptedAt", ${acceptedAt}), "updatedAt" = ${acceptedAt}
      WHERE "personId" = ${personId}
        AND "sendingAccountId" IN (
          SELECT a."id" FROM "sending_account" a
          WHERE a."unipileAccountId" = ${unipileAccountId}
            AND a."connectedAt" IS NOT NULL
            AND a."removedAt" IS NULL
        )
        AND EXISTS (
          SELECT 1 FROM "lead_message" m
          WHERE m."leadId" = "lead_connection"."leadId"
            AND m."sendingAccountId" = "lead_connection"."sendingAccountId"
            AND m."kind" = ${LeadMessageKind.request}
            AND m."personId" = ${personId}
            AND m."state" NOT IN (${Prisma.join(NEVER_SENT)})
        )
    `);
  }

  public async listAccepted(
    { leavesOutSequences, limit, organizationId, userId }: AcceptedConnections,
    tx: LeadConnectionRepositoryParams = this.prisma,
  ): Promise<LeadConnection[]> {
    const { direct } = MessageChannel;

    return tx.leadConnection.findMany({
      where: {
        acceptedAt: { not: null },
        lead: {
          conversation: {
            none: {
              channel: direct,
              direction: LeadMessageDirection.outgoing,
              kind: { not: LeadMessageKind.request },
              state: { notIn: NEVER_SENT },
            },
          },
          OR: [{ sentChannel: null }, { sentChannel: { not: direct } }],
          ...(leavesOutSequences && { NOT: { sequence: { stepId: { not: null } } } }),
          status: { in: MAY_BE_WRITTEN_TO },
        },
        organizationId,
        relation: LeadRelation.connected,
        sendingAccount: connectedAccountOf(userId),
      },
      orderBy: [{ acceptedAt: "desc" }, { id: "asc" }],
      take: limit,
    });
  }
}
