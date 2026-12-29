import type { Person } from "@prisma/client";
import { Prisma } from "@prisma/client";
import * as z from "zod";
import { chunkBoundParameters, collectChunked } from "../d1-columns.js";
import { isSameName, sameNamePattern } from "./name-match.js";
import { IdRowSchema, parseRawRows } from "./row-page.js";

export type PersonData = Pick<Person, "company" | "enrichedAt" | "location" | "name" | "role"> &
  Partial<
    Pick<
      Person,
      | "companyId"
      | "contactCheckedAt"
      | "contactClues"
      | "contactMatched"
      | "email"
      | "headline"
      | "linkedinUrl"
      | "xUrl"
    >
  >;

export type ContactCheck = Pick<Person, "contactCheckedAt" | "contactClues" | "contactMatched">;

export type PersonPicture = z.infer<typeof PictureRowSchema>;

interface ReplaceAvatarInput {
  avatarUrl: string;
  replaced: string | null;
}

interface WithoutLeadInput {
  after: string;
  limit: number;
  updatedBefore: Date;
}

const PictureRowSchema = IdRowSchema.extend({ avatarUrl: z.string().nullable() });
const ProfileUrlRowSchema = z.object({ profileUrl: z.string() });
const NamedProfileRowSchema = ProfileUrlRowSchema.extend({ name: z.string() });

export interface PersonDelegate {
  findMany(args: { where: Prisma.PersonWhereInput }): Promise<Person[]>;
  findUnique(args: { where: { id: string } | { profileUrl: string } }): Promise<Person | null>;
  upsert(args: {
    where: { profileUrl: string };
    create: Prisma.PersonCreateManyInput;
    update: Prisma.PersonUncheckedUpdateManyInput;
  }): Promise<Person>;
  updateMany(args: {
    where: Prisma.PersonWhereInput;
    data: Prisma.PersonUncheckedUpdateManyInput;
  }): Promise<Prisma.BatchPayload>;
}

export interface PersonRepositoryParams {
  person: PersonDelegate;
  $executeRaw(query: Prisma.Sql): Promise<number>;
  $queryRaw<T = unknown>(query: Prisma.Sql): Promise<T>;
}

function hasNoLeadSql(updatedBefore: Date): Prisma.Sql {
  return Prisma.sql`
    "person"."updatedAt" < ${updatedBefore}
    AND NOT EXISTS (SELECT 1 FROM "lead" l WHERE l."personId" = "person"."id")
    AND NOT EXISTS (SELECT 1 FROM "lead" l WHERE l."contactPersonId" = "person"."id")
    AND NOT EXISTS (SELECT 1 FROM "lead" l WHERE l."personKey" = "person"."profileUrl")
  `;
}

export class PersonRepository {
  public constructor(private readonly prisma: PersonRepositoryParams) {}

  public async findById(
    id: string,
    tx: PersonRepositoryParams = this.prisma,
  ): Promise<Person | null> {
    return tx.person.findUnique({ where: { id } });
  }

  public async findByProfileUrl(
    profileUrl: string,
    tx: PersonRepositoryParams = this.prisma,
  ): Promise<Person | null> {
    return tx.person.findUnique({ where: { profileUrl } });
  }

  public async listByProfileUrls(
    profileUrls: readonly string[],
    tx: PersonRepositoryParams = this.prisma,
  ): Promise<Person[]> {
    return collectChunked([...new Set(profileUrls)], async (chunk) =>
      tx.person.findMany({ where: { profileUrl: { in: chunk } } }),
    );
  }

  public async listByAddresses(
    urls: readonly string[],
    tx: PersonRepositoryParams = this.prisma,
  ): Promise<Person[]> {
    const known = { in: [...urls] };

    return tx.person.findMany({
      where: { OR: [{ profileUrl: known }, { linkedinUrl: known }, { xUrl: known }] },
    });
  }

  public async upsert(
    profileUrl: string,
    data: PersonData,
    tx: PersonRepositoryParams = this.prisma,
  ): Promise<Person> {
    return tx.person.upsert({
      where: { profileUrl },
      create: { ...data, profileUrl },
      update: data,
    });
  }

  public async createIfMissing(
    profileUrl: string,
    data: PersonData,
    tx: PersonRepositoryParams = this.prisma,
  ): Promise<Person> {
    return tx.person.upsert({
      where: { profileUrl },
      create: { ...data, profileUrl },
      update: { profileUrl },
    });
  }

  public async update(
    id: string,
    data: Partial<PersonData>,
    tx: PersonRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.person.updateMany({ where: { id }, data });
  }

  public async replaceContactCheck(
    id: string,
    { contactCheckedAt }: Pick<ContactCheck, "contactCheckedAt">,
    check: ContactCheck,
    tx: PersonRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const { count } = await tx.person.updateMany({
      where: { contactCheckedAt, id },
      data: {
        contactCheckedAt: check.contactCheckedAt,
        contactClues: check.contactClues,
        contactMatched: check.contactMatched,
      },
    });

    return count > 0;
  }

  /** Only for an employer that was looked up: one a headline names may be of a past job. */
  public async linkCompanyIfNone(
    profileUrl: string,
    companyId: string,
    tx: PersonRepositoryParams = this.prisma,
  ): Promise<void> {
    await tx.person.updateMany({
      where: { company: { not: null }, companyId: null, profileUrl },
      data: { companyId },
    });
  }

  /**
   * Moves the companies that were stored on a person by a name in their headline to the leads that
   * showed it, as migration 0040 does, for what the api of before wrote until it was replaced.
   */
  public async releaseNamedCompanies(tx: PersonRepositoryParams = this.prisma): Promise<void> {
    await tx.$executeRaw(Prisma.sql`
      UPDATE "lead" SET "namedCompanyId" = (
        SELECT p."companyId" FROM "person" p WHERE p."id" = "lead"."personId"
      )
      WHERE "personId" IN (
        SELECT "id" FROM "person" WHERE "company" IS NULL AND "companyId" IS NOT NULL
      )
    `);
    await tx.$executeRaw(Prisma.sql`
      UPDATE "person" SET "companyId" = NULL WHERE "company" IS NULL AND "companyId" IS NOT NULL
    `);
  }

  public async replaceAvatar(
    id: string,
    { avatarUrl, replaced }: ReplaceAvatarInput,
    tx: PersonRepositoryParams = this.prisma,
  ): Promise<boolean> {
    const { count } = await tx.person.updateMany({
      where: { id, avatarUrl: replaced },
      data: { avatarUrl },
    });

    return count > 0;
  }

  public async listProfileUrlsByName(
    name: string,
    tx: PersonRepositoryParams = this.prisma,
  ): Promise<string[]> {
    const rows = await tx.$queryRaw(Prisma.sql`
      SELECT "name", "profileUrl" FROM "person" WHERE "name" LIKE ${sameNamePattern(name)}
      UNION
      SELECT "name", "profileUrl" FROM "competitor_employee"
      WHERE "name" LIKE ${sameNamePattern(name)}
    `);

    return parseRawRows("listProfileUrlsByName", NamedProfileRowSchema, rows)
      .filter((row) => isSameName(row.name, name))
      .map(({ profileUrl }) => profileUrl);
  }

  public async listStoredProfileUrls(
    after: string,
    limit: number,
    tx: PersonRepositoryParams = this.prisma,
  ): Promise<string[]> {
    const rows = await tx.$queryRaw(Prisma.sql`
      SELECT "profileUrl" FROM (
        SELECT "profileUrl" FROM "person" WHERE "profileUrl" > ${after}
        UNION
        SELECT "linkedinUrl" FROM "person" WHERE "linkedinUrl" > ${after}
        UNION
        SELECT "xUrl" FROM "person" WHERE "xUrl" > ${after}
      )
      UNION
      SELECT "personKey" FROM (
        SELECT "personKey" FROM "lead"
        WHERE "personKey" > ${after} AND "personKey" GLOB 'https://*'
        UNION
        SELECT "editedLinkedinUrl" FROM "lead" WHERE "editedLinkedinUrl" > ${after}
        UNION
        SELECT "editedXUrl" FROM "lead" WHERE "editedXUrl" > ${after}
      )
      UNION
      SELECT "authorProfileUrl" FROM "signal" WHERE "authorProfileUrl" > ${after}
      UNION
      SELECT "authorMemberUrl" FROM "signal" WHERE "authorMemberUrl" > ${after}
      UNION
      SELECT "profileUrl" FROM (
        SELECT "profileUrl" FROM "competitor_employee" WHERE "profileUrl" > ${after}
        UNION
        SELECT "memberUrl" FROM "competitor_employee" WHERE "memberUrl" > ${after}
        UNION
        SELECT "searchUrl" FROM "competitor_employee" WHERE "searchUrl" > ${after}
      )
      ORDER BY 1
      LIMIT ${limit}
    `);

    return parseRawRows("listStoredProfileUrls", ProfileUrlRowSchema, rows).map(
      ({ profileUrl }) => profileUrl,
    );
  }

  public async deleteByProfileUrl(
    profileUrl: string,
    tx: PersonRepositoryParams = this.prisma,
  ): Promise<PersonPicture[]> {
    const deleted = await tx.$queryRaw(Prisma.sql`
      DELETE FROM "person" WHERE "profileUrl" = ${profileUrl} RETURNING "id", "avatarUrl"
    `);

    return parseRawRows("deleteByProfileUrl", PictureRowSchema, deleted);
  }

  public async listWithoutLead(
    { after, limit, updatedBefore }: WithoutLeadInput,
    tx: PersonRepositoryParams = this.prisma,
  ): Promise<PersonPicture[]> {
    const rows = await tx.$queryRaw(Prisma.sql`
      SELECT "id", "avatarUrl" FROM "person"
      WHERE "id" > ${after} AND ${hasNoLeadSql(updatedBefore)}
      ORDER BY "id"
      LIMIT ${limit}
    `);

    return parseRawRows("listWithoutLead", PictureRowSchema, rows);
  }

  public async deleteWithoutLead(
    ids: readonly string[],
    updatedBefore: Date,
    tx: PersonRepositoryParams = this.prisma,
  ): Promise<void> {
    for (const chunk of chunkBoundParameters(ids)) {
      await tx.$executeRaw(Prisma.sql`
        DELETE FROM "person"
        WHERE "id" IN (${Prisma.join(chunk)}) AND ${hasNoLeadSql(updatedBefore)}
      `);
    }
  }
}
