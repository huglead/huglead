-- Hand-written: Prisma would rebuild these tables, and D1 runs the DROP TABLE of a rebuild as a
-- DELETE that cascades into their children.
ALTER TABLE "campaign" ADD COLUMN "messageMode" TEXT NOT NULL DEFAULT 'ai';
ALTER TABLE "campaign" ADD COLUMN "tone" TEXT;
ALTER TABLE "campaign" ADD COLUMN "voice" TEXT NOT NULL DEFAULT '';
ALTER TABLE "campaign" ADD COLUMN "painPoints" JSONB NOT NULL DEFAULT '[]';

-- "updatedAt" stays: where it equals "createdAt", nobody has changed the campaign yet.
UPDATE "campaign" SET ("messageMode", "tone", "voice", "painPoints") = (
  SELECT p."messageMode", p."tone", p."voice", p."painPoints"
  FROM "product" p WHERE p."id" = "campaign"."productId"
);

ALTER TABLE "message_template" ADD COLUMN "campaignId" TEXT REFERENCES "campaign" ("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The first campaign has the product's id.
UPDATE "message_template" SET "campaignId" = "productId";

-- DropIndex
DROP INDEX "message_template_productId_channel_key";

-- CreateIndex
CREATE UNIQUE INDEX "message_template_campaignId_channel_key" ON "message_template"("campaignId", "channel");

-- A copy keeps "version" and "updatedAt": a higher version would write every message again, and a
-- newer date would try a failed one again.
INSERT INTO "message_template" (
  "id", "organizationId", "productId", "campaignId", "channel", "text", "instructions",
  "fixedText", "fixedSubject", "version", "createdAt", "updatedAt"
)
SELECT
  lower(hex(randomblob(16))), t."organizationId", t."productId", c."id", t."channel", t."text",
  t."instructions", t."fixedText", t."fixedSubject", t."version", t."createdAt", t."updatedAt"
FROM "campaign" c
JOIN "message_template" t ON t."campaignId" = c."productId"
WHERE c."id" <> c."productId";

-- Hand-written: Prisma cannot model a trigger. A campaign gets a copy of the first one's templates
-- in the statement that inserts it, because without templates it would never get a message.
CREATE TRIGGER "campaign_templates"
AFTER INSERT ON "campaign"
FOR EACH ROW
WHEN NEW."id" <> NEW."productId"
BEGIN
  INSERT INTO "message_template" (
    "id", "organizationId", "productId", "campaignId", "channel", "text", "instructions",
    "fixedText", "fixedSubject", "version", "createdAt", "updatedAt"
  )
  SELECT
    lower(hex(randomblob(16))), t."organizationId", t."productId", NEW."id", t."channel",
    t."text", t."instructions", t."fixedText", t."fixedSubject", t."version", t."createdAt",
    t."updatedAt"
  FROM "message_template" t WHERE t."campaignId" = NEW."productId";
END;

-- Hand-written, and only for the api that still runs while this is applied: it names no campaign,
-- and its ON CONFLICT DO NOTHING no longer sees a channel that is there already.
CREATE TRIGGER "message_template_first_campaign"
AFTER INSERT ON "message_template"
FOR EACH ROW
WHEN NEW."campaignId" IS NULL
BEGIN
  UPDATE OR IGNORE "message_template" SET "campaignId" = NEW."productId" WHERE "id" = NEW."id";
  DELETE FROM "message_template" WHERE "id" = NEW."id" AND "campaignId" IS NULL;
END;

-- Kept with a default, because the running api still writes it when it creates a product.
ALTER TABLE "product" ADD COLUMN "newPainPoints" JSONB NOT NULL DEFAULT '[]';
UPDATE "product" SET "newPainPoints" = "painPoints";
ALTER TABLE "product" DROP COLUMN "painPoints";
ALTER TABLE "product" RENAME COLUMN "newPainPoints" TO "painPoints";
