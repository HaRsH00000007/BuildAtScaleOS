-- Aligns the app with the Buildatscale OS UI handoff (buildatscale-os-ui.zip). Additive only: new statuses, review
-- rounds, comments, asset formats, client contacts and shared projects.

-- CreateEnum
CREATE TYPE "NotifyChannel" AS ENUM ('WHATSAPP', 'EMAIL', 'OFF');

-- CreateEnum
CREATE TYPE "ReviewOutcome" AS ENUM ('APPROVED', 'CHANGES', 'CLIENT_REVIEW');

-- AlterEnum
ALTER TYPE "TaskStatus" ADD VALUE 'CLIENT_REVIEW';

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "calendarSync" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "morningSummary" "NotifyChannel" NOT NULL DEFAULT 'OFF',
ADD COLUMN     "notifyMe" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "Client" ADD COLUMN     "accountLeadId" TEXT,
ADD COLUMN     "code" TEXT,
ADD COLUMN     "reportByEmail" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "reportByWhatsapp" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "reportsPaused" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Task" ADD COLUMN     "assetFormat" TEXT,
ADD COLUMN     "hideFromClientReport" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "ClientContact" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "role" TEXT,
    "email" TEXT,
    "whatsapp" TEXT,
    "getsReport" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClientContact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProjectClient" (
    "projectId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,

    CONSTRAINT "ProjectClient_pkey" PRIMARY KEY ("projectId","clientId")
);

-- CreateTable
CREATE TABLE "ReviewRound" (
    "id" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "round" INTEGER NOT NULL,
    "link" TEXT,
    "note" TEXT,
    "submittedById" TEXT NOT NULL,
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "outcome" "ReviewOutcome",
    "feedback" TEXT,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),

    CONSTRAINT "ReviewRound_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TaskComment" (
    "id" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TaskComment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AssetFormat" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AssetFormat_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ClientContact_clientId_idx" ON "ClientContact"("clientId");

-- CreateIndex
CREATE INDEX "ProjectClient_clientId_idx" ON "ProjectClient"("clientId");

-- CreateIndex
CREATE UNIQUE INDEX "ReviewRound_taskId_round_key" ON "ReviewRound"("taskId", "round");

-- CreateIndex
CREATE INDEX "TaskComment_taskId_createdAt_idx" ON "TaskComment"("taskId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "AssetFormat_name_key" ON "AssetFormat"("name");

-- CreateIndex
CREATE UNIQUE INDEX "Client_code_key" ON "Client"("code");

-- AddForeignKey
ALTER TABLE "Client" ADD CONSTRAINT "Client_accountLeadId_fkey" FOREIGN KEY ("accountLeadId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientContact" ADD CONSTRAINT "ClientContact_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectClient" ADD CONSTRAINT "ProjectClient_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectClient" ADD CONSTRAINT "ProjectClient_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReviewRound" ADD CONSTRAINT "ReviewRound_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReviewRound" ADD CONSTRAINT "ReviewRound_submittedById_fkey" FOREIGN KEY ("submittedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReviewRound" ADD CONSTRAINT "ReviewRound_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskComment" ADD CONSTRAINT "TaskComment_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskComment" ADD CONSTRAINT "TaskComment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Asset formats offered on the task form (Settings › Lists).
INSERT INTO "AssetFormat" ("id", "name") VALUES
    ('AF_THUMBNAIL', 'Thumbnail / Key Art'),
    ('AF_REEL', '9:16 Short/Reel'),
    ('AF_LONGFORM', '16:9 Longform/YouTube'),
    ('AF_CAROUSEL', '1:1 Social Carousel'),
    ('AF_MOTION', 'Motion Graphics / VFX'),
    ('AF_STATIC', 'Static Display / Ad Creative')
ON CONFLICT ("name") DO NOTHING;

-- The handoff's blocker list adds "Feedback delay" to the reasons the first migration inserted.
INSERT INTO "BlockerType" ("id", "name")
SELECT 'FEEDBACK_DELAY', 'Feedback delay'
WHERE NOT EXISTS (SELECT 1 FROM "BlockerType" WHERE lower("name") = 'feedback delay');

-- Each client's existing single contact becomes its first contact in the new list.
INSERT INTO "ClientContact" ("id", "clientId", "name", "email", "whatsapp")
SELECT 'CC_' || "id", "id", "contactName", "email", "phone"
FROM "Client"
WHERE "contactName" IS NOT NULL AND btrim("contactName") <> '';
