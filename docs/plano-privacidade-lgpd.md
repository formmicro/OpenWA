# Plano: plataforma sem acesso às conversas dos clientes (LGPD)

Estudo de 26/11/2026, sobre o commit `0bf6740b7` (v0.32.1). Produção: `openwa.formmicro.com.br`, motor Baileys.
Nada foi alterado no código nem em produção; este documento é o planejamento. Nada está agendado.

## 1. Resumo

- **Requisito.** O OpenWA vai atender a Bella Gestão e outras aplicações da Formmicro Sistemas. A plataforma
  (o admin e quem opera o servidor) não deve ver nem conseguir ler as mensagens dos clientes.
- **Hoje o admin lê tudo.** É do desenho: o papel `admin` satisfaz qualquer permissão e não tem restrição de
  sessão. Uma chave `operator` com "Todas as sessões" está no mesmo caso.
- **O plano tem três medidas combinadas:** não guardar o conteúdo, bloquear no servidor as rotas de conteúdo para
  chaves que não são de um cliente, e fechar os atalhos pelos quais um admin obteria uma cópia.
- **Limite que código não resolve.** O servidor guarda as credenciais do WhatsApp de cada cliente e decifra as
  mensagens em memória. Quem tem root na VM consegue interceptar. O plano elimina o acesso pela aplicação e pelo
  banco; o acesso à VM se trata com controle de infraestrutura e contrato (seção 9).
- **Enquadramento jurídico:** validar com o jurídico ou o DPO. Este documento trata só da parte técnica.

## 2. Regra proposta

> Conteúdo só com chave restrita a sessões. Chave sem restrição de sessão administra, mas não lê.

"Conteúdo" é tudo que revela a conversa: texto, mídia, lista de chats, contatos, grupos, status, e também a
configuração de para onde esse conteúdo é enviado (webhooks, automações).

A regra reaproveita um conceito que o sistema já tem: o guard, o painel e o WebSocket já distinguem chave
"scoped" (com `allowedSessions`) de chave sem restrição.

## 3. Onde o conteúdo fica hoje

| Local | O que guarda | Situação em produção |
| --- | --- | --- |
| Tabela `messages` | Texto (`body`), mídia embutida em `metadata`, nome do contato (`chatName`) | Guardado para sempre: `MESSAGE_RETENTION_DAYS` não definido |
| Índice `messages_fts` | Cópia do texto, para a busca | Ligado por padrão (`SEARCH_ENABLED`) |
| Tabela `baileys_stored_messages` | Mensagem completa serializada, últimas 5.000 por sessão | Ligado; usado para responder, encaminhar, reagir e apagar |
| Tabela `status_updates` e arquivos de mídia | Status e anexos | Arquivo de mídia de chat desligado por padrão |
| `webhook_outbox_events` e fila no Redis | Corpo do evento até a entrega | Transitório |
| `webhook_delivery_failures.payload` | Corpo de entregas que falharam | Não guardado: retenção padrão de 0 horas |
| `GET /api/infra/export-data` e backups | Tudo acima | Inclui `messages` e `baileys_stored_messages` |
| `data/sessions` (estado de autenticação do Baileys) | Credenciais da conta de WhatsApp | Necessário para a sessão funcionar |

Não verificado: logs no nível `debug` e o motor whatsapp-web.js. No nível `info` não foi encontrado texto de
mensagem em log.

## 4. Por onde um admin chega ao conteúdo

| # | Caminho | Onde |
| --- | --- | --- |
| 1 | Rotas de conteúdo aceitam admin: histórico, chats, mídia, busca, contatos, grupos, status | [api-key.guard.ts](../src/modules/auth/guards/api-key.guard.ts) (verificação de papel, linha 155) |
| 2 | WebSocket: chave sem restrição assina `*` e recebe os eventos de todas as sessões | [events.gateway.ts](../src/modules/events/events.gateway.ts) (`isSessionSubscriptionAllowed`) |
| 3 | Painel: página Conversas e Testador de mensagens | `dashboard/src/pages/Chats.tsx`, `MessageTester.tsx` |
| 4 | Criar webhook em qualquer sessão e receber cópia de cada mensagem | [webhook.controller.ts](../src/modules/webhook/webhook.controller.ts) |
| 5 | Criar ou editar uma chave para a sessão do cliente; o segredo é devolvido a quem cria | [auth.controller.ts](../src/modules/auth/auth.controller.ts) |
| 6 | Plugin com gancho de mensagem e permissão de rede; regras de automação | `src/core/plugins`, `src/core/hooks` |
| 7 | Exportação do banco e Bull Board (conteúdo dos jobs de webhook) | [export-tables.ts](../src/modules/infra/export-tables.ts), [bull-board-auth.middleware.ts](../src/common/security/bull-board-auth.middleware.ts) |
| 8 | MCP (desligado por padrão) | `src/modules/mcp`, `src/core/agent-tools` |
| 9 | Banco, disco e backup direto na VM | Fora da aplicação |

## 5. Fase 0: configuração, sem código

Reduz a exposição, mas não resolve: o admin continua lendo o que passar pelo sistema.

| Ação | Observação |
| --- | --- |
| `MESSAGE_RETENTION_DAYS=1` | `0` ou ausente significa guardar para sempre |
| `SEARCH_ENABLED=false` | Remove a segunda cópia do texto |
| Reduzir `BAILEYS_MESSAGE_STORE_LIMIT` | Padrão 5.000; responder ou reagir a mensagem mais antiga que o limite deixa de funcionar |
| Fixar os padrões que já protegem | `CHAT_MEDIA_ARCHIVE_ENABLED`, `BAILEYS_SYNC_FULL_HISTORY` e `MCP_ENABLED` desligados; `WEBHOOK_FAILURE_PAYLOAD_RETENTION_HOURS=0`; `LOG_LEVEL=info` |
| Uma chave `operator` por cliente, restrita à sessão dele | Não usar chave "Todas as sessões" na integração |
| Restringir a chave admin por IP (`allowedIps`) | |
| Desvincular a sessão `bg-cliente2` do número 5511970777569 | Em 26/11/2026 ela e a `bellagestao` estavam no mesmo número |

## 6. Fase 1: modo privacidade no servidor

Núcleo do plano. Tudo atrás de uma flag (`PRIVACY_MODE`, desligada por padrão), para o fork seguir compatível
com o upstream.

1. **Marcador de rota de conteúdo.** Novo decorator em [auth.decorators.ts](../src/modules/auth/decorators/auth.decorators.ts),
   aplicado no `ApiKeyGuard` ao lado da cerca de chats existente: com a flag ligada, chave sem `allowedSessions`
   recebe 403 em rota de conteúdo, qualquer que seja o papel.
2. **Classificação das rotas.**

   | Conteúdo (só chave do cliente) | Plataforma (admin e provisionador) |
   | --- | --- |
   | `sessions/:id/messages`, `chats`, `presence`, `groups` | Criar, listar, iniciar, parar e excluir sessão; QR e código de pareamento |
   | `contacts`, `labels`, `status`, `channels`, `calls`, catálogo, `profile` | Chaves API, infraestrutura, plugins, configurações |
   | `search`, `media`, `templates` | Estatísticas (somente contagens), auditoria, saúde |
   | `webhooks` e `automation-rules` (decidem para onde o conteúdo vai) | |

3. **Teste estrutural.** Toda rota precisa estar classificada, no molde de
   [chat-scope-coverage.spec.ts](../src/modules/auth/chat-scope-coverage.spec.ts) e
   [global-route-fence-coverage.spec.ts](../src/modules/auth/global-route-fence-coverage.spec.ts). Rota nova sem
   classificação quebra o teste.
4. **Superfícies fora do guard.** Mesma regra em três pontos:
   - WebSocket: chave de plataforma recebe só eventos de ciclo de vida da sessão, nunca eventos de chat.
   - MCP: recusar ferramentas de conteúdo ([tool-invoker.ts](../src/core/agent-tools/tool-invoker.ts)).
   - Bull Board: desligado no modo privacidade, porque mostra o corpo dos jobs.
5. **Painel.** Esconder Conversas, Testador de mensagens e Webhooks para chave de plataforma. O menu já tem os
   filtros `adminOnly` e `unscopedOnly` em [Layout.tsx](../dashboard/src/components/Layout.tsx); falta o inverso.
   É só conveniência: a barreira real é a do servidor.

## 7. Fase 2: fechar os atalhos

| Atalho | Medida |
| --- | --- |
| Admin cria chave para a sessão do cliente | No modo privacidade o admin humano não cria nem amplia chave com sessão; só revoga. A emissão passa a um papel novo, **provisionador**, usado pelas aplicações (Bella Gestão): cria a sessão e a chave restrita a ela, sem ler conteúdo |
| Webhook para destino do admin | Só a chave do cliente cria ou edita; lista de destinos permitidos por instalação |
| Plugin que copia mensagens | Instalação bloqueada ou limitada a uma lista aprovada |
| Exportação do banco | Tabelas de conteúdo (`messages`, `baileys_stored_messages`, `status_updates`, payloads de webhook) fora do dump; o registro em `export-tables.ts` já tem ganchos de redação |
| Suporte | Sem acesso de admin. Se for preciso ver uma conversa, o cliente concede acesso temporário e o ato fica na auditoria |

Toda criação e alteração de chave já é auditada com o escopo antes e depois (`API_KEY_CREATED`,
`API_KEY_UPDATED`). Isso é o que torna um abuso detectável.

## 8. Fase 3: não persistir conteúdo

- Gravar a linha da mensagem sem `body`, sem mídia em `metadata` e sem `chatName`. Pontos de escrita:
  [message-projector.service.ts](../src/modules/session/message-projector.service.ts) (linhas 1001, 1277, 1292, 1917),
  [message-history-projector.ts](../src/modules/session/message-history-projector.ts) (linha 80) e
  [message-send.service.ts](../src/modules/message/message-send.service.ts) (linha 954).
- A linha continua existindo: deduplicação (índice único `sessionId` + `waMessageId`), status de entrega e
  estatísticas dependem dela. Ficam identificadores, horário, tipo, direção e status.
- `baileys_stored_messages`: dar prazo de expiração em horas, além do limite por quantidade.
- Fila de webhooks: o corpo já é apagado após a entrega; conferir retenção de jobs concluídos e com falha no Redis.
- Limpeza única em produção: apagar o conteúdo já gravado, compactar o banco e descartar backups antigos.

Consequências:

- O OpenWA deixa de ter histórico. A página Conversas e `GET .../history` passam a mostrar só metadados.
- A aplicação integrada recebe as mensagens por webhook e guarda o que precisar.
- Metadados (quem falou com quem e quando) ainda são dado pessoal; manter com retenção curta.

## 9. Fase 4 (opcional) e medidas fora do código

**Criptografia por cliente.** Só se o OpenWA precisar manter histórico. Cada sessão ganha um par de chaves: a
pública cifra a mensagem na gravação; a privada fica embrulhada por uma chave derivada da chave de API do cliente.
Admin, banco e backups veem só texto cifrado. Custos: sem busca, troca de chave mais complexa, e perder todas as
chaves significa perder o histórico. Não recomendado agora.

**Fora do código.**

- Acesso à VM restrito e registrado; disco cifrado; backups sem conteúdo.
- Contrato com os clientes definindo o papel da Formmicro no tratamento dos dados.

## 10. Relação com o plano de multitenancy

Compatível com [28-multitenancy.md](./28-multitenancy.md), que é rascunho e já prevê "no platform-admin read-path
to tenant content by default" (§28.14) e deixa em aberto o fluxo de suporte (§28.16, pergunta 1). Quando houver
tenants, o dono da sessão passa a ser o tenant, no lugar da chave restrita.

## 11. Tamanho relativo

Estimativa grosseira, sem medição.

| Fase | Tamanho | Depende de |
| --- | --- | --- |
| 0 | Pequeno (configuração e deploy) | Nada |
| 1 | Médio | Nada |
| 2 | Médio | Fase 1; papel provisionador depende da decisão 2 |
| 3 | Médio | Decisão 1 |
| 4 | Grande | Só se a decisão 1 for "guardar histórico" |

## 12. Decisões pendentes

1. **O OpenWA precisa guardar histórico?** Recomendação: não. Se a aplicação integrada guarda o que usa, a Fase 3
   resolve e a Fase 4 some.
2. **A Bella Gestão cria sessões e chaves sozinha?** O nome `bg-cliente2-…` sugere que sim. Nesse caso o papel
   provisionador é obrigatório, e a chave que ela usa hoje precisa ser revista.
3. **Suporte:** existe caso em que alguém da Formmicro precise ver uma conversa? Define se o acesso concedido pelo
   cliente entra junto ou depois.
4. **Fork ou upstream:** manter o modo privacidade só no fork da Formmicro ou propor ao projeto original.
