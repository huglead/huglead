import { Prisma } from "@prisma/client";

export function accountOrganizationIdsSql(organizationId: Prisma.Sql | string): Prisma.Sql {
  return Prisma.sql`
    SELECT ${organizationId}
    UNION
    SELECT account."id" FROM "organization" own
    JOIN "organization" account ON account."createdByUserId" = own."createdByUserId"
    WHERE own."id" = ${organizationId}
  `;
}

export function accountLeadCountSql(organizationId: Prisma.Sql | string): Prisma.Sql {
  return Prisma.sql`(
    SELECT count(*) FROM "lead" counted
    WHERE counted."organizationId" IN (${accountOrganizationIdsSql(organizationId)})
  )`;
}
