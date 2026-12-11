ALTER TABLE wr.orcamentos ADD COLUMN IF NOT EXISTS desconto_percentual INTEGER CHECK (desconto_percentual BETWEEN 0 AND 10000);
