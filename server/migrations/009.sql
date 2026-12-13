ALTER TABLE services ADD COLUMN started_at TEXT;
CREATE INDEX services_progress ON services(status, started_at);
