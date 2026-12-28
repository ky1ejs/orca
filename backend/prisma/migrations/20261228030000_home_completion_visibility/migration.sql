ALTER TABLE "User" ADD COLUMN "lastHomeCompletionSnapshot" TEXT;
ALTER TABLE "Project" ADD COLUMN "homeCompletionXid" BIGINT;
ALTER TABLE "PullRequest" ADD COLUMN "homeCompletionXid" BIGINT;

DROP INDEX "PullRequest_workspaceId_mergedAt_idx";
CREATE INDEX "Project_workspaceId_homeCompletionXid_idx" ON "Project"("workspaceId", "homeCompletionXid");
CREATE INDEX "PullRequest_workspaceId_homeCompletionXid_idx" ON "PullRequest"("workspaceId", "homeCompletionXid");

-- A transaction ID identifies the write, not its commit order. The Home snapshot
-- tests visibility against the full Postgres snapshot, including transactions
-- still in progress when it was taken. Use the top-level ID, even in a savepoint.
CREATE FUNCTION "trackHomeProjectCompletion"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."completedAt" IS NULL THEN
    NEW."homeCompletionXid" := NULL;
  ELSIF TG_OP = 'INSERT' OR NEW."completedAt" IS DISTINCT FROM OLD."completedAt" THEN
    NEW."homeCompletionXid" := pg_current_xact_id()::text::bigint;
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION "trackHomePullRequestCompletion"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status <> 'MERGED' OR NEW."mergedAt" IS NULL THEN
    NEW."homeCompletionXid" := NULL;
  ELSIF TG_OP = 'INSERT'
        OR NEW.status IS DISTINCT FROM OLD.status
        OR NEW."mergedAt" IS DISTINCT FROM OLD."mergedAt"
        OR NEW."workspaceId" IS DISTINCT FROM OLD."workspaceId" THEN
    NEW."homeCompletionXid" := pg_current_xact_id()::text::bigint;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "trackHomeProjectCompletion" BEFORE INSERT OR UPDATE OF "completedAt"
ON "Project" FOR EACH ROW EXECUTE FUNCTION "trackHomeProjectCompletion"();

CREATE TRIGGER "trackHomePullRequestCompletion" BEFORE INSERT OR UPDATE OF status, "mergedAt", "workspaceId"
ON "PullRequest" FOR EACH ROW EXECUTE FUNCTION "trackHomePullRequestCompletion"();
