-- A check that finds an action not effective, with nothing more to be done
-- (quality review 7, decision 1): its source's managers are told, by email
-- at once. Written by hand, unnumbered; to be numbered and registered. Safe
-- to repeat. The kind is about an action (`action_id`), so
-- `notifications_about_one_thing` needs no change.
ALTER TYPE "public"."notification_kind" ADD VALUE IF NOT EXISTS 'action_not_effective' BEFORE 'risk_step_assigned';
