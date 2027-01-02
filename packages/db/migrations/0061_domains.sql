-- CreateTable
CREATE TABLE "company_check" (
    "organizationId" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT,
    "website" TEXT NOT NULL,
    "requestedAt" DATETIME NOT NULL,
    "supportToldAt" DATETIME,
    "passedAt" DATETIME,
    "personToldAt" DATETIME,
    CONSTRAINT "company_check_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "company_check_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "domain" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "organizationId" TEXT,
    "userId" TEXT,
    "name" TEXT NOT NULL,
    "inboxkitId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ordering',
    "orderedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "domain_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "domain_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "company_check_userId_idx" ON "company_check"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "domain_inboxkitId_key" ON "domain"("inboxkitId");

-- CreateIndex
CREATE INDEX "domain_organizationId_idx" ON "domain"("organizationId");

-- CreateIndex
CREATE INDEX "domain_userId_idx" ON "domain"("userId");

-- CreateIndex
CREATE INDEX "domain_status_id_idx" ON "domain"("status", "id");
