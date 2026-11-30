'use strict';

/**
 * WhatsApp pela Cloud API oficial da Meta (WHATSAPP_CLOUD_SPEC.md, fases 2 e 3).
 *
 * Lógica PURA: sem Firestore e sem secrets. Quem lê os secrets e o banco é o
 * index.js (whatsappWebhook). O fetch é injetável para os testes.
 *
 * Conferido na documentação vigente da Meta em 29/11/2026:
 *  - Envio: POST https://graph.facebook.com/{versão}/{phone-number-id}/messages
 *    com Authorization: Bearer <token>. "to" com + e código do país.
 *  - Webhook: object 'whatsapp_business_account', entry[].changes[] com
 *    field 'messages'; value.messages[] (recebidas) e value.statuses[]
 *    (sent, delivered, read, failed, played).
 *  - Assinatura: X-Hub-Signature-256: sha256=<hex>, HMAC SHA-256 do corpo bruto
 *    com o App Secret.
 *
 * Telefone nunca aparece inteiro em log: use mascararTelefone.
 */

const crypto = require('crypto');

// Versão da Graph API. Única referência no código: trocar aqui ao migrar.
// v27.0 é a vigente desde 04/11/2026 (changelog da Graph API).
const GRAPH_API_VERSION = 'v27.0';
const GRAPH_API_BASE = 'https://graph.facebook.com';

const JANELA_ATENDIMENTO_MS = 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 10_000;

const PALAVRAS_OPT_OUT = ['SAIR', 'PARAR'];

// ── Telefone ────────────────────────────────────────────────────────────────

/**
 * Normaliza um telefone brasileiro para E.164 sem o "+": 55 + DDD + 9 dígitos.
 * Aceita máscara, +55, 0055, e celular antigo de 8 dígitos (a Meta às vezes
 * manda o wa_id brasileiro sem o 9). Devolve null se não for celular válido.
 *
 *   normalizarTelefone('(11) 98765-4321')  → '5511987654321'
 *   normalizarTelefone('551187654321')     → '5511987654321'
 */
function normalizarTelefone(tel) {
  let d = String(tel == null ? '' : tel).replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.startsWith('55') && (d.length === 12 || d.length === 13)) d = d.slice(2);
  if (d.startsWith('0')) d = d.slice(1); // 0 de discagem interurbana

  // DDD + 8 dígitos de celular (começa com 6 a 9): insere o 9
  if (d.length === 10 && /^[6-9]$/.test(d[2])) d = d.slice(0, 2) + '9' + d.slice(2);

  if (d.length !== 11) return null;
  if (!/^[1-9][1-9]$/.test(d.slice(0, 2))) return null; // DDD
  if (d[2] !== '9') return null;                          // celular
  return '55' + d;
}

/** '5511987654321' → '5511*******21'. Para log, nunca o número inteiro. */
function mascararTelefone(tel) {
  const d = String(tel == null ? '' : tel).replace(/\D/g, '');
  if (d.length < 7) return '***';
  return d.slice(0, 4) + '*'.repeat(d.length - 6) + d.slice(-2);
}

// ── Assinatura do webhook ───────────────────────────────────────────────────

/**
 * Confere X-Hub-Signature-256 (formato "sha256=<hex>") contra o HMAC SHA-256
 * do corpo BRUTO (Buffer ou string, exatamente como chegou) com o App Secret.
 * Comparação em tempo constante. Qualquer entrada faltando ou malformada → false.
 */
function verificarAssinatura(rawBody, cabecalho, appSecret) {
  if (!appSecret || rawBody == null || typeof cabecalho !== 'string') return false;
  const m = /^sha256=([0-9a-f]{64})$/i.exec(cabecalho.trim());
  if (!m) return false;
  const corpo = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody), 'utf8');
  const esperada = crypto.createHmac('sha256', appSecret).update(corpo).digest();
  const recebida = Buffer.from(m[1], 'hex');
  if (recebida.length !== esperada.length) return false;
  return crypto.timingSafeEqual(esperada, recebida);
}

// ── Leitura do webhook ──────────────────────────────────────────────────────

/**
 * Extrai do POST da Meta só o que o Dashboard usa. Não devolve nome do perfil
 * nem outros dados do contato (minimização, LGPD).
 *
 * @returns {{ mensagens: Array<{id, de, timestamp, tipo, texto}>,
 *             status: Array<{id, status, timestamp, destinatario, erro}> }}
 *   `de` e `destinatario` já normalizados (null se não for celular BR válido).
 */
function lerWebhook(body) {
  const out = { mensagens: [], status: [] };
  if (!body || body.object !== 'whatsapp_business_account' || !Array.isArray(body.entry)) return out;

  for (const entry of body.entry) {
    for (const change of (entry && Array.isArray(entry.changes) ? entry.changes : [])) {
      if (!change || change.field !== 'messages') continue;
      const value = change.value || {};

      for (const msg of (Array.isArray(value.messages) ? value.messages : [])) {
        if (!msg || !msg.id) continue;
        out.mensagens.push({
          id: String(msg.id),
          de: normalizarTelefone(msg.from),
          timestamp: _timestamp(msg.timestamp),
          tipo: msg.type || null,
          texto: msg.type === 'text' && msg.text && typeof msg.text.body === 'string' ? msg.text.body : null,
        });
      }

      for (const st of (Array.isArray(value.statuses) ? value.statuses : [])) {
        if (!st || !st.id || !st.status) continue;
        const e = Array.isArray(st.errors) && st.errors.length ? st.errors[0] : null;
        out.status.push({
          id: String(st.id),
          status: String(st.status),
          timestamp: _timestamp(st.timestamp),
          destinatario: normalizarTelefone(st.recipient_id),
          erro: e ? {
            codigo: e.code != null ? e.code : null,
            titulo: e.title || null,
            mensagem: e.message || null,
            detalhes: (e.error_data && e.error_data.details) || null,
          } : null,
        });
      }
    }
  }
  return out;
}

/** "SAIR" ou "PARAR", sem diferenciar maiúsculas, acento ou pontuação nas pontas. */
function ehOptOut(texto) {
  if (typeof texto !== 'string') return false;
  const t = texto.normalize('NFD').replace(/[̀-ͯ]/g, '')
    .trim().replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '').toUpperCase();
  return PALAVRAS_OPT_OUT.includes(t);
}

function _timestamp(ts) {
  const n = Number(ts);
  return Number.isFinite(n) && n > 0 ? n * 1000 : null; // a Meta manda segundos, em string
}

// ── Envio ───────────────────────────────────────────────────────────────────

/** A Meta recusa variável com quebra de linha, tabulação ou mais de 4 espaços seguidos. */
function validarParametroTemplate(v) {
  const s = String(v == null ? '' : v);
  if (!s.trim()) return false;
  if (/[\n\r\t]/.test(s)) return false;
  if (/ {5,}/.test(s)) return false;
  return true;
}

/** Monta o corpo do envio de template (exportado para teste). */
function montarPayloadTemplate({ para, template, idioma = 'pt_BR', parametros = [] }) {
  const payload = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: '+' + para,
    type: 'template',
    template: { name: template, language: { code: idioma } },
  };
  if (parametros.length) {
    payload.template.components = [{
      type: 'body',
      parameters: parametros.map(p => ({ type: 'text', text: String(p) })),
    }];
  }
  return payload;
}

/**
 * Envia template aprovado pela Meta (único tipo permitido fora da janela de 24h).
 * Nunca lança: devolve { ok, id, messageStatus, erro }.
 */
async function enviarTemplate({ token, phoneNumberId, telefone, template, idioma = 'pt_BR', parametros = [], fetch: fetchFn } = {}) {
  const para = normalizarTelefone(telefone);
  if (!para) return _falha('telefone_invalido', 'Telefone fora do padrão 55 + DDD + 9 dígitos.');
  if (!template || typeof template !== 'string') return _falha('template_ausente', 'Nome do template obrigatório.');
  if (!Array.isArray(parametros) || !parametros.every(validarParametroTemplate)) {
    return _falha('parametro_invalido', 'Variável vazia, com quebra de linha, tabulação ou mais de 4 espaços seguidos.');
  }
  return _post({ token, phoneNumberId, fetchFn, payload: montarPayloadTemplate({ para, template, idioma, parametros }) });
}

/**
 * Texto livre, só dentro da janela de 24h após a última mensagem DA PESSOA.
 * `ultimaRecebidaEm`: ms (ou Date) da última mensagem recebida dela.
 * Nunca lança: devolve { ok, id, messageStatus, erro }.
 */
async function enviarTexto({ token, phoneNumberId, telefone, texto, ultimaRecebidaEm, agora = Date.now(), fetch: fetchFn } = {}) {
  const para = normalizarTelefone(telefone);
  if (!para) return _falha('telefone_invalido', 'Telefone fora do padrão 55 + DDD + 9 dígitos.');
  if (typeof texto !== 'string' || !texto.trim()) return _falha('texto_vazio', 'Texto obrigatório.');
  const ultima = ultimaRecebidaEm instanceof Date ? ultimaRecebidaEm.getTime() : Number(ultimaRecebidaEm);
  if (!Number.isFinite(ultima) || ultima <= 0 || agora - ultima > JANELA_ATENDIMENTO_MS || ultima > agora) {
    return _falha('fora_da_janela', 'Fora da janela de 24 horas: só template.');
  }
  const payload = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: '+' + para,
    type: 'text',
    text: { preview_url: false, body: texto },
  };
  return _post({ token, phoneNumberId, fetchFn, payload });
}

async function _post({ token, phoneNumberId, fetchFn, payload }) {
  if (!token || !phoneNumberId) return _falha('sem_credenciais', 'Token ou Phone Number ID ausente.');
  const f = fetchFn || globalThis.fetch;
  const url = `${GRAPH_API_BASE}/${GRAPH_API_VERSION}/${encodeURIComponent(phoneNumberId)}/messages`;
  let resp, dados;
  try {
    resp = await f(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(TIMEOUT_MS) : undefined,
    });
  } catch (err) {
    return _falha('rede', String(err && err.message || err).slice(0, 200));
  }
  try { dados = await resp.json(); } catch (_) { dados = null; }

  const msg = dados && Array.isArray(dados.messages) ? dados.messages[0] : null;
  if (resp.ok && msg && msg.id) {
    return { ok: true, id: String(msg.id), messageStatus: msg.message_status || null, erro: null };
  }
  const e = (dados && dados.error) || {};
  return {
    ok: false, id: null, messageStatus: null,
    erro: {
      codigo: e.code != null ? e.code : `http_${resp.status}`,
      mensagem: String(e.message || e.error_user_msg || 'Resposta inesperada da Meta.').slice(0, 300),
    },
  };
}

function _falha(codigo, mensagem) {
  return { ok: false, id: null, messageStatus: null, erro: { codigo, mensagem } };
}

// ── Templates e aceite (fase 4) ────────────────────────────────────────────
//
// Textos aprovados pela Flávia em 29/11/2026 (categoria Utilidade, pt_BR). O link
// é fixo no corpo; as variáveis são só as listadas aqui, nesta ordem. Sem valores
// em reais no WhatsApp: o fechamento vai com nota e prioridade curta.

const IDIOMA_TEMPLATES = 'pt_BR';
const TEMPLATES = {
  // lembrete_orcamento foi reclassificado como Marketing pela Meta (30/11/2026):
  // o envio usa orcamento_mes_aberto (Utilidade). Mantido aqui só por histórico.
  lembrete_orcamento: ['primeiroNome', 'mesNome'],
  orcamento_mes_aberto: ['primeiroNome', 'mesNome'],
  fechamento_mensal:  ['primeiroNome', 'mesNome', 'nota', 'prioridade'],
  lembrete_aporte:    ['primeiroNome', 'mesNome'],
  // PJ (aprovados pela Flávia em 30/11/2026; empresa = contasPJ.nomeEmpresa)
  caixa_baixo_pj:         ['primeiroNome', 'empresa'],
  caixa_desatualizado_pj: ['primeiroNome', 'empresa'],
  vencimentos_hoje_pj:    ['primeiroNome', 'empresa', 'resumoVencimentos'],
  fechamento_mensal_pj:   ['primeiroNome', 'mesNome', 'empresa'],
  // caixa_desatualizado_pj e vencimentos_hoje_pj viraram Marketing na Meta
  // (30/11/2026); o envio usa as versões reescritas abaixo (Utilidade).
  saldo_caixa_pendente_pj: ['primeiroNome', 'empresa'],
  vencimentos_conta_pj:    ['primeiroNome', 'empresa', 'resumoVencimentos'],
};

const OPT_IN_VERSAO = '2026-11-29';

function textoOptIn(telefoneFormatado) {
  return `Quero receber lembretes do Dashboard Trilogia por WhatsApp no número ${telefoneFormatado}. ` +
    'As mensagens são enviadas pelo WhatsApp, serviço da Meta, que processa o envio. ' +
    'Não envio valores detalhados por lá, só lembretes, a nota e a prioridade do mês. ' +
    'Posso sair quando quiser, desmarcando aqui ou respondendo SAIR.';
}

/** '5511927975413' (ou qualquer formato BR) → '(11) 92797-5413'. Null se inválido. */
function formatarTelefone(tel) {
  const n = normalizarTelefone(tel);
  if (!n) return null;
  return `(${n.slice(2, 4)}) ${n.slice(4, 9)}-${n.slice(9)}`;
}

/** Texto limpo para variável de template: sem quebra de linha, tab ou espaços repetidos. */
function _limparVariavel(s, max) {
  return String(s == null ? '' : s).replace(/[\r\n\t]+/g, ' ').replace(/ {2,}/g, ' ').trim().slice(0, max);
}

function primeiroNome(nome) {
  const p = _limparVariavel(nome, 60).split(' ')[0];
  return p || 'mentorada';
}

/**
 * Prioridade do fechamento sem valores em reais. Recebe o objeto `prioridade`
 * de lib/fechamento (codigo + texto) e, para 'ajustar-categoria', o nome da
 * categoria mais estourada.
 */
function prioridadeCurta(prioridade, nomeCategoria) {
  const codigo = prioridade && prioridade.codigo;
  switch (codigo) {
    case 'fechar-conta':      return 'fechar o mês no positivo';
    case 'completar-aporte':  return 'completar o aporte da reserva';
    case 'ajustar-categoria': {
      const cat = _limparVariavel(nomeCategoria, 40);
      return cat ? `ajustar a categoria ${cat}` : 'ajustar a categoria que passou do limite';
    }
    case 'cadastrar-reserva': return 'cadastrar a sua reserva';
    case 'proximo-objetivo':  return 'definir o próximo objetivo';
    case 'definir-aporte':    return 'definir um aporte mensal';
    case 'manter-ritmo':      return 'manter o ritmo do aporte';
    default:                  return 'ver a prioridade no Dashboard';
  }
}

/**
 * Vencimentos de hoje da PJ só em quantidades, sem valores:
 * { contasAPagar: 2, impostos: 1, contasAReceber: 1 } →
 * '2 contas a pagar, 1 imposto e 1 recebimento'. Nada vencendo → ''.
 */
function resumoVencimentos({ contasAPagar = 0, impostos = 0, contasAReceber = 0 } = {}) {
  const n = (v) => Math.max(0, Math.floor(Number(v) || 0));
  const partes = [];
  if (n(contasAPagar)) partes.push(`${n(contasAPagar)} ${n(contasAPagar) === 1 ? 'conta a pagar' : 'contas a pagar'}`);
  if (n(impostos)) partes.push(`${n(impostos)} ${n(impostos) === 1 ? 'imposto' : 'impostos'}`);
  if (n(contasAReceber)) partes.push(`${n(contasAReceber)} ${n(contasAReceber) === 1 ? 'recebimento' : 'recebimentos'}`);
  if (partes.length <= 1) return partes.join('');
  return partes.slice(0, -1).join(', ') + ' e ' + partes[partes.length - 1];
}

/**
 * Lista de variáveis na ordem do template. Lança se o template não existir.
 * dados: { nome, apelido, mesNome, nota (número ou null), prioridade, nomeCategoria }
 */
function parametrosTemplate(template, dados = {}) {
  const campos = TEMPLATES[template];
  if (!campos) throw new Error(`Template desconhecido: ${template}`);
  // "Como quer ser chamada" (Minha conta) tem prioridade sobre o primeiro nome.
  const apelido = _limparVariavel(dados.apelido, 30);
  const valores = {
    primeiroNome: apelido || primeiroNome(dados.nome),
    mesNome: _limparVariavel(dados.mesNome, 40),
    nota: Number.isFinite(Number(dados.nota)) && dados.nota !== null && dados.nota !== '' ? String(Math.round(Number(dados.nota))) : 'sem nota',
    prioridade: prioridadeCurta(dados.prioridade, dados.nomeCategoria),
    empresa: _limparVariavel(dados.empresa, 60) || 'sua empresa',
    resumoVencimentos: _limparVariavel(resumoVencimentos(dados.vencimentos), 120),
  };
  return campos.map(c => valores[c]);
}

module.exports = {
  GRAPH_API_VERSION,
  IDIOMA_TEMPLATES,
  TEMPLATES,
  OPT_IN_VERSAO,
  textoOptIn,
  formatarTelefone,
  primeiroNome,
  prioridadeCurta,
  parametrosTemplate,
  resumoVencimentos,
  JANELA_ATENDIMENTO_MS,
  normalizarTelefone,
  mascararTelefone,
  verificarAssinatura,
  lerWebhook,
  ehOptOut,
  validarParametroTemplate,
  montarPayloadTemplate,
  enviarTemplate,
  enviarTexto,
};
