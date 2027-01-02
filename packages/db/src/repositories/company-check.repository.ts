import { type CompanyCheck as CompanyCheckRow, Prisma } from "@prisma/client";

export type CompanyCheck = CompanyCheckRow;

export interface NewCompanyCheck {
  organizationId: string;
  requestedAt: Date;
  userId: string;
  website: string;
}

type CompanyCheckStep = "passedAt" | "personToldAt" | "supportToldAt";

export interface CompanyCheckDelegate {
  findMany(args: {
    where: Prisma.CompanyCheckWhereInput;
    orderBy: Prisma.CompanyCheckOrderByWithRelationInput[];
  }): Promise<CompanyCheck[]>;
  findUnique(args: { where: Prisma.CompanyCheckWhereUniqueInput }): Promise<CompanyCheck | null>;
  updateMany(args: {
    where: Prisma.CompanyCheckWhereInput;
    data: Prisma.CompanyCheckUncheckedUpdateManyInput;
  }): Promise<{ count: number }>;
}

export interface CompanyCheckRepositoryParams {
  companyCheck: CompanyCheckDelegate;
  $executeRaw(query: Prisma.Sql): Promise<number>;
}

const ofOpenOrganization = {
  organization: { deletedAt: null },
} satisfies Prisma.CompanyCheckWhereInput;

export class CompanyCheckRepository {
  public constructor(private readonly prisma: CompanyCheckRepositoryParams) {}

  public async findByOrganizationId(
    organizationId: string,
    tx: CompanyCheckRepositoryParams = this.prisma,
  ): Promise<CompanyCheck | null> {
    return tx.companyCheck.findUnique({ where: { organizationId } });
  }

  public async request(
    { organizationId, requestedAt, userId, website }: NewCompanyCheck,
    tx: CompanyCheckRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const changed = await tx.$executeRaw(Prisma.sql`
      INSERT INTO "company_check" ("organizationId", "userId", "website", "requestedAt")
      VALUES (${organizationId}, ${userId}, ${website}, ${requestedAt})
      ON CONFLICT ("organizationId") DO UPDATE SET
        "userId" = excluded."userId",
        "website" = excluded."website",
        "requestedAt" = excluded."requestedAt",
        "supportToldAt" = NULL,
        "passedAt" = NULL,
        "personToldAt" = NULL
      WHERE "company_check"."website" <> excluded."website"
    `);

    return changed > 0;
  }

  public async listWaiting(
    tx: CompanyCheckRepositoryParams = this.prisma,
  ): Promise<CompanyCheck[]> {
    return tx.companyCheck.findMany({
      where: { ...ofOpenOrganization, passedAt: null },
      orderBy: [{ requestedAt: "asc" }, { organizationId: "asc" }],
    });
  }

  public async listUntold(tx: CompanyCheckRepositoryParams = this.prisma): Promise<CompanyCheck[]> {
    return tx.companyCheck.findMany({
      where: {
        ...ofOpenOrganization,
        OR: [
          { passedAt: null, supportToldAt: null },
          { passedAt: { not: null }, personToldAt: null },
        ],
        userId: { not: null },
      },
      orderBy: [{ requestedAt: "asc" }, { organizationId: "asc" }],
    });
  }

  public async mark(
    { organizationId, requestedAt }: Pick<CompanyCheck, "organizationId" | "requestedAt">,
    step: CompanyCheckStep,
    at: Date,
    tx: CompanyCheckRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const { count } = await tx.companyCheck.updateMany({
      where: { organizationId, requestedAt, [step]: null },
      data: { [step]: at },
    });

    return count > 0;
  }
}
