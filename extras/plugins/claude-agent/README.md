# Agente Claude (resposta automática)

Plugin do OpenWA que lê as mensagens recebidas no WhatsApp e responde com o Claude, da Anthropic,
usando a sua chave e as instruções do seu agente.

## Instalar

1. No painel do OpenWA, abra **Plugins** e instale o arquivo `claude-agent.zip`
   (ou pela API: `POST /api/plugins/install`, campo `file`).
2. Abra a configuração do plugin e preencha:
   - **Chave da API Anthropic** (fica mascarada depois de salva);
   - **Agente (instruções)**: já vem com um texto inicial para a Bella Gestão. Ajuste à vontade;
   - **Responder apenas a estes números (teste)**: coloque o seu número enquanto testa.
3. Em **Sessões do plugin**, ative só a sessão de teste (ex.: `teste-whats`).
4. Ative o plugin.

Requer OpenWA 0.32.1 ou mais recente.

## Como funciona

- O cliente manda mensagem. O plugin espera alguns segundos (**Espera antes de responder**) para juntar
  mensagens enviadas em sequência e responde uma vez só.
- O agente recebe as últimas mensagens da conversa como contexto (**Mensagens de histórico**). O histórico
  expira depois de **Validade do histórico** sem conversa.
- Áudio, imagem e outros: se vierem sozinhos, o bot envia **Resposta para áudio, imagem e outros**. Se
  vierem junto com texto, o agente é avisado de que o cliente mandou algo que ele não consegue ver.
- Grupos e status são ignorados (grupos podem ser ligados na configuração).

## Passagem para humano

O bot fica em silêncio numa conversa por **Pausa após atendimento humano** quando:

- alguém responde manualmente pelo celular, WhatsApp Web, painel ou API; ou
- o cliente escreve uma das **Palavras que chamam um humano**. O bot envia a **Mensagem ao passar para
  humano** e pausa.

Atenção: mensagens automáticas que a sua plataforma envia pela API do OpenWA para o mesmo contato
(lembretes, confirmações) também contam como "resposta manual" e pausam o bot naquela conversa.

Para retomar antes do prazo, o cliente (ou você, em teste) pode enviar o **Comando para apagar o
histórico** (`#reset`), que limpa o histórico e a pausa.

## Envio ao CRM (versão 1.1)

Quando a conversa termina, o plugin pede ao Claude um resumo estruturado do lead e envia para a API de leads
do CRM. Na Bella Gestão a API é `POST /api/v1/crm/leads`.

1. Na Bella Gestão, abra **CRM > Configurar > Integração** e clique em **Gerar chave**. Copie o endereço e a
   chave (a chave aparece uma vez só).
2. Na configuração do plugin, ligue **CRM: enviar leads ao fim da conversa** e preencha **CRM: endereço da
   API** e **CRM: chave da API**.
3. Ajuste **CRM: perguntas a extrair da conversa** (uma por linha).

Quando a conversa conta como encerrada:

- depois de **CRM: conversa encerrada após** sem nenhuma mensagem (padrão 30 min); ou
- na hora, quando o cliente pede um humano.

O que o CRM recebe: telefone, nome (do WhatsApp ou da conversa), temperatura (quente, morno ou frio), resumo,
próximo passo e as respostas às perguntas configuradas. A conversa completa só vai se **CRM: anexar a conversa
completa** estiver ligado.

No CRM: se o telefone já tem uma oportunidade aberta, a conversa entra como nota no histórico dela; senão nasce
um lead novo com a origem configurada (padrão "WhatsApp"). Reenviar a mesma conversa não duplica nada.

Regras do envio:

- Só vão ao CRM conversas em que o agente respondeu pelo menos uma vez. Conversas só entre pessoas não são
  enviadas.
- Se o CRM estiver fora do ar, o plugin tenta de novo (2, 4, 8... até 60 min, 6 tentativas) e registra no log.
- Se a IA falhar no resumo, o lead vai assim mesmo, com o aviso "Resumo indisponível".
- Depois de enviada, a conversa é apagada do armazenamento do plugin.
- As configurações do CRM valem para todas as sessões: são lidas da configuração geral do plugin.

## Modelo e custo

- Padrão: `claude-opus-5-5` com esforço `low`, o mais capaz e ainda rápido para conversa.
  Para baratear: `claude-sonnet-5-5` ou `claude-haiku-5-5`.
- **Usar modelo reserva em recusas** (ligado): se o modelo recusar uma mensagem por segurança, a
  Anthropic tenta de novo com outro modelo na mesma chamada. Vale para Opus 5.5, Opus 5, Sonnet 5.5 e
  Fable; é ignorado nos demais.
- Cada chamada tem até 30 s (limite do OpenWA para acesso de rede de plugins).

## Privacidade (LGPD)

O texto das conversas é enviado à Anthropic para gerar as respostas e o resumo, e o histórico curto fica
guardado no armazenamento do plugin, no servidor do OpenWA. Com o CRM ligado, o resumo e os dados do lead vão
para o CRM. Informe isso no aviso de privacidade.
