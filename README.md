# WR Autoelétrica e Mecânica

Sistema interno da oficina. A interface reaproveita o layout, a paleta, as fontes e a formatação brasileira do WR Lava Rápido. O logo fornecido da WR Autoelétrica aparece no login, no menu e no comprovante. React e Vite entregam a interface. Uma API Node.js aplica as regras e persiste os dados no SQLite. O banco também guarda os anexos privados, junto com seu cliente, nota e serviço quando vinculados.

## Primeira execução

Use Node.js 24 ou superior e execute na pasta do projeto.

```sh
npm ci --ignore-scripts
npm test
npm run build
npm start
```

Abra [http://127.0.0.1:4173](http://127.0.0.1:4173). A primeira execução cria o banco em `data/wr.sqlite`, com a empresa WR Autoelétrica e Mecânica e o CNPJ 64.266.136/0001-20. Cadastre endereço e contatos em **Empresa**. Os demais módulos começam vazios.

O SQLite já roda dentro do processo Node.js. O sistema cria as tabelas automaticamente e guarda cadastros e anexos no arquivo do banco. O endereço local funciona no computador que executa o servidor. Para que outras máquinas da oficina acessem os mesmos dados, elas devem abrir a mesma instância por um endereço de rede com HTTPS. Essa instância pode rodar em um computador da oficina que fique ligado ou em um servidor com disco persistente. Use o comando de backup abaixo para guardar uma cópia fora dessa máquina.

Para desenvolvimento com recarga automática, execute `npm run dev`. O modo usa `data/dev.sqlite` com uma empresa sintética. Para gerar convites nesse banco, prefixe os comandos de convite com `WR_DB=data/dev.sqlite`. Os dois modos usam a mesma porta por padrão. `WR_PORT` altera a porta e deve ser o mesmo valor ao gerar convites.

## Usuários e operação

Gere um convite em terminal privado para cada titular. Os comandos criam as contas iniciais ou redefinem o convite de uma conta já provisionada. Entregue cada link individualmente por canal privado. O link expira em 24 horas e permite uma única definição de senha.

```sh
npm run admin -- invite alemar
npm run admin -- invite mavi
```

- **ALEMAR** administra a empresa, os cadastros, os serviços e os usuários. O Caixa exige confirmação da própria senha e libera o acesso por uma hora.
- **Mavi** opera notas e documentos. No formulário fiscal, a busca de clientes e serviços mostra os dados necessários para escolher os vínculos. O histórico fiscal fica disponível por cliente.
- **Outras contas** recebem permissões explícitas. Para expor um módulo no menu, conceda leitura. Para permitir operações de cadastro ou edição, conceda também escrita. Desativação, redefinição de senha e mudança de permissões encerram as sessões afetadas. Cada titular pode trocar a própria senha em **Minha senha**.

Cadastre os clientes, fornecedores e peças da oficina. Use **Arquivar** para retirar cadastros das seleções e **Reativar** para recolocá-los em uso. Em **Usuários**, abra **Editar acesso** para alterar as permissões, desativar ou reativar a conta.

Em **Serviços**, salve o rascunho, retome a edição e adicione ou remova peças. Antes de concluir, salve a descrição do atendimento. Use **Descartar rascunho** para encerrar um lançamento em preparo ou **Cancelar serviço** para registrar o motivo em um atendimento concluído. O comprovante de serviço pode ser impresso ou salvo em PDF e conserva a identidade, os itens e os valores do atendimento.

O **Painel** mostra os orçamentos que aguardam resposta, a fila de serviços, as manutenções em andamento e os serviços finalizados. Abra o serviço e use **Iniciar manutenção** para tirá-lo da fila ou **Concluir serviço** quando terminar. Em **Serviços**, o filtro **Etapa** mostra a lista completa de cada etapa, incluindo cancelados. Em um projeto Supabase existente, aplique [service_progress.sql](supabase/service_progress.sql) antes de publicar.

Em **Recibos**, crie um rascunho pelo menu ou por um serviço concluído. Preencha cliente, data, valor recebido e forma de pagamento, salve e confirme o recebimento para emitir. A data e o valor se referem ao pagamento confirmado. Emissão e cancelamento de recibos são independentes das movimentações do caixa. A segunda via mantém os dados da emissão e exibe o cancelamento quando aplicável. Operadores com permissão de edição de serviços podem gerenciar recibos.

Em **Fiscal**, use **Salvar rascunho** quando os dados ainda estiverem incompletos. Filtre por **Rascunhos** para retomar e por **Arquivados** para recuperar registros. Ao registrar a nota, os dados e os arquivos são salvos juntos. Adicione ou remova arquivos antes de salvar, até três PDF ou XML de 5 MB por operação. Em **Documentos**, vincule um original avulso a uma nota ou serviço, edite categoria e vínculos, arquive e restaure arquivos. Os anexos salvos também podem ser removidos da exibição ativa e restaurados pela nota. A segunda via baixa o arquivo original.

Em **Caixa**, confirme o saldo inicial uma vez. Registre entradas e saídas independentes de serviços e notas. Para corrigir uma movimentação confirmada, use **Estornar** e informe o motivo. Os dois lançamentos permanecem no histórico. O botão de WhatsApp registra a abertura manual da conversa com texto preenchido. A conversa é enviada pelo operador.

Em **Caixa geral**, consulte o saldo acumulado, as entradas, as saídas e todo o histórico. Em **Caixa do dia** ou **Caixa do mês**, selecione o período e use o botão de impressão. O fechamento inclui saldo anterior, abertura quando aplicável, entradas, saídas, saldo final e todos os lançamentos daquele período. O diálogo do navegador permite salvar em PDF.

A conta gestora pode usar **Baixar backup JSON** depois de liberar o Caixa. O arquivo inclui os registros da oficina, os anexos originais e os hashes das senhas. Guarde o JSON em local privado. Sessões e convites temporários são excluídos. Para restaurar, execute com um destino de banco novo:

```sh
WR_DB=data/recuperado.sqlite npm run admin -- restore /caminho/para/wr-backup.json
WR_DB=data/recuperado.sqlite WR_PORT=4174 npm start
```

## Banco, atualizações e cópias

`WR_DB` seleciona o arquivo do banco para `npm start` e para o comando administrativo. Em implantação, use um disco persistente local à instância. `WR_ORIGIN` determina a origem pública e habilita cookies seguros quando configurada com HTTPS. Publique atrás de um proxy HTTPS aprovado. O padrão é escutar apenas em `127.0.0.1`. Use a mesma origem ao executar o provisionamento. A topologia proposta é uma instância da aplicação com um único banco. Provedores, hospedagem e operação do backup dependem de aprovação.

Antes de atualizar, gere uma cópia consistente e proteja o arquivo com os mesmos controles do banco. A inicialização aplica os arquivos numerados em [server/migrations](server/migrations) em transação, conferindo a versão. Em caso de falha, a transação é revertida. Para voltar a uma versão anterior, restaure a cópia correspondente ao código anterior em um caminho novo.

```sh
mkdir -p data
npm run admin -- backup data/copia.sqlite
WR_DB=data/verificacao.sqlite npm run admin -- restore data/copia.sqlite
WR_DB=data/verificacao.sqlite WR_PORT=4174 npm start
```

A cópia inclui registros, metadados e anexos. A restauração verifica a integridade e os vínculos, recupera os arquivos e invalida sessões e convites copiados. Entre novamente e teste a segunda via em um ambiente separado antes de promover o banco restaurado. O destino precisa ser um caminho novo. Para guardar cópias fora da instância, use armazenamento privado com acesso controlado.

### Base anterior

O lava-rápido usa JSON versionado no navegador e não possui migrações SQL. A adaptação inicia com um banco próprio. O ensaio automatizado parte de uma amostra sintética do JSON v2 e confere os vínculos entre cliente, serviço concluído e pagamento em dinheiro no SQLite. Para avaliar uma importação, exporte um backup autorizado e valide o mapeamento em uma cópia isolada. O formato anterior identifica clientes por telefone, atendimento por ID de veículo e lançamento por `vehicleId`. Preserve esses identificadores de origem no mapa, trate o uso de um telefone por mais de uma pessoa e confira registros encerrados ou pagamentos sem atendimento associado. A transferência de dados e o tratamento dos saldos antigos dependem de aprovação; os valores antigos incluem taxas de cartão e despesas recorrentes, regras que afetam a conciliação.

## Integrações e decisões

- **Fiscal.** A versão arquiva notas emitidas externamente e permite baixar seus originais. Para avaliar emissão ou consulta automática, confirme município, regime, emissor usado, tipos fiscais de peças e serviços, acesso a homologação, certificados e responsabilidade com a contabilidade. A viabilidade e o custo dependem dessas respostas. [Documentação técnica do Portal Nacional da NFS-e](https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/documentacao-atual/)
- **WhatsApp.** Para avaliar a automação, primeiro confirme titularidade e número remetente. O número informado tem mais dígitos do que o formato brasileiro esperado com DDD. A proposta usa a plataforma oficial, autorização de contato registrada, modelos de utilidade aprovados para serviço concluído e documento disponível e destinatários de teste. Orce pelo país do destinatário, categoria do modelo, volume e eventual provedor. Depois de aprovado, o envio precisa de fila durável, registro de entrega e deduplicação por evento e destinatário. [Documentação da plataforma](https://developers.facebook.com/documentation/business-messaging/whatsapp/overview/) · [Política de mensagens](https://whatsappbusiness.com/policy/) · [Informações de cobrança](https://whatsappbusiness.com/resources/faq/)
- **Decisões em aberto.** Portal do cliente, cadastro de veículo e placa, correção de serviço após conclusão, estoque e acesso fiscal de ALEMAR aguardam confirmação. CPF/CNPJ do cliente e do fornecedor é opcional e validado quando preenchido. A obrigatoriedade por operação e o salvamento contínuo durante a digitação aguardam regra da oficina. O CNPJ aceita os formatos numérico e alfanumérico. [Cálculo dos dígitos verificadores da Receita Federal](https://www.gov.br/receitafederal/pt-br/centrais-de-conteudo/publicacoes/documentos-tecnicos/cnpj)

## Verificação

`npm test` cobre a API com SQLite isolado, incluindo cadastros, histórico, permissões, arquivos, rascunhos, recibos, fechamentos e recuperação de backups SQLite e JSON por CLI. `npm run build` verifica os tipos e gera os arquivos servidos por `npm start`. Para repetir a verificação do legado, extraia o ZIP original em outra pasta e execute `npm test` e `npm run build` nela.

### Evidências de validação em ambiente isolado

| Critério | Exercício realizado |
| --- | --- |
| AC-01 | A versão anterior passou nos 31 testes e no build. A variante abre com identidade própria e banco separado. |
| AC-02 e AC-03 | Cadastros após reinício, rejeição de documento inválido, R$ 160,00 em mão de obra e peças e reimpressão com histórico preservado. |
| AC-04 e AC-05 | Nota com PDF, XML e boleto, download do original, rejeição sem estado parcial, saldo de R$ 310,00 e R$ 350,00 após estorno idempotente. |
| AC-06 e AC-07 | Bloqueio de caixa e usuários para o perfil fiscal, expiração da liberação do caixa, convites e revogação de sessões. |
| AC-08 | Chromium em 1440 e 390 px nos fluxos de cadastro, serviço, fiscal e caixa. Comprovante e logo verificados também em 320 px. |
| AC-09 | Inicialização em banco vazio, ensaio de referências em JSON legado sintético e recuperação, por CLI, de nota e anexo idêntico. A transferência de dados reais aguarda aprovação do mapeamento. |

## Preparar o modo online no Supabase

O modo online mantém a interface, a API e as permissões da WR. Usa PostgreSQL gerenciado, Supabase Auth e o bucket privado `notas-fiscais`. A conta é cadastrada com e-mail. Depois de definir a senha, o acesso à WR usa o nome de usuário, e o navegador pode salvar a senha em seu gerenciador. O modo local continua usando SQLite. A Vercel é um destino de build disponível, mas os [termos do plano Hobby](https://vercel.com/legal/terms#4-hobby-plan) reservam esse plano para uso pessoal ou não comercial. O Supabase Free pode pausar projetos com baixa atividade e tem cotas de banco, arquivos e transferência. Confira a [página de preços](https://supabase.com/pricing) para a operação.

### Preparar o ambiente

1. Execute [supabase/schema.sql](supabase/schema.sql) no SQL Editor de um projeto destinado à WR. As tabelas vivem no schema privado `wr` com RLS. A API aplica as permissões. Chaves administrativas ficam exclusivamente no servidor.
2. Configure as variáveis indicadas em [.env.example](.env.example). Use a conexão direta ou o pooler em modo sessão. Em produção, use `WR_ORIGIN` com HTTPS. Para teste online neste computador, coloque as credenciais em `.env.local` com `WR_ORIGIN=http://127.0.0.1:4180` e `WR_PORT=4180`, e execute `npm run start:cloud` depois do build. As duas variáveis `VITE_` devem estar disponíveis na compilação. Execute `npm run build` novamente depois de configurá-las.
3. Para trazer dados existentes, exporte o backup JSON da instalação atual e importe em destino online vazio, com `npm run cloud -- import /caminho/backup.json`. A importação transfere arquivos para o bucket e mantém os vínculos. Use primeiro dados sintéticos em ambiente de teste.
4. Crie as contas por e-mail no painel do Supabase Auth. Vincule o UUID de cada usuário à conta da WR com `npm run cloud -- link alemar UUID_DO_AUTH` e `npm run cloud -- link mavi UUID_DO_AUTH`. Faça o vínculo depois da importação quando houver dados anteriores. A senha online pertence ao Supabase Auth.
5. Configure a hospedagem Node 24 e a origem pública. Os arquivos `vercel.json` e `api/dispatch.mjs` preparam o frontend estático e a API para a Vercel. A rota `GET /api/health` verifica a conexão e retorna apenas o estado do serviço.

### Atividade diária e quedas de conexão

Execute [supabase/keep_alive.sql](supabase/keep_alive.sql) no SQL Editor do Supabase. Na Vercel, disponibilize `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` no ambiente de produção. Defina `CRON_SECRET` para proteger `/api/keep-alive` e publique a versão com o cron. A Vercel envia esse segredo no header `Authorization: Bearer`. O agendamento diário é às 11h UTC (8h em São Paulo), sujeito à janela de execução do plano da Vercel.

Para testar a publicação, envie um GET para `/api/keep-alive` com o header `Authorization: Bearer` seguido do segredo. A resposta esperada é HTTP 200 com `database: "awake"`. Confira as próximas execuções em **Cron Jobs → View Logs** na Vercel. No Supabase, consulte `SELECT last_ping_at FROM public.system_keep_alive WHERE id = 1;` para verificar a atualização. A isenção de pausa por inatividade é uma característica dos planos pagos do Supabase.

As consultas repetem tentativas em falhas transitórias. As gravações ficam sujeitas à confirmação do servidor para evitar reenvios automáticos de operações que já possam ter sido concluídas. Se o salvamento de um orçamento falhar durante a oscilação, mantenha a página aberta para preservar os campos digitados. Após a rede voltar, confira o resultado antes de reenviar se a confirmação tiver sido interrompida. O formulário com alterações pendentes aciona o aviso de saída do navegador quando disponível.

Veículos e Orçamentos aparecem no menu. Basta salvar o orçamento para gerar o PDF. Registre a resposta do cliente como Aprovado ou Negado quando ela chegar. A lista carrega 25 registros por padrão e permite busca por placa, cliente ou número. As edições verificam a versão e o servidor calcula os totais com desconto em reais ou porcentagem. Bancos Supabase criados anteriormente recebem os campos pelos scripts de [desconto](supabase/quote_discount.sql) e [resposta do cliente](supabase/quote_result.sql). Mavi pode localizar orçamentos para anexar originais, sem acesso aos totais ou aos itens dos orçamentos.

Em um banco online existente, aplique [a migração de reenvios](supabase/request_receipts.sql) no SQL Editor antes de publicar a nova versão. O script também concede à conta restrita `wr_app` o acesso à nova tabela quando essa conta existe. O sistema reaproveita o registro já confirmado quando o formulário é reenviado sem alterações após perder a resposta. A aprovação de um orçamento exige ao menos um item.

O navegador compacta anexos com gzip quando há redução no envio. Fotos também são convertidas a WebP com até 1200 px e 250 KB. No modo online, o servidor tenta compactar cada arquivo depois da validação e guarda a menor versão. O download devolve o PDF ou XML original, ou a foto WebP. Novos PDFs devem ter até 2 MB. O armazenamento usa cotas preventivas configuráveis por `WR_STORAGE_LIMIT_BYTES` e `WR_EGRESS_LIMIT_BYTES`. O limite da WR contabiliza as operações feitas pelo sistema. O painel do Supabase mostra as cotas reais da organização.

Quando o lote compactado e codificado passa de 4.200.000 bytes, o navegador avisa antes de iniciar o envio. Salve a nota com parte dos arquivos, abra-a e use **Adicionar arquivos** para completar o lote.

O backup JSON inclui o conteúdo dos anexos e os novos registros. Em ambiente online, a autenticação fica no Supabase, e os perfis precisam ser vinculados às contas do projeto de destino. Trate o JSON como arquivo privado. Os backups automáticos do PostgreSQL do Supabase não incluem os arquivos do Storage. [Backups do Supabase](https://supabase.com/docs/guides/platform/backups)

## Avisos automáticos por WhatsApp

O aviso é preparado quando um serviço é concluído ou uma nota registrada passa a ter um anexo fiscal ativo. Marque a autorização no cadastro do cliente após a permissão para receber os avisos no celular principal. Ao trocar o número, confirme a autorização para o novo contato. O sistema confere a autorização e a disponibilidade do registro novamente antes de enviar.

1. No Supabase existente, aplique [whatsapp.sql](supabase/whatsapp.sql) antes de publicar. SQLite recebe a migração ao iniciar.
2. No WhatsApp Business da Meta, vincule o número da oficina e aprove dois modelos de utilidade em português do Brasil, cada um com um parâmetro posicional no corpo. Exemplos de texto para aprovação:
   - **wr_servico_concluido**. Seu serviço nº {{1}} na WR Autoelétrica e Mecânica foi concluído. Responda a esta mensagem para combinar a retirada.
   - **wr_nota_disponivel**. A nota fiscal nº de registro {{1}} do seu atendimento na WR Autoelétrica e Mecânica está disponível. Responda a esta mensagem para solicitar a via.
3. Configure no servidor as variáveis `WR_WHATSAPP_*` indicadas no [.env.example](.env.example). Use o ID do telefone fornecido pela Meta e um token de servidor com a permissão `whatsapp_business_messaging`. Mantenha `WR_WHATSAPP_ENABLED=false` até conferir o remetente, os modelos e o destinatário de teste. Configure também `CRON_SECRET` para a rota agendada.
4. Ative com `WR_WHATSAPP_ENABLED=true` e publique. Teste com um cadastro autorizado para receber as mensagens. As ações concluídas antes da ativação ficam fora do envio automático.

O envio é tentado após a gravação. A rotina diária `/api/whatsapp/dispatch` também processa pendências, até três avisos por execução. Respostas HTTP 429 da Meta permitem até três tentativas no total. Em falha com resultado incerto, confira a conversa antes de enviar manualmente. O status **Aceito pelo WhatsApp** confirma que a Meta recebeu a solicitação de envio. Os avisos contêm a referência do serviço ou registro fiscal. A via continua disponível no sistema.

[WhatsApp Business Platform](https://developers.facebook.com/documentation/business-messaging/whatsapp/overview/)
