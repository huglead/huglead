-- CreateTable
CREATE TABLE "sending_account" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "organizationId" TEXT,
    "userId" TEXT,
    "kind" TEXT NOT NULL,
    "unipileAccountId" TEXT,
    "provider" TEXT,
    "providerUserId" TEXT,
    "name" TEXT,
    "status" TEXT NOT NULL DEFAULT 'running',
    "checkedAt" DATETIME,
    "state" TEXT NOT NULL,
    "attemptedAt" DATETIME NOT NULL,
    "addedAt" DATETIME,
    "confirmedAt" DATETIME,
    "returnedAccountId" TEXT,
    "connectedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "sending_account_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "sending_account_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "sending_account_unipileAccountId_key" ON "sending_account"("unipileAccountId");

-- CreateIndex
CREATE UNIQUE INDEX "sending_account_state_key" ON "sending_account"("state");

-- CreateIndex
CREATE INDEX "sending_account_organizationId_userId_kind_attemptedAt_idx" ON "sending_account"("organizationId", "userId", "kind", "attemptedAt");

-- CreateIndex
CREATE INDEX "sending_account_userId_idx" ON "sending_account"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "sending_account_connected_key" ON "sending_account"("organizationId", "userId", "kind") WHERE "connectedAt" IS NOT NULL;
