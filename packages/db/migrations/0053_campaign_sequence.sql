-- CreateTable
CREATE TABLE "campaign_sequence" (
    "campaignId" TEXT NOT NULL PRIMARY KEY,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "version" INTEGER NOT NULL DEFAULT 1,
    "changeId" TEXT NOT NULL,
    "editingSince" DATETIME,
    "senderId" TEXT,
    "timeZone" TEXT,
    "startedAt" DATETIME,
    CONSTRAINT "campaign_sequence_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "campaign" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "campaign_sequence_changeId_fkey" FOREIGN KEY ("changeId") REFERENCES "sequence_change" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "campaign_sequence_senderId_fkey" FOREIGN KEY ("senderId") REFERENCES "user" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "sequence_change" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "campaignId" TEXT NOT NULL,
    "previousId" TEXT,
    "template" TEXT NOT NULL,
    "steps" JSONB NOT NULL,
    "createdById" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "sequence_change_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "campaign" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "sequence_change_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "user" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "sequence_change_previousId_fkey" FOREIGN KEY ("previousId") REFERENCES "sequence_change" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "campaign_sequence_changeId_key" ON "campaign_sequence"("changeId");

-- CreateIndex
CREATE INDEX "campaign_sequence_senderId_idx" ON "campaign_sequence"("senderId");

-- CreateIndex
CREATE INDEX "sequence_change_campaignId_idx" ON "sequence_change"("campaignId");

-- CreateIndex
CREATE INDEX "sequence_change_createdById_idx" ON "sequence_change"("createdById");

-- CreateIndex
CREATE INDEX "sequence_change_previousId_idx" ON "sequence_change"("previousId");
