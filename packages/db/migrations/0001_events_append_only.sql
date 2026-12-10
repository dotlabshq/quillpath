-- The event log is append-only (invariant 5). The only change allowed after
-- insert is setting `undone_by` once, when the event's command is undone.
CREATE TRIGGER `events_no_delete` BEFORE DELETE ON `events`
BEGIN
  SELECT RAISE(ABORT, 'events are append-only');
END;
--> statement-breakpoint
CREATE TRIGGER `events_only_undone_by` BEFORE UPDATE ON `events`
WHEN old.undone_by IS NOT NULL
  OR new.undone_by IS NULL
  OR new.org_id IS NOT old.org_id
  OR new.seq IS NOT old.seq
  OR new.id IS NOT old.id
  OR new.command_id IS NOT old.command_id
  OR new.actor IS NOT old.actor
  OR new.actor_type IS NOT old.actor_type
  OR new.entity_type IS NOT old.entity_type
  OR new.entity_id IS NOT old.entity_id
  OR new.action IS NOT old.action
  OR new.before IS NOT old.before
  OR new.after IS NOT old.after
  OR new.created_at IS NOT old.created_at
BEGIN
  SELECT RAISE(ABORT, 'events are append-only: only undone_by may be set, once');
END;
