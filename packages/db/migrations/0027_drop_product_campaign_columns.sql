-- Rows written by the api that was still running while 0025 was applied name no campaign. A second
-- grade of a post that the first campaign has a grade for keeps none.
UPDATE OR IGNORE "lead" SET "campaignId" = "productId" WHERE "campaignId" IS NULL;
UPDATE OR IGNORE "product_query" SET "campaignId" = "productId" WHERE "campaignId" IS NULL;
UPDATE OR IGNORE "signal_grade" SET "campaignId" = "productId" WHERE "campaignId" IS NULL;

-- Hand-written: Prisma would rebuild the table, and D1 runs the DROP TABLE of a rebuild as a DELETE
-- that cascades into its children.
ALTER TABLE "product" DROP COLUMN "campaignGoal";
ALTER TABLE "product" DROP COLUMN "icp";
ALTER TABLE "product" DROP COLUMN "keywords";
ALTER TABLE "product" DROP COLUMN "keywordSuggestions";
ALTER TABLE "product" DROP COLUMN "targetCompanySizes";
ALTER TABLE "product" DROP COLUMN "targetCompanyTypes";
ALTER TABLE "product" DROP COLUMN "targetIndustries";
ALTER TABLE "product" DROP COLUMN "targetLocations";
ALTER TABLE "product" DROP COLUMN "targetTitles";
ALTER TABLE "product" DROP COLUMN "trackedEvents";

-- Kept with a default, because the running api still writes it when it creates a product.
ALTER TABLE "product" ADD COLUMN "newExclusions" JSONB NOT NULL DEFAULT '[]';
ALTER TABLE "product" DROP COLUMN "exclusions";
ALTER TABLE "product" RENAME COLUMN "newExclusions" TO "exclusions";
