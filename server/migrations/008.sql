ALTER TABLE clients ADD COLUMN whatsapp_phone TEXT;

CREATE TABLE whatsapp_notices (
  kind TEXT NOT NULL CHECK (kind IN ('service', 'fiscal')),
  target INTEGER NOT NULL,
  client_id INTEGER NOT NULL REFERENCES clients(id),
  phone TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  attempts INTEGER NOT NULL DEFAULT 0,
  next_at INTEGER NOT NULL,
  provider_id TEXT,
  PRIMARY KEY (kind, target)
) STRICT;
CREATE INDEX whatsapp_notices_pending ON whatsapp_notices(status, next_at);
