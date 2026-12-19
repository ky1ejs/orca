-- The change feed (docs/decisions/0024-change-feed.md): a head row per workspace
-- that numbers its events, and the events themselves, kept a week.

-- CreateTable
CREATE TABLE "ChangeFeedHead" (
    "workspaceId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,

    CONSTRAINT "ChangeFeedHead_pkey" PRIMARY KEY ("workspaceId")
);

-- CreateTable
CREATE TABLE "ChangeEvent" (
    "workspaceId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "eventType" "WebhookEventType" NOT NULL,
    "taskId" TEXT,
    "projectId" TEXT,
    "decisionId" TEXT,
    "data" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChangeEvent_pkey" PRIMARY KEY ("workspaceId","seq")
);

-- CreateIndex
CREATE INDEX "ChangeEvent_createdAt_idx" ON "ChangeEvent"("createdAt");

-- AddForeignKey
ALTER TABLE "ChangeFeedHead" ADD CONSTRAINT "ChangeFeedHead_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChangeEvent" ADD CONSTRAINT "ChangeEvent_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "ChangeFeedHead"("workspaceId") ON DELETE CASCADE ON UPDATE CASCADE;

-- Every existing workspace starts with a head at 0, so its first change bumps
-- a row rather than creating one (see bumpHead in src/change-feed/record.ts).
INSERT INTO "ChangeFeedHead" ("workspaceId", "seq") SELECT "id", 0 FROM "Workspace";
