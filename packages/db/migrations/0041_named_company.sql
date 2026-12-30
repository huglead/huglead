-- AlterTable
ALTER TABLE "lead" ADD COLUMN "namedCompanyId" TEXT REFERENCES "company" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AlterTable
ALTER TABLE "person" ADD COLUMN "companyFoundAt" DATETIME;
