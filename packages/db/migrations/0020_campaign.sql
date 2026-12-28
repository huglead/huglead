-- CreateTable
CREATE TABLE "campaign" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "organizationId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "icp" TEXT NOT NULL DEFAULT '',
    "targetTitles" JSONB NOT NULL DEFAULT '[]',
    "targetIndustries" JSONB NOT NULL DEFAULT '[]',
    "targetLocations" JSONB NOT NULL DEFAULT '[]',
    "targetCompanyTypes" JSONB NOT NULL DEFAULT '[]',
    "targetCompanySizes" JSONB NOT NULL DEFAULT '[]',
    "exclusions" JSONB NOT NULL DEFAULT '[]',
    "keywords" JSONB NOT NULL DEFAULT '[]',
    "keywordSuggestions" JSONB NOT NULL DEFAULT '[]',
    "trackedEvents" JSONB,
    "campaignGoal" TEXT,
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "campaign_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "campaign_productId_fkey" FOREIGN KEY ("productId") REFERENCES "product" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "campaign_productId_status_idx" ON "campaign"("productId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "campaign_productId_name_key" ON "campaign"("productId", "name");

-- Hand-written: the first campaign of a product takes the product's id, so a row or a queued
-- message that only names a product also names its first campaign.
INSERT INTO "campaign" (
  "id", "organizationId", "productId", "name", "status", "icp", "targetTitles", "targetIndustries",
  "targetLocations", "targetCompanyTypes", "targetCompanySizes", "exclusions", "keywords",
  "keywordSuggestions", "trackedEvents", "campaignGoal", "createdAt", "updatedAt"
)
SELECT
  "id", "organizationId", "id", 'Main campaign', iif("status" = 'paused', 'paused', 'active'), "icp",
  "targetTitles", "targetIndustries", "targetLocations", "targetCompanyTypes", "targetCompanySizes",
  "exclusions", "keywords", "keywordSuggestions", "trackedEvents", "campaignGoal", "createdAt",
  "updatedAt"
FROM "product";

UPDATE "product" SET "status" = 'ready' WHERE "status" = 'paused';

-- Hand-written: Prisma cannot model a trigger. A product gets its first campaign in the statement
-- that inserts it, so neither is ever there without the other.
CREATE TRIGGER "product_first_campaign"
AFTER INSERT ON "product"
FOR EACH ROW
BEGIN
  INSERT INTO "campaign" ("id", "organizationId", "productId", "name", "createdAt", "updatedAt")
  VALUES (
    NEW."id", NEW."organizationId", NEW."id", 'Main campaign', NEW."createdAt", NEW."updatedAt"
  );
END;

-- Hand-written: Prisma would rebuild these tables, and D1 runs the DROP TABLE of a rebuild as a
-- DELETE that cascades into their children.
ALTER TABLE "lead" ADD COLUMN "campaignId" TEXT REFERENCES "campaign" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "product_query" ADD COLUMN "campaignId" TEXT REFERENCES "campaign" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "signal_grade" ADD COLUMN "campaignId" TEXT REFERENCES "campaign" ("id") ON DELETE CASCADE ON UPDATE CASCADE;

UPDATE "lead" SET "campaignId" = "productId";
UPDATE "product_query" SET "campaignId" = "productId";
UPDATE "signal_grade" SET "campaignId" = "productId";

-- DropIndex
DROP INDEX "product_query_productId_queryId_key";

-- DropIndex
DROP INDEX "signal_grade_productId_signalId_key";

-- CreateIndex
CREATE INDEX "lead_campaignId_status_idx" ON "lead"("campaignId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "product_query_campaignId_queryId_key" ON "product_query"("campaignId", "queryId");

-- CreateIndex
CREATE UNIQUE INDEX "signal_grade_campaignId_signalId_key" ON "signal_grade"("campaignId", "signalId");

-- CreateIndex
CREATE INDEX "signal_grade_productId_signalId_idx" ON "signal_grade"("productId", "signalId");
