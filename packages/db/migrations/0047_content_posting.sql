-- AlterTable
ALTER TABLE "content_post" ADD COLUMN "undecidedSince" DATETIME;

-- AlterTable
ALTER TABLE "content_version" ADD COLUMN "isIncluded" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "content_version" ADD COLUMN "state" TEXT NOT NULL DEFAULT 'idle';
ALTER TABLE "content_version" ADD COLUMN "accountId" TEXT REFERENCES "content_account" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "content_version" ADD COLUMN "adaptlyPostId" TEXT;
ALTER TABLE "content_version" ADD COLUMN "publishAskedAt" DATETIME;
ALTER TABLE "content_version" ADD COLUMN "sendingSince" DATETIME;
ALTER TABLE "content_version" ADD COLUMN "postedAt" DATETIME;
ALTER TABLE "content_version" ADD COLUMN "postUrl" TEXT;
ALTER TABLE "content_version" ADD COLUMN "failure" TEXT;
ALTER TABLE "content_version" ADD COLUMN "failureDetail" TEXT;

-- CreateIndex
CREATE INDEX "content_post_undecidedSince_idx" ON "content_post"("undecidedSince");

-- CreateIndex
CREATE UNIQUE INDEX "content_version_adaptlyPostId_key" ON "content_version"("adaptlyPostId");

-- CreateIndex
CREATE INDEX "content_version_accountId_idx" ON "content_version"("accountId");

-- CreateIndex
CREATE INDEX "content_version_state_sendingSince_idx" ON "content_version"("state", "sendingSince");
