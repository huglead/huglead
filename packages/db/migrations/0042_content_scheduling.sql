-- AlterTable
ALTER TABLE "content_post" ADD COLUMN "scheduledById" TEXT REFERENCES "user" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "content_post" ADD COLUMN "missedAt" DATETIME;

-- CreateIndex
CREATE INDEX "content_post_scheduledById_idx" ON "content_post"("scheduledById");

-- CreateIndex
CREATE INDEX "content_post_status_scheduledAt_idx" ON "content_post"("status", "scheduledAt");
