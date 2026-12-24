-- CreateTable
CREATE TABLE "MessageImage" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "filename" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "byteSize" INTEGER NOT NULL,
    "storageKey" TEXT NOT NULL,
    "commentId" TEXT,
    "decisionId" TEXT,
    "answeredAt" TIMESTAMP(3),

    CONSTRAINT "MessageImage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MessageImage_storageKey_key" ON "MessageImage"("storageKey");

-- CreateIndex
CREATE INDEX "MessageImage_commentId_idx" ON "MessageImage"("commentId");

-- CreateIndex
CREATE INDEX "MessageImage_decisionId_answeredAt_idx" ON "MessageImage"("decisionId", "answeredAt");

-- AddForeignKey
ALTER TABLE "MessageImage" ADD CONSTRAINT "MessageImage_commentId_fkey" FOREIGN KEY ("commentId") REFERENCES "Comment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MessageImage" ADD CONSTRAINT "MessageImage_decisionId_fkey" FOREIGN KEY ("decisionId") REFERENCES "Decision"("id") ON DELETE CASCADE ON UPDATE CASCADE;
