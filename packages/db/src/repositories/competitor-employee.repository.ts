import type { CompetitorEmployee } from "@prisma/client";
import { Prisma } from "@prisma/client";
import * as z from "zod";
import { parseRawRows } from "./row-page.js";

export type CompetitorEmployeeData = Pick<
  CompetitorEmployee,
  "memberUrl" | "name" | "profileUrl" | "role" | "searchUrl"
>;

export type StoredEmployee = z.infer<typeof StoredEmployeeRowSchema>;

const StoredEmployeeRowSchema = z.object({
  id: z.string(),
  memberUrl: z.string().nullable(),
  name: z.string(),
  profileUrl: z.string(),
  searchUrl: z.string(),
});

export interface CompetitorEmployeeDelegate {
  findMany(args: {
    where: Prisma.CompetitorEmployeeWhereInput;
    orderBy: Prisma.CompetitorEmployeeOrderByWithRelationInput;
  }): Promise<CompetitorEmployee[]>;
  deleteMany(args: { where: Prisma.CompetitorEmployeeWhereInput }): Promise<{ count: number }>;
  upsert(args: {
    where: { queryId_profileUrl: { profileUrl: string; queryId: string } };
    create: Prisma.CompetitorEmployeeUncheckedCreateInput;
    update: Prisma.CompetitorEmployeeUncheckedUpdateInput;
  }): Promise<CompetitorEmployee>;
}

export interface CompetitorEmployeeRepositoryParams {
  competitorEmployee: CompetitorEmployeeDelegate;
  $executeRaw(query: Prisma.Sql): Promise<number>;
  $queryRaw<T = unknown>(query: Prisma.Sql): Promise<T>;
}

function hasAddressSql(profileUrls: readonly string[]): Prisma.Sql {
  const known = Prisma.sql`(SELECT "value" FROM json_each(${JSON.stringify(profileUrls)}))`;

  return Prisma.sql`
    ("profileUrl" IN ${known} OR "memberUrl" IN ${known} OR "searchUrl" IN ${known})
  `;
}

export class CompetitorEmployeeRepository {
  public constructor(private readonly prisma: CompetitorEmployeeRepositoryParams) {}

  public async replaceList(
    queryId: string,
    employees: readonly CompetitorEmployeeData[],
    tx: CompetitorEmployeeRepositoryParams = this.prisma,
  ): Promise<void> {
    for (const employee of employees) {
      const { profileUrl } = employee;

      await tx.competitorEmployee.upsert({
        where: { queryId_profileUrl: { profileUrl, queryId } },
        create: { ...employee, queryId },
        update: employee,
      });
    }

    await tx.competitorEmployee.deleteMany({
      where: { queryId, profileUrl: { notIn: employees.map(({ profileUrl }) => profileUrl) } },
    });
  }

  public async listByQuery(
    queryId: string,
    tx: CompetitorEmployeeRepositoryParams = this.prisma,
  ): Promise<CompetitorEmployee[]> {
    return tx.competitorEmployee.findMany({ where: { queryId }, orderBy: { profileUrl: "asc" } });
  }

  public async deleteFromList(
    queryId: string,
    profileUrls: readonly string[],
    tx: CompetitorEmployeeRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.competitorEmployee.deleteMany({
      where: { queryId, profileUrl: { in: [...profileUrls] } },
    });
  }

  public async listByAddresses(
    profileUrls: readonly string[],
    tx: CompetitorEmployeeRepositoryParams = this.prisma,
  ): Promise<StoredEmployee[]> {
    const rows = await tx.$queryRaw(Prisma.sql`
      SELECT "id", "memberUrl", "name", "profileUrl", "searchUrl" FROM "competitor_employee"
      WHERE ${hasAddressSql(profileUrls)}
    `);

    return parseRawRows("listByAddresses", StoredEmployeeRowSchema, rows);
  }

  public async deleteByAddresses(
    profileUrls: readonly string[],
    tx: CompetitorEmployeeRepositoryParams = this.prisma,
  ): Promise<number> {
    return tx.$executeRaw(Prisma.sql`
      DELETE FROM "competitor_employee" WHERE ${hasAddressSql(profileUrls)}
    `);
  }

  public async deleteByIds(
    ids: readonly string[],
    tx: CompetitorEmployeeRepositoryParams = this.prisma,
  ): Promise<number> {
    return tx.$executeRaw(Prisma.sql`
      DELETE FROM "competitor_employee"
      WHERE "id" IN (SELECT "value" FROM json_each(${JSON.stringify(ids)}))
    `);
  }

  public async deleteNotRefreshedSince(
    since: Date,
    tx: CompetitorEmployeeRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.competitorEmployee.deleteMany({ where: { updatedAt: { lt: since } } });
  }
}
