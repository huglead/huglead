-- AlterTable
ALTER TABLE "sequence_lead" ADD COLUMN "canUndoUntil" DATETIME;
ALTER TABLE "sequence_lead" ADD COLUMN "endedAt" DATETIME;
ALTER TABLE "sequence_lead" ADD COLUMN "stoppedStepId" TEXT;
