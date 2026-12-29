-- Hand-written: Prisma would rebuild the table, and D1 runs the DROP TABLE of a rebuild as a DELETE
-- that cascades into its children. The api that still runs meanwhile uses none of these.
ALTER TABLE "product" DROP COLUMN "exclusions";
ALTER TABLE "product" DROP COLUMN "messageMode";
ALTER TABLE "product" DROP COLUMN "painPoints";
ALTER TABLE "product" DROP COLUMN "tone";
ALTER TABLE "product" DROP COLUMN "voice";

DROP TRIGGER "message_template_first_campaign";
