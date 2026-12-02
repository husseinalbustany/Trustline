-- Security review 29, L3: the names a meeting's minutes were sent with,
-- which the chair signs, so that renaming someone meanwhile does not block
-- the signature. Written by hand, unnumbered; to be numbered and
-- registered. Safe to repeat. Covered by the grant on the whole table.
ALTER TABLE "committee_meetings" ADD COLUMN IF NOT EXISTS "sent_names" jsonb;
