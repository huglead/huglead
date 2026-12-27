-- AlterTable
ALTER TABLE "person" ADD COLUMN "contactClues" TEXT;
ALTER TABLE "person" ADD COLUMN "contactMatched" BOOLEAN;

-- AlterTable
ALTER TABLE "lead" ADD COLUMN "contactPersonId" TEXT REFERENCES "person" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "lead" ADD COLUMN "editedName" TEXT;
ALTER TABLE "lead" ADD COLUMN "editedPosition" TEXT;
ALTER TABLE "lead" ADD COLUMN "editedCompany" TEXT;
ALTER TABLE "lead" ADD COLUMN "editedEmail" TEXT;
ALTER TABLE "lead" ADD COLUMN "editedLinkedinUrl" TEXT;
ALTER TABLE "lead" ADD COLUMN "editedXUrl" TEXT;
ALTER TABLE "lead" ADD COLUMN "contactRequestedAt" DATETIME;
ALTER TABLE "lead" ADD COLUMN "contactSearchedAt" DATETIME;
ALTER TABLE "lead" ADD COLUMN "contactSearches" JSONB NOT NULL DEFAULT '{}';
ALTER TABLE "lead" ADD COLUMN "contactFailedAt" DATETIME;
ALTER TABLE "lead" ADD COLUMN "contactRejected" JSONB NOT NULL DEFAULT '[]';

-- CreateIndex
CREATE INDEX "lead_contactPersonId_idx" ON "lead"("contactPersonId");

-- CreateIndex
CREATE INDEX "lead_editedLinkedinUrl_idx" ON "lead"("editedLinkedinUrl");

-- CreateIndex
CREATE INDEX "lead_editedXUrl_idx" ON "lead"("editedXUrl");

-- Only a match gave these facts, so nobody is paid for twice after this change.
UPDATE "person" SET "contactMatched" = ("role" IS NOT NULL OR "email" IS NOT NULL OR "location" IS NOT NULL) WHERE "contactCheckedAt" IS NOT NULL;
