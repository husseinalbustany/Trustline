-- Run once, when the database is first created (security review 34, M5):
-- every statement of the owner role is logged. The owner runs migrations and
-- one-off tasks only; the API's roles are not affected. On an existing
-- installation, run this once by hand (deploy/README.md, "Logs").
ALTER ROLE trustline SET log_statement = 'all';
