BEGIN;
ALTER TABLE wr.services ADD COLUMN IF NOT EXISTS started_at TEXT;
CREATE INDEX IF NOT EXISTS services_progress ON wr.services(status, started_at);
COMMIT;
