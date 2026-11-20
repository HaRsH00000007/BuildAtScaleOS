-- Weekly client reports and the Inbox read marker (UI handoff). Additive only.

-- CreateEnum
CREATE TYPE "ClientReportStatus" AS ENUM ('DRAFT', 'SCHEDULED', 'SEND_NOW', 'SENT');

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "inboxReadAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "ClientReport" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "weekStart" TIMESTAMP(3) NOT NULL,
    "summary" TEXT,
    "excludedTaskIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "includedTaskIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "recipientIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "recipientsSet" BOOLEAN NOT NULL DEFAULT false,
    "status" "ClientReportStatus" NOT NULL DEFAULT 'DRAFT',
    "content" JSONB,
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ClientReport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ClientReport_clientId_weekStart_key" ON "ClientReport"("clientId", "weekStart");

-- AddForeignKey
ALTER TABLE "ClientReport" ADD CONSTRAINT "ClientReport_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientReport" ADD CONSTRAINT "ClientReport_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

