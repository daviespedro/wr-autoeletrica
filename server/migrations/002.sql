ALTER TABLE fiscal ADD COLUMN archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0,1));
ALTER TABLE fiscal ADD COLUMN status TEXT NOT NULL DEFAULT 'registrada' CHECK (status IN ('rascunho','registrada'));
ALTER TABLE documents ADD COLUMN archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0,1));
ALTER TABLE documents ADD COLUMN version INTEGER NOT NULL DEFAULT 1;

CREATE TABLE receipts (
  id INTEGER PRIMARY KEY,
  clientId INTEGER NOT NULL REFERENCES clients(id),
  serviceId INTEGER,
  date TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK(amount >= 0),
  method TEXT NOT NULL,
  description TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'rascunho' CHECK(status IN ('rascunho','emitido','cancelado')),
  snapshot TEXT,
  issuedAt TEXT, issuedBy INTEGER REFERENCES users(id),
  canceledAt TEXT, canceledBy INTEGER REFERENCES users(id), cancelReason TEXT,
  updatedAt TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1,
  FOREIGN KEY(serviceId,clientId) REFERENCES services(id,clientId)
) STRICT;
CREATE INDEX receipts_client ON receipts(clientId,date DESC,id DESC);
