-- CreateTable
CREATE TABLE "content_settings" (
    "organizationId" TEXT NOT NULL PRIMARY KEY,
    "isOn" BOOLEAN NOT NULL DEFAULT true,
    "newsRequestedAt" DATETIME,
    "newsFetchedAt" DATETIME,
    "newsFailedAt" DATETIME,
    CONSTRAINT "content_settings_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "news_story" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "organizationId" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "vendorStoryId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "publisher" TEXT NOT NULL,
    "publishedAt" DATETIME NOT NULL,
    "photoKey" TEXT,
    "photoPendingUntil" DATETIME,
    "article" TEXT,
    "rank" INTEGER NOT NULL,
    "fetchedAt" DATETIME NOT NULL,
    CONSTRAINT "news_story_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "news_story_organizationId_fetchedAt_rank_idx" ON "news_story"("organizationId", "fetchedAt", "rank");

-- CreateIndex
CREATE INDEX "news_story_fetchedAt_idx" ON "news_story"("fetchedAt");

-- CreateIndex
CREATE UNIQUE INDEX "news_story_organizationId_url_key" ON "news_story"("organizationId", "url");
