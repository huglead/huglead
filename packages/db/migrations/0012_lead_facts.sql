-- AlterTable
ALTER TABLE "person" ADD COLUMN "avatarUrl" TEXT;
ALTER TABLE "person" ADD COLUMN "contactCheckedAt" DATETIME;
ALTER TABLE "person" ADD COLUMN "headline" TEXT;
ALTER TABLE "person" ADD COLUMN "linkedinUrl" TEXT;
ALTER TABLE "person" ADD COLUMN "xUrl" TEXT;

-- AlterTable
ALTER TABLE "signal" ADD COLUMN "authorAvatarUrl" TEXT;

-- AlterTable
ALTER TABLE "provider_usage" ADD COLUMN "leadId" TEXT REFERENCES "lead" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- CreateIndex
CREATE INDEX "person_linkedinUrl_idx" ON "person"("linkedinUrl");

-- CreateIndex
CREATE INDEX "person_xUrl_idx" ON "person"("xUrl");

-- CreateIndex
CREATE INDEX "provider_usage_leadId_idx" ON "provider_usage"("leadId");

-- Everyone gets the new facts once. The date kept is when their contact was last searched for.
UPDATE "person" SET "contactCheckedAt" = "enrichedAt", "enrichedAt" = NULL WHERE "enrichedAt" IS NOT NULL;
