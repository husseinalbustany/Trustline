-- Per-client mail delivery (docs/specs/email.md, "Per-client mail
-- delivery"): what the application and the admin portal may do on the
-- tables of migration 0145. Connections are Trustline's: the admin portal
-- writes them, the application reads them (a connection names the variable
-- its credential is in, never the credential). A client's mail settings are
-- written by the portal alone; the application reads them to send. Nothing
-- the release running from before this migration does is refused: it reads
-- neither table. Every statement is safe to repeat.
GRANT SELECT ON "mail_connections" TO trustline_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "mail_connections" TO trustline_platform;--> statement-breakpoint
GRANT SELECT ON "mail_client_settings" TO trustline_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "mail_client_settings" TO trustline_platform;
