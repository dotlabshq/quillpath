-- Webhook events written before 0.3.3 hold a webhook's full url, which is a credential
-- (a Slack or Zapier url), and the change feed serves them to every reader (security
-- review M4). Keep only the origin (scheme://host[:port]), as new events do. This is the
-- one rewrite of the log: the append-only trigger is lifted for it and put back as it was.
DROP TRIGGER `events_only_undone_by`;
--> statement-breakpoint
UPDATE `events` SET `before` = json_set(`before`, '$.url', (
  SELECT CASE
    WHEN u IS NULL OR instr(u, '://') = 0 THEN ''
    ELSE lower(substr(u, 1, instr(u, '://') + 2)) || lower(
      CASE WHEN instr(hp, '@') > 0 THEN substr(hp, instr(hp, '@') + 1) ELSE hp END)
  END
  FROM (
    SELECT u, CASE instr(r, '/') WHEN 0 THEN r ELSE substr(r, 1, instr(r, '/') - 1) END AS hp
    FROM (
      SELECT u, replace(replace(substr(u, instr(u, '://') + 3), '?', '/'), '#', '/') AS r
      FROM (SELECT json_extract(events.before, '$.url') AS u)
    )
  )
))
WHERE `entity_type` = 'webhook' AND `before` IS NOT NULL AND json_extract(`before`, '$.url') IS NOT NULL;
--> statement-breakpoint
UPDATE `events` SET `after` = json_set(`after`, '$.url', (
  SELECT CASE
    WHEN u IS NULL OR instr(u, '://') = 0 THEN ''
    ELSE lower(substr(u, 1, instr(u, '://') + 2)) || lower(
      CASE WHEN instr(hp, '@') > 0 THEN substr(hp, instr(hp, '@') + 1) ELSE hp END)
  END
  FROM (
    SELECT u, CASE instr(r, '/') WHEN 0 THEN r ELSE substr(r, 1, instr(r, '/') - 1) END AS hp
    FROM (
      SELECT u, replace(replace(substr(u, instr(u, '://') + 3), '?', '/'), '#', '/') AS r
      FROM (SELECT json_extract(events.after, '$.url') AS u)
    )
  )
))
WHERE `entity_type` = 'webhook' AND `after` IS NOT NULL AND json_extract(`after`, '$.url') IS NOT NULL;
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
