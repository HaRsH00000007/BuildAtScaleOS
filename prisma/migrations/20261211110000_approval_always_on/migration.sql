-- Reviewer approval is always on (live test, Dec 2026): the Settings toggle was removed.
UPDATE "OrgSettings" SET "taskApprovalRequired" = true;
