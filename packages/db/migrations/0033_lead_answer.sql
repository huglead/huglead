-- AlterTable
ALTER TABLE "lead_message" ADD COLUMN "sentFrom" TEXT;
ALTER TABLE "lead_message" ADD COLUMN "isAutomatic" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "lead_message" ADD COLUMN "attachmentCount" INTEGER NOT NULL DEFAULT 0;
