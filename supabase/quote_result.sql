ALTER TABLE wr.orcamentos ADD COLUMN IF NOT EXISTS resultado TEXT CHECK (resultado IN ('pendente','aprovado','negado'));
