-- Quality review 9, B1: the incident kept records each report joined to it
-- and separated from it again, on its own timeline. Written by hand,
-- unnumbered; to be numbered and registered. Safe to repeat. The new
-- values are not used in this file.
ALTER TYPE "public"."incident_event_kind" ADD VALUE IF NOT EXISTS 'duplicate_joined';--> statement-breakpoint
ALTER TYPE "public"."incident_event_kind" ADD VALUE IF NOT EXISTS 'duplicate_separated';
