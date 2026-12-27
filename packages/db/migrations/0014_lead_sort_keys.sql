-- AlterTable
ALTER TABLE "lead" ADD COLUMN "companyKey" TEXT;
ALTER TABLE "lead" ADD COLUMN "contactKey" TEXT;
ALTER TABLE "lead" ADD COLUMN "keysAt" DATETIME;
ALTER TABLE "lead" ADD COLUMN "searchKey" TEXT;

-- CreateIndex
CREATE INDEX "lead_organizationId_contactKey_idx" ON "lead"("organizationId", "contactKey");

-- CreateIndex
CREATE INDEX "lead_organizationId_companyKey_idx" ON "lead"("organizationId", "companyKey");
