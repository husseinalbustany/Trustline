-- Committee packs: the trigger of 0087 guards updates only. That a pack is
-- never deleted is the grants' (the application has no DELETE on
-- report_packs), as for measure_snapshots; the owner, which removes a
-- client's data at the end of its contract and test clients after a run,
-- is not refused. Safe to repeat.
CREATE OR REPLACE TRIGGER "report_packs_sent_content_fixed"
BEFORE UPDATE ON "report_packs"
FOR EACH ROW EXECUTE FUNCTION "report_packs_keep_sent_content"();
