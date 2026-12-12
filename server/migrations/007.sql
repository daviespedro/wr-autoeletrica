CREATE TABLE request_receipts (
  actor INTEGER NOT NULL REFERENCES users(id),
  scope TEXT NOT NULL,
  request_key TEXT NOT NULL,
  digest TEXT NOT NULL,
  response TEXT NOT NULL,
  PRIMARY KEY (actor, scope, request_key)
);
