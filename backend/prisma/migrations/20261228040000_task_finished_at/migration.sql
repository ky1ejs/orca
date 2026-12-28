BEGIN;

ALTER TABLE "Task" ADD COLUMN "finishedAt" TIMESTAMP(3);

-- Recover the latest transition into the current finished status when there is
-- an audit row. For older imports and direct inserts, use the last known edit.
UPDATE "Task" AS task
SET "finishedAt" = COALESCE((
  SELECT MAX(event."createdAt")
  FROM "AuditEvent" AS event
  WHERE event."entityType" = 'TASK'
    AND event."entityId" = task.id
    AND event."workspaceId" = task."workspaceId"
    AND event.changes @> jsonb_build_array(jsonb_build_object(
      'field', 'status', 'newValue', task.status::text
    ))
), task."updatedAt")
WHERE task.status IN ('DONE', 'CANCELLED');

-- Both user edits and GitHub events can change status. Keep its timestamp with
-- the task so later edits and pull request changes cannot reorder Done.
CREATE FUNCTION "trackTaskFinishedAt"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status NOT IN ('DONE', 'CANCELLED') THEN
    NEW."finishedAt" := NULL;
  ELSIF TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status THEN
    NEW."finishedAt" := clock_timestamp() AT TIME ZONE 'UTC';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "trackTaskFinishedAt" BEFORE INSERT OR UPDATE OF status
ON "Task" FOR EACH ROW EXECUTE FUNCTION "trackTaskFinishedAt"();

COMMIT;
