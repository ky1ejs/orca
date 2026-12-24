-- AlterTable
ALTER TABLE "Decision" ADD COLUMN     "acknowledgedAt" TIMESTAMP(3),
ADD COLUMN     "acknowledgedById" TEXT,
ADD COLUMN     "noneOfTheOptions" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "DecisionAnswer" (
    "id" TEXT NOT NULL,
    "decisionId" TEXT NOT NULL,
    "chosenOption" TEXT,
    "chosenOptionTitle" TEXT,
    "answer" TEXT,
    "noneOfTheOptions" BOOLEAN NOT NULL DEFAULT false,
    "answeredById" TEXT,
    "answeredAt" TIMESTAMP(3) NOT NULL,
    "reopenedById" TEXT,
    "reopenedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DecisionAnswer_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DecisionAnswer_decisionId_reopenedAt_idx" ON "DecisionAnswer"("decisionId", "reopenedAt" DESC);

-- AddForeignKey
ALTER TABLE "Decision" ADD CONSTRAINT "Decision_acknowledgedById_fkey" FOREIGN KEY ("acknowledgedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DecisionAnswer" ADD CONSTRAINT "DecisionAnswer_decisionId_fkey" FOREIGN KEY ("decisionId") REFERENCES "Decision"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DecisionAnswer" ADD CONSTRAINT "DecisionAnswer_answeredById_fkey" FOREIGN KEY ("answeredById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DecisionAnswer" ADD CONSTRAINT "DecisionAnswer_reopenedById_fkey" FOREIGN KEY ("reopenedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Answers given before acknowledgement existed were already acted on by their
-- askers, so they start acknowledged rather than all coming back as new.
UPDATE "Decision"
SET "acknowledgedAt" = "answeredAt", "acknowledgedById" = "createdById"
WHERE "status" = 'ANSWERED';
