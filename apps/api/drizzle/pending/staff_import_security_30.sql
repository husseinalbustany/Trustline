-- Staff import after security review 30 (M1, decision 6). Written by hand
-- from a generated probe; unnumbered, to be numbered and registered. Every
-- statement is safe to repeat.

-- 1. One person per employee number in a client (M1): the job-role and
-- training-record imports match people by it. Stops, naming only how many
-- numbers and clients, if duplicates exist already: they are to be put
-- right by hand (Users and roles) before this is applied again.
DO $$
DECLARE
  clashes integer;
  clients integer;
BEGIN
  SELECT count(*), count(DISTINCT "tenant_id") INTO clashes, clients
  FROM (
    SELECT "tenant_id", "employee_number" FROM "users"
    WHERE "employee_number" IS NOT NULL
    GROUP BY "tenant_id", "employee_number" HAVING count(*) > 1
  ) d;
  IF clashes > 0 THEN
    RAISE EXCEPTION 'Employee numbers held by more than one user: % number(s) in % client(s). Give each person their own number, then apply this migration again.', clashes, clients
      USING HINT = 'SELECT tenant_id, employee_number, count(*) FROM users WHERE employee_number IS NOT NULL GROUP BY 1, 2 HAVING count(*) > 1;';
  END IF;
END
$$;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "users_tenant_employee_number_key" ON "users" USING btree ("tenant_id","employee_number") WHERE "users"."employee_number" is not null;--> statement-breakpoint

-- 2. The unit code `ALL` is reserved (decision 6): in a staff import,
-- `role@all` means the whole organization. Stops the same way if a unit
-- already has it (its code cannot be changed: it is to be switched off and
-- replaced by one with another code, with Trustline's help).
DO $$
DECLARE
  taken integer;
BEGIN
  SELECT count(*) INTO taken FROM "org_units" WHERE upper("code") = 'ALL';
  IF taken > 0 THEN
    RAISE EXCEPTION 'Units coded ALL: % in all. The code is reserved; ask Trustline to recode them, then apply this migration again.', taken;
  END IF;
END
$$;--> statement-breakpoint
ALTER TABLE "org_units" DROP CONSTRAINT IF EXISTS "org_units_code_not_all";--> statement-breakpoint
ALTER TABLE "org_units" ADD CONSTRAINT "org_units_code_not_all" CHECK (upper("org_units"."code") <> 'ALL');
