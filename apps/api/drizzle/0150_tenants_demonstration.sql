-- Whether a client's records are invented, for a demonstration
-- (docs/specs/demonstration-clients.md). False for every client there is:
-- none is one until Trustline's staff or a seed says so. The platform role
-- may already update every column of tenants (0003); the application role
-- is given no update of it, so a client can never unmark itself.
ALTER TABLE "tenants" ADD COLUMN "demonstration" boolean DEFAULT false NOT NULL;
