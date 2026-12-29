-- AlterTable
ALTER TABLE "lead_message" ADD COLUMN "personId" TEXT;

-- CreateTable
CREATE TABLE "lead_connection" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "organizationId" TEXT NOT NULL,
    "leadId" TEXT NOT NULL,
    "sendingAccountId" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "personId" TEXT,
    "relation" TEXT,
    "readAt" DATETIME NOT NULL,
    "acceptedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "lead_connection_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "lead" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "lead_connection_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "lead_connection_sendingAccountId_fkey" FOREIGN KEY ("sendingAccountId") REFERENCES "sending_account" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- AlterTable
ALTER TABLE "sending_account" ADD COLUMN "keepsSentMail" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE INDEX "lead_connection_organizationId_idx" ON "lead_connection"("organizationId");

-- CreateIndex
CREATE INDEX "lead_connection_sendingAccountId_personId_idx" ON "lead_connection"("sendingAccountId", "personId");

-- CreateIndex
CREATE UNIQUE INDEX "lead_connection_leadId_sendingAccountId_key" ON "lead_connection"("leadId", "sendingAccountId");

-- CreateIndex
CREATE UNIQUE INDEX "lead_message_request_key" ON "lead_message"("leadId", "sendingAccountId") WHERE "kind" = 'request';
