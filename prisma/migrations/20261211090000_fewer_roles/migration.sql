-- Only Employee and Management are in use (live test, Dec 2026). The other roles go, but only when nobody holds them,
-- so nobody loses or gains access by this migration.
DELETE FROM "Role" r
WHERE r."name" IN ('HR', 'Manager', 'Operations', 'Team Lead', 'Test Manager')
  AND NOT EXISTS (SELECT 1 FROM "User" u WHERE u."roleId" = r."id");
