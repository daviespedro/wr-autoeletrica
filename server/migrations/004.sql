ALTER TABLE documents ADD COLUMN pending_delete INTEGER NOT NULL DEFAULT 0 CHECK(pending_delete IN (0,1));
