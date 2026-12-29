-- AlterTable
ALTER TABLE "lead_message" ADD COLUMN "bounces" JSONB NOT NULL DEFAULT '[]';
