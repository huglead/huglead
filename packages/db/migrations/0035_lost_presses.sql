-- AlterTable
ALTER TABLE "lead_message" ADD COLUMN "lostPresses" JSONB NOT NULL DEFAULT '[]';
