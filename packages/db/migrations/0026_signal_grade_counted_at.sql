-- AlterTable
ALTER TABLE "signal_grade" ADD COLUMN "countedAt" DATETIME;

-- Hand-written: every lead so far was counted for the search of the post that made it.
UPDATE "signal_grade" SET "countedAt" = "gradedAt" WHERE "id" IN (
  SELECT (
    SELECT g."id" FROM "signal_grade" g
    JOIN "signal" s ON s."id" = g."signalId"
    WHERE g."leadId" = l."id" AND g."gradedAt" <= l."createdAt"
    ORDER BY g."gradedAt" DESC, s."postedAt" ASC
    LIMIT 1
  )
  FROM "lead" l
);
