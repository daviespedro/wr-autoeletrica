# Revisão de entrega da WR Autoelétrica

## Rodada complementar de 13/12/2026

| Área | Resultado |
| --- | --- |
| Duas sessões e perfis | Usei dois perfis fictícios em sessões separadas. Um cadastrou a cliente e o outro a encontrou no Fiscal. Convites e sessão lembrada por 30 dias funcionaram. O perfil fiscal foi bloqueado no Caixa e em Usuários. Ao editar o mesmo cadastro em duas sessões, a segunda recebeu aviso de conflito e conseguiu carregar a versão atual após atualizar a página. |
| Acesso entre abas | Reproduzi uma aba que continuava exibindo dados depois da saída em outra. Corrigi e testei novamente. Login, bloqueio do Caixa e saída se refletiram nas duas abas do mesmo navegador. A API devolveu HTTP 401 após a saída. |
| Caixa e PostgreSQL | Conferi lançamentos concorrentes, mês com saldo anterior de R$ 350,00, dia sem movimento, rejeição de data anterior à abertura e estorno. A nova regressão encontrou agregados numéricos retornados como texto no PostgreSQL. Corrigi o cálculo e confirmei o saldo de R$ 600,00 na suíte. |
| Cadastro e orçamento | Telefone móvel colado com +55, telefone fixo com DDD, nome com acento e CNPJ alfanumérico foram salvos. Testei arquivamento e reativação de cliente, busca paginada de 31 registros e clientes homônimos sem CPF. Removi um item e inseri outro com quantidade 1,5 e valor unitário de R$ 100,00. O PDF A4 apresentou R$ 150,00. |
| Fiscal e WhatsApp | Testei em 390 px. Anexei PDF digital com nome longo, PDF digitalizado sintético e XML. Simulei perda de rede, aguardei o erro e reenviei com a seleção preservada. Os três baixaram com os mesmos bytes. Adicionei um JPG à nota e a foto ficou com 124.696 bytes em WebP. Arquivei e restaurei o PDF digitalizado. O link do WhatsApp foi conferido com o número e a mensagem fictícia, sem envio. |
| Cota e backup maior | Corrigi a soma dos arquivos no PostgreSQL para medir a cota corretamente. A suíte testou rejeição acima da cota, ausência de anexos órfãos quando o lote falha e restauração de um JSON de mais de 9,6 MB com quatro anexos grandes, conferidos byte a byte. O ambiente usou PostgreSQL isolado e Storage simulado. |
| Keep-alive real | A API pública estava saudável. O Supabase registrava a última atualização em 12/12 às 08h57, horário de São Paulo. No console do cron-job.org, o job de reserva mostrava última execução bem-sucedida e aviso de falha ativado. A chegada de um e-mail por falha real continua pendente. |
| Contas reais | A consulta administrativa encontrou zero perfis de Alemar e Mavi no banco online, inclusive por nome. O teste do primeiro acesso real depende dos e-mails dos dois e da validação da conta em cada computador. |

Ficam pendentes a impressão física na oficina, o acesso com contas reais, a confirmação do e-mail de falha, uma restauração em um Supabase separado com Auth real e as decisões comerciais e operacionais da seção final.

Revisão feita em 12/12/2026. Usei uma base fictícia em memória, Chromium e a suíte do projeto. A suíte exercita SQLite e um ambiente PostgreSQL isolado com Auth e Storage simulados. O build e os 18 testes passaram. No projeto online, consultei a página e a API públicas e apliquei somente a migração aditiva, sem inserir clientes, orçamentos ou notas de teste.

## Resultado após as correções

| Caso | Novo resultado |
| --- | --- |
| Reenvio de orçamento após gravar e perder a resposta | Simulei HTTP 200 no servidor seguido de erro de rede no navegador. O reenvio retornou o orçamento existente e a listagem mostrou um único registro. A suíte também verifica a rejeição da mesma chave com dados diferentes. |
| Reenvio de nota e anexos após gravar e perder a resposta | Reenviei pelo navegador e a lista mostrou uma única nota. O teste automatizado também cobre dois envios simultâneos e a inclusão repetida de mais arquivos. |
| Reenvio de cadastros, serviço e recibo | O teste repete salvamentos de cliente sem CPF, fornecedor sem CNPJ, peça, serviço e rascunho de recibo e verifica que devolvem os mesmos registros. Repetir a emissão devolve o mesmo recibo emitido. |
| Troca de menu e histórico em orçamento não salvo | Cancelei a saída pelo menu e pelo botão Voltar. Os dois caminhos pediram confirmação e preservaram o texto do formulário. |
| Lote acima do limite online | O navegador avisou sem enviar a requisição. Salvei dois PDFs, usei **Adicionar arquivos** para completar a mesma nota e conferi que o terceiro PDF baixou byte a byte igual ao enviado. |
| Aprovação sem itens | A tela e a API recusaram. Com um item de R$ 120,00, o orçamento foi aprovado e salvo. |
| Banco online | Apliquei [request_receipts.sql](supabase/request_receipts.sql) no Supabase e confirmei que a conta restrita da WR consegue acessar a nova tabela e que o perfil anônimo fica bloqueado. |

## Problemas encontrados na primeira rodada

| Prioridade | Cenário | Resultado observado | Critério para fechar |
| --- | --- | --- | --- |
| Alta | A rede cai depois que o servidor grava um novo orçamento | O primeiro envio recebeu HTTP 200 no servidor, mas o navegador perdeu a resposta. O segundo clique em salvar criou outro orçamento com número diferente. | Repetir o mesmo envio deve devolver o orçamento já criado. |
| Alta | A rede cai depois que o servidor grava uma nova nota fiscal | O arquivo continuou selecionado. Ao clicar em salvar novamente, o sistema criou uma segunda nota com o mesmo anexo. | O reenvio deve devolver a nota original e evitar nova cópia do arquivo. |
| Alta | Trocar de menu enquanto digita um orçamento | Cliquei em Clientes e voltei pelo histórico. O texto desapareceu sem aviso. | Avisar antes de abandonar o formulário também na navegação interna e ao usar Voltar. |
| Alta | Enviar três PDFs de aproximadamente 1,15 MB cada | A tela aceitou os três. O corpo da requisição mediu 4.600.353 bytes após a codificação. Funcionou no servidor local, mas ultrapassa o limite de 4.200.000 bytes configurado na API online e o limite documentado da Vercel. | Validar o lote antes de transmitir ou mudar o fluxo de upload. Testar na publicação com PDFs que já chegam comprimidos. |
| Média | Marcar como aprovado um orçamento vazio | A API criou o orçamento com total de R$ 0,00 e zero itens. | Decidir com a oficina se aprovação exige ao menos um item. Serviço gratuito ainda pode ter um item de valor zero. |
| Média | Abrir a área Fiscal no site publicado | O bundle publicado contém a opção de manter sessão. A área de anexos com arrastar e soltar aparece no build local e está ausente do bundle publicado verificado. | Publicar a versão e repetir o teste autenticado como Mavi. |

Referência para o tamanho da requisição. [Limites das funções Vercel](https://vercel.com/docs/functions/limitations#request-body-size)

## Cenários executados

| Área | Casos cobertos | Resultado |
| --- | --- | --- |
| Login | Entrar com usuário local, persistência da sessão marcada até 30 dias, sessão curta sem marcação, sair e revogar cookie. No PostgreSQL simulado, senha errada e usuário desconhecido recebem a mesma resposta. | Passou |
| Convites e senhas | Convite local de uso único, vencimento, tentativa repetida, troca de senha e revogação de sessão. Administração delegada respeita os limites do perfil. | Passou |
| Permissões | Mavi acessa o Fiscal e tem o Caixa bloqueado, inclusive ao abrir o endereço diretamente. No PostgreSQL isolado, a leitura fiscal do orçamento oculta os itens, e o download exige permissão. O schema privado e o bucket também tiveram suas regras conferidas no teste. | Passou |
| Painel | Saldo do Caixa ausente no Painel. | Passou |
| Clientes, fornecedores e peças | Criar e editar, validar CPF e CNPJ, rejeitar excesso de dígitos na API, rejeitar CPF duplicado, reabrir dados depois de reiniciar a base. Cadastro de empresa aceita CNPJ alfanumérico na suíte. | Passou |
| Veículos | Digitar placa minúscula, salvar em maiúsculas sem ano, bloquear placa duplicada e rejeitar orçamento com veículo de outro cliente. | Passou |
| Orçamentos | Criar, abrir pelo número, pesquisar por placa, buscar peça cadastrada pelo código e preencher nome e preço, adicionar mão de obra, calcular R$ 120,00 com 10% de desconto, aplicar desconto fixo no teste de PostgreSQL, rejeitar mais de 100% e registrar aprovação e recusa. Aceitou 100 itens e rejeitou 101. | Passou |
| Concorrência | Dois envios de edição do mesmo orçamento com a mesma versão retornaram HTTP 200 e 409. A segunda edição foi bloqueada. | Passou |
| Rede | Em consulta com duas respostas HTTP 503, a terceira tentativa recuperou a listagem. No orçamento novo, desligar a rede antes de salvar manteve os campos. Voltar a ficar online permitiu salvar. | Passou |
| Serviços | Criar rascunho, editar descrição, trabalhar com peças, exigir descrição antes de concluir, gerar comprovante e preservar os dados históricos após mudança no cadastro. | Passou |
| Recibos | Salvar rascunho, exigir confirmação antes de emitir, emitir por Pix, imprimir segunda via e cancelar. A emissão e o cancelamento ficaram independentes do Caixa no teste automatizado. | Passou |
| Fiscal | Selecionar múltiplos arquivos, remover antes de salvar, rejeitar quatro de uma vez, rejeitar formato fora da lista, cadastrar e baixar XML como Mavi. A tela testada em largura de 390 px apresentou os controles de envio e remoção. | Passou |
| Integridade de anexos | Lote inválido sem gravação parcial na suíte, retomada de rascunho, arquivamento e restauração, upload de PDF e XML compactados no Storage simulado, download byte a byte igual ao original. A foto sintética enviada pelo navegador voltou em WebP com 251.570 bytes, cerca de 246 KiB. | Passou |
| Caixa | Senha para liberar, expiração automática com tempo reduzido no ensaio, abertura única, entrada de R$ 250,00 sobre R$ 100,00 de abertura, saldo geral de R$ 350,00, saídas, estorno idempotente e saldo anterior na virada do período. | Passou |
| Impressão | O orçamento mostrou R$ 108,00 e ocultou o menu na impressão. O orçamento com 100 itens e descrições longas gerou um PDF A4 de dez páginas. Gerei PDFs A4 do recibo e do comprovante do serviço, ambos com cerca de 770 kB. Acionei os botões do fechamento diário e mensal e conferi o valor e o lançamento no conteúdo entregue à impressão. | Passou |
| Backup | Baixei o JSON pelo navegador na conta gestora. A suíte recuperou registros e anexos em bases novas, testou backup inválido e conferiu que sessões e convites ficam fora. No modo online simulado, os perfis foram importados sem vínculo ao Auth de origem. | Passou |
| Keep-alive | SQL reaplicado duas vezes, linha única atualizada por RPC, escrita direta bloqueada, autenticação por header ou token e erros de configuração, RPC e conexão exercitados com respostas simuladas. | Passou |
| Produção pública | A página do site e a rota de saúde retornaram HTTP 200. A chamada ao keep-alive sem credencial retornou HTTP 401. O Supabase registrava o último ping em 11/12/2026 às 08h57, horário de São Paulo. | Passou |

## Validação que ainda falta com os usuários e na hospedagem

- **Primeiro acesso real.** Em cada computador, aceitar o convite do Supabase, definir ou recuperar a senha, entrar pelo nome de usuário, fechar e reabrir o navegador com a opção de manter sessão, sair e verificar o menu de cada perfil.
- **Uso simultâneo.** Criar cadastro de um lado e encontrá-lo do outro. Editar a mesma ficha nos dois computadores e conferir a mensagem de conflito e a recuperação da versão mais recente. Testar o lançamento de Caixa em duas abas e a reação de uma aba aberta quando a outra sai ou perde o acesso.
- **Cadastros do dia a dia.** Testar celular com DDD, telefone fixo, colagem com +55, CPF e CNPJ reais autorizados para teste, nomes com acento, cadastro arquivado, reativação, busca com muitos registros e duplicidade de cliente sem documento.
- **Rotina de orçamento e serviço.** Conferir quantidade fracionada, remoção de item e legibilidade da impressão de orçamento de várias páginas na impressora real. Validar com a oficina se um orçamento aprovado deve virar serviço em um clique e se serviços precisam ter veículo vinculado. Os cadastros de orçamento e serviço são fluxos separados no código atual.
- **Notas reais.** Anexar PDF digital, PDF escaneado, XML e foto de celular, em especial arquivos grandes e com nomes longos. Conferir tamanho, leitura, download, lote misto, anexar mais arquivos a uma nota registrada e restaurar arquivo arquivado. Testar cota próxima do limite e interrupção durante o envio no serviço real.
- **Rede e recuperação de trabalho.** Testar Wi‑Fi instável e retorno depois de uma queda longa nos dois computadores. O teste de retenção confirmou os dados enquanto a tela permaneceu aberta. Recuperar um formulário depois de recarregar, fechar o navegador ou a máquina reiniciar exigiria persistência de rascunho.
- **Caixa da oficina.** Testar virada do dia e do mês no fuso de São Paulo, períodos sem movimento, data de lançamento incorreta e correção por estorno. Conferir se o recibo deve gerar entrada de Caixa ou se a rotina será lançar o pagamento separadamente, como funciona hoje.
- **PDF e ícones no navegador da oficina.** Imprimir orçamento, comprovante, recibo e os dois fechamentos na impressora real. Conferir logo, CNPJ, textos longos, colunas, quebras de página e margens. Testar em Opera GX ou no navegador que a oficina vai usar. Conferir também a abertura do WhatsApp com número e mensagem corretos.
- **Cópia e restauração reais.** Exportar com um volume representativo de anexos. Restaurar em um projeto separado, revincular Auth, reabrir registros e baixar originais. Definir quem guarda cada cópia, com que frequência e onde. Testar exportação longa na hospedagem escolhida.
- **Cron e produção.** Verificar a execução real nos logs, o horário da última atualização no Supabase e a entrega do e-mail de falha do cron-job.org. Conferir a versão publicada, a hospedagem apropriada ao uso comercial e os dados iniciais reais da oficina.
