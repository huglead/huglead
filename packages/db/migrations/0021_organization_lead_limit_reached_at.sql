-- AlterTable
ALTER TABLE "organization" ADD COLUMN "leadLimitReachedAt" DATETIME;

-- CreateIndex
CREATE INDEX "organization_createdByUserId_idx" ON "organization"("createdByUserId");
