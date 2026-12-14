CREATE TABLE cash_password (
  id INTEGER PRIMARY KEY CHECK(id=1),
  hash TEXT NOT NULL
);

UPDATE sessions SET cashUntil=0 WHERE cashUntil<>0;
