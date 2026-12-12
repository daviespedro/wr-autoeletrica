BEGIN;

CREATE TABLE IF NOT EXISTS wr.request_receipts (
  actor INTEGER NOT NULL REFERENCES wr.users(id),
  scope TEXT NOT NULL,
  request_key TEXT NOT NULL,
  digest TEXT NOT NULL,
  response TEXT NOT NULL,
  PRIMARY KEY (actor, scope, request_key)
);

ALTER TABLE wr.request_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON wr.request_receipts FROM PUBLIC, anon, authenticated;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wr_app') THEN
    GRANT SELECT, INSERT ON wr.request_receipts TO wr_app;
    DROP POLICY IF EXISTS request_receipts_app ON wr.request_receipts;
    CREATE POLICY request_receipts_app ON wr.request_receipts FOR ALL TO wr_app
      USING (true) WITH CHECK (true);
  END IF;
END $$;

COMMIT;
