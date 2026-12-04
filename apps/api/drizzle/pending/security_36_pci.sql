-- Security review 36, L2: a control check occurrence's signature is this
-- client's own, as every other signed table's is: a composite foreign key
-- (tenant_id, signature_id) to signatures. Written by hand from a generated
-- probe, unnumbered; to be numbered and registered. Safe to repeat.
--> statement-breakpoint
ALTER TABLE "control_check_occurrences" DROP CONSTRAINT IF EXISTS "control_check_occurrences_signature_fk";
--> statement-breakpoint
ALTER TABLE "control_check_occurrences" ADD CONSTRAINT "control_check_occurrences_signature_fk" FOREIGN KEY ("tenant_id","signature_id") REFERENCES "public"."signatures"("tenant_id","id") ON DELETE no action ON UPDATE no action;
