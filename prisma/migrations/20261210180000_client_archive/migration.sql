-- Client archive (live test, Dec 2026): test clients or ones added by mistake can be put away.
ALTER TABLE "Client" ADD COLUMN "archivedAt" TIMESTAMP(3);
