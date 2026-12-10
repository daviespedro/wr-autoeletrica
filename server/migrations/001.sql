CREATE TABLE company (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  name TEXT NOT NULL, taxId TEXT NOT NULL, address TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '', version INTEGER NOT NULL DEFAULT 1
) STRICT;
CREATE TABLE users (
  id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
  permissions TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  password TEXT, owner INTEGER NOT NULL DEFAULT 0 CHECK (owner IN (0, 1)),
  createdAt TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1
) STRICT;
CREATE UNIQUE INDEX one_owner ON users(owner) WHERE owner=1;
CREATE TABLE sessions (
  token TEXT PRIMARY KEY, userId INTEGER NOT NULL REFERENCES users(id),
  expires INTEGER NOT NULL, cashUntil INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX sessions_user ON sessions(userId);
CREATE TABLE invitations (
  token TEXT PRIMARY KEY, userId INTEGER NOT NULL UNIQUE REFERENCES users(id),
  expires INTEGER NOT NULL
) STRICT;
CREATE TABLE attempts (
  scope TEXT PRIMARY KEY, count INTEGER NOT NULL, expires INTEGER NOT NULL
) STRICT;
CREATE TABLE audit (
  id INTEGER PRIMARY KEY, actor INTEGER REFERENCES users(id),
  action TEXT NOT NULL, target TEXT NOT NULL, createdAt TEXT NOT NULL
) STRICT;
CREATE TABLE clients (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, personType TEXT NOT NULL CHECK (personType IN ('PF', 'PJ')),
  taxId TEXT UNIQUE, phone TEXT NOT NULL, otherPhone TEXT NOT NULL, email TEXT NOT NULL,
  address TEXT NOT NULL, notes TEXT NOT NULL, archived INTEGER NOT NULL DEFAULT 0,
  createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, actor INTEGER REFERENCES users(id),
  version INTEGER NOT NULL DEFAULT 1
) STRICT;
CREATE TABLE suppliers (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, personType TEXT NOT NULL CHECK (personType IN ('PF', 'PJ')),
  taxId TEXT UNIQUE, phone TEXT NOT NULL, otherPhone TEXT NOT NULL, email TEXT NOT NULL,
  address TEXT NOT NULL, notes TEXT NOT NULL, archived INTEGER NOT NULL DEFAULT 0,
  createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, actor INTEGER REFERENCES users(id),
  version INTEGER NOT NULL DEFAULT 1
) STRICT;
CREATE TABLE parts (
  id INTEGER PRIMARY KEY, code TEXT NOT NULL COLLATE NOCASE UNIQUE, name TEXT NOT NULL, description TEXT NOT NULL,
  price INTEGER NOT NULL CHECK (price >= 0), cost INTEGER CHECK (cost >= 0),
  supplierId INTEGER REFERENCES suppliers(id), archived INTEGER NOT NULL DEFAULT 0,
  createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, actor INTEGER REFERENCES users(id),
  version INTEGER NOT NULL DEFAULT 1
) STRICT;
CREATE TABLE services (
  id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), date TEXT NOT NULL,
  description TEXT NOT NULL, labor INTEGER NOT NULL CHECK(labor >= 0),
  total INTEGER NOT NULL CHECK(total >= labor),
  status TEXT NOT NULL DEFAULT 'rascunho' CHECK (status IN ('rascunho', 'concluído', 'cancelado')),
  snapshot TEXT, canceledAt TEXT, canceledBy INTEGER REFERENCES users(id), cancelReason TEXT,
  completedAt TEXT, completedBy INTEGER REFERENCES users(id),
  createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, actor INTEGER REFERENCES users(id),
  version INTEGER NOT NULL DEFAULT 1, UNIQUE(id, clientId)
) STRICT;
CREATE INDEX services_client_date ON services(clientId, date DESC);
CREATE INDEX services_date ON services(date DESC);
CREATE TABLE service_items (
  id INTEGER PRIMARY KEY, serviceId INTEGER NOT NULL REFERENCES services(id),
  partId INTEGER NOT NULL REFERENCES parts(id), code TEXT NOT NULL, name TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK(quantity > 0), unitPrice INTEGER NOT NULL CHECK(unitPrice >= 0),
  subtotal INTEGER GENERATED ALWAYS AS (quantity * unitPrice) STORED
) STRICT;
CREATE INDEX items_service ON service_items(serviceId);
CREATE TABLE fiscal (
  id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), serviceId INTEGER,
  type TEXT NOT NULL, number TEXT NOT NULL, series TEXT NOT NULL, fiscalKey TEXT UNIQUE,
  date TEXT NOT NULL, amount INTEGER CHECK(amount >= 0),
  createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, actor INTEGER REFERENCES users(id),
  version INTEGER NOT NULL DEFAULT 1, UNIQUE(id, clientId),
  FOREIGN KEY(serviceId, clientId) REFERENCES services(id, clientId)
) STRICT;
CREATE INDEX fiscal_client_date ON fiscal(clientId, date DESC);
CREATE INDEX fiscal_date ON fiscal(date DESC);
CREATE TABLE documents (
  id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id),
  serviceId INTEGER, fiscalId INTEGER, category TEXT NOT NULL,
  filename TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL CHECK(size > 0),
  contents BLOB NOT NULL CHECK(length(contents) = size),
  actor INTEGER REFERENCES users(id), createdAt TEXT NOT NULL,
  FOREIGN KEY(serviceId, clientId) REFERENCES services(id, clientId),
  FOREIGN KEY(fiscalId, clientId) REFERENCES fiscal(id, clientId)
) STRICT;
CREATE INDEX documents_client ON documents(clientId, createdAt DESC);
CREATE INDEX documents_fiscal ON documents(fiscalId);
CREATE TABLE cash_opening (
  id INTEGER PRIMARY KEY CHECK(id=1), amount INTEGER NOT NULL CHECK(amount >= 0),
  date TEXT NOT NULL, actor INTEGER NOT NULL REFERENCES users(id), createdAt TEXT NOT NULL
) STRICT;
CREATE TABLE cash_entries (
  id INTEGER PRIMARY KEY, requestKey TEXT NOT NULL UNIQUE, requestBody TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('entrada', 'saída')),
  amount INTEGER NOT NULL CHECK(amount > 0), date TEXT NOT NULL, description TEXT NOT NULL,
  serviceId INTEGER REFERENCES services(id), documentId INTEGER REFERENCES documents(id),
  reversalOf INTEGER UNIQUE REFERENCES cash_entries(id),
  actor INTEGER NOT NULL REFERENCES users(id), createdAt TEXT NOT NULL
) STRICT;
CREATE INDEX cash_date ON cash_entries(date DESC, id DESC);
CREATE TABLE communication (
  id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id),
  serviceId INTEGER, fiscalId INTEGER, actor INTEGER REFERENCES users(id),
  event TEXT NOT NULL, createdAt TEXT NOT NULL,
  FOREIGN KEY(serviceId, clientId) REFERENCES services(id, clientId),
  FOREIGN KEY(fiscalId, clientId) REFERENCES fiscal(id, clientId)
) STRICT;
CREATE INDEX communication_client ON communication(clientId, createdAt DESC);
