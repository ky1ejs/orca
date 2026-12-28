ALTER TABLE "User" ADD COLUMN "lastHomeVisitAt" TIMESTAMP(3);
ALTER TABLE "PullRequest" ADD COLUMN "mergedAt" TIMESTAMP(3);

CREATE INDEX "Task_projectId_idx" ON "Task"("projectId");
CREATE INDEX "PullRequest_workspaceId_mergedAt_idx" ON "PullRequest"("workspaceId", "mergedAt");
