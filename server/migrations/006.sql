ALTER TABLE orcamentos ADD COLUMN resultado TEXT CHECK (resultado IN ('pendente','aprovado','negado'));
