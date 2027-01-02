-- CreateTable
CREATE TABLE "lead_step" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "campaignId" TEXT NOT NULL,
    "leadId" TEXT NOT NULL,
    "stepId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "wait" JSONB,
    "state" TEXT NOT NULL DEFAULT 'waiting',
    "skippedFor" TEXT,
    "arrivedAt" DATETIME NOT NULL,
    "waitsUntil" DATETIME NOT NULL,
    "dueAt" DATETIME NOT NULL,
    "handedOutAt" DATETIME,
    "tries" INTEGER NOT NULL DEFAULT 0,
    "postId" TEXT,
    "claimedAt" DATETIME,
    "doneAt" DATETIME,
    "answerBy" DATETIME,
    "answer" TEXT,
    "answeredAt" DATETIME,
    "leftAt" DATETIME,
    CONSTRAINT "lead_step_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "campaign" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "lead_step_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "lead" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "sequence_lead" (
    "leadId" TEXT NOT NULL PRIMARY KEY,
    "campaignId" TEXT NOT NULL,
    "stepId" TEXT,
    "endLine" TEXT,
    "outcome" TEXT,
    "enteredAt" DATETIME NOT NULL,
    CONSTRAINT "sequence_lead_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "campaign" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "sequence_lead_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "lead" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- AlterTable
ALTER TABLE "lead_message" ADD COLUMN "leadStepId" TEXT REFERENCES "lead_step" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- CreateIndex
CREATE UNIQUE INDEX "lead_message_leadStepId_key" ON "lead_message"("leadStepId");

-- CreateIndex
CREATE INDEX "lead_step_campaignId_state_dueAt_idx" ON "lead_step"("campaignId", "state", "dueAt");

-- CreateIndex
CREATE INDEX "lead_step_campaignId_stepId_idx" ON "lead_step"("campaignId", "stepId");

-- CreateIndex
CREATE UNIQUE INDEX "lead_step_leadId_stepId_key" ON "lead_step"("leadId", "stepId");

-- CreateIndex
CREATE INDEX "sequence_lead_campaignId_stepId_idx" ON "sequence_lead"("campaignId", "stepId");
