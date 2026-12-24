-- CreateTable
CREATE TABLE "ProjectAttachment" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "filename" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "byteSize" INTEGER NOT NULL,
    "storageKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProjectAttachment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttachmentUpload" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "targetType" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "filename" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "byteSize" INTEGER NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "attachmentId" TEXT,

    CONSTRAINT "AttachmentUpload_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttachmentGarbage" (
    "storageKey" TEXT NOT NULL,
    "after" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AttachmentGarbage_pkey" PRIMARY KEY ("storageKey")
);

-- CreateIndex
CREATE UNIQUE INDEX "ProjectAttachment_storageKey_key" ON "ProjectAttachment"("storageKey");

-- CreateIndex
CREATE INDEX "ProjectAttachment_projectId_idx" ON "ProjectAttachment"("projectId");

-- CreateIndex
CREATE INDEX "AttachmentUpload_expiresAt_idx" ON "AttachmentUpload"("expiresAt");

-- CreateIndex
CREATE INDEX "AttachmentGarbage_after_idx" ON "AttachmentGarbage"("after");

-- AddForeignKey
ALTER TABLE "ProjectAttachment" ADD CONSTRAINT "ProjectAttachment_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Include cascades and historical images. A rollback also cancels cleanup.
CREATE FUNCTION queue_attachment_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO "AttachmentGarbage" ("storageKey","after") VALUES (OLD."storageKey",CURRENT_TIMESTAMP)
 ON CONFLICT DO NOTHING;
 RETURN OLD;
END $$;

CREATE TRIGGER delete_project_image AFTER DELETE ON "ProjectAttachment"
 FOR EACH ROW EXECUTE FUNCTION queue_attachment_delete();
CREATE TRIGGER delete_task_image AFTER DELETE ON "TaskAttachment"
 FOR EACH ROW EXECUTE FUNCTION queue_attachment_delete();
CREATE TRIGGER delete_message_image AFTER DELETE ON "MessageImage"
 FOR EACH ROW EXECUTE FUNCTION queue_attachment_delete();
