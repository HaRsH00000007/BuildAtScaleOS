-- My performance (UI handoff): monthly appraisal snapshots, locked on the 1st. Additive only.

-- CreateTable
CREATE TABLE "PerformanceSnapshot" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "score" DOUBLE PRECISION NOT NULL,
    "tier" TEXT NOT NULL,
    "counted" INTEGER NOT NULL,
    "done" INTEGER NOT NULL,
    "late" INTEGER NOT NULL,
    "onTimeRate" DOUBLE PRECISION,
    "firstPassRate" DOUBLE PRECISION,
    "avgHours" DOUBLE PRECISION,
    "parts" JSONB NOT NULL,
    "lockedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "amendedById" TEXT,
    "amendedAt" TIMESTAMP(3),
    "amendReason" TEXT,

    CONSTRAINT "PerformanceSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PerformanceSnapshot_userId_month_key" ON "PerformanceSnapshot"("userId", "month");

-- AddForeignKey
ALTER TABLE "PerformanceSnapshot" ADD CONSTRAINT "PerformanceSnapshot_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PerformanceSnapshot" ADD CONSTRAINT "PerformanceSnapshot_amendedById_fkey" FOREIGN KEY ("amendedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

