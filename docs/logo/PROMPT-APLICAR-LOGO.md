# Prompt: aplicar a marca "Bella Mensageria" no OpenWA

Cole este prompt no Claude Code, na raiz do repositório `C:\apps\openwa`.

---

Vamos trocar a marca visual deste projeto de **OpenWA** para **Bella Mensageria**. Ele é um componente da Bella Gestão que faz a gestão do WhatsApp.

## Escopo: só o visual
Trocar: nome exibido, logo, favicon, título da aba, textos da interface e traduções (PT e EN).
**Não trocar:** nome do pacote (`package.json`), imagem/serviço Docker, variáveis de ambiente, nomes de repositório, imports, rotas de API e qualquer identificador técnico. Isso quebraria o deploy.

## Novo logo (já criado)
Os arquivos estão em `docs/logo/`:
- `bella-mensageria-icon.svg`: ícone (balão de conversa com "B"), plum `#8E1B54` sobre creme `#FBF6F3`
- `bella-mensageria-icon-32.png`, `-64.png`, `-192.png`, `-512.png`, `bella-mensageria-icon.webp`, `favicon.ico`
- `bella-mensageria-logo.svg` e `bella-mensageria-logo.png`: versão horizontal "Bella Mensageria"

Os arquivos antigos (`openwa_logo.*`, `openwa.svg`) devem ficar como estão em `docs/logo/`.

## Passos
1. Procure todas as ocorrências visíveis de "OpenWA" (sem diferenciar maiúsculas, incluindo "Open WA" e "open-wa") em: dashboard/frontend, `index.html`, arquivos de tradução/i18n, páginas de login, sidebar, rodapé, e-mails/templates, README e docs voltados ao usuário, manifest/PWA e metadados.
2. Liste o que encontrou separando em "visual" (vai trocar) e "técnico" (não mexe), e siga com a troca do visual.
3. Substitua o texto exibido por **Bella Mensageria** (e "Bella Mensageria" no `<title>` e na sidebar, ao lado da versão).
4. Troque os assets do logo: ícone da sidebar, logo da tela de login, favicon (`favicon.ico` + PNGs), ícones do manifest, imagens Open Graph se existirem. Copie de `docs/logo/` para as pastas `public`/`assets` do frontend, usando o SVG sempre que o componente aceitar.
5. Ajuste a identidade visual do painel para a paleta Bella: cor primária plum `#8E1B54` e fundo creme `#FBF6F3`. A tela de Sessões já usa esse padrão, então só confira se o logo não destoa.
6. Rode a aplicação em localhost (porta 2785), abra Sessões, Painel e a tela de login e confirme: nome novo na sidebar, aba do navegador, favicon novo, nenhum "OpenWA" visível sobrando, e nada quebrado (sessões, QR e webhooks continuam funcionando).
7. Rode o lint/build/testes do projeto.
8. Não faça commit nem push. Mostre o resumo das mudanças (arquivos alterados) e as ocorrências de "OpenWA" que ficaram de propósito (técnicas).
