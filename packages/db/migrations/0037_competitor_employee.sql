-- AlterTable
ALTER TABLE "signal_query" ADD COLUMN "employeesListedAt" DATETIME;
ALTER TABLE "signal_query" ADD COLUMN "employeesReadAt" DATETIME;

-- CreateTable
CREATE TABLE "competitor_employee" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "queryId" TEXT NOT NULL,
    "profileUrl" TEXT NOT NULL,
    "memberUrl" TEXT,
    "searchUrl" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "role" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "competitor_employee_queryId_fkey" FOREIGN KEY ("queryId") REFERENCES "signal_query" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "competitor_employee_profileUrl_idx" ON "competitor_employee"("profileUrl");

-- CreateIndex
CREATE INDEX "competitor_employee_memberUrl_idx" ON "competitor_employee"("memberUrl");

-- CreateIndex
CREATE INDEX "competitor_employee_searchUrl_idx" ON "competitor_employee"("searchUrl");

-- CreateIndex
CREATE INDEX "competitor_employee_updatedAt_idx" ON "competitor_employee"("updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "competitor_employee_queryId_profileUrl_key" ON "competitor_employee"("queryId", "profileUrl");
