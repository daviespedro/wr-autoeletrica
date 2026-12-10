CREATE TABLE veiculos (
  id TEXT PRIMARY KEY,
  cliente_id INTEGER NOT NULL REFERENCES clients(id),
  placa TEXT NOT NULL UNIQUE,
  modelo TEXT NOT NULL, marca TEXT NOT NULL, ano INTEGER, cor TEXT NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1,
  UNIQUE(id, cliente_id)
) STRICT;

CREATE TABLE orcamentos (
  id TEXT PRIMARY KEY, numero INTEGER NOT NULL UNIQUE,
  cliente_id INTEGER NOT NULL REFERENCES clients(id), veiculo_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('rascunho','enviado','aprovado','concluido','cancelado')),
  descricao_problema TEXT NOT NULL, desconto INTEGER NOT NULL CHECK (desconto>=0),
  valor_total INTEGER NOT NULL CHECK (valor_total>=0), observacoes TEXT NOT NULL,
  created_by INTEGER REFERENCES users(id), updated_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1,
  UNIQUE(id,cliente_id),
  FOREIGN KEY(veiculo_id,cliente_id) REFERENCES veiculos(id,cliente_id)
) STRICT;
CREATE INDEX orcamentos_recentes ON orcamentos(created_at DESC, numero DESC);
CREATE INDEX orcamentos_cliente ON orcamentos(cliente_id);

CREATE TABLE orcamento_itens (
  id TEXT PRIMARY KEY, orcamento_id TEXT NOT NULL REFERENCES orcamentos(id) ON DELETE CASCADE,
  tipo TEXT NOT NULL CHECK(tipo IN ('peca','servico')), descricao TEXT NOT NULL,
  quantidade INTEGER NOT NULL CHECK(quantidade>0), valor_unitario INTEGER NOT NULL CHECK(valor_unitario>=0),
  subtotal INTEGER NOT NULL CHECK(subtotal>=0), created_at TEXT NOT NULL, posicao INTEGER NOT NULL,
  UNIQUE(orcamento_id,posicao)
) STRICT;

ALTER TABLE documents ADD COLUMN orcamento_id TEXT REFERENCES orcamentos(id);
CREATE INDEX documents_orcamento ON documents(orcamento_id);
