-- Deadline agreement (live test, Dec 2026): the assignee confirms the deadline or asks for another date once.
ALTER TYPE "ReviewOutcome" ADD VALUE 'INCOMPLETE';
ALTER TYPE "TaskEventKind" ADD VALUE 'DEADLINE';

ALTER TABLE "Task" ADD COLUMN "dateAskedAt" TIMESTAMP(3),
ADD COLUMN "dateAgreedAt" TIMESTAMP(3),
ADD COLUMN "proposedDeadline" TIMESTAMP(3),
ADD COLUMN "proposedTime" TEXT,
ADD COLUMN "proposedReason" TEXT,
ADD COLUMN "proposedAt" TIMESTAMP(3),
ADD COLUMN "proposalMoreTime" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "extensionCount" INTEGER NOT NULL DEFAULT 0;
