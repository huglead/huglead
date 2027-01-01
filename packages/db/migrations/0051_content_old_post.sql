-- CreateTable
CREATE TABLE "content_old_post" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "versionId" TEXT NOT NULL,
    CONSTRAINT "content_old_post_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "content_version" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "content_old_post_versionId_idx" ON "content_old_post"("versionId");
