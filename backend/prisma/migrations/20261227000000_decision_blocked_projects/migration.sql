CREATE TABLE "_DecisionBlockedProjects" (
    "A" TEXT NOT NULL,
    "B" TEXT NOT NULL,
    CONSTRAINT "_DecisionBlockedProjects_AB_pkey" PRIMARY KEY ("A","B")
);

CREATE INDEX "_DecisionBlockedProjects_B_index" ON "_DecisionBlockedProjects"("B");

ALTER TABLE "_DecisionBlockedProjects" ADD CONSTRAINT "_DecisionBlockedProjects_A_fkey" FOREIGN KEY ("A") REFERENCES "Decision"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "_DecisionBlockedProjects" ADD CONSTRAINT "_DecisionBlockedProjects_B_fkey" FOREIGN KEY ("B") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
