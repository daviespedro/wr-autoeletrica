BEGIN;

CREATE TABLE IF NOT EXISTS wr.cash_password (
  id INTEGER PRIMARY KEY CHECK(id=1),
  hash TEXT NOT NULL
);

ALTER TABLE wr.cash_password ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON wr.cash_password FROM PUBLIC, anon, authenticated;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wr_app') THEN
    GRANT SELECT, INSERT, UPDATE ON wr.cash_password TO wr_app;
    DROP POLICY IF EXISTS cash_password_app ON wr.cash_password;
    CREATE POLICY cash_password_app ON wr.cash_password FOR ALL TO wr_app
      USING (true) WITH CHECK (true);
  END IF;
END $$;

COMMIT;
