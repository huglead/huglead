-- CreateTable
CREATE TABLE "content_post" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "organizationId" TEXT NOT NULL,
    "storyId" TEXT NOT NULL,
    "createdById" TEXT,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "scheduledAt" DATETIME NOT NULL,
    "hasStoryLink" BOOLEAN NOT NULL DEFAULT true,
    "discardedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "content_post_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "user" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "content_post_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "content_post_storyId_fkey" FOREIGN KEY ("storyId") REFERENCES "news_story" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "content_version" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "postId" TEXT NOT NULL,
    "network" TEXT NOT NULL,
    "writing" TEXT NOT NULL DEFAULT 'writing',
    "writingStartedAt" DATETIME NOT NULL,
    "text" TEXT NOT NULL DEFAULT '',
    CONSTRAINT "content_version_postId_fkey" FOREIGN KEY ("postId") REFERENCES "content_post" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "content_post_organizationId_createdAt_idx" ON "content_post"("organizationId", "createdAt");

-- CreateIndex
CREATE INDEX "content_post_storyId_idx" ON "content_post"("storyId");

-- CreateIndex
CREATE INDEX "content_post_createdById_idx" ON "content_post"("createdById");

-- CreateIndex
CREATE INDEX "content_post_discardedAt_idx" ON "content_post"("discardedAt");

-- CreateIndex
CREATE UNIQUE INDEX "content_version_postId_network_key" ON "content_version"("postId", "network");
