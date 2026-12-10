-- Edit, delete and the brief (live test, Dec 2026): soft Cancelled with restore, and brief history in Activity.
ALTER TYPE "TaskStatus" ADD VALUE 'CANCELLED';
ALTER TYPE "TaskEventKind" ADD VALUE 'BRIEF';

ALTER TABLE "Task" ADD COLUMN "cancelledAt" TIMESTAMP(3),
ADD COLUMN "cancelReason" TEXT,
ADD COLUMN "cancelledFrom" "TaskStatus";
