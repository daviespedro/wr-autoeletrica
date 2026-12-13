BEGIN;
ALTER TABLE wr.clients ADD COLUMN IF NOT EXISTS whatsapp_phone TEXT;

CREATE TABLE IF NOT EXISTS wr.whatsapp_notices (
  kind TEXT NOT NULL CHECK (kind IN ('service', 'fiscal')),
  target INTEGER NOT NULL,
  client_id INTEGER NOT NULL REFERENCES wr.clients(id),
  phone TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  attempts INTEGER NOT NULL DEFAULT 0,
  next_at BIGINT NOT NULL,
  provider_id TEXT,
  PRIMARY KEY (kind, target)
);
CREATE INDEX IF NOT EXISTS whatsapp_notices_pending ON wr.whatsapp_notices(status, next_at);
ALTER TABLE wr.whatsapp_notices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON wr.whatsapp_notices FROM PUBLIC, anon, authenticated;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wr_app') THEN
    GRANT SELECT, INSERT, UPDATE ON wr.whatsapp_notices TO wr_app;
    DROP POLICY IF EXISTS whatsapp_app ON wr.whatsapp_notices;
    CREATE POLICY whatsapp_app ON wr.whatsapp_notices FOR ALL TO wr_app
      USING (true) WITH CHECK (true);
  END IF;
END $$;
COMMIT;
