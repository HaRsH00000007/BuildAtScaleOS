-- Task types are one flat list (live test, Dec 2026): the department becomes optional and deleting a department keeps its types.
-- DropForeignKey
ALTER TABLE "TaskType" DROP CONSTRAINT "TaskType_departmentId_fkey";

-- AlterTable
ALTER TABLE "TaskType" ALTER COLUMN "departmentId" DROP NOT NULL;

-- AddForeignKey
ALTER TABLE "TaskType" ADD CONSTRAINT "TaskType_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE SET NULL ON UPDATE CASCADE;

