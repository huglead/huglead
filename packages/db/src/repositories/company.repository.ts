import type { Company } from "@prisma/client";
import { Prisma } from "@prisma/client";
import { collectChunked } from "../d1-columns.js";

export type CompanyFacts = Pick<
  Company,
  "country" | "description" | "industry" | "location" | "name" | "size" | "type"
>;

export type CompanyIdentity = { domain: string } | { linkedinUrl: string };

export interface CompanyLookup {
  domain: string | null;
  enrichedAt: Date;
  facts: CompanyFacts | null;
  linkedinUrl: string | null;
}

export interface CompanyBrand extends Omit<CompanyFacts, "name" | "type"> {
  linkedinUrl: string | null;
  xUrl: string | null;
}

export interface BrandCheck {
  checkedBefore: Date;
  now: Date;
}

export interface BrandStart extends BrandCheck {
  sameIds?: readonly string[];
}

export interface BrandRequest extends BrandCheck {
  requestedBefore: Date;
}

export interface CompanyKeys {
  domains: readonly string[];
  ids: readonly string[];
  linkedinUrls: readonly string[];
}

export interface CompanyDelegate {
  findMany(args: { where: Prisma.CompanyWhereInput }): Promise<Company[]>;
  findUnique(args: { where: { id: string } }): Promise<Company | null>;
  updateMany(args: {
    where: Prisma.CompanyWhereInput;
    data: Prisma.CompanyUncheckedUpdateManyInput;
  }): Promise<{ count: number }>;
}

export interface CompanyRepositoryParams {
  company: CompanyDelegate;
  $executeRaw(query: Prisma.Sql): Promise<number>;
}

function knownFacts(facts: CompanyFacts | null): Partial<CompanyFacts> {
  return Object.fromEntries(Object.entries(facts ?? {}).filter(([, fact]) => fact !== null));
}

// The first lookup that found something wins, so that a country page looked up later changes nobody.
function byLookup(left: Company, right: Company): number {
  return (
    Number(left.enrichedAt === null) - Number(right.enrichedAt === null) ||
    Number(left.name === null) - Number(right.name === null) ||
    Number(left.enrichedAt) - Number(right.enrichedAt) ||
    Number(left.brandCheckedAt === null) - Number(right.brandCheckedAt === null) ||
    Number(left.createdAt) - Number(right.createdAt)
  );
}

function dueForBrand(id: string, checkedBefore: Date): Prisma.CompanyWhereInput {
  return {
    id,
    domain: { not: null },
    OR: [{ brandCheckedAt: null }, { brandCheckedAt: { lt: checkedBefore } }],
  };
}

export class CompanyRepository {
  public constructor(private readonly prisma: CompanyRepositoryParams) {}

  public async findById(
    id: string,
    tx: CompanyRepositoryParams = this.prisma,
  ): Promise<Company | null> {
    return tx.company.findUnique({ where: { id } });
  }

  public async findOrCreate(
    identity: CompanyIdentity,
    tx: CompanyRepositoryParams = this.prisma,
  ): Promise<Company> {
    const [column, value] =
      "domain" in identity
        ? [Prisma.sql`"domain"`, identity.domain]
        : [Prisma.sql`"linkedinUrl"`, identity.linkedinUrl];
    const now = new Date();

    await tx.$executeRaw(Prisma.sql`
      INSERT INTO "company" ("id", ${column}, "createdAt", "updatedAt")
      SELECT ${crypto.randomUUID()}, ${value}, ${now}, ${now}
      WHERE NOT EXISTS (SELECT 1 FROM "company" WHERE ${column} = ${value})
    `);

    const stored = await tx.company.findMany({ where: identity });

    return stored.reduce((first, other) => (byLookup(other, first) < 0 ? other : first));
  }

  public async setNameIfNone(
    id: string,
    name: string,
    tx: CompanyRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.company.updateMany({ where: { id, name: null }, data: { name } });
  }

  public async setLogoIfNone(
    id: string,
    logoUrl: string,
    tx: CompanyRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const { count } = await tx.company.updateMany({
      where: { id, logoUrl: null },
      data: { logoUrl },
    });

    return count > 0;
  }

  public async requestBrand(
    id: string,
    { checkedBefore, now, requestedBefore }: BrandRequest,
    tx: CompanyRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const notRequested = [
      { brandRequestedAt: null },
      { brandRequestedAt: { lt: requestedBefore } },
    ];
    const { count } = await tx.company.updateMany({
      where: { AND: [dueForBrand(id, checkedBefore), { OR: notRequested }] },
      data: { brandRequestedAt: now },
    });

    return count > 0;
  }

  public async endBrandRequest(
    id: string,
    tx: CompanyRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.company.updateMany({ where: { id }, data: { brandRequestedAt: null } });
  }

  public async startBrandCheck(
    id: string,
    { checkedBefore, now, sameIds = [] }: BrandStart,
    tx: CompanyRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const ids = JSON.stringify([id, ...sameIds]);
    const count = await tx.$executeRaw(Prisma.sql`
      UPDATE "company" SET "brandCheckedAt" = ${now}, "updatedAt" = ${new Date()}
      WHERE "id" = ${id} AND "domain" IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM "company" o
        WHERE o."id" IN (SELECT "value" FROM json_each(${ids}))
          AND o."brandCheckedAt" >= ${checkedBefore}
      )
    `);

    return count > 0;
  }

  public async undoBrandCheck(
    id: string,
    brandCheckedAt: Date | null,
    tx: CompanyRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.company.updateMany({ where: { id }, data: { brandCheckedAt } });
  }

  public async saveBrand(
    id: string,
    { country, description, industry, linkedinUrl, location, size, xUrl }: CompanyBrand,
    tx: CompanyRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.$executeRaw(Prisma.sql`
      UPDATE "company" SET
        "description" = COALESCE(${description}, "description"),
        "xUrl" = COALESCE(${xUrl}, "xUrl"),
        "linkedinUrl" = COALESCE("linkedinUrl", ${linkedinUrl}),
        "country" = COALESCE("country", ${country}),
        "industry" = COALESCE("industry", ${industry}),
        "location" = COALESCE("location", ${location}),
        "size" = COALESCE("size", ${size}),
        "updatedAt" = ${new Date()}
      WHERE "id" = ${id}
    `);
  }

  public async takeOverBrand(
    id: string,
    { brandCheckedAt, logoUrl, ...brand }: Company,
    tx: CompanyRepositoryParams = this.prisma,
  ): Promise<void> {
    await this.saveBrand(id, { ...brand, linkedinUrl: null }, tx);
    await tx.company.updateMany({ where: { id, logoUrl: null }, data: { logoUrl } });
    await tx.company.updateMany({ where: { id }, data: { brandCheckedAt } });
  }

  public async listByKeys(
    { domains, ids, linkedinUrls }: CompanyKeys,
    tx: CompanyRepositoryParams = this.prisma,
  ): Promise<Company[]> {
    const pages = await Promise.all([
      collectChunked(ids, async (chunk) => tx.company.findMany({ where: { id: { in: chunk } } })),
      collectChunked(domains, async (chunk) =>
        tx.company.findMany({ where: { domain: { in: chunk } } }),
      ),
      collectChunked(linkedinUrls, async (chunk) =>
        tx.company.findMany({ where: { linkedinUrl: { in: chunk } } }),
      ),
    ]);

    return [...new Map(pages.flat().map((company) => [company.id, company])).values()].toSorted(
      byLookup,
    );
  }

  public async saveLookup(
    id: string,
    { domain, enrichedAt, facts, linkedinUrl }: CompanyLookup,
    tx: CompanyRepositoryParams = this.prisma,
  ): Promise<void> {
    const sameCompany: Prisma.CompanyWhereInput[] = [
      ...(domain === null ? [] : [{ domain, enrichedAt: null }]),
      ...(linkedinUrl === null ? [] : [{ linkedinUrl, enrichedAt: null }]),
    ];

    const updated: Prisma.CompanyWhereInput = { OR: [{ id }, ...sameCompany] };

    if (domain !== null) {
      await tx.company.updateMany({ where: { ...updated, domain: null }, data: { domain } });
    }

    if (linkedinUrl !== null) {
      await tx.company.updateMany({ where: { id, linkedinUrl: null }, data: { linkedinUrl } });
    }

    await tx.company.updateMany({ where: updated, data: { ...knownFacts(facts), enrichedAt } });
  }
}
