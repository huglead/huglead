-- AlterTable
ALTER TABLE "lead_message" ADD COLUMN "html" TEXT;

-- Everything that came in so far was dealt with
UPDATE "lead_message" SET "recordedAt" = "createdAt" WHERE "direction" = 'incoming';

-- AlterTable
ALTER TABLE "lead_step" ADD COLUMN "words" JSONB;

-- AlterTable
ALTER TABLE "lead_step" ADD COLUMN "wordsFailedAt" DATETIME;

-- AlterTable
ALTER TABLE "lead_step" ADD COLUMN "isNoteRefused" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "lead_step" ADD COLUMN "senderId" TEXT;

-- AlterTable
ALTER TABLE "lead_step" ADD COLUMN "emailAddress" TEXT;

-- AlterTable
ALTER TABLE "lead_step" ADD COLUMN "personAddress" TEXT;

-- AlterTable
ALTER TABLE "lead_step" ADD COLUMN "personId" TEXT;

-- AlterTable
ALTER TABLE "lead_step" ADD COLUMN "heldSince" DATETIME;

-- CreateIndex
CREATE INDEX "lead_step_heldSince_idx" ON "lead_step"("heldSince");

-- CreateIndex
CREATE INDEX "lead_step_emailAddress_idx" ON "lead_step"("emailAddress");

-- CreateIndex
CREATE INDEX "lead_step_personId_idx" ON "lead_step"("personId");
