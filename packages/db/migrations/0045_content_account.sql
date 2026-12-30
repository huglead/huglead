-- CreateTable
CREATE TABLE "content_account" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "organizationId" TEXT,
    "userId" TEXT,
    "network" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "linkToken" TEXT NOT NULL,
    "knownAccountIds" JSONB NOT NULL,
    "attemptedAt" DATETIME NOT NULL,
    "returnedAccountId" TEXT,
    "confirmedAt" DATETIME,
    "adaptlyAccountId" TEXT,
    "name" TEXT,
    "status" TEXT NOT NULL DEFAULT 'active',
    "connectedAt" DATETIME,
    "removedAt" DATETIME,
    "deletingAt" DATETIME,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "content_account_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "content_account_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "content_account_state_key" ON "content_account"("state");

-- CreateIndex
CREATE UNIQUE INDEX "content_account_adaptlyAccountId_key" ON "content_account"("adaptlyAccountId");

-- CreateIndex
CREATE INDEX "content_account_organizationId_network_idx" ON "content_account"("organizationId", "network");

-- CreateIndex
CREATE INDEX "content_account_userId_idx" ON "content_account"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "content_account_connected_key" ON "content_account"("organizationId", "network") WHERE "connectedAt" IS NOT NULL;
