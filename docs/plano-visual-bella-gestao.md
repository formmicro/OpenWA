# Plano: padrão visual Bella Gestão no dashboard do OpenWA

Estudo de 25/11/2026. Origem do padrão: `C:\apps\formmicroapp`. Destino: `dashboard/`.
Nada foi alterado no código; este documento é o planejamento.

## 1. Resumo

- **Viável sem trocar de tecnologia.** O OpenWA usa CSS puro com variáveis; a Bella usa Tailwind 4 + shadcn/ui.
  A recomendação é portar os *tokens* e o *desenho dos componentes* para o CSS existente, sem migrar para Tailwind.
  Migrar significaria reescrever cerca de 14 mil linhas de CSS e os testes que as leem.
- **Base visual:** o tema do app do cliente (`src/styles.css`), que tem claro e escuro. Do console do operador
  (`src/styles/console.css`), mesma família de cor, vêm os tons de texto para estados (ok, alerta, crítico, info).
- **Trocar só os valores das cores não basta.** O botão primário atual usa texto escuro sobre verde. Sobre o ameixa
  ele fica ilegível (2,07:1) em 16 regras, e os testes de CSS não acusam.
- **Esforço estimado:** 7 a 9 dias de trabalho (seção 6).

## 2. Comparativo

| Item | OpenWA hoje | Bella Gestão | Distância |
| --- | --- | --- | --- |
| Stack de estilo | CSS puro por página | Tailwind 4 + shadcn/ui | Não migrar |
| Cor primária | Verde `#25d366` | Ameixa `#8e1b54` | Alta |
| Fundo | Cinza azulado `#f8fafc` | Creme `#fbf6f3` | Média |
| Texto e bordas | Slate | Tons de ameixa acinzentado | Média |
| Fonte de corpo | Plus Jakarta Sans | Plus Jakarta Sans | **Nenhuma** |
| Fonte de título | Plus Jakarta Sans | Source Serif 4 (console: Fraunces no H1) | Baixa |
| Raio base | 10 px | 10 px (controles 8, cards 14) | Quase nenhuma |
| Sombra | Três níveis | Uma, muito leve | Baixa |
| Botões | Maiores, 15 px, peso 600 | 36 px de altura, 14 px, peso 500 | Média |
| Menu ativo | Fundo suave | Fundo suave + barra de 4 px à esquerda | Baixa |
| Menu | 11 itens em lista única | Grupos recolhíveis | Opcional |
| Tema escuro | Claro, escuro, sistema | Claro e escuro | Manter o seletor atual |
| Ícones | lucide-react | lucide-react | **Nenhuma** |

## 3. Medições

Os testes estáticos de CSS (140 casos) foram executados em uma cópia de `dashboard/src`, fora do projeto.

| Cenário | Resultado |
| --- | --- |
| Código atual (cópia ajustada para Windows) | 140 de 140 passam |
| Paleta da seção 5 aplicada só nos tokens de `App.css` | 139 de 140 passam |

A única falha é um caso de `field-focus-hover.test.ts` que usa o verde como exemplo de cor "fraca"; o exemplo precisa
mudar. Isso vale com `--primary-text` do tema escuro declarado como cor literal. Mantido como `var(--primary)`, três
testes de `theme-contrast.test.ts` resolvem a variável pelo tema claro e falham.

O que os testes **não** pegam:

| Ponto | Quantidade |
| --- | --- |
| Regras com texto `#0f172a` sobre fundo primário (2,07:1 no ameixa) | 16 |
| Verdes escritos direto (`#25d366`, `#1da851`, `rgba(37,211,102,…)`) em 13 arquivos CSS | 59 |
| Usos dos tokens `--primary*` a revisar | 123 |
| Cores fixas em `DashboardCharts.tsx` | séries e 16 tipos de mensagem |
| Tokens próprios do chat (`--chat-*`), com cores do WhatsApp | 3 blocos de tema |

**Limites da medição:** a suíte completa (cerca de 256 arquivos de teste) não foi executada, porque as dependências
do dashboard não estão instaladas. Nenhuma tela foi renderizada. Nesta máquina Windows, parte dos testes de CSS falha
mesmo sem alteração (separador de caminho `\` e fim de linha CRLF); a linha de base confiável é Linux, WSL ou CI.

## 4. Decisões a tomar

| # | Decisão | Recomendação |
| --- | --- | --- |
| D1 | Só o visual, ou também nome e logo? | Visual agora; marca na fase 5, separada e opcional |
| D2 | Tela de conversas: manter a cara do WhatsApp? | Aplicar Bella: destaque ameixa, balão enviado em rosa claro, tique de leitura azul mantido |
| D3 | Serifa em quais títulos? | Só no H1, como no console. A tela é densa e técnica |
| D4 | Agrupar o menu lateral? | Depois. Exige textos novos em 15 idiomas |
| D5 | Onde manter a customização? | Fork próprio. O `origin` atual é o repositório público `rmyndharis/OpenWA` |

## 5. Mapa de tokens

Valores em `dashboard/src/App.css`. Alterar **no próprio arquivo**: os testes de contraste leem os tokens dali, e um
arquivo de sobreposição os deixaria validando o verde antigo.

| Token | Claro | Escuro | Observação |
| --- | --- | --- | --- |
| `--primary` | `#8e1b54` | `#d5558c` | Marca |
| `--primary-hover` | `#6a1240` | `#e06b9d` | |
| `--primary-foreground` **(novo)** | `#ffffff` (8,62:1) | `#120f0d` (5,01:1) | Branco no escuro daria 3,81:1 |
| `--primary-text` | `#8e1b54` | `#e883b0` | Literal nos dois temas |
| `--primary-soft` | `rgba(142,27,84,.10)` | 18% de `--primary` | |
| `--bg-light` | `#fbf6f3` | `#120f0d` | Fundo da página |
| `--bg-white`, `--bg-card` | `#ffffff` | `#1e1a17` | Superfícies |
| `--text-primary` | `#2a1720` | `#f3f1f1` | |
| `--text-secondary` | `#55414a` | `#cfc8c6` | |
| `--text-muted` | `#6e5560` | `#a49c9a` | |
| `--border` | `#ecdde3` | `#383230` | |
| `--control-border` | `#947c87` | `#7d716d` | Mais forte que o da Bella, para manter 3:1 |
| `--error` / `--error-text` | `#a3401c` / `#a3401c` | `#f04c55` / `#ff7b80` | Terracota, distinto da marca |
| `--success` / `--success-text` | `#25975b` / `#17603c` | `#24a965` / igual | |
| `--warning` / `--warning-text` | `#ed9e2f` / `#8a4b06` | `#e69d25` / igual | |
| `--info` | `#1f4a8f` | `#3da5cd` | |
| `--shadow-sm` | `0 1px 3px rgb(0 0 0 / .05)` | manter | |

Os blocos escuros são dois (`[data-theme='dark']` e `prefers-color-scheme`) e precisam ficar iguais.

## 6. Fases

Cada fase vira um PR e deixa o dashboard funcional.

### Fase 0 — Preparação (0,5 dia)

- Criar fork e branch; instalar com `npm ci`.
- Rodar `npm run lint`, `npm run typecheck`, `npm run build` e `npm test` em Linux/WSL e guardar o resultado.
- Capturar telas das 12 páginas, nos dois temas, em desktop e celular.

**Pronto quando:** há linha de base registrada.

### Fase 1 — Preparar o CSS, sem mudar a aparência (1 a 1,5 dia)

- Criar `--primary-foreground` (valor atual `#0f172a`) e usar nas 16 regras.
- Trocar os 59 verdes fixos por tokens ou `color-mix()` sobre `--primary`.
- Estados "conectado", "pronto", "ativo" e "sucesso" passam a usar `--success`. Marca deixa de significar status.
  Locais: `Dashboard.css`, `Infrastructure.css`, `ApiKeys.css`, `Webhooks.css`, `MessageTester.css`.
- Novo teste: texto sobre fundo primário usa `--primary-foreground` e tem 4,5:1.

**Pronto quando:** telas iguais às da fase 0 (salvo o tom do verde de status) e testes passando.
Esta fase é neutra em relação à marca e pode ser proposta ao projeto original, o que reduz conflitos futuros.

### Fase 2 — Paleta e tipografia (1 dia)

- Aplicar a seção 5.
- Adicionar `@fontsource-variable/source-serif-4`, importar em `main.tsx` e criar `--font-display` para o H1.
  Não usar Google Fonts como a Bella faz: a CSP do gateway só aceita fontes locais.
- Em hebraico e árabe, o H1 continua na fonte do idioma. Conferir o fallback em híndi, télugo e chinês.
- Atualizar os testes que citam o verde e os comentários de contraste em `App.css`.

**Pronto quando:** testes passam e não resta verde fora do chat e dos gráficos.

**Resultado (2026-11-27):** aplicada e verificada em Linux (lint, typecheck, build, 2.859 testes). O verde só resta em
`Chats.css` (`--chat-accent`, mais seis regras com texto `#0f172a` sobre ele) e em `DashboardCharts.tsx`: ambos
pertencem à fase 4. Nos blocos escuros, `--primary-text` e `--success-text` são declarados como valor literal, não
`var(--primary)`/`var(--success)`, porque os testes de contraste não resolvem a referência no bloco escuro. A
comparação de telas antes/depois ainda não foi feita.

### Fase 3 — Componentes (2 a 3 dias)

| Componente | Padrão Bella | Arquivos |
| --- | --- | --- |
| Botões | 36 px, 14 px, peso 500, raio 8; variantes primário, contorno, fantasma, destrutivo | `index.css` e cópias por página |
| Campos e selects | 36 px, raio 8, anel de foco na cor da marca | `index.css`, `CustomSelect.css` |
| Cards | Raio 10 a 14, borda fina, sombra leve | CSS das páginas |
| Tabelas | Cabeçalho discreto, linhas compactas, realce no hover, números tabulares | páginas com tabela |
| Selos de status | Fundo suave + texto escuro do mesmo tom | páginas |
| Menu lateral | 256 px, ícones 18 px, item ativo com barra de 4 px (`inset-inline-start`, por causa do RTL) | `Layout.tsx`, `Layout.css` |
| Cabeçalho de página | H1 serifado de 24 px e subtítulo suave | `PageHeader.css` |
| Modais e toasts | Raio e sombra do padrão | `index.css`, `Toast.css` |
| Login e carregamento | Cartão centrado sobre creme, logo no topo | `Login.css` |

Manter os blocos `forced-colors`, os anéis de foco e o escopo por página, todos cobertos por testes. Revisar o
transbordo de textos longos no menu (alemão, télugo).

**Pronto quando:** comparação visual das 12 páginas aprovada.

**Resultado parcial (2026-11-27):** feito nos arquivos globais, sem tocar nas cópias por página: botões primário,
secundário e perigoso (14 px, peso 500, padding 0,5 × 1 rem); campos e selects (padding 0,5 rem, 14 px); modal (raio
14, título e rótulos mais leves); toast (sombra mais leve, bordas em `--error`/`--warning`/`--success`); título de
página em 24 px; item ativo do menu com barra de 4 px em `inset-inline-start` (espelha em RTL); cabeçalhos de tabela
com peso 600 e números tabulares. Mantidos de propósito: largura do menu em 260 px (a medida está em margens e em
cálculos dos testes de layout; 256 px não compensa), cards em raio 12 px (já dentro da faixa) e o login (já no padrão).
A comparação visual foi dispensada pelo Marcelo; a aprovação será feita no Docker.

### Fase 4 — Conversas e gráficos (1 dia)

- `Chats.css`: ajustar `--chat-accent*`, pílulas, balão enviado (claro `#f6e8ee`, escuro `#492537`) e fundo,
  conforme D2. Revalidar links, horários, tiques e nomes de remetente sobre os novos balões.
- `DashboardCharts.tsx`: séries enviadas e recebidas nas cores da marca e de apoio. A paleta de 16 tipos de mensagem
  continua variada, para não repetir cores.

**Pronto quando:** testes de contraste do chat passam nos três blocos de tema.

**Resultado (2026-11-27):** aplicada e verificada em Linux (lint, typecheck, build, 2.902 testes). `--chat-accent` é a
ameixa (`#8e1b54` no claro, `#d5558c` nos dois blocos escuros), balão enviado `#f6e8ee`/`#492537`, fundos e textos
quentes, e o texto sobre o destaque usa `--primary-foreground` (as seis regras com `#0f172a` saíram). O tique de
leitura e os links seguem azuis; `--chat-link-out` ficou em `#01608d` para passar 4,5:1 no balão rosa. O teste do
tile do grupo passou a medir o contraste em cada tema, e `--chat-accent` saiu da lista de "fundos claros".
`DashboardCharts.tsx` já usava `var(--primary)`. O verde antigo não resta em nenhum CSS ou TSX do dashboard, só citado em dois testes (`contrast-pairs.test.ts` e
`focus-ring.test.ts`).

### Fase 5 — Marca, opcional (0,5 a 1 dia)

| Item | Local |
| --- | --- |
| Ícone e logo | `public/favicon.svg`, `public/openwa_logo.webp`, `Layout.tsx`, `Login.tsx` |
| Nome | `index.html`, `useDocumentTitle.ts`, `common.appName` e frases com "OpenWA" nos 15 idiomas |
| Rodapé do login e link de documentação | `Login.tsx`, `login.footer` |
| Título da API | `src/config/swagger.config.ts` |

- `logo-horizontal.svg` desenha o nome com `<text>` em Source Serif 4; dentro de `<img>` essa fonte não carrega.
  Converter o texto em curvas.
- O logo usa magenta (`#a8004f`, `#d6006c`) e a interface usa ameixa. Confirmar se é o desejado.
- Não renomear identificadores técnicos (`X-OpenWA-Signature`, `openwa_theme`).
- A licença MIT exige manter o aviso de autoria no código distribuído (`LICENSE`).

### Fase 6 — Validação e documentação (1 dia)

**Resultado (2026-11-27):** suíte completa (2.902 testes), lint, typecheck, build, Prettier e `npm run i18n:check`
(15 idiomas, 1.212 chaves) passam em Linux. `docs/17-dashboard-design.md` foi atualizado com a paleta, a tipografia e
os componentes. A conferência manual abaixo não foi feita por mim (a captura de telas foi dispensada) e fica para o
Marcelo, no Docker.

- Suíte completa, build e `npm run i18n:check`.
- Conferência manual: claro e escuro, celular, hebraico/árabe, alto contraste do Windows, teclado, zoom de 200%.
- Atualizar `docs/17-dashboard-design.md` (paleta, contraste, seção 17.7).

## 7. Riscos

| Risco | Efeito | Mitigação |
| --- | --- | --- |
| Atualizações do projeto original (94 commits em CSS nos últimos 30 dias) | Conflitos frequentes | Fase 1 enviada ao original; mudanças pequenas; atualizar o fork com frequência |
| Botões ilegíveis sem os testes acusarem | Falha de acessibilidade | Fase 1 antes da paleta, com teste novo |
| Marca vermelho-arroxeada confundida com erro | Leitura errada de status | Erro em terracota, sempre com ícone ou texto |
| Fonte nova bloqueada pela CSP | Fallback silencioso | Pacote local; conferir no build servido pela API |

## 8. Fora do escopo

Migração para Tailwind/shadcn, mudanças de fluxo ou de API, e o tema da documentação Swagger além do título.
