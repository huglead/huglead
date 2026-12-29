-- AlterTable
ALTER TABLE "lead" ADD COLUMN "namedCompanyId" TEXT REFERENCES "company" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Hand-written: a company without a looked-up name was found by a name in a headline, which may be
-- of a past job. It moves from the person, whom every customer shares, to the leads that showed it.
UPDATE "lead" SET "namedCompanyId" = (
  SELECT p."companyId" FROM "person" p WHERE p."id" = "lead"."personId"
)
WHERE "personId" IN (
  SELECT "id" FROM "person" WHERE "company" IS NULL AND "companyId" IS NOT NULL
);
UPDATE "person" SET "companyId" = NULL WHERE "company" IS NULL AND "companyId" IS NOT NULL;
