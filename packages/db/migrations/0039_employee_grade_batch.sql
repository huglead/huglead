-- AlterTable
ALTER TABLE "signal_grade" ADD COLUMN "pacedAt" DATETIME;

-- Hand-written: every lead counted so far was counted for the pace of its search as well.
UPDATE "signal_grade" SET "pacedAt" = "countedAt" WHERE "countedAt" IS NOT NULL;

-- CreateTable
CREATE TABLE "employee_grade_batch" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "campaignId" TEXT NOT NULL,
    "queryId" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "employee_grade_batch_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "campaign" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "employee_grade_batch_queryId_fkey" FOREIGN KEY ("queryId") REFERENCES "signal_query" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "employee_grade_batch_campaignId_queryId_createdAt_idx" ON "employee_grade_batch"("campaignId", "queryId", "createdAt");

-- CreateIndex
CREATE INDEX "employee_grade_batch_queryId_idx" ON "employee_grade_batch"("queryId");

-- CreateIndex
CREATE INDEX "employee_grade_batch_createdAt_idx" ON "employee_grade_batch"("createdAt");
