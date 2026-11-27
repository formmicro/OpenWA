'use strict';

/**
 * Agente Claude para OpenWA.
 *
 * 1. Atendimento: lê as mensagens recebidas (gancho message:received), junta as que chegam em sequência, pede uma
 *    resposta ao Claude pela Messages API da Anthropic e responde no mesmo chat.
 * 2. CRM (opcional): quando a conversa termina (inatividade ou passagem para humano), pede ao Claude um resumo
 *    estruturado do lead e envia para a API de leads do CRM.
 *
 * Por que o trabalho roda fora do handler: o sandbox dá 5 s a cada handler de gancho, e uma resposta do Claude
 * costuma levar mais. O handler só registra a mensagem e retorna; a chamada à IA e o envio rodam em segundo plano
 * (net.fetch leva o sessionId explícito, como a doc do OpenWA pede para tarefas em segundo plano).
 *
 * Chamada HTTP direta (sem o SDK da Anthropic) porque todo acesso de rede do plugin precisa passar por
 * ctx.net.fetch, o fetch com proteção SSRF e lista de hosts do manifest.
 */

const API_URL = 'https://api.anthropic.com/v1/messages';
const API_VERSION = '2023-06-01';
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';
// Modelos que aceitam o parâmetro server-side `fallbacks`.
const FALLBACK_MODELS = new Set([
  'claude-fable-5-2',
  'claude-fable-5-1',
  'claude-opus-5-5',
  'claude-opus-5',
  'claude-sonnet-5-5',
]);
const IGNORED_TYPES = new Set(['revoked', 'call', 'masked', 'unknown', 'poll']);
const ECHO_TTL_MS = 3 * 60 * 1000;
const SEEN_TTL_MS = 10 * 60 * 1000;
const ERROR_NOTICE_COOLDOWN_MS = 15 * 60 * 1000;
const MAX_STORED_MESSAGES = 80;
const MAX_TRANSCRIPT = 200;
const SWEEP_INTERVAL_MS = 60 * 1000;
const CRM_MAX_ATTEMPTS = 6;
const CRM_KEEP_SENT_MS = 2 * 24 * 3600 * 1000;

const DEFAULTS = {
  enabled: true,
  model: 'claude-opus-5-5',
  effort: 'low',
  maxTokens: 2048,
  debounceSeconds: 4,
  historySize: 12,
  historyTtlHours: 24,
  humanKeywords: '',
  handoffMessage: '',
  pauseMinutes: 240,
  allowedNumbers: '',
  replyInGroups: false,
  nonTextMessage: '',
  errorMessage: '',
  useFallback: true,
  resetCommand: '#reset',
  crmEnabled: false,
  crmUrl: '',
  crmApiKey: '',
  crmInactivityMinutes: 30,
  crmOrigin: 'WhatsApp',
  crmFields: '',
  crmSendTranscript: false,
};

function readConfig(raw) {
  const c = Object.assign({}, DEFAULTS, raw || {});
  return {
    enabled: c.enabled !== false,
    apiKey: typeof c.apiKey === 'string' ? c.apiKey.trim() : '',
    model: String(c.model || DEFAULTS.model).trim(),
    effort: ['low', 'medium', 'high'].includes(c.effort) ? c.effort : DEFAULTS.effort,
    systemPrompt: typeof c.systemPrompt === 'string' ? c.systemPrompt : '',
    maxTokens: clampInt(c.maxTokens, 256, 8192, DEFAULTS.maxTokens),
    debounceMs: clampInt(c.debounceSeconds, 0, 20, DEFAULTS.debounceSeconds) * 1000,
    historySize: clampInt(c.historySize, 0, 40, DEFAULTS.historySize),
    historyTtlMs: clampInt(c.historyTtlHours, 1, 720, DEFAULTS.historyTtlHours) * 3600 * 1000,
    humanKeywords: splitList(c.humanKeywords).map(normalize).filter(Boolean),
    handoffMessage: String(c.handoffMessage || '').trim(),
    pauseMs: clampInt(c.pauseMinutes, 1, 10080, DEFAULTS.pauseMinutes) * 60 * 1000,
    allowedNumbers: splitList(c.allowedNumbers).map(digits).filter(Boolean),
    replyInGroups: c.replyInGroups === true,
    nonTextMessage: String(c.nonTextMessage || '').trim(),
    errorMessage: String(c.errorMessage || '').trim(),
    useFallback: c.useFallback !== false,
    resetCommand: String(c.resetCommand || '').trim(),
    crmEnabled: c.crmEnabled === true,
    crmUrl: /^https:\/\/[^\s/]+\/\S*$/i.test(String(c.crmUrl || '').trim()) ? String(c.crmUrl).trim() : '',
    crmApiKey: typeof c.crmApiKey === 'string' ? c.crmApiKey.trim() : '',
    crmInactivityMs: clampInt(c.crmInactivityMinutes, 5, 1440, DEFAULTS.crmInactivityMinutes) * 60 * 1000,
    crmOrigin: String(c.crmOrigin || '').trim() || DEFAULTS.crmOrigin,
    crmFields: String(c.crmFields || '')
      .split('\n')
      .map(s => s.trim())
      .filter(Boolean)
      .slice(0, 20),
    crmSendTranscript: c.crmSendTranscript === true,
  };
}

function crmReady(cfg) {
  return cfg.crmEnabled && Boolean(cfg.crmUrl) && Boolean(cfg.crmApiKey);
}

function clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

function splitList(value) {
  return String(value || '')
    .split(/[,;\n]/)
    .map(s => s.trim())
    .filter(Boolean);
}

function digits(value) {
  return String(value || '').replace(/\D/g, '');
}

/** Minúsculas, sem acentos e com espaços normalizados, para comparar palavras-chave. */
function normalize(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** O WhatsApp usa *negrito* e _itálico_; o modelo às vezes escreve **markdown**. */
function toWhatsApp(text) {
  return text
    .replace(/\*\*(.+?)\*\*/g, '*$1*')
    .replace(/^#{1,6}\s+/gm, '')
    .trim();
}

function describeNonText(type) {
  const names = {
    image: 'uma imagem',
    video: 'um vídeo',
    audio: 'um áudio',
    voice: 'um áudio',
    document: 'um documento',
    sticker: 'uma figurinha',
    location: 'uma localização',
    contact: 'um contato',
  };
  return names[type] || 'um conteúdo que não é texto';
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/** Telefone (só dígitos) de um chat `<número>@c.us` / `@s.whatsapp.net`; vazio para `@lid` e grupos. */
function phoneFromChatId(chatId) {
  const [user, server] = String(chatId || '').split('@');
  if (server === 'c.us' || server === 's.whatsapp.net') return digits(user);
  return '';
}

const SPEAKER_LABEL = { cliente: 'Cliente', agente: 'Agente', atendente: 'Atendente' };

function transcriptText(transcript) {
  return transcript.map(m => `${SPEAKER_LABEL[m.de] || m.de}: ${m.texto}`).join('\n');
}

const LEAD_SCHEMA = {
  type: 'object',
  properties: {
    nome: { type: 'string' },
    empresa: { type: 'string' },
    email: { type: 'string' },
    temperatura: { type: 'string', enum: ['quente', 'morno', 'frio'] },
    resumo: { type: 'string' },
    proximoPasso: { type: 'string' },
    campos: {
      type: 'array',
      items: {
        type: 'object',
        properties: { rotulo: { type: 'string' }, valor: { type: 'string' } },
        required: ['rotulo', 'valor'],
        additionalProperties: false,
      },
    },
  },
  required: ['nome', 'empresa', 'email', 'temperatura', 'resumo', 'proximoPasso', 'campos'],
  additionalProperties: false,
};

function extractionPrompt(cfg) {
  const lines = [
    'Você recebe uma conversa de WhatsApp entre um cliente e o atendimento de uma empresa e extrai os dados do lead para o CRM.',
    'Use só o que estiver escrito na conversa. Quando uma informação não aparecer, deixe o texto vazio. Não invente.',
    '',
    'nome: nome da pessoa, se ela disse. empresa: nome do negócio dela, se disse. email: se informou.',
    'temperatura: "quente" se mostrou intenção clara de contratar ou agendar; "morno" se tem interesse mas sem próximo passo definido; "frio" se foi só curiosidade, sem perfil ou sem interesse.',
    'resumo: 2 a 3 frases em português sobre quem é o cliente, o que precisa e como a conversa terminou.',
    'proximoPasso: o que ficou combinado ou o que a equipe deve fazer agora.',
  ];
  if (cfg.crmFields.length) {
    lines.push(
      '',
      'campos: um item para cada pergunta abaixo, na mesma ordem, com rotulo igual ao texto da pergunta e valor com a resposta (vazio se não aparecer):',
      ...cfg.crmFields.map(f => `- ${f}`),
    );
  } else {
    lines.push('', 'campos: lista vazia.');
  }
  return lines.join('\n');
}

class ClaudeAgentPlugin {
  constructor() {
    this.ctx = null;
    /** key -> { sessionId, chatId, cfg, items: [], timer } */
    this.buffers = new Map();
    /** key -> Promise: serializa o processamento por conversa. */
    this.queues = new Map();
    /** message id -> timestamp, para não responder duas vezes à mesma mensagem. */
    this.seen = new Map();
    /** key -> [{ text, at }]: respostas do próprio bot, para não confundi-las com um humano. */
    this.echoes = new Map();
    /** key -> timestamp do último aviso de erro enviado ao cliente. */
    this.lastErrorNotice = new Map();
    this.sweepTimer = null;
    this.sweeping = false;
  }

  async onLoad(ctx) {
    this.ctx = ctx;
    ctx.registerHook('message:received', hookCtx => this.onReceived(hookCtx));
    ctx.registerHook('message:sent', hookCtx => this.onSent(hookCtx));
    this.startSweeper();
    ctx.logger.log('Agente Claude carregado');
  }

  async onEnable() {
    this.startSweeper();
  }

  async onDisable() {
    for (const b of this.buffers.values()) clearTimeout(b.timer);
    this.buffers.clear();
    this.stopSweeper();
  }

  async onUnload() {
    this.stopSweeper();
  }

  async healthCheck() {
    const cfg = readConfig(this.ctx && this.ctx.config);
    if (!cfg.apiKey) return { healthy: false, message: 'Chave da API Anthropic não configurada' };
    if (cfg.crmEnabled && !crmReady(cfg)) {
      return { healthy: false, message: 'Envio ao CRM ligado, mas falta o endereço https ou a chave do CRM' };
    }
    return { healthy: true, message: `Modelo ${cfg.model}${crmReady(cfg) ? ' · CRM ligado' : ''}` };
  }

  startSweeper() {
    if (this.sweepTimer) return;
    this.sweepTimer = setInterval(() => {
      void this.sweep();
    }, SWEEP_INTERVAL_MS);
    if (typeof this.sweepTimer.unref === 'function') this.sweepTimer.unref();
  }

  stopSweeper() {
    if (this.sweepTimer) clearInterval(this.sweepTimer);
    this.sweepTimer = null;
  }

  // ---------------------------------------------------------------------------------------------
  // Ganchos (rápidos: só registram e retornam)
  // ---------------------------------------------------------------------------------------------

  onReceived(hookCtx) {
    try {
      const sessionId = hookCtx.sessionId;
      const msg = hookCtx.data || {};
      const cfg = readConfig(this.ctx.config); // config já mesclada com a da sessão deste evento
      if (!cfg.enabled || !sessionId || !msg.id) return { continue: true };
      if (msg.fromMe || msg.isStatusBroadcast) return { continue: true };
      if (msg.isGroup && !cfg.replyInGroups) return { continue: true };
      if (IGNORED_TYPES.has(msg.type)) return { continue: true };
      if (this.alreadySeen(msg.id)) return { continue: true };
      if (!cfg.apiKey) {
        this.ctx.logger.warn('Mensagem recebida, mas a chave da API Anthropic não está configurada');
        return { continue: true };
      }

      const chatId = msg.chatId || msg.from;
      const key = `${sessionId}|${chatId}`;
      const contact = msg.contact || {};
      const item = {
        type: msg.type,
        text: msg.type === 'text' ? String(msg.body || '').trim() : '',
        name: String(contact.pushName || contact.name || '').trim(),
        phone: phoneFromChatId(chatId) || digits(msg.senderPhone || contact.number || ''),
      };
      this.buffer(key, sessionId, chatId, cfg, item);
    } catch (error) {
      this.ctx.logger.error('Falha ao registrar mensagem recebida', error);
    }
    return { continue: true };
  }

  onSent(hookCtx) {
    try {
      const sessionId = hookCtx.sessionId;
      const msg = hookCtx.data || {};
      if (!sessionId || !msg.fromMe) return { continue: true };
      const cfg = readConfig(this.ctx.config);
      if (!cfg.enabled) return { continue: true };
      const chatId = msg.chatId || msg.to;
      if (!chatId) return { continue: true };
      const key = `${sessionId}|${chatId}`;
      const body = String(msg.body || '').trim();
      if (this.isBotEcho(key, body)) return { continue: true };

      // Alguém respondeu manualmente (celular, WhatsApp Web, painel ou API): o bot sai de cena.
      this.enqueue(key, async () => {
        await this.pauseChat(key, cfg.pauseMs);
        if (body) {
          await this.appendHistory(key, [{ role: 'assistant', content: body }]);
          if (crmReady(cfg)) await this.recordConversation(key, sessionId, chatId, [{ de: 'atendente', texto: body }]);
        }
        this.ctx.logger.log('Atendimento humano detectado; bot pausado na conversa', { chatId });
      });
    } catch (error) {
      this.ctx.logger.error('Falha ao tratar mensagem enviada', error);
    }
    return { continue: true };
  }

  // ---------------------------------------------------------------------------------------------
  // Agrupamento e fila por conversa
  // ---------------------------------------------------------------------------------------------

  buffer(key, sessionId, chatId, cfg, item) {
    let b = this.buffers.get(key);
    if (!b) {
      b = { sessionId, chatId, cfg, items: [], timer: null };
      this.buffers.set(key, b);
    }
    b.cfg = cfg;
    b.items.push(item);
    clearTimeout(b.timer);
    b.timer = setTimeout(() => {
      if (this.buffers.get(key) === b) this.buffers.delete(key);
      this.enqueue(key, () => this.process(key, b));
    }, cfg.debounceMs);
  }

  enqueue(key, task) {
    const previous = this.queues.get(key) || Promise.resolve();
    const next = previous
      .catch(() => undefined)
      .then(task)
      .catch(error => this.ctx.logger.error('Falha ao processar conversa', error))
      .finally(() => {
        if (this.queues.get(key) === next) this.queues.delete(key);
      });
    this.queues.set(key, next);
    return next;
  }

  // ---------------------------------------------------------------------------------------------
  // Atendimento (segundo plano)
  // ---------------------------------------------------------------------------------------------

  async process(key, b) {
    const { sessionId, chatId, cfg, items } = b;
    const crm = crmReady(cfg);
    const meta = {
      name: items.map(i => i.name).filter(Boolean).pop() || '',
      phone: items.map(i => i.phone).filter(Boolean).pop() || '',
    };

    if (!(await this.isAllowed(sessionId, chatId, cfg))) {
      this.ctx.logger.log('Número fora da lista "Responder apenas a estes números"; mensagem ignorada', { chatId });
      return;
    }

    const texts = items.filter(i => i.type === 'text' && i.text).map(i => i.text);
    const others = items.filter(i => i.type !== 'text');
    const what = [...new Set(others.map(o => describeNonText(o.type)))].join(', ');
    const customerLine = [texts.join('\n'), what ? `[enviou ${what}]` : ''].filter(Boolean).join('\n');
    const record = entries =>
      crm ? this.recordConversation(key, sessionId, chatId, entries, meta) : Promise.resolve();

    // O comando de reset vem antes da pausa: é ele que destrava uma conversa pausada.
    if (cfg.resetCommand && texts.join('\n').trim() === cfg.resetCommand) {
      await this.storage().delete(this.histKey(key));
      await this.storage().delete(this.pauseKey(key));
      await this.storage().delete(this.convKey(key));
      await this.send(sessionId, chatId, key, 'Histórico da conversa apagado.');
      return;
    }

    const pausedUntil = await this.pausedUntil(key);
    if (pausedUntil) {
      this.ctx.logger.log(
        `Conversa em atendimento humano até ${new Date(pausedUntil).toISOString()}; mensagem não respondida (envie ${cfg.resetCommand || 'o comando de reset'} para retomar)`,
        { chatId },
      );
      if (customerLine) await record([{ de: 'cliente', texto: customerLine }]);
      return;
    }

    if (texts.length === 0) {
      if (others.length > 0 && cfg.nonTextMessage) {
        await this.send(sessionId, chatId, key, cfg.nonTextMessage);
        await record([
          { de: 'cliente', texto: customerLine },
          { de: 'agente', texto: cfg.nonTextMessage },
        ]);
      }
      return;
    }

    const joined = texts.join('\n');

    const normalized = normalize(joined);
    if (cfg.humanKeywords.some(k => normalized.includes(k))) {
      if (cfg.handoffMessage) await this.send(sessionId, chatId, key, cfg.handoffMessage);
      await this.appendHistory(key, [{ role: 'user', content: joined }]);
      await this.pauseChat(key, cfg.pauseMs);
      const entries = [{ de: 'cliente', texto: customerLine }];
      if (cfg.handoffMessage) entries.push({ de: 'agente', texto: cfg.handoffMessage });
      // Passou para humano: o lead vai ao CRM agora, para a equipe já atender sabendo do contexto.
      await record(entries);
      if (crm) await this.markConversationDone(key);
      this.ctx.logger.log('Cliente pediu atendimento humano; bot pausado na conversa', { chatId });
      return;
    }

    let userContent = joined;
    if (what) userContent += `\n\n[O cliente também enviou ${what}, que você não consegue ver.]`;

    const history = await this.loadHistory(key, cfg);
    const messages = history.slice(-cfg.historySize);
    while (messages.length > 0 && messages[0].role !== 'user') messages.shift();
    messages.push({ role: 'user', content: userContent });

    let reply;
    try {
      reply = await this.callClaude(sessionId, cfg, messages);
    } catch (error) {
      this.ctx.logger.error('Falha ao obter resposta do Claude', error, { chatId });
      await this.appendHistory(key, [{ role: 'user', content: userContent }]);
      await record([{ de: 'cliente', texto: customerLine }]);
      await this.notifyError(sessionId, chatId, key, cfg);
      return;
    }

    // Um humano pode ter assumido enquanto o Claude pensava.
    if (await this.isPaused(key)) {
      await this.appendHistory(key, [{ role: 'user', content: userContent }]);
      await record([{ de: 'cliente', texto: customerLine }]);
      return;
    }

    await this.send(sessionId, chatId, key, reply);
    await this.appendHistory(key, [
      { role: 'user', content: userContent },
      { role: 'assistant', content: reply },
    ]);
    await record([
      { de: 'cliente', texto: customerLine },
      { de: 'agente', texto: reply },
    ]);
  }

  async callClaude(sessionId, cfg, messages) {
    const body = {
      model: cfg.model,
      max_tokens: cfg.maxTokens,
      messages,
      output_config: { effort: cfg.effort },
      cache_control: { type: 'ephemeral' },
    };
    if (cfg.systemPrompt.trim()) body.system = cfg.systemPrompt;
    const useFallback = cfg.useFallback && FALLBACK_MODELS.has(cfg.model);
    if (useFallback) body.fallbacks = 'default';

    const data = await this.anthropicRequest(sessionId, cfg, body, useFallback);
    const text = firstText(data);
    if (data.stop_reason === 'max_tokens') {
      this.ctx.logger.warn('Resposta cortada pelo limite de tokens; aumente "Limite de tokens por resposta"');
    }
    return toWhatsApp(text);
  }

  /** POST na Messages API com uma nova tentativa para 429/5xx. Devolve o JSON da resposta. */
  async anthropicRequest(sessionId, cfg, body, withFallbackBeta) {
    const headers = {
      'content-type': 'application/json',
      'x-api-key': cfg.apiKey,
      'anthropic-version': API_VERSION,
    };
    if (withFallbackBeta) headers['anthropic-beta'] = FALLBACK_BETA;

    const payload = JSON.stringify(body);
    const startedAt = Date.now();
    let res;
    for (let attempt = 1; ; attempt++) {
      res = await this.ctx.net.fetch(API_URL, {
        method: 'POST',
        headers,
        body: payload,
        timeoutMs: 30000,
        sessionId,
      });
      const retryable = res.status === 429 || res.status >= 500;
      if (res.ok || !retryable || attempt >= 2 || Date.now() - startedAt > 8000) break;
      await sleep(2000);
    }

    let data;
    try {
      data = JSON.parse(res.body || '{}');
    } catch {
      data = {};
    }
    if (!res.ok) {
      const detail = (data && data.error && data.error.message) || res.statusText || 'erro desconhecido';
      throw new Error(`Anthropic HTTP ${res.status}: ${detail}`);
    }
    if (data.stop_reason === 'refusal') {
      const category = data.stop_details && data.stop_details.category;
      throw new Error(`O modelo recusou responder${category ? ` (categoria: ${category})` : ''}`);
    }
    return data;
  }

  async notifyError(sessionId, chatId, key, cfg) {
    if (!cfg.errorMessage) return;
    const last = this.lastErrorNotice.get(key) || 0;
    if (Date.now() - last < ERROR_NOTICE_COOLDOWN_MS) return;
    this.lastErrorNotice.set(key, Date.now());
    await this.send(sessionId, chatId, key, cfg.errorMessage);
  }

  async send(sessionId, chatId, key, text) {
    this.rememberEcho(key, text);
    try {
      await this.ctx.messages.sendText(sessionId, chatId, text);
    } catch (error) {
      this.ctx.logger.error('Falha ao enviar resposta no WhatsApp', error, { chatId });
    }
  }

  async isAllowed(sessionId, chatId, cfg) {
    if (cfg.allowedNumbers.length === 0) return true;
    const number = await this.phoneOf(sessionId, chatId);
    return cfg.allowedNumbers.some(n => number === n || number.endsWith(n) || n.endsWith(number));
  }

  /** Telefone (dígitos) do chat; resolve `@lid` pelo motor quando possível. */
  async phoneOf(sessionId, chatId) {
    const direct = phoneFromChatId(chatId);
    if (direct) return direct;
    if (String(chatId).endsWith('@lid')) {
      try {
        return phoneFromChatId(await this.ctx.engine.canonicalChatId(sessionId, chatId));
      } catch {
        return '';
      }
    }
    return '';
  }

  // ---------------------------------------------------------------------------------------------
  // CRM: registro da conversa e envio ao fim
  // ---------------------------------------------------------------------------------------------

  convKey(key) {
    return `conv:${key}`;
  }

  /** Acrescenta mensagens à conversa em aberto (ou abre uma nova, se a anterior já foi enviada). */
  async recordConversation(key, sessionId, chatId, entries, meta) {
    const now = Date.now();
    let conv = await this.storage().get(this.convKey(key));
    if (!conv || conv.sentAt) {
      conv = { sessionId, chatId, startedAt: now, lastActivityAt: now, botReplied: false, transcript: [] };
    }
    for (const e of entries) if (e.texto) conv.transcript.push({ de: e.de, texto: e.texto, at: now });
    conv.transcript = conv.transcript.slice(-MAX_TRANSCRIPT);
    conv.lastActivityAt = now;
    conv.botReplied = conv.botReplied || entries.some(e => e.de === 'agente');
    if (meta && meta.name) conv.name = meta.name;
    if (meta && meta.phone) conv.phone = meta.phone;
    await this.storage().set(this.convKey(key), conv);
  }

  /** Marca a conversa para ir ao CRM na próxima varredura, sem esperar a inatividade. */
  async markConversationDone(key) {
    const conv = await this.storage().get(this.convKey(key));
    if (!conv || conv.sentAt) return;
    conv.closeNow = true;
    await this.storage().set(this.convKey(key), conv);
    void this.sweep();
  }

  /** Roda a cada minuto: envia ao CRM as conversas encerradas. */
  async sweep() {
    if (this.sweeping || !this.ctx) return;
    this.sweeping = true;
    try {
      const cfg = readConfig(this.ctx.config);
      if (!crmReady(cfg)) return;
      const now = Date.now();
      const keys = await this.storage().list('conv:');
      for (const storageKey of keys) {
        const key = storageKey.slice('conv:'.length);
        const conv = await this.storage().get(storageKey);
        if (!conv) continue;
        if (conv.sentAt) {
          if (now - conv.sentAt > CRM_KEEP_SENT_MS) await this.storage().delete(storageKey);
          continue;
        }
        const ended = conv.closeNow || now - conv.lastActivityAt >= cfg.crmInactivityMs;
        if (!ended) continue;
        if (!conv.botReplied) {
          // Só conversa entre pessoas, sem o agente: não é lead do agente.
          await this.storage().delete(storageKey);
          continue;
        }
        if (conv.nextAttemptAt && conv.nextAttemptAt > now) continue;
        await this.enqueue(key, () => this.deliverToCrm(storageKey, cfg));
      }
    } catch (error) {
      this.ctx.logger.error('Falha na varredura de conversas para o CRM', error);
    } finally {
      this.sweeping = false;
    }
  }

  async deliverToCrm(storageKey, cfg) {
    const conv = await this.storage().get(storageKey);
    if (!conv || conv.sentAt) return;

    if (!conv.lead) conv.lead = await this.extractLead(conv, cfg);
    const phone = conv.phone || (await this.phoneOf(conv.sessionId, conv.chatId));
    if (!phone) {
      this.ctx.logger.warn('Conversa sem telefone conhecido; não foi enviada ao CRM', { chatId: conv.chatId });
      conv.sentAt = Date.now();
      conv.crmFailed = 'sem telefone';
      await this.storage().set(storageKey, conv);
      return;
    }

    const lead = conv.lead;
    const campos = {};
    for (const c of lead.campos) if (c.valor) campos[c.rotulo] = c.valor;
    const payload = {
      telefone: phone,
      referencia: `${conv.sessionId}|${conv.chatId}|${conv.startedAt}`,
      origem: cfg.crmOrigin,
      nome: lead.nome || conv.name || '',
      empresa: lead.empresa,
      email: lead.email,
      temperatura: lead.temperatura,
      resumo: lead.resumo,
      proximoPasso: lead.proximoPasso,
      campos,
    };
    if (cfg.crmSendTranscript) payload.conversa = conv.transcript.map(m => ({ de: m.de, texto: m.texto }));

    let ok = false;
    let detail = '';
    try {
      const res = await this.ctx.net.fetch(cfg.crmUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.crmApiKey}` },
        body: JSON.stringify(payload),
        timeoutMs: 20000,
        sessionId: conv.sessionId,
      });
      ok = res.ok;
      detail = `HTTP ${res.status} ${String(res.body || '').slice(0, 300)}`;
    } catch (error) {
      detail = error instanceof Error ? error.message : String(error);
    }

    if (ok) {
      conv.sentAt = Date.now();
      conv.transcript = []; // já está no CRM; não guarda conversa sem necessidade
      delete conv.lead;
      await this.storage().set(storageKey, conv);
      this.ctx.logger.log('Lead enviado ao CRM', { chatId: conv.chatId });
      return;
    }

    conv.attempts = (conv.attempts || 0) + 1;
    if (conv.attempts >= CRM_MAX_ATTEMPTS) {
      conv.sentAt = Date.now();
      conv.crmFailed = detail;
      this.ctx.logger.error(`Desisti de enviar o lead ao CRM após ${conv.attempts} tentativas: ${detail}`, undefined, {
        chatId: conv.chatId,
      });
    } else {
      conv.nextAttemptAt = Date.now() + Math.min(60, 2 ** conv.attempts) * 60 * 1000;
      this.ctx.logger.warn(`Falha ao enviar lead ao CRM (tentativa ${conv.attempts}): ${detail}`, { chatId: conv.chatId });
    }
    await this.storage().set(storageKey, conv);
  }

  /** Resumo estruturado da conversa pelo Claude. Se falhar, envia o lead sem resumo, para não perdê-lo. */
  async extractLead(conv, cfg) {
    const empty = {
      nome: '',
      empresa: '',
      email: '',
      temperatura: '',
      resumo: '',
      proximoPasso: '',
      campos: [],
    };
    if (!cfg.apiKey || conv.transcript.length === 0) return empty;
    try {
      const data = await this.anthropicRequest(
        conv.sessionId,
        cfg,
        {
          model: cfg.model,
          max_tokens: 4096,
          system: extractionPrompt(cfg),
          messages: [{ role: 'user', content: transcriptText(conv.transcript) }],
          output_config: { effort: 'low', format: { type: 'json_schema', schema: LEAD_SCHEMA } },
        },
        false,
      );
      const parsed = JSON.parse(firstText(data));
      return {
        nome: String(parsed.nome || ''),
        empresa: String(parsed.empresa || ''),
        email: String(parsed.email || ''),
        temperatura: ['quente', 'morno', 'frio'].includes(parsed.temperatura) ? parsed.temperatura : '',
        resumo: String(parsed.resumo || ''),
        proximoPasso: String(parsed.proximoPasso || ''),
        campos: Array.isArray(parsed.campos)
          ? parsed.campos
              .filter(c => c && typeof c.rotulo === 'string')
              .map(c => ({ rotulo: c.rotulo.trim(), valor: String(c.valor || '').trim() }))
          : [],
      };
    } catch (error) {
      this.ctx.logger.error('Falha ao resumir a conversa para o CRM; enviando sem resumo', error, {
        chatId: conv.chatId,
      });
      return Object.assign(empty, { resumo: 'Resumo indisponível (falha da IA). Veja a conversa no WhatsApp.' });
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Estado: histórico, pausa, ecos e deduplicação
  // ---------------------------------------------------------------------------------------------

  storage() {
    return this.ctx.storage;
  }

  histKey(key) {
    return `hist:${key}`;
  }

  pauseKey(key) {
    return `pause:${key}`;
  }

  async loadHistory(key, cfg) {
    const stored = await this.storage().get(this.histKey(key));
    if (!stored || !Array.isArray(stored.messages)) return [];
    if (Date.now() - (stored.updatedAt || 0) > cfg.historyTtlMs) return [];
    return stored.messages.filter(
      m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content,
    );
  }

  async appendHistory(key, entries) {
    const stored = await this.storage().get(this.histKey(key));
    const messages = stored && Array.isArray(stored.messages) ? stored.messages : [];
    messages.push(...entries);
    await this.storage().set(this.histKey(key), {
      updatedAt: Date.now(),
      messages: messages.slice(-MAX_STORED_MESSAGES),
    });
  }

  async pauseChat(key, ms) {
    await this.storage().set(this.pauseKey(key), { until: Date.now() + ms });
  }

  async isPaused(key) {
    return Boolean(await this.pausedUntil(key));
  }

  /** Fim da pausa (timestamp) se a conversa está em atendimento humano; senão 0. */
  async pausedUntil(key) {
    const pause = await this.storage().get(this.pauseKey(key));
    return pause && pause.until > Date.now() ? pause.until : 0;
  }

  rememberEcho(key, text) {
    const now = Date.now();
    const list = (this.echoes.get(key) || []).filter(e => now - e.at < ECHO_TTL_MS);
    list.push({ text: normalize(text), at: now });
    this.echoes.set(key, list);
  }

  isBotEcho(key, body) {
    const now = Date.now();
    const list = (this.echoes.get(key) || []).filter(e => now - e.at < ECHO_TTL_MS);
    const target = normalize(body);
    const index = list.findIndex(e => e.text === target);
    if (index >= 0) list.splice(index, 1);
    if (list.length > 0) this.echoes.set(key, list);
    else this.echoes.delete(key);
    return index >= 0;
  }

  alreadySeen(id) {
    const now = Date.now();
    if (this.seen.size > 2000) {
      for (const [k, at] of this.seen) if (now - at > SEEN_TTL_MS) this.seen.delete(k);
    }
    if (this.seen.has(id)) return true;
    this.seen.set(id, now);
    return false;
  }
}

function firstText(data) {
  const text = (Array.isArray(data.content) ? data.content : [])
    .filter(block => block && block.type === 'text' && typeof block.text === 'string')
    .map(block => block.text)
    .join('')
    .trim();
  if (!text) throw new Error(`Resposta vazia do modelo (stop_reason: ${data.stop_reason})`);
  return text;
}

module.exports = ClaudeAgentPlugin;
module.exports.default = ClaudeAgentPlugin;
