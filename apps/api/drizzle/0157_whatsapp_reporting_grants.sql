-- WhatsApp and voice reporting (docs/specs/whatsapp-reporting.md): what the
-- application and the admin portal may do on the tables of migration 0156.
-- A client's number is written by Trustline's staff; the application reads
-- every client's number (a message names the number before any client is
-- known) and changes only its own client's anonymous setting. The rest is
-- the client's own, within its isolation. Nothing the release running from
-- before this migration does is refused: it reads none of these tables.
-- Every statement is safe to repeat.
GRANT SELECT, UPDATE ON "whatsapp_channels" TO trustline_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "whatsapp_channels" TO trustline_platform;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "whatsapp_numbers" TO trustline_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "whatsapp_link_codes" TO trustline_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "whatsapp_reports" TO trustline_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "whatsapp_messages" TO trustline_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "whatsapp_outbox" TO trustline_app;
