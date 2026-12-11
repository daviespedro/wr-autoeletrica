ALTER TABLE orcamentos ADD COLUMN desconto_percentual INTEGER CHECK (desconto_percentual BETWEEN 0 AND 10000);
