-- CreateTable
CREATE TABLE "lead_message" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "organizationId" TEXT NOT NULL,
    "leadId" TEXT NOT NULL,
    "sendingAccountId" TEXT,
    "direction" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "failure" TEXT,
    "text" TEXT NOT NULL,
    "subject" TEXT,
    "sendTo" TEXT NOT NULL,
    "pressId" TEXT NOT NULL,
    "occurredAt" DATETIME NOT NULL,
    "unsureSince" DATETIME,
    "recordedAt" DATETIME,
    "unipileMessageId" TEXT,
    "messageId" TEXT,
    "threadId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "lead_message_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "lead" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "lead_message_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "lead_message_sendingAccountId_fkey" FOREIGN KEY ("sendingAccountId") REFERENCES "sending_account" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "lead_message_leadId_occurredAt_idx" ON "lead_message"("leadId", "occurredAt");

-- CreateIndex
CREATE INDEX "lead_message_organizationId_idx" ON "lead_message"("organizationId");

-- CreateIndex
CREATE INDEX "lead_message_sendingAccountId_messageId_idx" ON "lead_message"("sendingAccountId", "messageId");

-- CreateIndex
CREATE UNIQUE INDEX "lead_message_first_key" ON "lead_message"("leadId", "channel") WHERE "kind" = 'first';
