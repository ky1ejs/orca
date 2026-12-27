CREATE TYPE "DecisionKind" AS ENUM ('CHOOSE', 'APPROVE', 'DO', 'CHECK');

ALTER TABLE "Decision"
  ADD COLUMN "title" TEXT,
  ADD COLUMN "kind" "DecisionKind";
