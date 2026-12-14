-- When a pull request was last linked to or unlinked from the task.
ALTER TABLE "Task" ADD COLUMN "pullRequestsChangedAt" TIMESTAMP(3);
