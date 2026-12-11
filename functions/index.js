'use strict';

const { ErrorReporting } = require('@google-cloud/error-reporting');
const errors = new ErrorReporting({ projectId: 'trilogia-dashboard', reportUnhandledRejections: true });

const { setGlobalOptions }   = require('firebase-functions/v2');
const { onCall, onRequest, HttpsError } = require('firebase-functions/v2/https');
const { onSchedule }         = require('firebase-functions/v2/scheduler');
const { onDocumentWritten }  = require('firebase-functions/v2/firestore');
const { defineSecret }       = require('firebase-functions/params');

// Todas as funções deployam em São Paulo (menor latência para usuárias brasileiras)
setGlobalOptions({ region: 'southamerica-east1' });
const admin = require('firebase-admin');

// Secrets via defineSecret — garante resolução para a versão mais recente a cada deploy.
const sGmail      = defineSecret('GMAIL_APP_PASSWORD');
const sClientId   = defineSecret('GOOGLE_CLIENT_ID');
const sClientSec  = defineSecret('GOOGLE_CLIENT_SECRET');
const sRefresh    = defineSecret('GOOGLE_REFRESH_TOKEN');
const sFolderId   = defineSecret('DRIVE_FOLDER_ID');
const sSA         = defineSecret('GOOGLE_SERVICE_ACCOUNT_JSON');
const sNotion     = defineSecret('NOTION_TOKEN');
const sDiagSecret = defineSecret('DIAGNOSTICO_WEBHOOK_SECRET');
const sKiwify     = defineSecret('KIWIFY_WEBHOOK_SECRET');
const sVapidPub   = defineSecret('VAPID_PUBLIC_KEY');
const sVapidPriv  = defineSecret('VAPID_PRIVATE_KEY');
const sMailerLite         = defineSecret('MAILERLITE_API_KEY');
const sMailerLiteRaiox    = defineSecret('MAILERLITE_GRUPO_RAIOX');
const sMailerLiteMapa     = defineSecret('MAILERLITE_GRUPO_MAPA');
const sMailerLiteJdd      = defineSecret('MAILERLITE_GRUPO_JDD');
const sMailerLiteReserva  = defineSecret('MAILERLITE_GRUPO_RESERVA_RENDE');
const sZapiId             = defineSecret('ZAPI_INSTANCE_ID');
const sZapiToken  = defineSecret('ZAPI_TOKEN');
const sZapiClient = defineSecret('ZAPI_CLIENT_TOKEN');
const sZapiWebhookTokenCRM = defineSecret('ZAPI_WEBHOOK_TOKEN_CRM'); // zapiWebhookCRM
const sAnthropic  = defineSecret('ANTHROPIC_API_KEY'); // categorizarExtratoIA — substitui o Custom GPT do Raio-X
const sSmokeToken = defineSecret('SMOKE_TEST_TOKEN'); // smokeTestAlerta — token compartilhado com scripts/smoke-test.js
// WhatsApp Cloud API da Meta (WHATSAPP_CLOUD_SPEC.md). O webhook usa App Secret e
// Verify Token. WHATSAPP_TOKEN e WHATSAPP_PHONE_NUMBER_ID (envio, fase 4) foram
// gravados em 30/11/2026. Secret declarado aqui sem existir no Firebase faz
// QUALQUER deploy de functions falhar ("no value for the secret").
const sWhatsappToken      = defineSecret('WHATSAPP_TOKEN');
const sWhatsappPhoneId    = defineSecret('WHATSAPP_PHONE_NUMBER_ID');
const SECRETS_WHATSAPP    = [sWhatsappToken, sWhatsappPhoneId];
const sWhatsappAppSecret  = defineSecret('WHATSAPP_APP_SECRET');
const sWhatsappVerifyTok  = defineSecret('WHATSAPP_VERIFY_TOKEN');

const { requireAuth, requireAdmin, requireSelfOrAdmin, getSheetId, requireContaPJAccess, requireSelfOrPartner } = require('./lib/auth');
const { SheetsClient }    = require('./lib/sheets');
const { provisionar, deletePlanilha } = require('./lib/provisionar');
const { MailerLiteClient } = require('./lib/mailerlite');
const fechamentoPJ = require('./lib/fechamentoPJ');
const { ZApiClient }       = require('./lib/zapi');
// Esteira pós-venda por WhatsApp via Z-API: desligada em 07/12/2026 (o
// WhatsApp é pela API oficial). true volta a agendar e enviar pela Z-API.
const ESTEIRA_ZAPI_ATIVA   = false;
const { calcularAgregadosOrcamento } = require('./lib/orcamento-calc-shared');
const {
  sendEmail,
  emailRenovacaoPerfil,
  emailSemPerfil,
  emailLembreteOrcamento,
  emailLembreteAporte,
  emailLembretePlanejamento,
  emailOnboardingParado,
  emailCaixaBaixoPJ,
  emailFechamentoPJ,
  emailMesVazioPJ,
  emailInicioMesPJ,
  emailAniversarioDia,
  emailAniversarioAtiva,
  emailAniversarioInativa,
  emailVencimentosHojePJ,
  emailNovidades,
  emailNovidadesJun2026,
  emailNovidadesJun2026v3,
  emailNovidadesJun2026Completo,
  emailNovidadesJul2026,
  emailNovidadesJul2026Completo,
  emailNovidadesAgo2026Completo,
  emailModoClaroAporteAgo2026,
  emailDiaDoCliente,
  emailModoCasal2026,
  emailModoCasalGestaoConjunta2026,
  emailNovidadesOut2026,
  emailNovidadesNov2026,
  emailNovidadesVisualNov2026,
  emailNovidadesDez2026,
  emailPoliticaInvestimentosNov2026,
  emailPoliticaPrivacidadeOut2026,
  emailPoliticaPrivacidadeNov2026,
  emailTrilogiaTesteNov2026,
  emailNovoConteudoClube,
  emailBalancoJul2026,
  emailMultiplasContasJul2026,
  emailRaioXJul2026,
  emailPatrimonioIAJul2026,
  emailJornadaDashboard,
  emailIR,
  emailReenvioAcesso,
  emailConviteUsuarioSecundarioPJ,
  emailConviteParceiro,
  emailVinculoAceito,
  emailVinculoRecusado,
  emailBoasVindas,
  emailExpiracaoProxima,
  emailCobrancasDia,
  emailImpostosDia,
  emailRetencaoDia1,
  emailRetencaoDia3,
  emailRetencaoDia7,
  emailRelatorioMensal,
  emailFechamentoMensal,
  emailConviteRetomar,
  emailComunicadoTecnico,
  emailUpgradeDashboard,
} = require('./lib/mailer');
const fechamentoLib = require('./lib/fechamento');
const trilogiaLib   = require('./lib/trilogia');
const whatsappCloud = require('./lib/whatsappCloud');

admin.initializeApp();
const db = admin.firestore();

// ─── Helpers internos ─────────────────────────────────────────────────────────
/**
 * Nome usado nos e-mails e mensagens: o apelido de "Minha conta" quando existir,
 * senão o primeiro nome do cadastro (decisão da Flávia, 30/11/2026). Os templates do
 * mailer pegam a primeira palavra do nome; os espaços do apelido viram espaço
 * inseparável para um apelido de duas palavras ("Ana Lu") não ser cortado.
 */
function _nomeTratamento(m, padrao = 'mentorada') {
  const apelido = String((m && m.apelido) || '').replace(/\s+/g, ' ').trim();
  if (apelido) return apelido.replace(/ /g, '\u00A0');
  return _primeiroNome(m && m.nome, padrao);
}

/** Primeira palavra do nome do cadastro (padrão dos e-mails sem apelido, 30/11/2026). */
function _primeiroNome(nome, padrao = 'mentorada') {
  return String(nome || '').trim().split(/\s+/)[0] || padrao;
}

function maskEmail(e) {
  if (!e) return '';
  const s = String(e);
  const i = s.indexOf('@');
  if (i < 2) return '***@***';
  return s.slice(0, 2) + '***' + s.slice(i);
}

async function deleteSubcolecao(uid, nomeColecao) {
  const snap = await db.collection('mentoradas').doc(uid).collection(nomeColecao).get();
  if (snap.empty) return;
  const batch = db.batch();
  snap.docs.forEach(d => batch.delete(d.ref));
  await batch.commit();
}

/**
 * Converte um arquivo OFX (extrato bancário no padrão universal dos bancos —
 * OFX 1.x/SGML sem fechamento de tag, ou OFX 2.x/XML bem formado, ambos
 * suportados pela mesma regex) numa tabela de texto simples, reaproveitando
 * o MESMO pipeline de IA que já existe pra texto colado/PDF/imagem
 * (categorizarExtratoIA e categorizarExtratoPJIA) — em vez de duplicar toda
 * a lógica de categorização/matching pra um formato novo.
 *
 * Achado 27/08/2026, Flávia: quis estender a importação por IA (que já
 * existe em texto/PDF/imagem, tanto PF quanto PJ) pra aceitar OFX também.
 * Vantagem de fazer o parse aqui em código, e não jogar o OFX bruto pra IA
 * ler: data e valor no OFX são sempre estruturados e sem ambiguidade
 * (AAAAMMDD, ponto decimal, sinal explícito no TRNAMT) — não faz sentido
 * pedir pra IA "adivinhar" o que já vem pronto; ela só entra depois, na
 * parte que exige julgamento (categoria, aporte de sócio vs. venda, etc.).
 *
 * @param {string} conteudo — texto bruto do arquivo .ofx (não é base64)
 * @returns {{ texto: string, total: number }}
 */
function _ofxParaTextoTabular(conteudo) {
  const blocos = conteudo.match(/<STMTTRN>([\s\S]*?)(?=<STMTTRN>|<\/BANKTRANLIST>|<\/STMTTRN>)/gi) || [];
  const linhas = [];

  for (const bloco of blocos) {
    const pegar = (tag) => {
      const m = bloco.match(new RegExp(`<${tag}>\\s*([^\\r\\n<]+)`, 'i'));
      return m ? m[1].trim() : '';
    };
    const dtBruta = pegar('DTPOSTED');
    const amtBruto = pegar('TRNAMT');
    if (!dtBruta || !amtBruto) continue; // linha sem os dois dados essenciais, ignora

    const ano = dtBruta.slice(0, 4), mes = dtBruta.slice(4, 6), dia = dtBruta.slice(6, 8);
    if (!/^\d{4}$/.test(ano) || !/^\d{2}$/.test(mes) || !/^\d{2}$/.test(dia)) continue;
    const data = `${ano}-${mes}-${dia}`;

    const valorNum = parseFloat(amtBruto.replace(/[^\d.-]/g, ''));
    if (!Number.isFinite(valorNum) || valorNum === 0) continue;

    const nome = pegar('NAME');
    const memo = pegar('MEMO');
    const trntype = pegar('TRNTYPE');
    const descricao = (nome || memo || trntype || 'Lançamento').slice(0, 200);
    const tipoLabel = valorNum < 0 ? 'DÉBITO (saída)' : 'CRÉDITO (entrada)';

    linhas.push(`${data} | ${tipoLabel} | R$ ${Math.abs(valorNum).toFixed(2)} | ${descricao}`);
  }

  const texto = linhas.length
    ? `Extrato bancário — arquivo OFX já convertido em tabela. Colunas: DATA | TIPO (indicador estrutural real de crédito/débito do banco, não inferido) | VALOR | DESCRIÇÃO.\n${linhas.join('\n')}`
    : '';
  return { texto, total: linhas.length };
}

// Arrays de defineSecret para cada grupo de funções.
const SECRETS_EMAIL  = [sGmail];
const SECRETS_SHEETS = [sSA, sFolderId];
const SECRETS_ALL    = [sGmail, sClientId, sClientSec, sRefresh, sFolderId, sSA];
const SECRETS_PUSH   = [sVapidPub, sVapidPriv];

// ID da pasta no Google Drive da Flávia onde ficam as planilhas das mentoradas.
const DRIVE_FOLDER_ID = process.env.DRIVE_FOLDER_ID || '';

// ─── Monitoramento de erros ───────────────────────────────────────────────────

/**
 * Envia alerta de erro para o admin por e-mail.
 * Usado pelas funções agendadas críticas quando falham de forma inesperada.
 */
async function alertarErro(funcao, erro) {
  // Reporta ao Cloud Error Reporting (capturado no GCP Console + alertas automáticos)
  try { errors.report(erro instanceof Error ? erro : new Error(String(erro))); } catch (_) {}

  const nodemailer = require('nodemailer');
  try {
    const transporter = nodemailer.createTransport({
      service: 'gmail',
      auth: { user: 'flaviasch@gmail.com', pass: process.env.GMAIL_APP_PASSWORD },
    });
    await transporter.sendMail({
      from:    '"Dashboard Trilogia" <flaviasch@gmail.com>',
      to:      'flaviasch@gmail.com',
      subject: `⚠️ Erro na função ${funcao}`,
      html: `
        <p style="font-family:sans-serif;font-size:14px;">
          A função <strong>${funcao}</strong> falhou em
          <strong>${new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}</strong>.
        </p>
        <pre style="background:#f4f4f5;padding:16px;border-radius:8px;font-size:13px;overflow:auto;">${String(erro?.stack || erro?.message || erro)}</pre>
        <p style="font-family:sans-serif;font-size:13px;color:#6b7280;">
          Verifique os logs em
          <a href="https://console.firebase.google.com/project/trilogia-dashboard/functions/logs">Firebase Console → Functions → Logs</a>.
        </p>`,
    });
  } catch (emailErr) {
    console.error('[alertarErro] Falha ao enviar alerta:', emailErr.message);
  }
}

/**
 * smokeTestAlerta — recebe o resultado do teste de fumaça pós-deploy
 * (scripts/smoke-test.js, rodado manualmente pela Flávia depois de cada deploy)
 * e dispara alertarErro se alguma das funções críticas falhou.
 *
 * Protegida por token compartilhado (SMOKE_TEST_TOKEN), mesmo padrão do
 * syncDiagnosticoWebhook — não é dado sensível (não dá acesso a nada além de
 * poder disparar um e-mail de alerta falso), mas ainda assim fica em Secret
 * Manager, nunca hardcoded.
 *
 * Body esperado: { token, ok: boolean, resultados: [{ funcao, ok, erro }] }
 */
exports.smokeTestAlerta = onRequest({ secrets: [sGmail, sSmokeToken] }, async (req, res) => {
  if (req.method !== 'POST') {
    res.status(405).send('Method not allowed');
    return;
  }

  const tokenRecebido = req.headers['x-smoke-test-token'] || req.body?.token;
  if (tokenRecebido !== sSmokeToken.value()) {
    console.warn('[smokeTestAlerta] Token inválido — requisição ignorada.');
    res.status(401).json({ error: 'unauthorized' });
    return;
  }

  const { ok, resultados } = req.body || {};

  if (ok === false) {
    const falhas = (Array.isArray(resultados) ? resultados : []).filter(r => !r.ok);
    const resumo = falhas.length > 0
      ? falhas.map(f => `• ${f.funcao}: ${f.erro}`).join('\n')
      : 'Smoke test reportou falha, mas sem detalhe de qual função.';
    console.error('[smokeTestAlerta] Falhas detectadas no pós-deploy:\n' + resumo);
    await alertarErro('smokeTest (pós-deploy)', new Error(resumo)).catch(() => {});
  } else {
    console.log('[smokeTestAlerta] ✅ Smoke test passou — nenhuma ação necessária.');
  }

  res.status(200).json({ recebido: true });
});

/**
 * Envolve uma função agendada com try/catch + alerta de erro.
 */
function comMonitoramento(nomeFuncao, fn) {
  return async (...args) => {
    try {
      return await fn(...args);
    } catch (err) {
      console.error(`[${nomeFuncao}] ERRO CRÍTICO:`, err);
      await alertarErro(nomeFuncao, err).catch(() => {});
      throw err; // propaga para o Cloud Functions registrar no log
    }
  };
}

/**
 * Idempotência para funções agendadas.
 * Usa transação atômica para garantir que mesmo com retry paralelo
 * a função executa apenas uma vez por data.
 *
 * @returns {boolean} true se já executou hoje (deve abortar), false se pode prosseguir
 */
async function jaExecutouHoje(nomeFuncao) {
  const hoje = new Date().toISOString().slice(0, 10); // YYYY-MM-DD
  const ref  = db.collection('_notif_ctrl').doc(`${nomeFuncao}_${hoje}`);
  try {
    await db.runTransaction(async (t) => {
      const snap = await t.get(ref);
      if (snap.exists) {
        // Já existe (executando ou enviado) — aborta via erro controlado
        throw Object.assign(new Error('JA_EXECUTOU'), { jaExecutou: true });
      }
      // Marca como executando — qualquer retry paralelo vai cair no branch acima
      t.set(ref, {
        status:     'executando',
        iniciadoEm: admin.firestore.FieldValue.serverTimestamp(),
      });
    });
    return false; // pode prosseguir
  } catch (err) {
    if (err.jaExecutou) {
      console.log(`[${nomeFuncao}] Já executou hoje (${hoje}) — abortando retry.`);
      return true;
    }
    // Erro real na transação — loga mas deixa a função continuar (melhor enviar do que não enviar)
    console.warn(`[${nomeFuncao}] Falha ao verificar idempotência:`, err.message);
    return false;
  }
}

/**
 * Marca a função agendada como concluída para a data de hoje.
 */
async function marcarEnviado(nomeFuncao) {
  const hoje = new Date().toISOString().slice(0, 10);
  const ref  = db.collection('_notif_ctrl').doc(`${nomeFuncao}_${hoje}`);
  await ref.update({
    status:       'enviado',
    concluidoEm:  admin.firestore.FieldValue.serverTimestamp(),
  }).catch(e => console.warn(`[${nomeFuncao}] Falha ao marcar enviado:`, e.message));
}

// ─── Push helper ─────────────────────────────────────────────────────────────

/**
 * Envia push para todas as subscriptions ativas de um uid.
 * Limpa automaticamente subscriptions inválidas (410 Gone).
 * Requer que sVapidPub e sVapidPriv estejam nos secrets da função chamadora.
 */
// As chaves VAPID passam por trim(): a versão 1 dos secrets foi gravada com
// quebra de linha no fim e todo push falhava desde 30/05/2026 (achado 30/11/2026).
async function sendPushToUid(uid, payload) {
  const webpush = require('web-push');
  webpush.setVapidDetails(
    'mailto:flaviasch@gmail.com',
    sVapidPub.value().trim(),
    sVapidPriv.value().trim(),
  );

  const snap = await db.collection('mentoradas').doc(uid)
    .collection('pushSubscriptions').get();
  if (snap.empty) return;

  const payloadStr = JSON.stringify(payload);
  const promises = snap.docs.map(async (doc) => {
    try {
      await webpush.sendNotification(doc.data(), payloadStr);
    } catch (err) {
      if (err.statusCode === 410 || err.statusCode === 404) {
        // Subscription expirada — remove do Firestore
        await doc.ref.delete().catch(() => {});
      }
    }
  });
  await Promise.allSettled(promises);
}

/**
 * Envia push para todas as mentoradas ativas.
 */
async function sendPushToAtivas(payload) {
  const webpush = require('web-push');
  webpush.setVapidDetails(
    'mailto:flaviasch@gmail.com',
    sVapidPub.value().trim(),
    sVapidPriv.value().trim(),
  );

  const payloadStr = JSON.stringify(payload);
  const subsSnap = await db.collectionGroup('pushSubscriptions').get();
  const promises = subsSnap.docs.map(async (doc) => {
    try {
      await webpush.sendNotification(doc.data(), payloadStr);
    } catch (err) {
      if (err.statusCode === 410 || err.statusCode === 404) {
        await doc.ref.delete().catch(() => {});
      }
    }
  });
  await Promise.allSettled(promises);
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Calcula o score de saúde financeira (0–100) a partir dos itens do orçamento,
 * das reservas e das categorias com limite planejado.
 *
 * Fallback usado só por getDashboardHome, quando ainda não existe score salvo
 * pro mês (salvarScoreMes, chamado por orcamento.html com a fórmula completa
 * — js/orcamento-calc.js). Deploy do Cloud Functions empacota só a pasta
 * functions/ (ver firebase.json), então não dá pra importar js/orcamento-calc.js
 * direto daqui — por isso essa cópia existe.
 *
 * Diferença conhecida e intencional: esta versão NÃO exclui compras na
 * fatura de cartão em ABERTO (getDashboardHome não lê a coleção de cartões,
 * pra ficar leve) — orcamento.html exclui. Na prática o score fica um pouco
 * mais pessimista aqui até a mentorada abrir a aba Orçamento uma vez no mês
 * (o que salva o score correto e sobrescreve este). Pesos/faixas de pontos
 * abaixo devem continuar batendo com calcularScore() em orcamento.html —
 * cobertos por testes em functions/test/score.test.js.
 */
function calcularScoreMes(orcItens, reservas, cats, { aporteNeutro = false } = {}) {
  const receita      = orcItens.filter(i => i.tipo === 'receita').reduce((s, i) => s + i.valor, 0);
  const despesa      = orcItens.filter(i => i.tipo === 'despesa').reduce((s, i) => s + i.valor, 0);
  const totalAporte  = orcItens.filter(i => i.tipo === 'aporte' ).reduce((s, i) => s + i.valor, 0);
  const sobra        = receita - despesa;
  const totalPlan    = (reservas || []).reduce((s, r) => s + (r.aporte || 0), 0);

  // ① Sobra
  const sobraPct = receita > 0 ? sobra / receita * 100 : 0;
  let ptsSobra = 0;
  if      (sobraPct >= 30) ptsSobra = 100;
  else if (sobraPct >= 20) ptsSobra = 80;
  else if (sobraPct >= 10) ptsSobra = 50;
  else if (sobraPct > 0)   ptsSobra = 20;

  // ② Aporte
  let ptsAporte = 0;
  if (totalPlan > 0) {
    const execPct = totalAporte / totalPlan * 100;
    if      (execPct >= 100) ptsAporte = 100;
    else if (execPct >= 80)  ptsAporte = 80;
    else if (execPct >= 50)  ptsAporte = 50;
    else if (execPct > 0)    ptsAporte = 20;
  }

  // ③ Orçamento (categorias com limite)
  const catsComLimite = (cats || []).filter(c => c.limite > 0);
  let ptsOrcamento = 75; // neutro quando sem limites definidos
  if (catsComLimite.length > 0) {
    const despesasArr = orcItens.filter(i => i.tipo === 'despesa');
    const estouradas = catsComLimite.filter(c => {
      // _normCat (case/acento-insensível) — mesmo critério de orcamento.html;
      // comparação exata deixava "Alimentação"/"alimentação" contarem separado.
      const gasto = despesasArr.filter(d => _normCat(d.categoria) === _normCat(c.nome)).reduce((s, d) => s + d.valor, 0);
      return gasto > c.limite;
    }).length;
    if      (estouradas === 0) ptsOrcamento = 100;
    else if (estouradas === 1) ptsOrcamento = 70;
    else if (estouradas === 2) ptsOrcamento = 40;
    else                       ptsOrcamento = 0;
  }

  // ④ Regularidade
  const ptsRegularidade = (receita > 0 || despesa > 0) ? 100 : 0;

  // Aporte neutro até o dia 28 do mês corrente (achado 02/11/2026, Flávia:
  // score 25 no dia 2 só porque o aporte, que costuma sair no fim do mês,
  // ainda não tinha sido registrado). Enquanto neutro, o aporte sai da conta
  // e os outros pesos são reescalados. Passa a contar no dia 28 ou assim que
  // qualquer aporte do mês for lançado, efetivado ou pendente.
  if (aporteNeutro && totalAporte <= 0) {
    return Math.round((ptsSobra * 0.30 + ptsOrcamento * 0.25 + ptsRegularidade * 0.10) / 0.65);
  }
  return Math.round(ptsSobra * 0.30 + ptsAporte * 0.35 + ptsOrcamento * 0.25 + ptsRegularidade * 0.10);
}

// achado 03/11/2026, Flávia: print em PNG da posição da corretora falhava na
// importação com IA. O front manda o arquivo como veio e o servidor rotulava
// toda imagem como image/jpeg; a API da Anthropic confere e recusa (400).
// Lê o tipo real pelos primeiros bytes do base64.
function tipoImagemBase64(base64) {
  if (base64.startsWith('iVBORw0KGgo')) return 'image/png';
  if (base64.startsWith('/9j/'))        return 'image/jpeg';
  if (base64.startsWith('R0lGOD'))      return 'image/gif';
  if (base64.startsWith('UklGR'))       return 'image/webp';
  throw new HttpsError('invalid-argument', 'Formato de imagem não suportado. Envie em PNG ou JPG (um print da tela serve).');
}

// achado 03/11/2026, Flávia: posição em dólar era convertida pela IA com uma
// cotação "de memória" (chute, variando de uma importação pra outra). Agora a
// IA devolve o valor na moeda original e o servidor converte pela PTAX de
// fechamento do Banco Central (cotação de compra, a mesma convenção da Receita
// para bens no exterior). Pega o último boletim dos últimos 10 dias, o que
// cobre fim de semana, feriado e o horário antes do fechamento (~13h).
const _cachePtax = new Map(); // moeda -> { valor, data, exp }
async function cotacaoPtax(moeda) {
  const cache = _cachePtax.get(moeda);
  if (cache && cache.exp > Date.now()) return cache;
  const [a, m, d] = hoje().split('-').map(Number);
  const fim = new Date(Date.UTC(a, m - 1, d));
  const ini = new Date(fim.getTime() - 10 * 86_400_000);
  const fmt = (dt) => `${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}-${dt.getUTCFullYear()}`;
  const url = 'https://olinda.bcb.gov.br/olinda/servico/PTAX/versao/v1/odata/'
    + 'CotacaoMoedaPeriodo(moeda=@moeda,dataInicial=@dataInicial,dataFinalCotacao=@dataFinalCotacao)'
    + `?@moeda='${moeda}'&@dataInicial='${fmt(ini)}'&@dataFinalCotacao='${fmt(fim)}'`
    + "&$format=json&$filter=tipoBoletim%20eq%20'Fechamento'";
  let ultimo;
  try {
    const resp = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const lista = (await resp.json())?.value || [];
    ultimo = lista[lista.length - 1];
  } catch (err) {
    console.error(`[cotacaoPtax] Falha ao buscar PTAX ${moeda}:`, err.message);
  }
  const valor = Number(ultimo?.cotacaoCompra);
  if (!Number.isFinite(valor) || valor <= 0) {
    throw new HttpsError('unavailable', `Não consegui buscar a cotação oficial (${moeda}) no Banco Central agora. Tente de novo em alguns minutos.`);
  }
  const resultado = { valor, data: String(ultimo.dataHoraCotacao).slice(0, 10), exp: Date.now() + 3_600_000 };
  _cachePtax.set(moeda, resultado);
  return resultado;
}

// achado 30/07/2026, Flávia: fatura que só fecha dia 30 aparecia com o mês
// seguinte já "aberto" um dia antes da hora. Causa: toISOString() é sempre
// UTC, e o Cloud Functions roda em UTC — entre 21h e 23h59 no horário de
// Brasília (UTC-3), o servidor já "vê" o dia seguinte, adiantando em até 3h
// qualquer cálculo de fechamento de fatura/virada de mês. Usa o fuso de
// Brasília explicitamente, não o horário do servidor.
const _FUSO_BR = 'America/Sao_Paulo';
const _fmtDataBR = new Intl.DateTimeFormat('en-CA', { timeZone: _FUSO_BR, year: 'numeric', month: '2-digit', day: '2-digit' });
function hoje() {
  return _fmtDataBR.format(new Date()); // en-CA formata como YYYY-MM-DD
}

/**
 * Remove '<' e '>' de texto livre digitado pela usuária antes de gravar
 * (auditoria de segurança 01/10/2026, achado Alto de XSS armazenado). É a
 * segunda camada: a primeira é o escapeHtml no frontend, que também cobre
 * dado antigo já gravado com esses caracteres.
 */
function _semTagHtml(v) {
  return typeof v === 'string' ? v.replace(/[<>]/g, '') : v;
}
function _limparCamposTexto(obj, campos) {
  if (obj && typeof obj === 'object') {
    for (const c of campos) if (typeof obj[c] === 'string') obj[c] = _semTagHtml(obj[c]);
  }
  return obj;
}
function _limparItensTexto(arr, campos) {
  if (Array.isArray(arr)) arr.forEach(it => _limparCamposTexto(it, campos));
  return arr;
}

/**
 * Rate limiting por usuária/ação usando Firestore como contador.
 * Lança HttpsError 'resource-exhausted' se o limite for atingido.
 *
 * @param {string} uid          — uid da usuária
 * @param {string} action       — nome da ação (ex: 'saveOrcamento')
 * @param {number} maxCalls     — máximo de chamadas permitidas na janela
 * @param {number} windowMs     — tamanho da janela em milissegundos
 */
async function checkRateLimit(uid, action, maxCalls, windowMs) {
  const now   = Date.now();
  const docId = `${uid}_${action}`;
  const ref   = db.collection('rateLimit').doc(docId);

  await db.runTransaction(async (tx) => {
    const doc = await tx.get(ref);
    if (doc.exists) {
      const { count, resetAt } = doc.data();
      if (now < resetAt) {
        if (count >= maxCalls) {
          throw new HttpsError(
            'resource-exhausted',
            `Limite de requisições atingido para "${action}". Tente em alguns instantes.`
          );
        }
        tx.update(ref, { count: admin.firestore.FieldValue.increment(1) });
      } else {
        tx.set(ref, { count: 1, resetAt: now + windowMs, uid, action });
      }
    } else {
      tx.set(ref, { count: 1, resetAt: now + windowMs, uid, action });
    }
  });
}

// ─── DASHBOARD (index.html) ───────────────────────────────────────────────────

/**
 * Retorna todos os dados necessários para a tela principal de uma mentorada:
 * orçamento do mês atual, patrimônio, reservas e perfil.
 */
/**
 * getNivelAcesso — leitura mínima (1 campo) usada só para o guard de acesso em
 * patrimonio.html/reservas.html/perfil.html, que não chamam getDashboard/getDashboardHome.
 * Contas nivelAcesso: 'raio-x' (degustação, só módulo Orçamento) são redirecionadas
 * para orcamento.html por essas páginas ao ver este retorno.
 */
exports.getNivelAcesso = onCall({}, async (request) => {
  const auth = requireAuth(request);
  const uid  = request.data?.uid || auth.uid;
  requireSelfOrAdmin(request, uid);
  const docSnap = await db.collection('mentoradas').doc(uid).get();
  if (!docSnap.exists) {
    // Modo Casal: uid pode ser de um parceiro (contasParceiro). Parceiro
    // nunca tem acesso à Jornada, mesmo que a mentorada vinculada tenha
    // mentoria ativa (decisão Flávia 17/09/2026) — conteúdo pago não se
    // estende ao Modo Casal.
    const parceiroSnap = await db.collection('contasParceiro').doc(uid).get();
    if (parceiroSnap.exists) return { nivelAcesso: null, temMentoria: false };
    throw new HttpsError('not-found', `Mentorada não encontrada: ${uid}`);
  }
  const temMentoria = await _temContratoMentoria(uid, docSnap.data().email || null);
  return {
    nivelAcesso: _ehRaioXRestrita(docSnap.data()) ? 'raio-x' : null,
    temMentoria,
    ajusteRaioXFeito: !!docSnap.data().ajusteRaioX, // tela "Vamos ajustar o Raio-X" já respondida ou pulada
    // Aviso de privacidade na importação com IA ainda não aceito (só Raio-X e allowlist de teste)
    avisoExtratoIA: !docSnap.data().consentimentoExtratoIA && _avisoExtratoIAAtivo(docSnap.data(), auth.token?.email),
  };
});

/**
 * salvarAjusteRaioX — 3 perguntas do primeiro acesso do plano Raio-X
 * (decisão Flávia 30/11/2026). Cada uma é opcional (null = pulou essa);
 * `pulou: true` quando ela fechou a tela inteira. Serve só para a Flávia
 * ver no admin quem chamar; nenhum e-mail automático usa essas respostas.
 */
const AJUSTE_RAIOX_OPCOES = {
  orcamentoDe: ['so_meu', 'casa_toda'],
  rendaCasa:   ['ate_10', '10_20', '20_40', 'acima_40'],
  objetivo:    ['para_onde_vai', 'guardar', 'render', 'empresa'],
};
exports.salvarAjusteRaioX = onCall({}, async (request) => {
  const auth = requireAuth(request);
  const uid  = auth.uid; // só a própria conta responde ("ver como" nunca grava)
  await checkRateLimit(uid, 'salvarAjusteRaioX', 5, 60_000);
  const ref  = db.collection('mentoradas').doc(uid);
  if (!(await ref.get()).exists) throw new HttpsError('not-found', 'Conta não encontrada.');
  const d = request.data || {};
  const ajuste = { pulou: d.pulou === true, respondidoEm: admin.firestore.FieldValue.serverTimestamp() };
  for (const [campo, validos] of Object.entries(AJUSTE_RAIOX_OPCOES)) {
    ajuste[campo] = validos.includes(d[campo]) ? d[campo] : null;
  }
  await ref.update({ ajusteRaioX: ajuste });
  return { ok: true };
});

/**
 * Versão enxuta do dashboard para uma conta de parceiro (contasParceiro) —
 * sem billing/Clube/score, só orçamento+patrimônio+reservas+perfil do mês
 * atual, direto do Firestore (sem fallback Sheets nem cache de snapshot).
 * Ver dashboard/MODO_CASAL_SPEC.md.
 */
async function _buscarDashboardParceiro(uid) {
  const parceiroSnap = await db.collection('contasParceiro').doc(uid).get();
  if (!parceiroSnap.exists) {
    throw new HttpsError('not-found', `Mentorada não encontrada: ${uid}`);
  }
  const { nome, lgpdAceite, lgpdVersao } = parceiroSnap.data();

  const agora = new Date();
  const mes = agora.getMonth() + 1;
  const ano = agora.getFullYear();
  const mesKey = `${ano}-${String(mes).padStart(2, '0')}`;

  const [orcSnap, patSnap, resSnap, perfilSnap] = await Promise.all([
    db.collection('mentoradas').doc(uid).collection('orcamento').doc(mesKey).get().catch(() => null),
    db.collection('mentoradas').doc(uid).collection('patrimonio').doc('dados').get().catch(() => null),
    db.collection('mentoradas').doc(uid).collection('reservas').get().catch(() => null),
    db.collection('mentoradas').doc(uid).collection('perfil').doc('dados').get().catch(() => null),
  ]);

  const orcamento = orcSnap?.exists ? (orcSnap.data().itens || []) : [];
  const ir        = patSnap?.exists ? (patSnap.data().ir        || []) : [];
  const corretora = patSnap?.exists ? (patSnap.data().corretora || []) : [];
  const dividas   = patSnap?.exists ? (patSnap.data().dividas   || []) : [];
  const reservas  = (resSnap && !resSnap.empty) ? resSnap.docs.map(d => ({ ...d.data(), id: d.id })) : [];
  const perfil    = perfilSnap?.exists ? perfilSnap.data() : { perfil: null, dataAtualizacao: null };

  const ativosConsolidados = consolidarAtivos(ir, corretora);
  const totalAtivos   = ativosConsolidados.reduce((s, a) => s + a.valor, 0);
  const totalDividas  = dividas.reduce((s, d) => s + d.saldo, 0);
  const receita       = orcamento.filter(i => i.tipo === 'receita').reduce((s, i) => s + i.valor, 0);
  const despesa        = orcamento.filter(i => i.tipo === 'despesa').reduce((s, i) => s + i.valor, 0);
  const aporte        = orcamento.filter(i => i.tipo === 'aporte').reduce((s, i) => s + i.valor, 0);
  const pl            = totalAtivos - totalDividas;
  const sobra         = receita - despesa;
  const totalReservas = reservas.reduce((s, r) => s + (r.acumulado || 0), 0);

  return {
    nome:            nome || null,
    orcamento:      { receita, despesa, sobra, aporte, mes, ano },
    patrimonio:     { ativos: totalAtivos, dividas: totalDividas, pl },
    reservas,
    perfil,
    inicio:          null,
    lgpdAceite:      lgpdAceite || false,
    lgpdVersao:      lgpdVersao || null,
    assinaturaClube: false,
    nivelAcesso:     null,
    sheetError:      false,
    scoreMes:        null,
    scoreChave:      null,
  };
}

async function _buscarDashboard(uid, { callerUid, isAdmin }) {
  // Lê o doc Firestore para obter sheetId, inicio e perfil (fallback)
  const docSnap = await db.collection('mentoradas').doc(uid).get();
  if (!docSnap.exists) {
    // Modo Casal: uid pode ser de um parceiro (contasParceiro), sem billing.
    return _buscarDashboardParceiro(uid);
  }
  const { sheetId, inicio, nome, perfil: perfilFirestore, lgpdAceite, lgpdVersao, ultimoAcessoMes,
          assinaturaClube, assinaturaDashboard, nivelAcesso,
          scoreMes, scoreChave } = docSnap.data();

  // Verifica se tem acesso ao dashboard:
  // — admin nunca é bloqueado
  // — assinaturaDashboard: true  → tem dashboard
  // — assinaturaDashboard: false → não tem dashboard
  // — assinaturaDashboard: undefined + assinaturaClube: true  → Clube-only (sem dashboard)
  // — assinaturaDashboard: undefined + assinaturaClube falsy  → usuária legada, mantém acesso
  const clubeOnly   = assinaturaClube === true && assinaturaDashboard !== true;
  const temDashboard = isAdmin || !clubeOnly;

  // Resposta mínima para membros apenas do Clube (sem dashboard)
  const respostaApenasClube = {
    nome:            nome       || null,
    inicio:          inicio     || null,
    lgpdAceite:      lgpdAceite || false,
    lgpdVersao:      lgpdVersao || null,
    assinaturaClube: true,
    apenasClube:     true,
    orcamento:  { receita: 0, despesa: 0, sobra: 0, mes: new Date().getMonth() + 1, ano: new Date().getFullYear() },
    patrimonio: { ativos: 0, dividas: 0, pl: 0 },
    reservas:   [],
    perfil:     { perfil: perfilFirestore || null, dataAtualizacao: null },
    sheetError: false,
  };

  if (!sheetId) {
    if (assinaturaClube) return respostaApenasClube;
    throw new HttpsError('failed-precondition', 'Planilha ainda não configurada para esta mentorada.');
  }

  // Tem planilha mas só assinou o Clube → redireciona ao clube.html
  if (!temDashboard && assinaturaClube) return respostaApenasClube;

  const agora    = new Date();
  const mes      = agora.getMonth() + 1;
  const ano      = agora.getFullYear();
  const mesAtual = agora.toISOString().slice(0, 7); // YYYY-MM

  let orcamento = [], ir = [], corretora = [], dividas = [], reservas = [];
  let perfil     = { perfil: perfilFirestore?.perfil || perfilFirestore || null, dataAtualizacao: null };
  let sheetError = false;

  // ── Firestore: 4 leituras em paralelo ───────────────────────────────────
  const mesKey = `${ano}-${String(mes).padStart(2, '0')}`;
  const [orcSnap, patSnap, resSnap, perfilSnap] = await Promise.all([
    db.collection('mentoradas').doc(uid).collection('orcamento').doc(mesKey).get().catch(() => null),
    db.collection('mentoradas').doc(uid).collection('patrimonio').doc('dados').get().catch(() => null),
    db.collection('mentoradas').doc(uid).collection('reservas').get().catch(() => null),
    db.collection('mentoradas').doc(uid).collection('perfil').doc('dados').get().catch(() => null),
  ]);

  if (orcSnap?.exists)   orcamento = orcSnap.data().itens || [];
  if (patSnap?.exists) {
    ir        = patSnap.data().ir        || [];
    corretora = patSnap.data().corretora || [];
    dividas   = patSnap.data().dividas   || [];
  }
  if (resSnap && !resSnap.empty) reservas = resSnap.docs.map(d => ({ ...d.data(), id: d.id }));
  if (perfilSnap?.exists) perfil = perfilSnap.data();

  // ── Fallback Sheets: só usa se Firestore não tiver dados ─────────────────
  const precisaSheets = (!patSnap?.exists || !resSnap || resSnap.empty || !perfilSnap?.exists);
  if (precisaSheets && sheetId) {
    try {
      const sheets = new SheetsClient(sheetId);
      const tarefas = [];

      if (!orcamento.length) tarefas.push(['orc', sheets.getOrcamento(mes, ano)]);
      if (!patSnap?.exists)  tarefas.push(['ir', sheets.getPatrimonio()], ['cor', sheets.getInvestimentos()], ['div', sheets.getDividas()]);
      if (!resSnap || resSnap.empty) tarefas.push(['res', sheets.getReservas()]);
      if (!perfilSnap?.exists) tarefas.push(['per', sheets.getPerfil()]);

      const results = await Promise.allSettled(tarefas.map(([, p]) => p));
      tarefas.forEach(([key], i) => {
        const r = results[i];
        if (r.status !== 'fulfilled') { sheetError = true; return; }
        if (key === 'orc') orcamento = r.value;
        if (key === 'ir')  ir        = r.value;
        if (key === 'cor') corretora = r.value;
        if (key === 'div') dividas   = r.value;
        if (key === 'res') reservas  = r.value;
        if (key === 'per') perfil    = r.value;
      });
    } catch (e) {
      sheetError = true;
      console.error(`[getDashboard] Erro no fallback Sheets (uid=${uid}): ${e.message}`);
    }
  }

  // Consolida ativos = IR + corretora
  const ativosConsolidados = consolidarAtivos(ir, corretora);

  const totalAtivos  = ativosConsolidados.reduce((s, a) => s + a.valor, 0);
  const totalDividas = dividas.reduce((s, d) => s + d.saldo, 0);
  const receita      = orcamento.filter(i => i.tipo === 'receita').reduce((s, i) => s + i.valor, 0);
  const despesa      = orcamento.filter(i => i.tipo === 'despesa').reduce((s, i) => s + i.valor, 0);
  const aporte       = orcamento.filter(i => i.tipo === 'aporte').reduce((s, i) => s + i.valor, 0);

  const pl           = totalAtivos - totalDividas;
  const sobra        = receita - despesa;
  const totalReservas = reservas.reduce((s, r) => s + (r.acumulado || 0), 0);

  // Cacheia snapshot financeiro + registra acesso no Firestore para o painel admin.
  // Executa em background — não bloqueia a resposta para a aluna.
  // Acesso só é registrado quando a mentorada carrega o próprio dashboard (não quando admin visualiza).
  const acessoFields = uid === callerUid ? {
    ultimoAcesso:    admin.firestore.FieldValue.serverTimestamp(),
    totalAcessos:    admin.firestore.FieldValue.increment(1),
    acessosMes:      ultimoAcessoMes === mesAtual
                       ? admin.firestore.FieldValue.increment(1)
                       : 1,
    ultimoAcessoMes: mesAtual,
  } : {};

  docSnap.ref.update({
    pl,
    sobra,
    totalReservas,
    dadosAtualizadoEm: admin.firestore.FieldValue.serverTimestamp(),
    ...acessoFields,
  }).catch(e => console.warn(`[getDashboard] Falha ao cachear snapshot (uid=${uid}):`, e.message));

  return {
    nome:            nome            || null,
    orcamento:      { receita, despesa, sobra, aporte, mes, ano },
    patrimonio:     { ativos: totalAtivos, dividas: totalDividas, pl },
    reservas,
    perfil,
    inicio:          inicio          || null,
    lgpdAceite:      lgpdAceite      || false,
    lgpdVersao:      lgpdVersao || null,
    assinaturaClube: assinaturaClube || false,
    nivelAcesso:     (nivelAcesso === 'raio-x' && assinaturaDashboard !== true) ? 'raio-x' : null, // 'raio-x' → frontend esconde Patrimônio/Reservas/Perfil
    sheetError:      sheetError,
    scoreMes:        scoreMes        ?? null,
    scoreChave:      scoreChave      ?? null,
  };
}

exports.getDashboard = onCall({ secrets: SECRETS_SHEETS }, async (request) => {
  const auth = requireAuth(request);
  const uid  = request.data?.uid || auth.uid;
  requireSelfOrAdmin(request, uid);
  return _buscarDashboard(uid, { callerUid: auth.uid, isAdmin: request.auth?.token?.admin === true });
});

/**
 * getDashboardHome — versão leve do getDashboard para carregar a home rapidamente.
 * Lê APENAS o documento principal + subcoleção reservas (2 reads paralelos, sem Sheets).
 * Usa valores cacheados (pl, sobra, scoreMes) para os cards que precisam de cálculo.
 * O frontend chama getOrcamento e getPatrimonio em background para completar os dados.
 */
// minInstances:1 removido (02/10/2026) — custo de ~R$60/mês pra evitar cold
// start não compensava o tráfego real: ~7 chamadas/dia nos últimos 14 dias
// (mesmo raciocínio já aplicado a getProLaborePJ em 31/08/2026 e à decisão
// de não adicionar em getOrcamento em 27/08/2026). Era a maior fatia da
// conta do Cloud (R$136,83 em 01/10, maioria vindo desta + getContaPJ).
exports.getDashboardHome = onCall(async (request) => {
  const auth = requireAuth(request);
  const uid  = request.data?.uid || auth.uid;
  requireSelfOrAdmin(request, uid);

  const agora    = new Date();
  const mes      = agora.getMonth() + 1;
  const ano      = agora.getFullYear();
  const mesAtual = agora.toISOString().slice(0, 7);

  // Lê doc principal + reservas + missão do mês + orçamento atual + planejamento em paralelo
  const [docSnap, resSnap, missaoSnap, orcSnap, planSnap, clubeAvisoSnap, contratosMentoriaSnap] = await Promise.all([
    db.collection('mentoradas').doc(uid).get(),
    db.collection('mentoradas').doc(uid).collection('reservas').get().catch(() => null),
    db.collection('config').doc('missaoMes').get().catch(() => null),
    db.collection('mentoradas').doc(uid).collection('orcamento').doc(mesAtual).get().catch(() => null),
    db.collection('mentoradas').doc(uid).collection('planejamento').doc(mesAtual).get().catch(() => null),
    db.collection('config').doc('clubeUltimoAviso').get().catch(() => null),
    db.collection('mentoradas').doc(uid).collection('contratos').where('produto', 'in', ['mentoria', 'private']).limit(1).get().catch(() => null),
  ]);
  if (!docSnap.exists) throw new HttpsError('not-found', `Mentorada não encontrada: ${uid}`);
  const temMentoria = !!(contratosMentoriaSnap && !contratosMentoriaSnap.empty) || _ehContaInternaJornada(docSnap.data().email);

  const { nome, inicio, perfil: perfilFirestore, lgpdAceite, lgpdVersao, ultimoAcessoMes,
          assinaturaClube, assinaturaDashboard, mentoriaEncerrada, nivelAcesso,
          pl, sobra, totalReservas, scoreMes, scoreChave, sheetId, dataExpiracao,
          dataNascimento, apelido } = docSnap.data();
  const aniversarioHoje = !!dataNascimento && (() => {
    const [, mNasc, dNasc] = String(dataNascimento).slice(0, 10).split('-').map(Number);
    return mNasc === (agora.getMonth() + 1) && dNasc === agora.getDate();
  })();

  // Controle de acesso
  const isAdminUser = request.auth?.token?.admin === true;

  // Bloqueio em tempo real se a mentoria acabou (encerrada explicitamente OU
  // dataExpiracao vencida — mesmos dois sinais que o cron verificarExpiracoes
  // e o webhook da Kiwify já usam pra desabilitar o Auth) e não há assinatura
  // ativa, recalculado a cada carregamento da home (achado 26/07/2026: antes
  // disso só o cron das 9h desabilitava o Auth — entre o cancelamento/
  // vencimento e o cron rodar, ou se o Auth for reabilitado manualmente por
  // qualquer motivo, ex: teste do Dashboard PJ — o dashboard continuava
  // liberado inteiro, só com um banner de upsell por cima. dataExpiracao
  // sozinha não bastava: uma mentoria pode estar `mentoriaEncerrada: true`
  // com dataExpiracao ainda no futuro, sobrando de quando o contrato foi
  // criado. Sem exceção pra PJ ativo aqui, de propósito: PJ ativo é motivo
  // pra manter o Auth compartilhado habilitado — pra login-pj/impostos-pj
  // continuarem funcionando — mas não é motivo pra liberar o conteúdo
  // financeiro do PF de graça, que é um produto separado. achado 26/07/2026,
  // Flávia: "não deveria [continuar acessando o PF]" testando com PJ ativo).
  // Admin (viewAsUid) sempre passa, pra poder inspecionar a conta.
  const hojeISO = agora.toISOString().slice(0, 10);
  const semAssinaturaAtiva = assinaturaDashboard !== true && assinaturaClube !== true;
  const mentoriaAcabou = mentoriaEncerrada === true || (dataExpiracao && dataExpiracao <= hojeISO);
  const acessoExpirado = !isAdminUser && semAssinaturaAtiva && mentoriaAcabou;
  if (acessoExpirado) {
    return { acessoBloqueado: true, nome: nome || null, inicio: inicio || null, lgpdAceite: lgpdAceite || false, lgpdVersao: lgpdVersao || null };
  }

  const clubeOnly   = assinaturaClube === true && assinaturaDashboard !== true;
  const temDashboard = isAdminUser || !clubeOnly;

  if (!temDashboard && assinaturaClube) {
    return { apenasClube: true, nome: nome || null, inicio: inicio || null, lgpdAceite: lgpdAceite || false, lgpdVersao: lgpdVersao || null, assinaturaClube: true };
  }
  // Admin ou assinante do dashboard sem Sheets ainda → home carrega com dados do Firestore
  if (!sheetId && !assinaturaClube && !isAdminUser && !assinaturaDashboard) {
    throw new HttpsError('failed-precondition', 'Planilha ainda não configurada para esta mentorada.');
  }

  const reservas = resSnap?.docs.map(d => ({ ...d.data(), id: d.id })) || [];

  // Orçamento do mês atual (para onboarding e cards iniciais)
  const orcItens   = orcSnap?.exists ? (orcSnap.data().itens || []) : [];
  const receitaMes = orcItens.filter(i => i.tipo === 'receita').reduce((s, i) => s + i.valor, 0);
  const despesaMes = orcItens.filter(i => i.tipo === 'despesa').reduce((s, i) => s + i.valor, 0);
  const aporteMes  = orcItens.filter(i => i.tipo === 'aporte').reduce((s, i) => s + i.valor, 0);
  const sobraMes   = receitaMes - despesaMes;

  // Se o orcamento.html já salvou um score pro mês atual (via salvarScoreMes,
  // usando a fórmula completa com fatura aberta/fechada e despesas fixas
  // virtuais — ver js/orcamento-calc.js), usa esse valor. Só recalcula aqui
  // com a fórmula simplificada (sem essas nuances) quando ainda não existe
  // nada salvo pro mês — evita a home sobrescrever com um número divergente
  // do que a aba Orçamento mostra (achado em 07/07/2026).
  const cats = planSnap?.exists ? (planSnap.data().categorias || []) : [];
  let scoreCalculado, scoreChaveCalculado;
  if (scoreChave === mesAtual && scoreMes != null) {
    scoreCalculado = scoreMes;
    scoreChaveCalculado = scoreChave;
  } else {
    scoreCalculado = orcItens.length > 0
      ? calcularScoreMes(orcItens, reservas, cats, { aporteNeutro: Number(hoje().slice(8, 10)) < 28 })
      : null;
    scoreChaveCalculado = scoreCalculado != null ? mesAtual : null;
    if (scoreCalculado != null) {
      docSnap.ref.update({ scoreMes: scoreCalculado, scoreChave: scoreChaveCalculado })
        .catch(e => console.warn(`[getDashboardHome] Falha ao salvar score: ${e.message}`));
    }
  }

  // Registra acesso em background (fire-and-forget)
  if (uid === auth.uid) {
    docSnap.ref.update({
      ultimoAcesso:    admin.firestore.FieldValue.serverTimestamp(),
      totalAcessos:    admin.firestore.FieldValue.increment(1),
      acessosMes:      ultimoAcessoMes === mesAtual
                         ? admin.firestore.FieldValue.increment(1)
                         : 1,
      ultimoAcessoMes: mesAtual,
    }).catch(e => console.warn(`[getDashboardHome] Falha ao registrar acesso: ${e.message}`));
  }

  return {
    nome:            nome            || null,
    inicio:          inicio          || null,
    lgpdAceite:      lgpdAceite      || false,
    lgpdVersao:      lgpdVersao || null,
    assinaturaClube: assinaturaClube || false,
    perfil:          { perfil: perfilFirestore?.perfil || perfilFirestore || null, dataAtualizacao: null },
    reservas,
    // Valores cacheados (atualizados a cada save de orçamento/patrimônio)
    plCacheado:          pl            ?? null,
    sobraCacheada:       sobra         ?? null,
    totalReservasCacheado: totalReservas ?? null,
    scoreMes:           scoreCalculado    ?? scoreMes  ?? null,
    scoreChave:         scoreChaveCalculado ?? scoreChave ?? null,
    mentoriaEncerrada:  mentoriaEncerrada || false,
    assinaturaDashboard: assinaturaDashboard || false,
    nivelAcesso:        (nivelAcesso === 'raio-x' && assinaturaDashboard !== true) ? 'raio-x' : null, // 'raio-x' → frontend esconde Patrimônio/Reservas/Perfil
    temMentoria:        temMentoria, // false → frontend esconde Minha Jornada (achado 16/09/2026)
    aniversarioHoje:    aniversarioHoje, // true → frontend mostra banner de parabéns (achado 16/09/2026)
    apelido:            apelido || null, // "como quer ser chamada" (Minha conta): saudação da home
    mes,
    ano,
    orcamento:       { receita: receitaMes, despesa: despesaMes, sobra: sobraMes, aporte: aporteMes, mes, ano },
    sheetError:      false,
    missaoMes: (() => {
      const d = missaoSnap?.data();
      if (!d || d.mes !== mesAtual) return null;
      return { titulo: d.titulo || null, descricao: d.descricao || null };
    })(),
    // Banner de conteúdo novo no Clube — só pra quem tem assinaturaClube
    // ativa. O frontend dispensa por localStorage usando itemId como chave,
    // mesmo padrão dos outros notif-cards (achado 04/09/2026).
    clubeNovidade: (assinaturaClube && clubeAvisoSnap?.exists) ? clubeAvisoSnap.data() : null,
  };
});

// ─── GATE DE ACESSO — Ferramentas da Jornada (só quem passou pela mentoria) ───
// Achado 16/09/2026 (Flávia): quem assina só o produto 'dashboard' (nunca fez
// mentoria) conseguia acessar as ferramentas de jornada.html normalmente — nada
// checava isso, nem client-side nem nas Cloud Functions. 'inicio' NÃO serve pra
// essa checagem (createMentorada e o webhook Kiwify default pra hoje() em toda
// conta nova, mentoria ou não). Sinal correto: existir contrato com produto
// 'mentoria' ou 'private' em mentoradas/{uid}/contratos, qualquer status.
// Contas internas (a própria Flávia e a conta de teste da Luiza) sempre veem a
// Jornada, mesmo sem contrato de mentoria (11/12/2026: a Jornada sumiu da
// home da Flávia, cuja conta pessoal não tem contrato).
const _CONTAS_INTERNAS_JORNADA = ['flaviasch@gmail.com', 'flavia.schusciman@biginvest.com.br'];
const _ehContaInternaJornada = email => _CONTAS_INTERNAS_JORNADA.includes(String(email || '').toLowerCase());

async function _temContratoMentoria(uid, email) {
  if (email === undefined) {
    const doc = await db.collection('mentoradas').doc(uid).get();
    email = doc.exists ? doc.data().email : null;
  }
  if (_ehContaInternaJornada(email)) return true;
  const snap = await db.collection('mentoradas').doc(uid).collection('contratos')
    .where('produto', 'in', ['mentoria', 'private']).limit(1).get();
  return !snap.empty;
}

async function _exigeAcessoMentoria(uid, isAdminUser) {
  if (isAdminUser) return;
  const ok = await _temContratoMentoria(uid);
  if (!ok) {
    throw new HttpsError('permission-denied', 'Ferramentas da Jornada disponíveis apenas para quem passou pela mentoria.');
  }
}

/**
 * Plano "Raio-X com 30 dias de Dashboard" (nivelAcesso: 'raio-x'): só Raio-X
 * (importar extrato com IA) e Orçamento. Até 30/11/2026 o bloqueio era só de
 * tela (redirect no navegador); agora as Functions de Patrimônio, Reservas,
 * Perfil, Liberdade e Modo Casal também recusam. Quem assinou o Dashboard
 * (assinaturaDashboard: true) nunca é barrada, mesmo com o campo antigo.
 * Admin ("ver como") passa sempre.
 */
function _ehRaioXRestrita(m) {
  return !!m && m.nivelAcesso === 'raio-x' && m.assinaturaDashboard !== true;
}
/**
 * Aviso de privacidade antes do envio de extrato à IA (item 6 do plano Raio-X,
 * 04/12/2026). Vale para contas do plano Raio-X e, em teste, para a allowlist.
 * O aceite é gravado uma vez em consentimentoExtratoIA, com a versão da
 * Política; sem ele, categorizarExtratoIA recusa para essas contas.
 */
const _AVISO_EXTRATO_IA_ALLOWLIST = ['flaviasch@gmail.com', 'flavia.schusciman@biginvest.com.br'];
function _avisoExtratoIAAtivo(m, emailCaller) {
  return _ehRaioXRestrita(m) || _AVISO_EXTRATO_IA_ALLOWLIST.includes(String(emailCaller || '').trim().toLowerCase());
}
async function _exigeConsentimentoExtratoIA(request, uid) {
  if (request.auth?.token?.admin === true && request.auth.uid !== uid) return; // "ver como"
  const ref  = db.collection('mentoradas').doc(uid);
  const snap = await ref.get();
  if (!snap.exists) return;
  const m = snap.data();
  if (m.consentimentoExtratoIA) return;
  if (!_avisoExtratoIAAtivo(m, request.auth?.token?.email)) return;
  if (request.data?.aceitePrivacidadeIA !== true) {
    throw new HttpsError('failed-precondition', 'Confirme o aviso de privacidade antes de enviar o extrato.');
  }
  await ref.update({
    consentimentoExtratoIA: { em: admin.firestore.FieldValue.serverTimestamp(), versaoPolitica: LGPD_VERSAO_ATUAL },
  });
}

async function _bloqueiaRaioX(request, uid) {
  if (request.auth?.token?.admin === true) return;
  const snap = await db.collection('mentoradas').doc(uid).get();
  if (snap.exists && _ehRaioXRestrita(snap.data())) {
    throw new HttpsError('permission-denied', 'Seu plano Raio-X libera só o Orçamento. Assine o Dashboard completo para usar esta área.');
  }
}

// ─── MATERIAIS DA JORNADA (jornada.html — seção "Ferramentas da sua Jornada") ──
// Ver dashboard/MATERIAIS_JORNADA_SPEC.md para o desenho completo.
// Formulários de reflexão e calculadoras salvam em materiaisJornada/{ferramentaId}
// (um doc por ferramenta, sobrescrito a cada save). O fluxo de decisão
// P.A.R.I.S.+Anti-Impulso usa uma coleção separada (decisoesFinanceiras) por ser
// um log de múltiplos registros — ainda não implementado nesta leva.

const _FERRAMENTAS_JORNADA_VALIDAS = new Set([
  'diario-historias', 'quiz-vieses', 'mapa-ambiente', 'conexao-familia',
  'calculadora-reserva', 'plano-comportamental', 'desafio-7-dias',
  'preco-real-decisao', 'mapa-liberdade', 'isf',
]);

exports.getMateriaisJornada = onCall(async (request) => {
  const auth = requireAuth(request);
  const uid  = request.data?.uid || auth.uid;
  requireSelfOrAdmin(request, uid);
  await _exigeAcessoMentoria(uid, request.auth?.token?.admin === true);

  const snap = await db.collection('mentoradas').doc(uid).collection('materiaisJornada').get();
  const materiais = {};
  snap.docs.forEach(d => { materiais[d.id] = d.data(); });
  return { materiais };
});

exports.salvarMaterialJornada = onCall(async (request) => {
  const auth = requireAuth(request);
  const uid  = request.data?.uid || auth.uid;
  requireSelfOrAdmin(request, uid);
  await _exigeAcessoMentoria(uid, request.auth?.token?.admin === true);

  const { ferramentaId, respostas, status } = request.data || {};
  if (!ferramentaId || !_FERRAMENTAS_JORNADA_VALIDAS.has(ferramentaId)) {
    throw new HttpsError('invalid-argument', 'ferramentaId inválido.');
  }
  if (typeof respostas !== 'object' || respostas === null) {
    throw new HttpsError('invalid-argument', 'respostas deve ser um objeto.');
  }

  await db.collection('mentoradas').doc(uid).collection('materiaisJornada').doc(ferramentaId).set({
    ferramentaId,
    respostas,
    status: status || 'em_andamento',
    atualizadoEm: admin.firestore.FieldValue.serverTimestamp(),
  }, { merge: true });

  return { ok: true };
});

// Fluxo P.A.R.I.S. + Checklist Anti-Impulso (Encontro 4): diferente das demais
// ferramentas por ser um LOG — cada decisão vira um novo documento, não sobrescreve
// a anterior. Ver MATERIAIS_JORNADA_SPEC.md seção 2 (Encontro 4).
exports.registrarDecisaoFinanceira = onCall(async (request) => {
  const auth = requireAuth(request);
  const uid  = request.data?.uid || auth.uid;
  requireSelfOrAdmin(request, uid);
  await _exigeAcessoMentoria(uid, request.auth?.token?.admin === true);

  const { descricaoCompra, paris, antiImpulso, decisao } = request.data || {};
  if (!descricaoCompra || typeof descricaoCompra !== 'string') {
    throw new HttpsError('invalid-argument', 'descricaoCompra é obrigatória.');
  }
  if (typeof paris !== 'object' || paris === null) {
    throw new HttpsError('invalid-argument', 'paris deve ser um objeto.');
  }
  if (typeof antiImpulso !== 'object' || antiImpulso === null) {
    throw new HttpsError('invalid-argument', 'antiImpulso deve ser um objeto.');
  }

  const ref = await db.collection('mentoradas').doc(uid).collection('decisoesFinanceiras').add({
    descricaoCompra,
    paris,
    antiImpulso,
    decisao: decisao || null,
    criadoEm: admin.firestore.FieldValue.serverTimestamp(),
  });

  return { ok: true, id: ref.id };
});

exports.getDecisoesFinanceiras = onCall(async (request) => {
  const auth = requireAuth(request);
  const uid  = request.data?.uid || auth.uid;
  requireSelfOrAdmin(request, uid);
  await _exigeAcessoMentoria(uid, request.auth?.token?.admin === true);

  const snap = await db.collection('mentoradas').doc(uid).collection('decisoesFinanceiras')
    .orderBy('criadoEm', 'desc').limit(50).get();
  const decisoes = snap.docs.map(d => ({ id: d.id, ...d.data() }));
  return { decisoes };
});

// ─── MAPA DA LIBERDADE FINANCEIRA — motor completo ─────────────────────────────
// Ver dashboard/MAPA_LIBERDADE_MOTOR_SPEC.md para o desenho completo. Bloco A:
// só o motor de simulação — a UI (liberdade.html) vem no Bloco B.
//
// Simplificação assumida (documentada, não escondida): quando um objetivo ou a
// renda desejada de aposentadoria é atribuída a "casal", usa a Pessoa 1 como
// relógio de referência (idade dela converte "idade-alvo" em mês da simulação).
// Rendas/despesas usam data calendário própria, não dependem de idade de ninguém.

function _addMeses(dataISO, n) {
  const d = new Date(dataISO + 'T00:00:00');
  d.setMonth(d.getMonth() + n);
  return d;
}

function _mesesEntre(dataInicioISO, dataFimISO) {
  const a = new Date(dataInicioISO + 'T00:00:00');
  const b = new Date(dataFimISO + 'T00:00:00');
  return (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth());
}

// Renda/despesa está vigente no mês `mes` (0 = hoje) se a data desse mês cai
// dentro de [dataInicio, dataFim ?? infinito].
function _rdVigenteNoMes(rd, hojeISO, mes) {
  const dataMes = _addMeses(hojeISO, mes);
  const inicio = new Date((rd.dataInicio || hojeISO) + 'T00:00:00');
  if (dataMes < inicio) return false;
  if (rd.dataFim) {
    const fim = new Date(rd.dataFim + 'T00:00:00');
    if (dataMes > fim) return false;
  }
  return true;
}

// Valor líquido mensal equivalente de uma renda/despesa, dado o mês simulado.
// "única" só conta no mês exato de dataInicio. "anual" só conta no mês em que
// bate o aniversário de dataInicio. "mensal" conta todo mês vigente.
function _rdValorNoMes(rd, hojeISO, mes) {
  if (!_rdVigenteNoMes(rd, hojeISO, mes)) return 0;
  const liquido = rd.tipo === 'renda' ? rd.valorBruto * (1 - (rd.impostoPct || 0) / 100) : rd.valorBruto;
  if (rd.frequencia === 'mensal') return liquido;
  if (rd.frequencia === 'unica') {
    return mes === _mesesEntre(hojeISO, rd.dataInicio) ? liquido : 0;
  }
  if (rd.frequencia === 'anual') {
    const mesesDesdeInicio = mes - _mesesEntre(hojeISO, rd.dataInicio);
    return (mesesDesdeInicio >= 0 && mesesDesdeInicio % 12 === 0) ? liquido : 0;
  }
  return 0;
}

// Soma o equivalente mensal das despesas que continuam ativas depois da
// aposentadoria (decidido em 22/07/2026, mesmo critério da XP: despesa sem
// "Ao se aposentar" marcado — ou seja, sem dataFim, ou com dataFim depois do
// mês de aposentadoria — soma na necessidade mensal de saque, além da renda
// desejada). Despesas "única" não contam (não são um custo recorrente) nem
// despesas que já encerraram até a aposentadoria.
function _despesaMensalContinuaAposAposentadoria(rendasDespesas, hojeISO, mesAposentadoria) {
  let total = 0;
  (rendasDespesas || []).forEach(rd => {
    if (rd.tipo !== 'despesa' || rd.frequencia === 'unica') return;
    const mesInicio = _mesesEntre(hojeISO, rd.dataInicio || hojeISO);
    if (mesInicio > mesAposentadoria) return; // ainda não começou até a aposentadoria
    if (rd.dataFim) {
      const mesFim = _mesesEntre(hojeISO, rd.dataFim);
      if (mesFim <= mesAposentadoria) return; // já encerrou até lá
    }
    total += rd.frequencia === 'anual' ? (rd.valorBruto || 0) / 12 : (rd.valorBruto || 0);
  });
  return total;
}

function _resolverPessoa(atribuidoA, pessoas) {
  if (atribuidoA === 'casal') return pessoas[0];
  return pessoas.find(p => p.id === atribuidoA) || pessoas[0];
}

function _mesesAteIdade(pessoa, idadeAlvo) {
  return Math.max(0, Math.round((idadeAlvo - pessoa.idadeAtual) * 12));
}

// Valor presente de uma anuidade mensal `pmt` por `n` meses a taxa mensal `i`.
function _valorPresenteAnuidade(pmt, n, i) {
  if (n <= 0) return 0;
  if (i === 0) return pmt * n;
  return pmt * (1 - Math.pow(1 + i, -n)) / i;
}

function _simularLiberdade({ pessoas, patrimonioInicial, rendaMensalDesejadaAposentadoria, objetivosExtras, rendasDespesas, premissas }) {
  const hojeISO = new Date().toISOString().slice(0, 10);
  const i = (premissas?.taxaRealMensalPct ?? 0.8) / 100;

  const pessoaRef = pessoas[0]; // relógio mestre da simulação
  const totalMeses = Math.max(...pessoas.map(p => _mesesAteIdade(p, p.expectativaVida)));
  const mesAposentadoria = _mesesAteIdade(pessoaRef, pessoaRef.idadeAposentadoria);

  // Pré-calcula em que mês cada objetivo extra saca do patrimônio. Guarda a
  // descrição também — usado pro gráfico marcar o momento de cada objetivo
  // (estilo XP: números no gráfico indicando quando cada um é realizado).
  const saques = []; // { mes, valor, descricao }
  (objetivosExtras || []).forEach((obj, idObj) => {
    const pessoa = _resolverPessoa(obj.atribuidoA, pessoas);
    const mesAlvo = _mesesAteIdade(pessoa, obj.idadeAtingimento);
    const descricao = obj.descricao || 'Objetivo';
    if (obj.frequencia === 'unica') {
      saques.push({ mes: mesAlvo, valor: obj.valor, descricao, idObj });
    } else {
      const n = Math.max(1, obj.numOcorrencias || 1);
      for (let k = 0; k < n; k++) saques.push({ mes: mesAlvo + k * 12, valor: obj.valor / n, descricao, idObj });
    }
  });
  // Menor cobertura (patrimônio disponível / valor do saque, limitada a 1)
  // entre os saques de cada objetivo. Alimenta o indicador "Diagnóstico do
  // Planejamento" da tela (liberdade.html).
  const coberturaObjetivo = (objetivosExtras || []).map(() => 1);

  let patrimonio = patrimonioInicial || 0;
  const serieAtual = [];
  for (let mes = 0; mes <= totalMeses; mes++) {
    let netMes = 0;
    (rendasDespesas || []).forEach(rd => {
      const v = _rdValorNoMes(rd, hojeISO, mes);
      netMes += rd.tipo === 'renda' ? v : -v;
    });

    // A partir do mês seguinte à aposentadoria, a pessoa passa a sacar a renda
    // mensal desejada pra viver — sem isso a Linha 1 nunca entrava na fase de
    // consumo e só crescia pra sempre, mesmo sem nenhuma renda de trabalho
    // depois de parar (achado 22/07/2026, no teste ao vivo do gráfico: a curva
    // ia a R$60mi aos 98 anos sem nunca cair). Despesas que já continuam
    // vigentes em rendasDespesas (ex: aluguel) já são descontadas acima — aqui
    // só entra o valor NOVO que a pessoa passa a sacar pra viver.
    if (mes > mesAposentadoria) netMes -= rendaMensalDesejadaAposentadoria;

    patrimonio += netMes;

    saques.filter(s => s.mes === mes).forEach(s => {
      const cob = s.valor > 0 ? Math.max(0, Math.min(1, patrimonio / s.valor)) : 1;
      if (cob < coberturaObjetivo[s.idObj]) coberturaObjetivo[s.idObj] = cob;
      patrimonio -= s.valor;
    });

    patrimonio *= (1 + i);
    // Trava em zero — patrimônio negativo não faz sentido no gráfico (não
    // modelamos dívida); o ponto já fica claro no diagnóstico "Inadequado".
    if (patrimonio < 0) patrimonio = 0;
    serieAtual.push({ mes, patrimonio: Math.round(patrimonio) });
  }

  // Marcadores dos objetivos no gráfico (estilo XP: números indicando o
  // momento/idade em que cada objetivo é realizado/sacado do patrimônio).
  const marcadores = saques
    .filter(s => s.mes >= 0 && s.mes <= totalMeses)
    .map((s, idx) => ({
      numero: idx + 1,
      mes: s.mes,
      descricao: s.descricao,
      valor: Math.round(s.valor),
      patrimonio: serieAtual[s.mes]?.patrimonio ?? null,
    }));

  // Linhas de referência (mesma lógica das calculadoras simples — ver
  // MATERIAIS_JORNADA_SPEC.md seção 2, Encontro 5). A necessidade mensal soma a
  // renda desejada + despesas que continuam ativas na aposentadoria (decidido
  // em 22/07/2026, mesmo critério da XP — evita subestimar quanto é preciso ter).
  const despesaContinuaAposAposentadoria = _despesaMensalContinuaAposAposentadoria(rendasDespesas, hojeISO, mesAposentadoria);
  const necessidadeMensalAposentadoria = rendaMensalDesejadaAposentadoria + despesaContinuaAposAposentadoria;
  const mesesConsumo = Math.max(0, Math.round((pessoaRef.expectativaVida - pessoaRef.idadeAposentadoria) * 12));
  const patrimonioConsumo = _valorPresenteAnuidade(necessidadeMensalAposentadoria, mesesConsumo, i);
  const patrimonioPreservacao = i > 0 ? necessidadeMensalAposentadoria / i : Infinity;

  const patrimonioNaAposentadoria = serieAtual[Math.min(mesAposentadoria, serieAtual.length - 1)]?.patrimonio ?? patrimonio;

  let classificacao, diferenca;
  if (patrimonioNaAposentadoria < patrimonioConsumo) {
    classificacao = 'inadequado';
    diferenca = patrimonioConsumo - patrimonioNaAposentadoria;
  } else if (patrimonioNaAposentadoria < patrimonioPreservacao) {
    classificacao = 'adequado';
    diferenca = patrimonioPreservacao - patrimonioNaAposentadoria;
  } else {
    classificacao = 'confortavel';
    diferenca = patrimonioNaAposentadoria - patrimonioPreservacao;
  }

  // Aporte mensal adicional pra fechar a diferença até a aposentadoria, se inadequado.
  let aporteAdicionalSugerido = 0;
  if (classificacao === 'inadequado' && mesAposentadoria > 0) {
    const falta = patrimonioConsumo - patrimonioNaAposentadoria;
    aporteAdicionalSugerido = i === 0
      ? falta / mesAposentadoria
      : falta * i / (Math.pow(1 + i, mesAposentadoria) - 1);
  }

  const coberturaAposentadoria = patrimonioConsumo > 0
    ? Math.max(0, Math.min(1, patrimonioNaAposentadoria / patrimonioConsumo))
    : 1;
  const atingimentoObjetivos = [
    { descricao: 'Aposentadoria', pct: Math.floor(coberturaAposentadoria * 100) },
    ...(objetivosExtras || []).map((obj, idx) => ({
      descricao: obj.descricao || 'Objetivo',
      pct: Math.floor(coberturaObjetivo[idx] * 100),
    })),
  ];

  return {
    serieAtual,
    marcadores,
    atingimentoObjetivos,
    mesAposentadoria,
    necessidadeMensalAposentadoria: Math.round(necessidadeMensalAposentadoria),
    despesaContinuaAposAposentadoria: Math.round(despesaContinuaAposAposentadoria),
    patrimonioConsumo: Math.round(patrimonioConsumo),
    patrimonioPreservacao: isFinite(patrimonioPreservacao) ? Math.round(patrimonioPreservacao) : null,
    patrimonioNaAposentadoria,
    diagnostico: {
      classificacao,
      diferenca: Math.round(diferenca),
      aporteAdicionalSugerido: Math.round(aporteAdicionalSugerido),
    },
  };
}

// Tetos de entrada do Mapa da Liberdade (02/12/2026, auditoria de segurança).
// Sem eles, uma conta logada podia mandar expectativaVida ou numOcorrencias
// enormes e travar a instância (o motor roda mês a mês). Tetos alinhados à tela
// (idades até 120, 3 objetivos extras, parcelas do objetivo até 30) com folga;
// rendas e despesas não têm teto na tela, então o servidor aceita até 100.
const _LIM_LIBERDADE = { idadeMax: 120, objetivosMax: 3, numOcorrenciasMax: 60, rendasDespesasMax: 100 };
function _erroLimitesLiberdade({ pessoas, objetivosExtras, rendasDespesas }) {
  const L = _LIM_LIBERDADE;
  for (const p of (pessoas || [])) {
    if ([p.idadeAtual, p.idadeAposentadoria, p.expectativaVida].some(v => !Number.isFinite(Number(v)) || Number(v) < 0 || Number(v) > L.idadeMax)) {
      return `As idades devem estar entre 0 e ${L.idadeMax} anos.`;
    }
  }
  if (Array.isArray(objetivosExtras)) {
    if (objetivosExtras.length > L.objetivosMax) return `No máximo ${L.objetivosMax} objetivos extras.`;
    if (objetivosExtras.some(o => o && o.numOcorrencias != null && (!Number.isFinite(Number(o.numOcorrencias)) || Number(o.numOcorrencias) > L.numOcorrenciasMax))) {
      return `O número de parcelas de um objetivo vai até ${L.numOcorrenciasMax}.`;
    }
  }
  if (Array.isArray(rendasDespesas) && rendasDespesas.length > L.rendasDespesasMax) {
    return `No máximo ${L.rendasDespesasMax} rendas e despesas.`;
  }
  return null;
}

exports.simularLiberdadeFinanceira = onCall(async (request) => {
  const auth = requireAuth(request);
  const uid  = request.data?.uid || auth.uid;
  requireSelfOrAdmin(request, uid);
  await _bloqueiaRaioX(request, uid); // plano Raio-X: só Orçamento

  const { pessoas, patrimonioInicial, rendaMensalDesejadaAposentadoria, objetivosExtras, rendasDespesas, premissas } = request.data || {};

  if (!Array.isArray(pessoas) || pessoas.length === 0 || pessoas.length > 2) {
    throw new HttpsError('invalid-argument', 'pessoas deve ter 1 ou 2 itens.');
  }
  for (const p of pessoas) {
    if (!p.id || p.idadeAtual == null || p.idadeAposentadoria == null || p.expectativaVida == null) {
      throw new HttpsError('invalid-argument', 'Cada pessoa precisa de id, idadeAtual, idadeAposentadoria e expectativaVida.');
    }
    if (p.idadeAposentadoria <= p.idadeAtual || p.expectativaVida <= p.idadeAposentadoria) {
      throw new HttpsError('invalid-argument', 'As idades precisam seguir: atual < aposentadoria < expectativa de vida.');
    }
  }
  if (!rendaMensalDesejadaAposentadoria || rendaMensalDesejadaAposentadoria <= 0) {
    throw new HttpsError('invalid-argument', 'rendaMensalDesejadaAposentadoria é obrigatória e deve ser positiva.');
  }
  const erroLimite = _erroLimitesLiberdade({ pessoas, objetivosExtras, rendasDespesas });
  if (erroLimite) throw new HttpsError('invalid-argument', erroLimite);

  const resultado = _simularLiberdade({
    pessoas,
    patrimonioInicial: patrimonioInicial || 0,
    rendaMensalDesejadaAposentadoria,
    objetivosExtras: Array.isArray(objetivosExtras) ? objetivosExtras : [],
    rendasDespesas: Array.isArray(rendasDespesas) ? rendasDespesas : [],
    premissas: premissas || {},
  });

  // Salva os inputs (não o resultado — recalcula a cada abertura) no mesmo padrão
  // das outras ferramentas da Jornada.
  await db.collection('mentoradas').doc(uid).collection('materiaisJornada').doc('mapa-liberdade').set({
    ferramentaId: 'mapa-liberdade',
    respostas: { pessoas, patrimonioInicial, rendaMensalDesejadaAposentadoria, objetivosExtras, rendasDespesas, premissas },
    status: 'concluido',
    atualizadoEm: admin.firestore.FieldValue.serverTimestamp(),
  }, { merge: true });

  return resultado;
});

// ─── ORÇAMENTO (orcamento.html) ───────────────────────────────────────────────

const _CATEGORIAS_CODIGO = {
  1:'Aluguel', 2:'Financiamento Imóvel', 3:'IPTU', 4:'Condomínio', 5:'Manutenção',
  6:'Energia', 7:'Água', 8:'Gás', 9:'Suprimentos', 10:'Outros Moradia',
  11:'Supermercado', 12:'Restaurante', 13:'Café', 14:'Barzinho',
  15:'Celular', 16:'Internet', 17:'Streaming', 18:'Telefonia Fixa', 19:'TV a Cabo', 20:'Outros Comunicação',
  21:'Academia', 22:'Assistência Médica', 23:'Cabelo e Unha', 24:'Cosméticos',
  25:'Dentista', 26:'Exames médicos', 27:'Farmácia', 28:'Médicos particular',
  29:'Suplementos', 30:'Outros Saúde',
  31:'Roupas', 32:'Acessórios', 33:'Outros Vestuário',
  34:'Veterinário', 35:'Remédios', 36:'Alimentação', 37:'Outros Pet',
  40:'Aplicativos', 41:'Combustível', 42:'Estacionamento', 43:'Financiamento',
  44:'IPVA', 45:'Licenciamento', 46:'Manutenção', 47:'Passagens',
  48:'Seguro', 49:'Táxi', 50:'Transporte Público', 51:'Outros Transporte',
  52:'Mensalidades', 53:'Idiomas', 54:'Despesas Gerais', 55:'Cursos',
  56:'Livros e Revistas', 57:'FIES', 58:'Outros Educação',
  60:'Cinema', 61:'Esportes', 62:'Shows', 63:'Viagens', 64:'Outros Lazer',
  70:'Cama, Mesa e Banho', 71:'Consertos', 72:'Eletrodomésticos', 73:'Móveis',
  74:'TV, Som e Informática', 75:'Utensílios e decoração', 76:'Outros Artigos',
  80:'Presentes', 81:'Doações', 82:'Cigarro', 83:'Outros',
  90:'Juros Cartão de Crédito', 91:'Empréstimos', 92:'Outros Financeiro',
  93:'Reserva Financeira', 94:'Aposentadoria', 95:'Casa Própria', 96:'Outros Projetos',
};

function _resolverCategoria(cat) {
  if (!cat) return cat;
  const n = parseInt(cat, 10);
  return (!isNaN(n) && String(n) === String(cat).trim() && _CATEGORIAS_CODIGO[n])
    ? _CATEGORIAS_CODIGO[n]
    : cat;
}

// Chave normalizada de nome de estabelecimento — usada para lembrar a
// categoria que a usuária já confirmou para esse estabelecimento (aprendizado
// da importação por IA, ver categorizarExtratoIA/salvarCategoriaAprendida).
function _normalizarEstabelecimento(desc) {
  return String(desc || '').trim().toUpperCase().replace(/\s+/g, ' ').slice(0, 200);
}

// Chave normalizada de categoria (minúscula, sem acento, sem espaços nas
// pontas) — usada só pra COMPARAR/AGRUPAR categorias, nunca reescreve o
// texto salvo de um lançamento existente. Mesma lógica do cliente (orcamento.html).
function _normCat(s) {
  return (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
}

// Mesmo texto de js/orcamento-calc.js (CATEGORIA_AJUSTE) — duplicado aqui
// porque as Cloud Functions não importam módulos do frontend. É a linha
// sintética "Lançamentos não identificados", recalculada a cada render;
// nunca deveria ganhar limite/categoria-mãe persistidos como se fosse uma
// categoria de verdade (achado 05/08/2026, Flávia: um limite+vínculo real
// foi salvo pra ela sem querer, e o valor salvo ficou "grudado" ali).
const _CATEGORIA_AJUSTE_NORM = _normCat('Lançamentos não identificados — verificar');

// Retorna o mês de pagamento de um item de fatura no formato YYYY-MM.
// Convenção: fatura = mês do débito na conta, então o mês de pagamento = a própria fatura.
function _mesPagamento(fatura) {
  if (!fatura) return null;
  const [fAno, fMes] = fatura.split('-').map(Number);
  if (isNaN(fAno) || isNaN(fMes)) return null;
  return fatura;
}

// Mesma lógica do sugerirFatura() do cliente (orcamento.html) — calcula a chave
// de fatura (mês de pagamento) que uma compra feita em dataCompra geraria, dado
// o dia de corte e de vencimento do cartão.
// achado 31/07/2026, Flávia: cartão que fecha dia 30 (Bradesco) aparecia com
// a fatura DUAS chaves à frente do esperado (ex: outubro em vez de setembro,
// vindo de compra no dia 31/07). Causa: d.setMonth() chamado duas vezes
// seguidas preserva o DIA original — ao empurrar de agosto (dia 31, mês
// válido) pra setembro, "31 de setembro" não existe, e o Date do JS estoura
// sozinho pro dia 1º de outubro, sem avisar. Só acontece com cartões de
// duplo deslocamento (diaVencimento <= diaCorte) em datas de fim de mês
// (29/30/31). Reescrito com aritmética pura de mês/ano, sem depender de
// Date.setMonth() preservando o dia.
function _sugerirFatura(dataCompra, diaCorte, diaVencimento) {
  const [anoStr, mesStr, diaStr] = dataCompra.split('-');
  let ano = parseInt(anoStr, 10);
  let mes = parseInt(mesStr, 10); // 1-12
  const dia = parseInt(diaStr, 10);
  const avancarMes = () => { mes += 1; if (mes > 12) { mes = 1; ano += 1; } };
  if (dia > diaCorte) avancarMes();
  if (!diaVencimento || diaVencimento <= diaCorte) avancarMes();
  return `${ano}-${String(mes).padStart(2, '0')}`;
}
// minInstances:1 avaliado e revertido (27/08/2026) — custo real medido no
// Billing das outras 3 funções com essa flag (getDashboardHome, getContaPJ,
// getProLaborePJ): ~R$60/mês cada, ~R$180-190/mês as 3 juntas. Adicionar a
// getOrcamento somaria mais ~R$55-65/mês recorrentes só pra eliminar cold
// start ocasional. Flávia decidiu não vale o custo contínuo — revertido.
/**
 * Núcleo de getOrcamento — busca e reconcilia (entre meses, ciclo de fatura)
 * os itens de orçamento de um mês. Extraído em 01/09/2026 do onCall pra ser
 * reaproveitado por notifDia1 (e-mail de resumo mensal), que precisa dos
 * MESMOS itens reconciliados que orcamento.html usa, sem duplicar essa
 * lógica (achado 01/09/2026, Flávia: e-mail somava direto os itens brutos
 * do Firestore, sem essa reconciliação nem a lógica de ciclo de fatura —
 * Despesas/Sobra do e-mail divergiam ~R$10,5 mil do dashboard real).
 * Comportamento idêntico ao que antes vivia direto dentro do onCall.
 */
async function _buscarItensOrcamento(uid, mes, ano) {
  const mesKey = `${ano}-${String(mes).padStart(2, '0')}`;

  // Mês anterior — fornece itens de fatura cujo vencimento cai neste mês
  const prevMes = mes === 1 ? 12 : mes - 1;
  const prevAno = mes === 1 ? ano - 1 : ano;
  const prevKey = `${prevAno}-${String(prevMes).padStart(2, '0')}`;

  // Mês seguinte — achado 30/07/2026, Flávia: o "Calculado" de uma mesma
  // fatura mudava de valor dependendo de qual mês estava em tela (ex: R$5.933
  // vendo de julho, R$6.416 vendo de agosto). Causa: um item de cartão pode
  // acabar salvo no mês que estava em tela no momento do lançamento, não no
  // mês da própria fatura — então um item datado de julho, lançado enquanto
  // a usuária já via agosto, ficava só no documento de agosto. Vendo de
  // julho, esse item nunca era buscado. Buscar também o mês seguinte fecha
  // essa lacuna pro caso mais comum (1 mês de diferença).
  const nextMes = mes === 12 ? 1 : mes + 1;
  const nextAno = mes === 12 ? ano + 1 : ano;
  const nextKey = `${nextAno}-${String(nextMes).padStart(2, '0')}`;

  const col = db.collection('mentoradas').doc(uid).collection('orcamento');
  const cartoesCol = db.collection('mentoradas').doc(uid).collection('cartoes');
  const faturaEstadosCol = db.collection('mentoradas').doc(uid).collection('faturaEstados');
  const [docSnap, prevSnap, nextSnap, cartoesSnap, faturaEstadosSnap] = await Promise.all([
    col.doc(mesKey).get(), col.doc(prevKey).get(), col.doc(nextKey).get(), cartoesCol.get(), faturaEstadosCol.get(),
  ]);

  const cartaoMap = {};
  cartoesSnap.forEach(doc => { cartaoMap[doc.id] = doc.data(); });

  // Faturas que já têm ESTADO DE PAGAMENTO salvo (paga total/parcial) — usado
  // abaixo pra nunca deixar uma fatura já fechada voltar a ser "aberta" só
  // porque o dia de corte do cartão mudou depois (achado 26/08/2026, Flávia:
  // mesmo problema encontrado no cartão PJ).
  //
  // Critério errado até 01/10/2026: contava QUALQUER doc em faturaEstados,
  // inclusive um que só tem `ajusteValor` (a correção de delta, sem nenhum
  // `estado` de pagamento). Resultado: ajustar o valor de uma fatura AINDA
  // ABERTA (ciclo em curso, antes do corte) fazia ela nunca mais ser marcada
  // `_faturaAberta` pro resto da sessão — os itens dela saíam do "Faturas a
  // vencer" certo, mas também desapareciam de onde deveriam aparecer como
  // aberta, inflando "Lançamentos não identificados" do Planejamento/Detalhe
  // pelo valor inteiro da fatura (achado 01/10/2026, Flávia: XP e Sem Parar
  // ajustadas de manhã, R$7-9 mil sobrando como ajuste à tarde). Agora só
  // conta fatura com `estado` de verdade (paga_total/paga_parcial) — ajuste
  // isolado não basta pra travar a reabertura.
  const faturasComEstado = new Set();
  faturaEstadosSnap.forEach(doc => { if (doc.data().estado) faturasComEstado.add(doc.id); }); // doc.id = `${cartaoId}_${faturaKey}`

  // Wrapper que usa dados do cartão para determinar o mês de pagamento correto
  const _mp = item => {
    const c = cartaoMap[item.cartaoId];
    return _mesPagamento(item.fatura);
  };

  // Fatura genuinamente "aberta" = o ciclo que uma compra feita HOJE geraria
  // pra aquele cartão — não apenas "mês de pagamento diferente do mês
  // visualizado". Esse critério antigo classificava como aberta qualquer coisa
  // com mês de pagamento diferente do mês em tela, mesmo quando o ciclo já
  // tinha fechado de verdade (ex: navegando pro mesmo mês do vencimento de uma
  // fatura ainda em curso, em cartão com dia de vencimento ≤ dia de corte).
  const hojeStr = hoje();
  const _abertaKeyPorCartao = {};
  const _ehCicloAberto = item => {
    if (!item.cartao || !item.fatura || !item.cartaoId) return false;
    const c = cartaoMap[item.cartaoId];
    if (!c?.diaCorte) return false;
    // Fatura já fechada de verdade (tem estado salvo) nunca mais volta a
    // ser "aberta", mesmo que o dia de corte tenha mudado depois e o
    // cálculo abaixo aponte pra ela de novo.
    if (faturasComEstado.has(`${item.cartaoId}_${item.fatura}`)) return false;
    if (!(item.cartaoId in _abertaKeyPorCartao)) {
      _abertaKeyPorCartao[item.cartaoId] = _sugerirFatura(hojeStr, c.diaCorte, c.diaVencimento || 1);
    }
    return item.fatura === _abertaKeyPorCartao[item.cartaoId];
  };

  // "YYYY-MM" → número comparável (ano*12+mes) — usado abaixo pra distinguir
  // uma fatura que JÁ fechou de verdade (ciclo aberto de hoje já passou dela)
  // de uma que ainda nem abriu (ciclo aberto de hoje ainda não chegou nela).
  const _periodoNumGet = key => {
    const [a, m] = (key || '').split('-').map(Number);
    return (a || 0) * 12 + (m || 0);
  };
  // Fatura do mês seguinte genuinamente FECHADA (não só "diferente da aberta
  // de hoje" — achado 27/08/2026, Flávia: uma fatura de setembro, cujo ciclo
  // ainda nem tinha aberto pra valer, aparecia em "Faturas a vencer" de
  // agosto como se já tivesse fechado, só porque não era a fatura aberta de
  // hoje. `!_ehCicloAberto` sozinho é verdadeiro tanto pra fatura já fechada
  // (passado) quanto pra fatura que ainda nem começou a acumular (futuro) —
  // só a primeira deveria voltar "emprestada" pro mês anterior.
  const _cicloJaFechouDeVerdade = item => {
    if (!item.cartao || !item.fatura || !item.cartaoId) return false;
    const c = cartaoMap[item.cartaoId];
    if (!c?.diaCorte) return false;
    if (faturasComEstado.has(`${item.cartaoId}_${item.fatura}`)) return true;
    if (!(item.cartaoId in _abertaKeyPorCartao)) {
      _abertaKeyPorCartao[item.cartaoId] = _sugerirFatura(hojeStr, c.diaCorte, c.diaVencimento || 1);
    }
    return _periodoNumGet(item.fatura) < _periodoNumGet(_abertaKeyPorCartao[item.cartaoId]);
  };

  const normalizar = arr => (arr || []).filter(item => item != null).map(item =>
    item.categoria ? { ...item, categoria: _resolverCategoria(item.categoria) } : item
  );

  const todosItensMes = normalizar(docSnap.exists ? docSnap.data().itens : []);

  // Faturas abertas: só o que é de verdade o ciclo em curso hoje
  const itensFaturaAberta = todosItensMes
    .filter(item => _ehCicloAberto(item))
    .map(item => ({ ...item, _faturaAberta: true }));

  // Itens do mês atual: tudo que não é o ciclo em aberto de verdade
  const itensMes = todosItensMes
    .filter(item => !_ehCicloAberto(item));

  // Itens do mês anterior: só fatura com pagamento neste mês. Se a fatura
  // emprestada for a mesma que está aberta hoje pra aquele cartão, marca
  // _faturaAberta também — senão o item fica escondido da aba Detalhe quando
  // visto pelo mês nativo (fatura aberta não aparece lá, só na aba Faturas),
  // mas aparecia normalmente quando emprestado pro mês seguinte, dando a
  // impressão de duplicata (mesma fatura, uma "sumida" outra "visível") —
  // achado em 05/07/2026.
  const itensPrev = normalizar(prevSnap.exists ? prevSnap.data().itens : [])
    .filter(item => item.cartao && item.fatura && _mp(item) === mesKey)
    .map(item => ({
      ...item,
      _sourceMes: prevMes,
      _sourceAno: prevAno,
      ...(_ehCicloAberto(item) ? { _faturaAberta: true } : {}),
    }));

  // Itens do mês seguinte — só fatura NATIVA daquele mês (fatura === nextKey,
  // não qualquer mês de pagamento) e que já fechou de verdade (exclui o ciclo
  // ainda em aberto: esse aparece completo quando o próprio mês seguinte é
  // visto diretamente, não precisa ser emprestado incompleto pra trás).
  const itensNext = normalizar(nextSnap.exists ? nextSnap.data().itens : [])
    .filter(item => item.cartao && item.fatura === nextKey && _cicloJaFechouDeVerdade(item))
    .map(item => ({
      ...item,
      _sourceMes: nextMes,
      _sourceAno: nextAno,
    }));

  return [...itensMes, ...itensPrev, ...itensNext, ...itensFaturaAberta];
}

exports.getOrcamento = onCall({ secrets: SECRETS_SHEETS }, async (request) => {
  requireAuth(request);
  const { uid, mes, ano } = request.data;
  requireSelfOrAdmin(request, uid);
  return _buscarItensOrcamento(uid, mes, ano);
});

/**
 * Salva itens de orçamento importados do CSV do Raio-X.
 * Espera: { uid, mes, ano, itens: [{ categoria, tipo, valor }] }
 */
exports.saveOrcamento = onCall({ secrets: SECRETS_SHEETS }, async (request) => {
  const auth = requireAuth(request);
  const { uid, mes, ano, itens, permitirReducao } = request.data;
  requireSelfOrAdmin(request, uid);
  await checkRateLimit(uid, 'saveOrcamento', 30, 60_000); // 30/min
  return _gravarOrcamento({ uid, mes, ano, itens, permitirReducao });
});

/**
 * Núcleo de gravação de orçamento, extraído de saveOrcamento em 10/07/2026 para
 * ser reaproveitado por categorizarExtratoRaioX (import via IA) sem duplicar a
 * lógica de validação/versionamento/merge de faturas. Comportamento idêntico ao
 * que já existia dentro do onCall — só mudou de onde os parâmetros vêm.
 */
async function _gravarOrcamento({ uid, mes, ano, itens, permitirReducao }) {
  // ── Validação ──────────────────────────────────────────────────────────────
  if (!Number.isInteger(mes) || mes < 1 || mes > 12)
    throw new HttpsError('invalid-argument', 'mes deve ser inteiro entre 1 e 12.');
  if (!Number.isInteger(ano) || ano < 2020 || ano > 2100)
    throw new HttpsError('invalid-argument', 'ano deve ser inteiro entre 2020 e 2100.');
  if (!Array.isArray(itens))
    throw new HttpsError('invalid-argument', 'itens deve ser um array.');
  if (itens.length > 500)
    throw new HttpsError('invalid-argument', 'Limite de 500 itens por mês excedido.');

  const TIPOS_VALIDOS = new Set(['receita', 'despesa', 'aporte', 'transferencia']);
  for (let i = 0; i < itens.length; i++) {
    const it = itens[i];
    if (!it.categoria || typeof it.categoria !== 'string' || it.categoria.trim() === '')
      throw new HttpsError('invalid-argument', `Item ${i + 1}: categoria é obrigatória.`);
    if (!TIPOS_VALIDOS.has(it.tipo))
      throw new HttpsError('invalid-argument', `Item ${i + 1}: tipo inválido "${it.tipo}". Use receita, despesa, aporte ou transferencia.`);
    if (typeof it.valor !== 'number' || isNaN(it.valor) || it.valor < 0)
      throw new HttpsError('invalid-argument', `Item ${i + 1}: valor deve ser número não-negativo.`);
    if (it.valor > 10_000_000)
      throw new HttpsError('invalid-argument', `Item ${i + 1}: valor acima do limite permitido.`);
    // Traduz código numérico de categoria e sanitiza strings longas
    it.categoria = _resolverCategoria(it.categoria);
    if (it.categoria.length > 200) it.categoria = it.categoria.slice(0, 200);
    if (it.descricao && it.descricao.length > 500) it.descricao = it.descricao.slice(0, 500);
    _limparCamposTexto(it, ['categoria', 'descricao']); // XSS, auditoria 01/10/2026
  }

  const mesKey = `${ano}-${String(mes).padStart(2, '0')}`;
  const col    = db.collection('mentoradas').doc(uid).collection('orcamento');

  // Separa itens por mês de origem (_sourceMes/_sourceAno = campos opcionais vindos do
  // frontend) e remove campos ephemeral/computados pelo backend na leitura
  // (_sourceMes, _sourceAno, _faturaAberta) — nunca devem ser persistidos de volta,
  // senão "vazam" e o item passa a carregar um estado antigo/errado permanentemente
  // (achado em 04/07/2026, mesma causa raiz do incidente de duplicação).
  const itensPorOrigem = {}; // key → array de itens (sem os campos ephemeral)
  for (const it of itens) {
    const srcMes = it._sourceMes ?? mes;
    const srcAno = it._sourceAno ?? ano;
    const key    = `${srcAno}-${String(srcMes).padStart(2, '0')}`;
    const { _sourceMes, _sourceAno, _faturaAberta, ...clean } = it;
    if (!itensPorOrigem[key]) itensPorOrigem[key] = [];
    itensPorOrigem[key].push(clean);
  }

  // Para o mês atual: grava direto (substitui tudo — comportamento histórico)
  const itensMesAtual = itensPorOrigem[mesKey] || [];

  // ── Histórico de versões + trava de encolhimento suspeito (04/07/2026) ──
  // saveOrcamento sempre substitui a lista inteira do mês. Se algum fluxo do
  // frontend rodar com um estado em memória desatualizado (ex: aba antiga,
  // corrida entre sessões), ele apaga silenciosamente o que não está na lista
  // enviada — foi exatamente assim que receitas e saldo em conta sumiram em
  // 03/07/2026. Toda escrita agora guarda a versão anterior (recuperável) e
  // bloqueia sobrescritas que fariam sumir um tipo inteiro de lançamento ou
  // encolheriam a lista pela metade, a menos que o chamador confirme de
  // propósito com permitirReducao=true (usado só por import de CSV e pela
  // ferramenta de dedup, que são substituições intencionais).
  const docRef    = col.doc(mesKey);
  const antesSnap = await docRef.get();
  const itensAntes = antesSnap.exists ? (antesSnap.data().itens || []) : [];

  if (itensAntes.length > 0) {
    await docRef.collection('versoes').add({
      itens: itensAntes,
      salvoEm: admin.firestore.FieldValue.serverTimestamp(),
    });
    // Mantém só as últimas ~30 versões por mês (poda progressiva, evita
    // crescimento sem limite já que salvarEAtualizar roda a cada ação).
    const antigasSnap = await docRef.collection('versoes').orderBy('salvoEm', 'desc').offset(30).limit(20).get();
    antigasSnap.forEach(d => d.ref.delete().catch(() => {}));

    if (!permitirReducao) {
      // Perder o ÚNICO item de um tipo (1 → 0) é uma exclusão manual normal,
      // não um apagão em massa — só conta como "tipo perdido" quando havia
      // 2+ itens desse tipo antes. Mesma lógica pro encolhimento pela metade:
      // com poucos itens no total, apagar 1 já cruza 50% sem ser suspeito.
      // Sem isso, excluir o único lançamento do mês (ex: única despesa real
      // num mês com o resto ainda em despesas fixas "a lançar") ficava
      // bloqueado pra sempre (achado 04/08/2026, Flávia: R$118 da Isabella).
      const tiposPerdidos = ['receita', 'despesa', 'aporte', 'transferencia'].filter(tipo =>
        itensAntes.filter(i => i.tipo === tipo).length >= 2 && !itensMesAtual.some(i => i.tipo === tipo)
      );
      const encolheuMuito = itensAntes.length >= 4 && itensMesAtual.length < itensAntes.length * 0.5;
      if (tiposPerdidos.length > 0 || encolheuMuito) {
        throw new HttpsError('failed-precondition',
          `Salvamento bloqueado por segurança: iria de ${itensAntes.length} para ${itensMesAtual.length} itens` +
          (tiposPerdidos.length ? ` e apagaria todos os lançamentos de ${tiposPerdidos.join(', ')}` : '') +
          '. Recarregue a página e tente de novo — se o problema persistir, isso pode indicar dados desatualizados na tela.');
      }
    }
  }

  await docRef.set({
    uid, mes, ano, itens: itensMesAtual,
    atualizadoEm: admin.firestore.FieldValue.serverTimestamp(),
  });

  // Para meses de origem diferentes: faz merge (substitui só as faturas com pagamento = mesKey)
  const outrosMeses = Object.entries(itensPorOrigem).filter(([k]) => k !== mesKey);
  if (outrosMeses.length) {
    const cartoesSnap = await db.collection('mentoradas').doc(uid).collection('cartoes').get();
    const cartaoMap = {};
    cartoesSnap.forEach(doc => { cartaoMap[doc.id] = doc.data(); });
    const _mp = item => {
      const c = cartaoMap[item.cartaoId];
      return _mesPagamento(item.fatura);
    };
    for (const [srcKey, srcItens] of outrosMeses) {
      const snap = await col.doc(srcKey).get();
      const existentes = snap.exists ? (snap.data().itens || []) : [];
      const restantes  = existentes.filter(i => !(i.cartao && i.fatura && _mp(i) === mesKey));
      const merged     = [...restantes, ...srcItens];
      const [srcAno, srcMesStr] = srcKey.split('-');
      await col.doc(srcKey).set({
        uid,
        mes: parseInt(srcMesStr, 10),
        ano: parseInt(srcAno, 10),
        itens: merged,
        atualizadoEm: admin.firestore.FieldValue.serverTimestamp(),
      });
    }
  }

  // ── Cache de sobra (usa só os itens do mês atual) ──────────────────────
  const receita = itensMesAtual.filter(i => i.tipo === 'receita').reduce((s, i) => s + i.valor, 0);
  const despesa = itensMesAtual.filter(i => i.tipo === 'despesa' && !(i.cartao && i.fatura)).reduce((s, i) => s + i.valor, 0);
  db.collection('mentoradas').doc(uid).update({
    sobra: receita - despesa,
    dadosAtualizadoEm: admin.firestore.FieldValue.serverTimestamp(),
  }).catch(e => console.warn('[saveOrcamento] Falha ao atualizar cache:', e.message));

  return { ok: true };
}

/**
 * categorizarExtratoIA — substitui o Agente Raio-X (Custom GPT no ChatGPT) por
 * categorização via API da Anthropic, direto no backend. Recebe o extrato/fatura
 * (texto colado, ou PDF/imagem em base64) e devolve os lançamentos já extraídos
 * e categorizados, no MESMO formato que parsearCsvRaioX() já produz no frontend
 * (categoria, tipo, valor, data, descricao, fixa) — de propósito, para que
 * orcamento.html trate o resultado exatamente como já trata o CSV do Custom GPT
 * hoje (normaliza categoria contra as já existentes no mês, preserva lançamentos
 * manuais/recorrentes/parcelamentos, detecta fixas para o modal de confirmação,
 * chama saveOrcamento com permitirReducao=true). Esta função NÃO grava no
 * Firestore — só extrai e categoriza. Ver dashboard/raio-x-no-dashboard/BLUEPRINT.md.
 */
exports.categorizarExtratoIA = onCall(
  { secrets: [sAnthropic], timeoutSeconds: 300, memory: '512MiB' },
  async (request) => {
    const auth = requireAuth(request);
    const { uid, conteudo, tipoConteudo, nomesCartoes, transferenciasProprias, periodoImport, agruparGanhosApp } = request.data;
    requireSelfOrAdmin(request, uid);
    await _exigeConsentimentoExtratoIA(request, uid); // aviso de privacidade (plano Raio-X)
    // 10 a cada 10min — uso típico é 1-2 importações por mês; generoso o bastante
    // contra abuso sem incomodar uso legítimo (várias contas/cartões no mesmo dia).
    await checkRateLimit(uid, 'categorizarExtratoIA', 10, 600_000);

    if (!conteudo || typeof conteudo !== 'string') {
      throw new HttpsError('invalid-argument', 'conteudo é obrigatório (texto colado ou base64 do arquivo).');
    }
    const TIPOS_CONTEUDO = new Set(['texto', 'pdf', 'imagem', 'ofx']);
    if (!TIPOS_CONTEUDO.has(tipoConteudo)) {
      throw new HttpsError('invalid-argument', 'tipoConteudo deve ser "texto", "pdf", "imagem" ou "ofx".');
    }
    // Limites de tamanho — protege custo de API e timeout da function.
    if (tipoConteudo === 'texto' && conteudo.length > 60_000) {
      throw new HttpsError('invalid-argument', 'Texto muito longo (máximo ~60.000 caracteres). Envie em partes menores.');
    }
    if (tipoConteudo === 'ofx' && conteudo.length > 5_000_000) {
      throw new HttpsError('invalid-argument', 'Arquivo OFX muito grande (máximo ~5MB).');
    }
    if (tipoConteudo !== 'texto' && tipoConteudo !== 'ofx' && conteudo.length > 15_000_000) { // ~10MB decodificado de base64
      throw new HttpsError('invalid-argument', 'Arquivo muito grande (máximo ~10MB).');
    }

    // OFX é texto puro (não base64) — vira uma tabela e segue pelo MESMO
    // caminho de 'texto' daqui pra baixo, sem duplicar o resto da function.
    let conteudoEfetivo = conteudo;
    let tipoEfetivo = tipoConteudo;
    if (tipoConteudo === 'ofx') {
      const { texto, total } = _ofxParaTextoTabular(conteudo);
      if (!total) {
        throw new HttpsError('invalid-argument', 'Não encontrei nenhuma transação (tag <STMTTRN>) neste arquivo OFX. Confira se é mesmo um arquivo OFX válido exportado do banco.');
      }
      if (texto.length > 60_000) {
        throw new HttpsError('invalid-argument', `Extrato OFX muito longo (${total} transações). Exporte um período menor do banco.`);
      }
      conteudoEfetivo = texto;
      tipoEfetivo = 'texto';
    }

    const listaCategorias = Object.entries(_CATEGORIAS_CODIGO)
      .map(([cod, nome]) => `${cod}=${nome}`).join(', ');

    // Aprendizado por estabelecimento: categorias que a própria usuária já
    // confirmou manualmente em importações anteriores (ver salvarCategoriaAprendida).
    const aprendidasSnap = await db.collection('mentoradas').doc(uid).collection('categoriasAprendidas').get();
    const aprendidasMap = {};
    aprendidasSnap.docs.forEach(d => { aprendidasMap[d.id] = d.data().categoria; });
    const listaAprendidas = aprendidasSnap.docs.map(d => `${d.data().descricaoOriginal} → ${d.data().categoria}`);

    const CATEGORIAS_RECEITA = ['Salário', 'Freelance / Prestação de Serviço', 'Transferência Recebida', 'Reembolso', 'Rendimento de Investimento', 'Restituição / Estorno', 'Outros'];

    const listaCartoesConhecidos = Array.isArray(nomesCartoes)
      ? nomesCartoes.filter(n => typeof n === 'string' && n.trim()).map(n => n.trim().slice(0, 60)).slice(0, 20)
      : [];

    // Transferência entre contas da mesma titularidade (11/11/2026, em teste):
    // Pix/TED da usuária para ela mesma não é despesa nem receita. Só liga
    // para a allowlist, na própria conta (nunca no "ver como": o frontend
    // não manda o pedido e aqui o uid precisa ser o do login).
    // Liberado para todas em 04/12/2026 (pedido da Flávia): a própria conta
    // ou o "ver como" de admin (requireSelfOrAdmin acima já barrou o resto).
    const _gateTesteImport = true;
    const transfPropriaAtiva = _gateTesteImport && !!transferenciasProprias && typeof transferenciasProprias === 'object';
    // Extrato de conta com meses demais (18/11/2026, em teste, mesma allowlist):
    // o Uber Conta da Luciana exporta 6 meses (1.390 linhas) e a resposta da IA
    // estourava o limite e vinha cortada. Lê só o mês em tela e soma os ganhos
    // de aplicativo por dia.
    const _ehISO = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
    const periodo = (_gateTesteImport && periodoImport && _ehISO(periodoImport.de) && _ehISO(periodoImport.ate) && periodoImport.de <= periodoImport.ate)
      ? { de: periodoImport.de, ate: periodoImport.ate } : null;
    const agruparGanhos = _gateTesteImport && agruparGanhosApp === true;
    let nomeTitular = '';
    let listaContasProprias = [];
    if (transfPropriaAtiva) {
      const mentSnap = await db.collection('mentoradas').doc(uid).get();
      nomeTitular = String((mentSnap.exists && mentSnap.data().nome) || (auth.uid === uid ? auth.token?.name : '') || '').trim().slice(0, 100);
      listaContasProprias = Array.isArray(transferenciasProprias.contas)
        ? transferenciasProprias.contas.filter(n => typeof n === 'string' && n.trim()).map(n => n.trim().slice(0, 60)).slice(0, 20)
        : [];
    }
    const regraPeriodoEGanhos = (periodo ? `
- PERÍODO: o arquivo pode trazer vários meses. Inclua em "itens" e em "pagamentosFatura" SOMENTE lançamentos com data entre ${periodo.de} e ${periodo.ate} (inclusive). Ignore todos os outros, sem exceção.` : '') + (agruparGanhos ? `
- GANHOS DE APLICATIVO: liste CADA crédito de ganho por corrida/entrega (ex: "Ganhos Uber") como uma linha própria, com "descricao" exatamente igual ao texto do extrato (ex: "Ganhos Uber"). NÃO some nem agrupe: o sistema soma por dia depois.` : '');
    const regraTransfPropria = !transfPropriaAtiva ? '' : `
- TRANSFERÊNCIA ENTRE CONTAS DA PRÓPRIA USUÁRIA (mesma titularidade): dinheiro que sai de uma conta dela e entra em outra conta DELA não é despesa nem receita. Essas linhas entram normalmente em "itens" (com "tipo" decidido pela coluna, como sempre), mas com "transferenciaPropria": true. Titular: ${nomeTitular || '(nome não informado)'}. Contas que ela tem cadastradas no dashboard: ${listaContasProprias.length ? listaContasProprias.join(', ') : '(nenhuma informada)'}. Marque "transferenciaPropria": true quando a linha for um Pix/TED/DOC/transferência E houver QUALQUER um destes sinais:
  (1) o nome da própria titular aparece como destinatário ou remetente (ex: "Pix enviado: Cp :22896431-Maria Clara Souza", "Pix recebido de MARIA C SOUZA", para a titular Maria Souza). Vale com nome do meio faltando, abreviado ou em maiúsculas, desde que o PRIMEIRO nome e o ÚLTIMO sobrenome sejam os dela. Mesmo sobrenome com outro primeiro nome (mãe, pai, irmã, cônjuge, filho) NÃO é dela: é transferência para terceiro;
  (2) o texto diz "mesma titularidade", "entre contas", "transf entre contas", "conta própria";
  (3) o texto cita o nome de uma das contas cadastradas dela acima junto da palavra transferência/Pix (ex: "Transferencia Inter Ma" no extrato de outra conta, quando ela tem uma conta "Inter").
  (4) CAIXINHA / RESERVA DA PRÓPRIA CONTA: aplicação ou resgate automático do banco onde o dinheiro fica guardado (ex: "Aplicação RDB", "Resgate RDB", "Caixinha", "Dinheiro guardado", "Cofrinho", "Porquinho", "Guardar dinheiro", "Poupança automática") é dinheiro dela indo para a reserva e voltando, não despesa nem receita. Marque "transferenciaPropria": true SE ela tiver cadastrada uma conta de reserva (nome com Caixinha, Cofrinho, Porquinho, Reserva, Poupança, RDB ou parecido), com "contaSugerida" = exatamente o nome dessa conta. Aplicação = saída (tipo despesa, pela coluna), resgate = entrada (tipo receita, pela coluna), como sempre. Sem conta de reserva cadastrada, não marque.
  NÃO marque: Pix/TED para outra pessoa ou empresa; pagamento de boleto, conta, fatura de cartão (fatura continua indo para "pagamentosFatura"); compra no débito mesmo que o nome dela apareça no estabelecimento; investimento em corretora ou produto fora da conta (CDB de outro banco, Tesouro, fundos, ações) quando não houver conta cadastrada com esse nome. Na dúvida, não marque.
  "contaSugerida": quando marcar, o nome da OUTRA conta envolvida, se o texto permitir identificar. Prefira exatamente um dos nomes cadastrados acima quando o texto citar esse banco/conta; senão, o nome do banco que aparece no texto; senão null. Nunca invente.`;

    const systemPrompt = `Você extrai e categoriza transações de extratos bancários e faturas de cartão de crédito brasileiros.

Categorias válidas para DESPESA (código=nome) — use SEMPRE o código numérico para despesas, nunca invente categoria fora desta lista:
${listaCategorias}

Categorias válidas para RECEITA — são uma lista SEPARADA, NUNCA use um código de despesa (a lista acima) para uma receita, mesmo que pareça genérico (ex: "Despesas Gerais" nunca é categoria de receita). Escolha uma destas, como texto (não código): ${CATEGORIAS_RECEITA.join(', ')}.
${listaAprendidas.length ? `
Mapeamento de estabelecimentos já confirmado pela própria usuária em importações anteriores — sempre que um desses aparecer (mesmo com pequenas variações de grafia, sufixo ou pontuação), use exatamente o código/categoria correspondente na lista acima, e marque "categoriaIncerta": false:
${listaAprendidas.join('\n')}
` : ''}
Regras obrigatórias:
- Formato do documento: extratos e faturas brasileiros variam muito entre bancos/cartões — PDF, foto, ou texto/CSV com qualquer delimitador (vírgula, ponto e vírgula, tab), qualquer ordem de colunas, cabeçalhos em português variando de nome (Histórico/Descrição/Estabelecimento/Lançamento), datas em DD/MM/AAAA ou AAAA-MM-DD, valores como "1.234,56" ou "1234.56". Nunca assuma um layout fixo — leia os cabeçalhos/estrutura reais de CADA documento e adapte. As regras abaixo descrevem princípios (o que é despesa/receita/pagamento/parcela), não um formato específico.
- Ignore saldos e linhas de resumo/cabeçalho. "Duplicidade" real é a MESMA transação (mesma data E mesmo valor E mesma descrição) aparecendo duas vezes no documento — comum quando duas páginas/períodos se sobrepõem. NUNCA trate como duplicata duas linhas só porque têm a mesma descrição/mesmo estabelecimento — isso é normal (ex: duas transferências pro mesmo destinatário em dias diferentes, duas compras no mesmo mercado) e as DUAS são transações reais e distintas que devem entrar em "itens". Na dúvida entre "é duplicata" e "são duas transações reais", inclua as duas — errar incluindo uma repetida é menos grave que errar apagando uma transação real (achado 14/07/2026: duas linhas "TRANSF CC PARA CC BIG AGENTES..." com datas e valores diferentes, R$1.800 e R$20.000, e uma delas foi descartada por engano como se fosse duplicata).
- "tipo" (despesa/receita) é determinado SOMENTE pela natureza da operação — a coluna Crédito/Débito, o sinal (+/-) ou marcador "C"/"D" impresso no documento. O histórico/descrição da linha NUNCA é usado para decidir "tipo" — ele só serve de base para escolher a "categoria". Isso vale MESMO quando o texto parece sugerir o contrário — duas armadilhas reais já confirmadas (extrato Bradesco):
  (a) achado 13/07/2026: "PAGTO ELETRON COBRANCA BANCO INTER - DEPOSITO POR BOLETO" com valor na coluna Débito é DESPESA — a palavra "depósito" descreve o MÉTODO do pagamento, não dinheiro entrando;
  (b) achado 14/07/2026: "TRANSF CC PARA CC BIG AGENTES AUTONOMOS DE INVESTI" com valor na coluna CRÉDITO é RECEITA (dinheiro entrando na conta) — mesmo a palavra "PARA" no texto parecendo indicar saída de dinheiro (como se fosse uma transferência enviada), a coluna diz o contrário e ela é quem manda. Regra geral: SEMPRE que o texto e a coluna parecerem apontar em direções diferentes, a coluna vence — nunca deixe a leitura do texto sobrepor o indicador estrutural, em nenhum sentido (nem "parece despesa" nem "parece receita").
  Se a linha genuinamente não tiver nenhum indicador estrutural de crédito/débito (documento sem essa distinção visível, ex. texto colado sem coluna nem sinal), marque "tipoIncerto": true e ainda assim preencha "tipo" com seu melhor palpite — nunca decida com confiança só pelo texto quando não há indicador.
- Pagamento de fatura de cartão de crédito debitado na conta corrente NÃO é uma despesa própria — NÃO inclua essa linha em "itens" (o gasto real já está nos itens individuais da fatura, se ela também foi enviada; incluir aqui TAMBÉM duplicaria o gasto). Em vez disso, inclua essa linha em "pagamentosFatura" (ver formato abaixo), com a descrição completa da linha (para identificar qual cartão/bandeira foi pago), o valor e a data. Nem sempre a linha diz "cartão"/"fatura" explicitamente — bancos frequentemente descrevem isso como um pagamento genérico ("PAGTO ELETRON COBRANCA [NOME]", "PGTO TITULO", "DEB AUT FATURA") para uma instituição financeira. Dois sinais fortes de que é pagamento de fatura, mesmo sem a palavra "cartão": (1) o nome no destinatário bate com um dos cartões conhecidos da usuária${listaCartoesConhecidos.length ? ` — cartões ativos dela: ${listaCartoesConhecidos.join(', ')}` : ' (nenhum cartão cadastrado informado — use só o sinal 2 abaixo)'}; (2) o valor da linha bate com o total de uma fatura que também está sendo analisada nesta mesma importação. Na dúvida entre "é despesa normal" e "é pagamento de fatura", prefira "pagamentosFatura" quando houver QUALQUER um desses dois sinais — a usuária confirma manualmente antes de salvar, então um falso positivo aqui é barato de corrigir; deixar como despesa comum quando na verdade é fatura duplica o gasto sem que ela perceba (achado 14/07/2026, extrato Bradesco real: "PAGTO ELETRON COBRANCA BANCO XP S.A" R$9.457,14 era pagamento da fatura do cartão XP e ficou classificado como despesa comum, duplicando com os itens da fatura).
- Dentro de uma FATURA (o documento é a própria fatura, não um extrato de conta corrente), uma linha de valor negativo ou marcado como crédito representando o pagamento da fatura anterior sendo aplicado (ex: "Pagamentos Válidos", "Pagamento Recebido", "Crédito", "Estorno de pagamento") NÃO é receita nem despesa — é só informativo (mostra o saldo anterior sendo quitado). Não inclua em "itens" nem em "pagamentosFatura" (essa regra é só para extrato de conta corrente); ignore a linha, igual a um saldo/resumo. Diferente é um estorno de UMA COMPRA específica (ex: "Estorno Amazon") — esse sim é receita normal, categoria "Restituição / Estorno". Faturas Bradesco reais marcam esse estorno SEM a palavra "Estorno": a linha repete o mesmo estabelecimento e valor de uma compra já listada mais acima, com um "-" solto no final do valor (ex: compra "30/05 MERCADOLIVRE*MERCADOLIVRE OSASCO 83,16" seguida depois por "15/06 MERCADOLIVRE*MERCADOLIVRE OSASCO 83,16 -") — esse "-" É o indicador estrutural de crédito (mesma lógica da regra de "tipo" acima), então essa segunda linha entra em "itens" como receita, categoria "Restituição / Estorno", mesmo sem nenhuma palavra escrita indicando estorno (achado 15/07/2026: ler as duas como despesa dobrou o valor da fatura no total, porque o crédito não estava cancelando a compra original).
  Cuidado pra não confundir com uma TARIFA/ENCARGO real que aparece na mesma área do topo da fatura, perto do "Pagamentos Válidos"/saldo anterior, ANTES da lista de compras por portador começar — isso é uma despesa de verdade (ex: "CUSTO TRANS. EXTERIOR-IOF", "Tarifa de emissão", "Anuidade", "Juros de mora") e TEM que entrar em "itens" como despesa, categoria conforme o que for (IOF/tarifa bancária → categoria mais próxima disponível). A regra de "ignore linha informativa de saldo" vale só pra a linha do PAGAMENTO/crédito em si, nunca pra uma cobrança real só porque está posicionada perto dela (achado 15/07/2026: uma linha "CUSTO TRANS. EXTERIOR-IOF 3,79" ficou de fora da fatura, deixando o total R$3,79 abaixo do valor real impresso — pequeno, mas o suficiente pra não bater com o pagamento registrado no extrato bancário).
- Identifique o estabelecimento pelo nome mesmo com abreviações/sufixos de operadora (ex: "ANTHROPIC* CLAUDE SUB", "NETFLIX.COM", "UBER *TRIP") e categorize pelo que o estabelecimento realmente vende, não pela primeira palavra parecida. Assinatura de software/IA (ChatGPT, Claude, Notion, Adobe, Spotify, etc.) → categoria 17 (Streaming), nunca Cosméticos ou outra categoria não relacionada. Na dúvida entre duas categorias, prefira a mais genérica da mesma área (ex: "Outros Saúde") a uma categoria de área errada.
- "fixa": true para despesas que claramente se repetem todo mês com valor igual ou parecido — aluguel, mensalidade, assinatura de streaming, academia, tratamento recorrente — MESMO quando pagas em parcelas (ex: "Academia Parcela 2/12" é fixa: true, porque é uma mensalidade parcelada). Compras avulsas de cartão parceladas que não se repetem depois de quitadas (eletrônico, móvel, roupa, viagem) NUNCA são fixa: true.
- "parcelaAtual" e "parcelasTotal": a informação de parcela pode vir de duas formas — embutida na descrição (ex: "Parcela 2/12", "Parc 02/12", "2/12" no fim do texto) OU numa coluna própria do documento (ex: coluna "Parcela" com valor "1 de 4", "02/12"). Preencha os dois números onde quer que essa informação apareça; senão, null nos dois. Preencha isso independente do valor de "fixa".
- "categoriaIncerta": marque true quando você genuinamente não tiver confiança na categoria escolhida (estabelecimento desconhecido ou ambíguo, e que não está no mapeamento já confirmado acima) — mesmo assim preencha "categoria" com seu melhor palpite. Marque false quando tiver certeza, ou quando o estabelecimento estava no mapeamento já confirmado.
- "tipoIncerto": marque true só no caso descrito acima (linha sem nenhum indicador estrutural de crédito/débito) — na imensa maioria das vezes, com extrato/fatura normal, isso é false porque o indicador existe e é claro.
- "valor" sempre positivo, tipo número (não string), com ponto decimal.
- "data" no formato AAAA-MM-DD. Se o ano não estiver explícito, use o ano corrente (${new Date().getFullYear()}).
- "vencimentoFatura": SE o documento for uma fatura de cartão de crédito (não extrato de conta corrente) E tiver uma data de vencimento impressa (ex: "Vencimento: 20/07/2026", "Data de vencimento", "Pagamento até"), preencha no formato AAAA-MM-DD. Isso é o vencimento IMPRESSO no documento, não uma data que você calcula — se não encontrar essa informação impressa, ou se for extrato de conta corrente, use null.
- "pagamentosFatura": array com as linhas de pagamento de fatura de cartão identificadas (ver regra acima) — [] se não houver nenhuma ou se o documento for a própria fatura (não faz sentido dentro de uma fatura).${regraTransfPropria}${regraPeriodoEGanhos}
- Responda APENAS com um objeto JSON válido, sem markdown, sem texto antes ou depois, COMPACTO (uma linha só, sem indentação nem quebras de linha). Formato:
  {"vencimentoFatura": "AAAA-MM-DD"|null, "pagamentosFatura": [{"descricao": "<texto completo da linha>", "valor": <número>, "data": "AAAA-MM-DD"}], "itens": [{"categoria": "<código numérico como string, se despesa — ou texto da lista de receita, se receita>", "tipo": "despesa"|"receita", "valor": <número>, "data": "AAAA-MM-DD", "descricao": "<nome do estabelecimento ou lançamento>", "fixa": true|false, "parcelaAtual": <número ou null>, "parcelasTotal": <número ou null>, "categoriaIncerta": true|false, "tipoIncerto": true|false${transfPropriaAtiva ? ', "transferenciaPropria": true|false, "contaSugerida": "<nome>"|null' : ''}}, ...]}`;

    const contentBlock = tipoEfetivo === 'texto'
      ? { type: 'text', text: conteudoEfetivo }
      : tipoEfetivo === 'pdf'
        ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: conteudoEfetivo } }
        : { type: 'image', source: { type: 'base64', media_type: tipoImagemBase64(conteudoEfetivo), data: conteudoEfetivo } };

    let respostaIA;
    try {
      const resp = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': sAnthropic.value(),
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: 'claude-haiku-4-5-20251001',
          // Extrato de conta com período (em teste): linhas de um mês inteiro
          // de app (ex: 300 corridas) não cabiam em 16k (18/11/2026).
          max_tokens: periodo ? 32000 : 16000,
          system: systemPrompt,
          messages: [{
            role: 'user',
            content: [contentBlock, { type: 'text', text: 'Extraia e categorize todas as transações deste extrato/fatura.' }],
          }],
        }),
      });
      if (!resp.ok) {
        const errText = await resp.text().catch(() => '');
        console.error(`[categorizarExtratoIA] Erro API Anthropic (${resp.status}) uid=${uid}: ${errText.slice(0, 500)}`);
        if (/password protected/i.test(errText)) {
          throw new HttpsError('invalid-argument', 'Este PDF está protegido por senha. Remova a senha do arquivo (geralmente há uma opção "salvar sem senha" no app do banco/cartão) e envie de novo — ou cole o texto do extrato diretamente.');
        }
        throw new HttpsError('internal', 'Erro ao processar o extrato. Tente novamente em instantes.');
      }
      respostaIA = await resp.json();
    } catch (err) {
      if (err instanceof HttpsError) throw err;
      console.error(`[categorizarExtratoIA] Falha na chamada à API (uid=${uid}):`, err.message);
      throw new HttpsError('internal', 'Erro ao processar o extrato. Tente novamente em instantes.');
    }

    const textoResposta = respostaIA?.content?.[0]?.text || '';
    // Resposta cortada por tamanho (18/11/2026, extrato Uber Conta de 6 meses):
    // antes caía no "envie um extrato mais claro", que não dizia o problema.
    if (respostaIA?.stop_reason === 'max_tokens') {
      console.error(`[categorizarExtratoIA] Resposta cortada por tamanho (uid=${uid}, tipoConteudo=${tipoConteudo}, periodo=${periodo ? periodo.de + '..' + periodo.ate : 'todo'})`);
      throw new HttpsError('invalid-argument', 'Esse arquivo tem lançamentos demais para ler de uma vez (provavelmente vários meses juntos). Baixe no app do banco o extrato só do período que você quer importar (por exemplo, só este mês) e envie de novo.');
    }
    let itensBrutos;
    let vencimentoFatura = null;
    let pagamentosFaturaBrutos = [];
    try {
      // Remove eventuais cercas de markdown (```json ... ```) que o modelo às vezes inclui.
      const limpo = textoResposta.trim().replace(/^```(?:json)?\n?/, '').replace(/\n?```$/, '');
      const respostaParsed = JSON.parse(limpo);
      if (!respostaParsed || !Array.isArray(respostaParsed.itens)) throw new Error('resposta não tem "itens" como array');
      itensBrutos = respostaParsed.itens;
      if (typeof respostaParsed.vencimentoFatura === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(respostaParsed.vencimentoFatura)) {
        vencimentoFatura = respostaParsed.vencimentoFatura;
      }
      if (Array.isArray(respostaParsed.pagamentosFatura)) {
        pagamentosFaturaBrutos = respostaParsed.pagamentosFatura;
      }
    } catch (err) {
      console.error(`[categorizarExtratoIA] Resposta da IA não é JSON válido (uid=${uid}):`, textoResposta.slice(0, 500));
      throw new HttpsError('internal', 'Não consegui interpretar esse arquivo. Tente novamente ou envie um extrato mais claro.');
    }

    if (itensBrutos.length === 0) {
      throw new HttpsError('invalid-argument', periodo
        ? `Nenhum lançamento entre ${periodo.de.split('-').reverse().join('/')} e ${periodo.ate.split('-').reverse().join('/')} neste arquivo. Para importar outro mês, mude o mês na tela do Orçamento antes de importar.`
        : 'Nenhuma transação foi identificada neste arquivo.');
    }
    if (itensBrutos.length > 500) {
      throw new HttpsError('invalid-argument', 'Muitas transações identificadas (limite de 500). Envie um período menor.');
    }

    const TIPOS_ITEM = new Set(['receita', 'despesa']);
    const itensMapeados = itensBrutos.map((it, i) => {
      if (!TIPOS_ITEM.has(it.tipo)) throw new HttpsError('internal', `Item ${i + 1}: tipo inválido retornado pela IA.`);
      const valor = Number(it.valor);
      if (!Number.isFinite(valor) || valor < 0) throw new HttpsError('internal', `Item ${i + 1}: valor inválido retornado pela IA.`);
      const descricao = typeof it.descricao === 'string' ? it.descricao.slice(0, 200) : '';
      // Se já existe categoria aprendida pra esse estabelecimento, ela sempre
      // vence — mesmo que a IA não tenha aplicado corretamente o mapeamento
      // do prompt (garante consistência sem depender só do modelo obedecer).
      const categoriaAprendida = aprendidasMap[_normalizarEstabelecimento(descricao)];
      return {
        categoria:  categoriaAprendida || _resolverCategoria(String(it.categoria ?? '')) || 'Outros',
        tipo:       it.tipo,
        valor,
        data:       typeof it.data === 'string' ? it.data : '',
        descricao,
        ...(it.fixa === true ? { fixa: true } : {}),
        ...(Number.isInteger(it.parcelaAtual) && Number.isInteger(it.parcelasTotal) && it.parcelasTotal > 0
          ? { parcelaAtual: it.parcelaAtual, parcelasTotal: it.parcelasTotal }
          : {}),
        ...(!categoriaAprendida && it.categoriaIncerta === true ? { categoriaIncerta: true } : {}),
        ...(it.tipoIncerto === true ? { tipoIncerto: true } : {}),
        ...(transfPropriaAtiva && it.transferenciaPropria === true ? {
          transferenciaPropria: true,
          ...(typeof it.contaSugerida === 'string' && it.contaSugerida.trim() ? { contaSugerida: it.contaSugerida.trim().slice(0, 60) } : {}),
        } : {}),
      };
    });

    // Período e soma dos ganhos feitos pelo SISTEMA, não pela IA (19/11/2026):
    // em 18/11 a IA ignorou o período (devolveu 1/10 a 17/11 com novembro
    // aberto na tela, e a importação caiu em outubro apagando o Uber de
    // outubro) e errou as somas por dia (04/10: R$ 97,74 no lugar de 333,92).
    const _noPeriodo = data => !periodo || (_ehISO(data) && data >= periodo.de && data <= periodo.ate);
    let itens = itensMapeados.filter(i => _noPeriodo(i.data));
    if (agruparGanhos) {
      const _ehGanhoApp = i => i.tipo === 'receita' && /^(ganhos?|repasse)\b/i.test(i.descricao.trim());
      const grupos = new Map();
      const resto = [];
      itens.forEach(i => {
        if (!_ehGanhoApp(i)) { resto.push(i); return; }
        const chave = `${i.data}|${i.descricao.trim().toLowerCase()}`;
        const g = grupos.get(chave);
        if (g) { g.valor = Math.round((g.valor + i.valor) * 100) / 100; g._n++; }
        else grupos.set(chave, { categoria: i.categoria, tipo: 'receita', valor: i.valor, data: i.data, descricao: i.descricao.trim(), _n: 1 });
      });
      itens = [...resto, ...[...grupos.values()].map(({ _n, ...g }) => (_n > 1 ? { ...g, descricao: `${g.descricao} (${_n} lançamentos)` } : g))];
    }
    // Registro detalhado (09/12/2026): em 02/12 uma importação do Uber da
    // Luciana perdeu todos os ganhos de corrida e não deu para saber em que
    // passo (IA, filtro de período ou tela). Só contagens e datas: nenhuma
    // descrição nem valor de lançamento vai para o log.
    {
      const _conta = (lst, t) => lst.filter(i => i.tipo === t).length;
      const _fora = itensMapeados.filter(i => !_noPeriodo(i.data)).map(i => String(i.data || '(sem data)')).sort();
      const _ganhos = itensMapeados.filter(i => i.tipo === 'receita' && /^(ganhos?|repasse)\b/i.test(i.descricao.trim())).length;
      console.log(`[categorizarExtratoIA] detalhe uid=${uid} periodo=${periodo ? periodo.de + '..' + periodo.ate : 'todo'} agrupar=${agruparGanhos} | IA: receita=${_conta(itensMapeados, 'receita')} despesa=${_conta(itensMapeados, 'despesa')} ganhosApp=${_ganhos} receitasSemDescricao=${itensMapeados.filter(i => i.tipo === 'receita' && !i.descricao.trim()).length} semDataValida=${itensMapeados.filter(i => !_ehISO(i.data)).length} tokensSaida=${respostaIA?.usage?.output_tokens ?? '?'} parada=${respostaIA?.stop_reason || '?'} | fora do período=${_fora.length}${_fora.length ? ` (${_fora[0]}..${_fora[_fora.length - 1]})` : ''} | devolvido: receita=${_conta(itens, 'receita')} despesa=${_conta(itens, 'despesa')}`);
    }
    if (periodo && itens.length === 0) {
      throw new HttpsError('invalid-argument', `Nenhum lançamento entre ${periodo.de.split('-').reverse().join('/')} e ${periodo.ate.split('-').reverse().join('/')} neste arquivo. Para importar outro mês, mude o mês na tela do Orçamento antes de importar.`);
    }

    const pagamentosFatura = pagamentosFaturaBrutos
      .filter(p => p && typeof p.descricao === 'string' && Number.isFinite(Number(p.valor)) && typeof p.data === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.data) && _noPeriodo(p.data))
      .map(p => ({ descricao: p.descricao.slice(0, 200), valor: Number(p.valor), data: p.data }))
      .slice(0, 20);

    console.log(`[categorizarExtratoIA] uid=${uid} — ${itens.length} lançamentos extraídos via IA (tipoConteudo=${tipoConteudo}, periodo=${periodo ? periodo.de + '..' + periodo.ate : 'todo'}, brutos=${itensMapeados.length}, vencimentoFatura=${vencimentoFatura || 'não encontrado'}, pagamentosFatura=${pagamentosFatura.length}${transfPropriaAtiva ? `, transferenciasProprias=${itens.filter(i => i.transferenciaPropria).length}` : ''})`);
    return { itens, vencimentoFatura, pagamentosFatura, periodoAplicado: !!periodo };
  },
);

// ─── Classificação de fundos: 3 camadas, nessa ordem de prioridade ─────────
// (achado 12/08/2026, discutido com Flávia — layout final depois de descartar
// "só um dicionário" e "só a base oficial CVM/Anbima" como soluções únicas):
//
// 1. GESTORAS_CLASSE_DELIBERADA — override manual. Cobre um padrão conhecido
//    do MERCADO (não preferência da Flávia): gestoras/fundos que usam o
//    wrapper "Multimercado" por exigência/conveniência REGULATÓRIA, mesmo
//    com estratégia real claramente RV ou RF-crédito — comum em previdência
//    (limite histórico de exposição a RV) e em fundos de crédito corporativo
//    estruturados como MM pra atender critérios legais. O oficial (CVM e
//    Anbima) concorda com "Multimercado" nesses casos — não é erro de
//    registro, é o wrapper cumprindo a regra. Por isso nenhuma base de dados
//    resolve sozinha; precisa da lista de gestoras/fundos conhecidos por
//    esse padrão. Caso confirmado: Alaska (especialista em RV via MM).
// 2. _classificarPorNomePadrao — regra determinística sobre o NOME do ativo
//    (IPCA/INPC → RF Inflação, prefixado/pré → RF Pré, ações/equity/long
//    only/long bias → RV). Não depende de banco nem de IA — cobre qualquer
//    fundo do mercado com nomenclatura padrão.
// 3. classificacaoOficialFundos (Firestore, por CNPJ) — base oficial CVM +
//    Anbima, hoje importada da planilha de mercado da XP que a Flávia usa
//    (scripts/importar-classificacao-fundos.js). Resolve os casos em que a
//    IA erra de fato o "balde" grosso (ex: Kinea IPCA Dinâmico virou
//    "Multimercado" quando o registro público diz Renda Fixa) e o nome não
//    dá pista clara. Só entra quando a IA extraiu um CNPJ do documento.
//
// Só cai no palpite cru da IA (camada 4, sempre confiança "baixa" — ver
// prompt) quando nenhuma das 3 acima resolve.

const GESTORAS_CLASSE_DELIBERADA = [
  // Alaska Asset Management: especializada em Renda Variável (posições
  // concentradas, long-biased), mas classifica os fundos como Multimercado
  // de propósito (liberdade de atuação — previdência tinha limite de
  // exposição a RV até pouco tempo atrás). Dado de mercado, não opinião —
  // a base oficial (CVM/Anbima) também concorda com "Multimercado", por
  // isso nenhuma base de dados sozinha resolve este caso. A própria
  // planilha de mercado confirma o padrão: quase todos os fundos Alaska têm
  // "Long Only"/"Long Bias" no nome (já cobertos por PADROES_NOME_CLASSE
  // abaixo) — esta entrada é só rede de segurança pros que não tiverem.
  { padrao: /alaska/i, classe: 'Renda Variável' },
];

// Palavras no nome do ativo que indicam a subclasse real de Renda Fixa, ou
// sinalizam Renda Variável mesmo sob wrapper de Multimercado. Testado nessa
// ordem (a primeira que bater vence) — IPCA/pré primeiro porque são mais
// específicos que "crédito" sozinho (ex: "Crédito Privado IPCA" é RF
// Inflação, não só RF genérica).
//
// achado 12/08/2026, Flávia: "fundos de crédito corporativo classificados
// como multimercado pra atender critérios legais" — confirmado nos dados
// (planilha de mercado da XP): de 1.290 fundos com "crédito" no nome,
// 1.014 (78%) vêm com Classificação CVM oficial "Multimercado". Não é caso
// isolado pra listar fundo a fundo — é convenção de mercado no próprio nome
// (Multimercado Crédito Privado / Crédito High Grade / Crédito High
// Yield), então um padrão de texto cobre a fatia inteira do mercado sem
// manutenção manual.
// Fundos de previdência costumam levar no nome o TETO regulatório de
// exposição a RV (ex: "Alaska 100", "Bradesco Dividendos 70", "Alfaprev
// Mix 49"). Confirmado pela Flávia 12/08/2026: por definição, fundo de
// Renda Variável precisa ter no mínimo 67% em ações — então um teto de
// 70 ou 100 já habilita a classificação como RV pela política do fundo
// (não precisa a alocação atual estar nesse nível, é a política que
// importa). Teto de 49 (ou menor) fica abaixo do mínimo de 67% — não pode
// ser RV por definição, continua Multimercado.
const _RV_TETO_MINIMO = /\b(70|100)\b/;

const PADROES_NOME_CLASSE = [
  { padrao: /\b(ipca|inpc)\b/i, classe: 'RF Inflação' },
  { padrao: /\bpr[eé]-?fixad[oa]\b/i, classe: 'RF Pré-fixado' },
  { padrao: /\b(a[cç][oõ]es|equity|long\s*only|long\s*bias)\b/i, classe: 'Renda Variável' },
  { padrao: _RV_TETO_MINIMO, classe: 'Renda Variável' },
  { padrao: /\bcr[eé]dito\b|\bhigh\s*(grade|yield)\b/i, classe: 'RF Pós (liquidez diária)' },
];

function _classificarPorNomePadrao(nome) {
  if (typeof nome !== 'string') return null;
  const achado = PADROES_NOME_CLASSE.find(p => p.padrao.test(nome));
  return achado ? achado.classe : null;
}

// Traduz a Classificação Anbima/CVM oficial pro vocabulário interno do
// sistema. Retorna null pra categorias sem mapeamento claro (ex: "Data-Alvo"
// / "Balanceados" — misturam RF+RV de propósito, não cabem numa classe só) —
// nesses casos a função chamadora simplesmente não sobrescreve.
function _classePorClassificacaoOficial(classeCvm, classeAnbima) {
  const c = `${classeAnbima || ''} ${classeCvm || ''}`.toLowerCase();
  if (/a[cç][oõ]es/.test(c)) return 'Renda Variável';
  if (/cambial/.test(c)) return 'Internacional';
  if (/multimercado/.test(c)) return 'Multimercado';
  if (/renda fixa/.test(c)) return 'RF Pós (liquidez diária)'; // default dentro de RF; refinado por nome depois
  return null;
}

/**
 * Busca em lote a classificação oficial (CVM/Anbima) dos CNPJs extraídos
 * pela IA. Retorna um mapa cnpj → {classeCvm, classeAnbima, nome, gestora}.
 */
async function _buscarClassificacaoOficial(cnpjs) {
  const unicos = [...new Set(cnpjs.filter(Boolean))];
  if (!unicos.length) return {};
  const snaps = await Promise.all(
    unicos.map(cnpj => db.collection('classificacaoOficialFundos').doc(cnpj).get().catch(() => null))
  );
  const mapa = {};
  snaps.forEach((snap, i) => {
    if (snap && snap.exists) mapa[unicos[i]] = snap.data();
  });
  return mapa;
}

async function _aplicarClasseConhecida(itens) {
  const cnpjs = itens.map(it => it.cnpj).filter(Boolean);
  const oficiais = await _buscarClassificacaoOficial(cnpjs);

  return itens.map(item => {
    const nome = typeof item.nome === 'string' ? item.nome : '';

    // Camada 1: override deliberado por gestora/fundo — sempre vence.
    const deliberado = GESTORAS_CLASSE_DELIBERADA.find(f => f.padrao.test(nome));
    if (deliberado) return { ...item, classe: deliberado.classe, confianca: 'alta' };

    // Camada 3 primeiro (base oficial), depois refinada pela camada 2 (nome)
    // quando o resultado cai em Renda Fixa genérica — "IPCA no nome" é mais
    // específico que "Renda Fixa" sozinho.
    const oficial = item.cnpj ? oficiais[item.cnpj] : null;
    if (oficial) {
      const classeOficial = _classePorClassificacaoOficial(oficial.classeCvm, oficial.classeAnbima);
      if (classeOficial) {
        const classeFinal = classeOficial.startsWith('RF ') ? (_classificarPorNomePadrao(nome) || classeOficial) : classeOficial;
        return { ...item, classe: classeFinal, confianca: 'alta' };
      }
    }

    // Camada 2 sozinha (sem CNPJ ou sem match na base) — nome ainda pode dar
    // sinal forte o suficiente pra classificar sem ajuda de banco/IA.
    const porNome = _classificarPorNomePadrao(nome);
    if (porNome) return { ...item, classe: porNome, confianca: 'alta' };

    // Nenhuma camada resolveu — mantém o palpite da própria IA (com a
    // confiança que ela mesma reportou).
    return item;
  });
}

/**
 * categorizarPatrimonioIA — extrai e classifica ativos ou dívidas a partir de
 * declaração de IR, posição de corretora, ou lista de dívidas (texto colado,
 * PDF ou foto), via Claude API direto. Substitui o Agente de Patrimônio e o
 * Agente de Investimentos do ChatGPT (ver dashboard/ajuda.html).
 *
 * modo 'ativos'  → retorna { itens: [{classe, valor}] }, MESMO formato que
 *                  parsearCsvPatrimonio() já produz no frontend — serve tanto
 *                  para declaração de IR quanto para posição de corretora
 *                  (patrimonio.html chama savePatrimonio(itens, tipo) igual
 *                  para os dois, tipo só diferencia a origem).
 * modo 'dividas' → retorna { itens: [{nome, tipo, saldo, parcela, termino}] },
 *                  MESMO formato que parsearCsvDividas() produz (sem "id" —
 *                  o frontend gera o id antes de chamar saveDivida, igual já
 *                  faz hoje com o resultado do CSV).
 * Esta função NÃO grava no Firestore — só extrai e categoriza.
 */
exports.categorizarPatrimonioIA = onCall(
  { secrets: [sAnthropic], timeoutSeconds: 300, memory: '512MiB' },
  async (request) => {
    const auth = requireAuth(request);
    const { uid, conteudo, tipoConteudo, modo, origem } = request.data;
    requireSelfOrAdmin(request, uid);
    await _bloqueiaRaioX(request, uid); // plano Raio-X: só Orçamento
    // Liberado geral em 20/07/2026 (achado: era exatamente esse gate esquecido
    // que já tinha causado bug 3x no categorizarExtratoIA e no webhook da
    // Kiwify — removido por completo, não só desativado).
    await checkRateLimit(uid, 'categorizarPatrimonioIA', 10, 600_000);

    if (!conteudo || typeof conteudo !== 'string') {
      throw new HttpsError('invalid-argument', 'conteudo é obrigatório (texto colado ou base64 do arquivo).');
    }
    const TIPOS_CONTEUDO = new Set(['texto', 'pdf', 'imagem']);
    if (!TIPOS_CONTEUDO.has(tipoConteudo)) {
      throw new HttpsError('invalid-argument', 'tipoConteudo deve ser "texto", "pdf" ou "imagem".');
    }
    if (!['ativos', 'dividas'].includes(modo)) {
      throw new HttpsError('invalid-argument', 'modo deve ser "ativos" ou "dividas".');
    }
    if (modo === 'ativos' && !['ir', 'corretora'].includes(origem)) {
      throw new HttpsError('invalid-argument', 'origem deve ser "ir" ou "corretora" quando modo é "ativos".');
    }
    if (tipoConteudo === 'texto' && conteudo.length > 60_000) {
      throw new HttpsError('invalid-argument', 'Texto muito longo (máximo ~60.000 caracteres). Envie em partes menores.');
    }
    if (tipoConteudo !== 'texto' && conteudo.length > 15_000_000) {
      throw new HttpsError('invalid-argument', 'Arquivo muito grande (máximo ~10MB).');
    }

    // Importante: declaração de IR e posição de corretora usam prompts DIFERENTES,
    // de propósito. A declaração de IR só entra 1x/ano — se ela também importasse
    // aplicações financeiras, esses valores ficariam desatualizados o ano inteiro,
    // competindo com a posição da corretora (atualizada mensalmente). Por isso o
    // cartão "Importar declaração IR" só traz bens NÃO financeiros (imóveis, bens
    // móveis); tudo que é investimento entra exclusivamente pela corretora.
    const systemPrompt = modo === 'ativos'
      ? (origem === 'ir'
        ? `Você extrai bens patrimoniais NÃO FINANCEIROS a partir de declarações de Imposto de Renda (bens e direitos) de usuárias brasileiras.

IMPORTANTE — regra de escopo: extraia SOMENTE bens não financeiros. NÃO inclua aplicações financeiras, ações, fundos, ETFs, FIIs, previdência (PGBL/VGBL), contas bancárias/poupança/conta investimento, criptomoedas, ou qualquer outro investimento — mesmo que apareçam na mesma declaração. Esses itens são atualizados separadamente, todo mês, pela importação da posição da corretora; incluí-los aqui os deixaria desatualizados (só seriam revistos 1x por ano). Se uma linha da declaração for claramente um investimento financeiro, IGNORE-A por completo — não a inclua no resultado.

Classifique cada bem NÃO FINANCEIRO em UMA destas classes (use exatamente estes nomes em português):
- "Imóveis" — casas, apartamentos, terrenos, salas comerciais, imóvel rural
- "Automóveis" — carros, motos, caminhões, ônibus, embarcações, aeronaves
- "Bens Móveis" — joias, obras de arte, antiguidades, colecionáveis, consórcio não contemplado, outros bens e direitos não financeiros
Se um item genuinamente não couber em nenhuma classe acima (e não for financeiro), use um nome curto e descritivo em português.

Regra importante: NUNCA use "Alternativos" para bem físico — essa classe é reservada exclusivamente a ativos financeiros (criptomoedas, ouro, COE, private equity), que não entram por este documento.

Regras obrigatórias:
- Leia a estrutura real do documento (colunas "Discriminação"/"Situação em 31/12" ou similares) sem assumir um layout fixo.
- Use o valor mais recente/atual disponível (ex: "Situação em 31/12/2025"). Ignore colunas de valor do ano anterior se houver as duas.
- Ignore linhas de total/subtotal/resumo.
- Some itens da MESMA classe entre si (ex: dois imóveis → uma linha "Imóveis" com a soma), a menos que o documento já venha agregado.
- "valor" sempre positivo, tipo número (não string), com ponto decimal.
- Responda APENAS com um objeto JSON válido, sem markdown, sem texto antes ou depois, COMPACTO (uma linha só). Formato:
  {"itens": [{"classe": "<nome da classe>", "valor": <número>}, ...]}`
        : `Você extrai e classifica ativos FINANCEIROS a partir de posições consolidadas de corretora de usuárias brasileiras.

Classifique cada ativo em UMA destas classes — use EXATAMENTE esta grafia
(mesmo texto usado em todo o resto do sistema; qualquer variação, mesmo
gramatical, faz o item não ser reconhecido e sumir de comparativos em
outras telas — achado 20/07/2026):
- "RF Pós (liquidez diária)" — Tesouro Selic, CDB pós, LCI/LCA, conta corrente, conta investimento, caixa/disponibilidades
- "RF Pré-fixado" — Tesouro Prefixado, LTN, NTN-F, CDB pré
- "RF Inflação" — Tesouro IPCA+, NTN-B, CDB IPCA, debêntures, CRI, CRA
- "Multimercado" — fundos multimercado de verdade (macro, long & short, estratégias mistas), previdência privada (PGBL/VGBL), fundo de pensão
- "Renda Variável" — ações, FIIs, ETFs, participações societárias, cotas de LTDA
- "Internacional" — ativos no exterior, BDRs, moeda estrangeira, dólar, euro
- "Alternativos" — criptomoedas, ouro (ativo financeiro), COE, FIPs, commodities
Se um item genuinamente não couber em nenhuma classe acima, use um nome curto e descritivo em português (o sistema aceita qualquer nome de classe, mas não vai agrupar automaticamente com as classes padrão). Não classifique nada como "Imóveis", "Automóveis", "Bens Móveis" ou qualquer bem físico — este documento é só de ativos financeiros.

IMPORTANTE — classifique pela estratégia REAL do fundo, não só pelo rótulo legal/regulatório impresso no documento. No Brasil, a sigla no nome ("FIM", "FIC FIM", "Fundo Multimercado") é o TIPO REGULATÓRIO (CVM/ANBIMA), que existe por motivos de estrutura/flexibilidade e frequentemente NÃO reflete a exposição real — é comum um fundo rotulado "Multimercado" ser, na prática, majoritariamente ações (ex: fundos de gestoras conhecidas por posições concentradas em renda variável, mesmo usando wrapper FIM). Quando você reconhecer o nome do fundo ou da gestora com confiança razoável (conhecimento geral sobre gestoras brasileiras conhecidas), classifique pela estratégia real, não pelo rótulo do documento. Quando NÃO reconhecer o fundo/gestora com confiança, ou não tiver certeza da estratégia real, marque "confianca": "baixa" e classifique pelo rótulo regulatório do documento como melhor palpite — a usuária vai revisar e confirmar os itens de baixa confiança antes de salvar, então não é grave errar aqui, só não minta confiança que você não tem.

Regras obrigatórias:
- Leia a estrutura real do documento (colunas "Ativo"/"Saldo bruto"/"Instituição" ou similares) sem assumir um layout fixo.
- Use o saldo bruto/atual disponível, não valores históricos.
- Ignore linhas de total/subtotal/resumo.
- NÃO agregue itens de nomes diferentes numa linha só, mesmo que a classe pareça igual — cada ativo/fundo do documento vira um item individual próprio (com seu nome), mesmo que dois acabem na mesma classe. A soma final por classe é feita depois, fora deste passo.
- NÃO converta moeda. Se o ativo estiver em dólar, euro ou outra moeda estrangeira, devolva o "valor" na moeda ORIGINAL do documento e informe a moeda em "moeda" (código ISO de 3 letras: "USD", "EUR"...). A conversão para reais pela cotação oficial é feita depois, fora deste passo. Ativos em reais: "moeda": "BRL".
- "valor" sempre positivo, tipo número (não string), com ponto decimal, na moeda indicada em "moeda".
- "nome": nome do ativo/fundo como aparece no documento (curto, até 80 caracteres).
- "cnpj": CNPJ do fundo, SE aparecer no documento (comum em posições de corretora, geralmente perto do nome do ativo) — só dígitos, sem pontuação. Se não aparecer, use string vazia "". NUNCA invente um CNPJ que você não viu no documento.
- "confianca": "alta" quando você tem certeza razoável da classe real (inclusive por reconhecer o fundo/gestora), "baixa" quando está no melhor palpite (documento ambíguo, fundo desconhecido, ou rótulo regulatório pode não bater com a estratégia real).
- Responda APENAS com um objeto JSON válido, sem markdown, sem texto antes ou depois, COMPACTO (uma linha só). Formato:
  {"itens": [{"nome": "<nome do ativo/fundo>", "cnpj": "<somente dígitos, ou \"\">", "classe": "<nome da classe>", "valor": <número>, "moeda": "<BRL|USD|EUR|...>", "confianca": "alta"|"baixa"}, ...]}`)
      : `Você extrai dívidas e financiamentos a partir de documentos ou texto descrevendo passivos de usuárias brasileiras (financiamentos, empréstimos, faturas de cartão em aberto).

Para cada dívida, identifique:
- "nome": descrição curta (ex: "Financiamento apartamento", "Empréstimo consignado Banco X")
- "tipo": exatamente um destes códigos — "financiamento" (imóvel), "carro" (veículo), "emprestimo" (empréstimo pessoal/consignado), "cartao" (fatura de cartão), "outro"
- "saldo": saldo devedor atual (número positivo)
- "parcela": valor da parcela/prestação mensal, se informado (número, ou 0 se não informado)
- "termino": data ou período previsto de término, se informado, como texto livre (ex: "12/2028"), ou string vazia "" se não informado

Regras obrigatórias:
- Ignore linhas de total/resumo.
- "saldo" e "parcela" sempre números (não string), com ponto decimal, nunca negativos.
- Responda APENAS com um objeto JSON válido, sem markdown, sem texto antes ou depois, COMPACTO (uma linha só). Formato:
  {"itens": [{"nome": "<texto>", "tipo": "financiamento"|"carro"|"emprestimo"|"cartao"|"outro", "saldo": <número>, "parcela": <número>, "termino": "<texto>"}, ...]}`;

    const contentBlock = tipoConteudo === 'texto'
      ? { type: 'text', text: conteudo }
      : tipoConteudo === 'pdf'
        ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: conteudo } }
        : { type: 'image', source: { type: 'base64', media_type: tipoImagemBase64(conteudo), data: conteudo } };

    let respostaIA;
    try {
      const resp = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': sAnthropic.value(),
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: 'claude-haiku-4-5-20251001',
          max_tokens: 8000,
          system: systemPrompt,
          messages: [{
            role: 'user',
            content: [contentBlock, {
              type: 'text',
              text: modo === 'ativos'
                ? 'Extraia e classifique todos os ativos deste documento.'
                : 'Extraia todas as dívidas/financiamentos deste documento.',
            }],
          }],
        }),
      });
      if (!resp.ok) {
        const errText = await resp.text().catch(() => '');
        console.error(`[categorizarPatrimonioIA] Erro API Anthropic (${resp.status}) uid=${uid} modo=${modo}: ${errText.slice(0, 500)}`);
        if (/password protected/i.test(errText)) {
          throw new HttpsError('invalid-argument', 'Este PDF está protegido por senha. Remova a senha do arquivo e envie de novo — ou cole o texto diretamente.');
        }
        throw new HttpsError('internal', 'Erro ao processar o documento. Tente novamente em instantes.');
      }
      respostaIA = await resp.json();
    } catch (err) {
      if (err instanceof HttpsError) throw err;
      console.error(`[categorizarPatrimonioIA] Falha na chamada à API (uid=${uid}):`, err.message);
      throw new HttpsError('internal', 'Erro ao processar o documento. Tente novamente em instantes.');
    }

    const textoResposta = respostaIA?.content?.[0]?.text || '';
    let itensBrutos;
    try {
      // A IA às vezes manda o JSON num bloco ```json e um comentário depois
      // (ex.: arquivo sem nenhum ativo → {"itens": []} + explicação). Usa só
      // o bloco, pra cair na mensagem "Nenhum ativo..." e não na genérica
      // (achado 03/11/2026, Flávia escolheu um print errado).
      const bloco = textoResposta.match(/```(?:json)?\s*([\s\S]*?)```/);
      const limpo = (bloco ? bloco[1] : textoResposta).trim();
      const respostaParsed = JSON.parse(limpo);
      if (!respostaParsed || !Array.isArray(respostaParsed.itens)) throw new Error('resposta não tem "itens" como array');
      itensBrutos = respostaParsed.itens;
    } catch (err) {
      console.error(`[categorizarPatrimonioIA] Resposta da IA não é JSON válido (uid=${uid}):`, textoResposta.slice(0, 500));
      throw new HttpsError('internal', 'Não consegui interpretar esse documento. Tente novamente ou envie um arquivo mais claro.');
    }

    if (itensBrutos.length === 0) {
      throw new HttpsError('invalid-argument', modo === 'ativos' ? 'Nenhum ativo foi identificado neste documento.' : 'Nenhuma dívida foi identificada neste documento.');
    }
    if (itensBrutos.length > 200) {
      throw new HttpsError('invalid-argument', 'Muitos itens identificados (limite de 200).');
    }

    let itens;
    const cotacoes = [];
    if (modo === 'ativos' && origem === 'corretora') {
      // Moeda estrangeira → reais pela PTAX (ver cotacaoPtax).
      const moedas = new Set();
      itensBrutos.forEach(it => {
        const moeda = typeof it.moeda === 'string' ? it.moeda.trim().toUpperCase() : 'BRL';
        it.moeda = /^[A-Z]{3}$/.test(moeda) ? moeda : 'BRL';
        if (it.moeda !== 'BRL') moedas.add(it.moeda);
      });
      for (const moeda of moedas) {
        const { valor, data } = await cotacaoPtax(moeda);
        cotacoes.push({ moeda, valor, data });
      }
      itensBrutos.forEach(it => {
        const cot = cotacoes.find(c => c.moeda === it.moeda);
        if (cot) it.valor = Math.round(Number(it.valor) * cot.valor * 100) / 100;
      });
      // Corretora: item a item (não agregado), com nome do fundo/ativo e
      // confiança da classificação — rótulo legal (FIM/FIC) nem sempre bate
      // com a estratégia real do fundo. Baixa confiança fica pra usuária
      // revisar antes de salvar (achado 20/07/2026, Flávia: fundo Alaska
      // aparecendo como Multimercado quando na prática é Renda Variável).
      itens = itensBrutos.map((it, i) => {
        const valor = Number(it.valor);
        if (!Number.isFinite(valor) || valor < 0) throw new HttpsError('internal', `Item ${i + 1}: valor inválido retornado pela IA.`);
        const classe = typeof it.classe === 'string' ? it.classe.trim().slice(0, 60) : '';
        if (!classe) throw new HttpsError('internal', `Item ${i + 1}: classe vazia retornada pela IA.`);
        const nome = typeof it.nome === 'string' && it.nome.trim() ? it.nome.trim().slice(0, 80) : classe;
        const confianca = it.confianca === 'baixa' ? 'baixa' : 'alta';
        const cnpj = typeof it.cnpj === 'string' ? it.cnpj.replace(/\D/g, '') : '';
        return { nome, classe, valor, confianca, moeda: it.moeda, ...(cnpj ? { cnpj } : {}) };
      });
      itens = await _aplicarClasseConhecida(itens);
      // Ativo em moeda estrangeira é Internacional, mesmo que seja ação/ETF
      // (a IA e o padrão de nome "Ações" mandavam pra Renda Variável — achado
      // 05/11/2026, Flávia: posição "XP Internacional" inteira caiu em RV).
      // Exceção: cripto/ouro cotados em dólar continuam Alternativos.
      itens = itens.map(({ moeda, ...item }) =>
        moeda && moeda !== 'BRL' && item.classe !== 'Alternativos'
          ? { ...item, classe: 'Internacional', confianca: 'alta' }
          : item);
    } else if (modo === 'ativos') {
      itens = itensBrutos.map((it, i) => {
        const valor = Number(it.valor);
        if (!Number.isFinite(valor) || valor < 0) throw new HttpsError('internal', `Item ${i + 1}: valor inválido retornado pela IA.`);
        const classe = typeof it.classe === 'string' ? it.classe.trim().slice(0, 60) : '';
        if (!classe) throw new HttpsError('internal', `Item ${i + 1}: classe vazia retornada pela IA.`);
        return { classe, valor };
      });
    } else {
      const TIPOS_DIVIDA = new Set(['financiamento', 'carro', 'emprestimo', 'cartao', 'outro']);
      itens = itensBrutos.map((it, i) => {
        const saldo = Number(it.saldo);
        if (!Number.isFinite(saldo) || saldo < 0) throw new HttpsError('internal', `Item ${i + 1}: saldo inválido retornado pela IA.`);
        const nome = typeof it.nome === 'string' ? it.nome.trim().slice(0, 100) : '';
        if (!nome) throw new HttpsError('internal', `Item ${i + 1}: nome vazio retornado pela IA.`);
        const tipo = TIPOS_DIVIDA.has(it.tipo) ? it.tipo : 'outro';
        const parcela = Number(it.parcela) || 0;
        const termino = typeof it.termino === 'string' ? it.termino.trim().slice(0, 30) : '';
        return { nome, tipo, saldo, parcela, termino };
      });
    }

    console.log(`[categorizarPatrimonioIA] uid=${uid} modo=${modo} — ${itens.length} itens extraídos via IA (tipoConteudo=${tipoConteudo})${cotacoes.length ? ` cotacoes=${JSON.stringify(cotacoes)}` : ''}`);
    return { itens, cotacoes };
  },
);

/**
 * Salva a categoria que a usuária confirmou manualmente para um estabelecimento
 * cuja categorização a IA marcou como incerta — essa mesma categoria passa a
 * ser aplicada automaticamente em futuras importações via categorizarExtratoIA.
 */
exports.salvarCategoriaAprendida = onCall(async (request) => {
  const auth = requireAuth(request);
  const { uid, descricao, categoria } = request.data;
  requireSelfOrAdmin(request, uid);
  if (!descricao || typeof descricao !== 'string' || !descricao.trim())
    throw new HttpsError('invalid-argument', 'descricao é obrigatória.');
  if (!categoria || typeof categoria !== 'string' || !categoria.trim())
    throw new HttpsError('invalid-argument', 'categoria é obrigatória.');
  await checkRateLimit(uid, 'salvarCategoriaAprendida', 30, 60_000);

  const chave = _normalizarEstabelecimento(descricao);
  await db.collection('mentoradas').doc(uid).collection('categoriasAprendidas').doc(chave).set({
    categoria: categoria.trim().slice(0, 200),
    descricaoOriginal: descricao.trim().slice(0, 200),
    atualizadoEm: admin.firestore.FieldValue.serverTimestamp(),
  });
  return { ok: true };
});

// ─── FATURA ESTADOS ───────────────────────────────────────────────────────────

/**
 * Retorna estados de faturas (ajuste, pagamento, rollover) para todos os cartões.
 * Armazenados em mentoradas/{uid}/faturaEstados/{cartaoId}_{faturaKey}
 */
exports.getFaturaEstados = onCall({ secrets: [] }, async (request) => {
  requireAuth(request);
  const { uid } = request.data;
  requireSelfOrAdmin(request, uid);

  const snaps = await db.collection('mentoradas').doc(uid)
    .collection('faturaEstados').get();

  const estados = {};
  snaps.forEach(doc => { estados[doc.id] = doc.data(); });
  return estados;
});

/**
 * Salva o estado de uma fatura específica (ajuste total, pagamento, rollover).
 * Espera: { uid, cartaoId, faturaKey, ajusteValor?, ajusteTotal?, estado?, valorPago?,
 *           rollover?, nomeCartao?, nextMesKey?, contaId? }
 * ajusteValor = diferença sobre o total calculado (+ débito, − crédito);
 * ajusteTotal = valor final fixo (legado, ainda usado no "pagar com valor
 * diferente").
 * Se estado=paga_parcial e rollover>0, cria automaticamente uma despesa no nextMesKey.
 */
exports.saveFaturaEstado = onCall({ secrets: [] }, async (request) => {
  requireAuth(request);
  const { uid, cartaoId, faturaKey, ajusteTotal, ajusteValor, estado, valorPago, rollover,
          nomeCartao, nextMesKey, contaId } = request.data;
  requireSelfOrAdmin(request, uid);
  await checkRateLimit(uid, 'saveFaturaEstado', 20, 60_000); // 20/min

  if (ajusteValor != null && (typeof ajusteValor !== 'number' || !Number.isFinite(ajusteValor) || Math.abs(ajusteValor) > 1e9))
    throw new HttpsError('invalid-argument', 'ajusteValor deve ser um número.');

  if (!cartaoId || typeof cartaoId !== 'string')
    throw new HttpsError('invalid-argument', 'cartaoId é obrigatório.');
  if (!faturaKey || !/^\d{4}-\d{2}$/.test(faturaKey))
    throw new HttpsError('invalid-argument', 'faturaKey deve estar no formato YYYY-MM.');

  const docId  = `${cartaoId}_${faturaKey}`;
  const col    = db.collection('mentoradas').doc(uid).collection('faturaEstados');
  const update = { cartaoId, faturaKey, atualizadoEm: admin.firestore.FieldValue.serverTimestamp() };

  // null EXPLÍCITO (distinto de "campo não enviado", undefined) é o sinal
  // pra apagar o ajuste e voltar a usar o total calculado pelos lançamentos
  // — sem isso não existia jeito de remover um ajuste antigo, só de
  // sobrescrever com outro valor (achado 05/08/2026: ajuste travado
  // continuava mascarando a soma real mesmo depois de novos lançamentos).
  if (ajusteTotal === null) update.ajusteTotal = admin.firestore.FieldValue.delete();
  else if (ajusteTotal != null) update.ajusteTotal = ajusteTotal;
  if (ajusteValor === null) update.ajusteValor = admin.firestore.FieldValue.delete();
  else if (ajusteValor != null) update.ajusteValor = Math.round(ajusteValor * 100) / 100;
  if (estado       != null) update.estado        = estado;
  if (valorPago    != null) update.valorPago      = valorPago;
  if (rollover     != null) update.rollover       = rollover;
  if (contaId      != null) update.contaId        = contaId;

  const ops = [col.doc(docId).set(update, { merge: true })];

  // Pagamento parcial: cria despesa de saldo pendente no mês seguinte
  if (estado === 'paga_parcial' && rollover > 0 && nextMesKey && /^\d{4}-\d{2}$/.test(nextMesKey)) {
    const [nAno, nMes] = nextMesKey.split('-').map(Number);
    const dataItem = `${nAno}-${String(nMes).padStart(2, '0')}-01`;
    const nomeCartaoSafe = (nomeCartao || cartaoId).slice(0, 60);
    const [fAno, fMes] = faturaKey.split('-').map(Number);
    const MESES_PT = ['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez'];
    const mesFaturaLabel = `${MESES_PT[fMes - 1]}/${fAno}`;
    const novoItem = {
      tipo: 'despesa',
      categoria: 'Cartão de crédito',
      descricao: `Saldo pendente ${nomeCartaoSafe} - Fatura ${mesFaturaLabel}`,
      valor: Math.round(rollover * 100) / 100,
      data: dataItem,
      origem: 'rollover',
      cartaoId,
      _rollover: true,
    };
    const orcCol = db.collection('mentoradas').doc(uid).collection('orcamento');
    const nextDoc = orcCol.doc(nextMesKey);
    ops.push(
      db.runTransaction(async t => {
        const snap = await t.get(nextDoc);
        const itens = snap.exists ? (snap.data().itens || []) : [];
        t.set(nextDoc, { itens: [...itens, novoItem] }, { merge: true });
      })
    );
  }

  await Promise.all(ops);
  return { ok: true };
});

// ─── PARCELAMENTO ─────────────────────────────────────────────────────────────

/**
 * Cria N lançamentos parcelados a partir de uma compra.
 * Cada parcela é salva como item individual no documento do mês correto no Firestore.
 */
exports.saveParcelamento = onCall({ secrets: SECRETS_SHEETS }, async (request) => {
  const auth = requireAuth(request);
  const { uid, categoria, descricao, valorTotal, nParcelas, mesInicio, anoInicio } = request.data;
  requireSelfOrAdmin(request, uid);
  await checkRateLimit(uid, 'saveParcelamento', 10, 60_000); // 10/min

  if (!categoria || !valorTotal || !nParcelas || !mesInicio || !anoInicio) {
    throw new HttpsError('invalid-argument', 'categoria, valorTotal, nParcelas, mesInicio e anoInicio são obrigatórios.');
  }
  if (nParcelas < 2 || nParcelas > 60) {
    throw new HttpsError('invalid-argument', 'nParcelas deve ser entre 2 e 60.');
  }
  if (typeof valorTotal !== 'number' || valorTotal <= 0) {
    throw new HttpsError('invalid-argument', 'valorTotal deve ser número positivo.');
  }

  const parcelamentoId = require('crypto').randomUUID();
  const valorParcela   = Math.round((valorTotal / nParcelas) * 100) / 100;

  for (let i = 0; i < nParcelas; i++) {
    const d   = new Date(anoInicio, mesInicio - 1 + i, 1);
    const mes = d.getMonth() + 1;
    const ano = d.getFullYear();
    const mesKey = `${ano}-${String(mes).padStart(2, '0')}`;
    const data   = `${mesKey}-01`;

    const novaParcela = {
      categoria,
      tipo:           'despesa',
      valor:          valorParcela,
      data,
      descricao:      `${descricao || categoria} — Parcela ${i + 1}/${nParcelas}`,
      origem:         'parcelamento',
      parcelamentoId,
      parcelaAtual:   i + 1,
      parcelasTotal:  nParcelas,
    };

    const ref     = db.collection('mentoradas').doc(uid).collection('orcamento').doc(mesKey);
    const docSnap = await ref.get();
    const itens   = docSnap.exists ? (docSnap.data().itens || []) : [];
    itens.push(novaParcela);
    await ref.set({ uid, mes, ano, itens, atualizadoEm: admin.firestore.FieldValue.serverTimestamp() });
  }

  // Atualiza cache de sobra do mês inicial
  try {
    const mesKey0 = `${anoInicio}-${String(mesInicio).padStart(2, '0')}`;
    const snap0   = await db.collection('mentoradas').doc(uid).collection('orcamento').doc(mesKey0).get();
    const itens0  = snap0.exists ? (snap0.data().itens || []) : [];
    const receita = itens0.filter(i => i.tipo === 'receita').reduce((s, i) => s + i.valor, 0);
    const despesa = itens0.filter(i => i.tipo === 'despesa').reduce((s, i) => s + i.valor, 0);
    db.collection('mentoradas').doc(uid).update({
      sobra: receita - despesa,
      dadosAtualizadoEm: admin.firestore.FieldValue.serverTimestamp(),
    }).catch(e => console.warn('[saveParcelamento] Falha ao atualizar cache:', e.message));
  } catch (e) {
    console.warn('[saveParcelamento] Falha ao recalcular sobra:', e.message);
  }

  return { ok: true, parcelamentoId, parcelas: nParcelas };
});

/**
 * Remove todas as parcelas futuras (a partir do mês atual) de um parcelamentoId.
 * Parcelas de meses já passados são mantidas para preservar o histórico.
 */
exports.cancelarParcelamento = onCall({ secrets: SECRETS_SHEETS }, async (request) => {
  const auth = requireAuth(request);
  const { uid, parcelamentoId } = request.data;
  requireSelfOrAdmin(request, uid);

  if (!parcelamentoId) throw new HttpsError('invalid-argument', 'parcelamentoId é obrigatório.');

  const agora    = new Date();
  const mesAtual = agora.getMonth() + 1;
  const anoAtual = agora.getFullYear();

  let removidas = 0;
  for (let i = 0; i < 60; i++) {
    const d   = new Date(anoAtual, mesAtual - 1 + i, 1);
    const mes = d.getMonth() + 1;
    const ano = d.getFullYear();
    const mesKey = `${ano}-${String(mes).padStart(2, '0')}`;

    const ref     = db.collection('mentoradas').doc(uid).collection('orcamento').doc(mesKey);
    const docSnap = await ref.get();
    if (!docSnap.exists) {
      if (i > 2 && removidas === 0) break;
      continue;
    }

    const itens     = docSnap.data().itens || [];
    const filtrados = itens.filter(it => it.parcelamentoId !== parcelamentoId);
    if (filtrados.length < itens.length) {
      await ref.set({ uid, mes, ano, itens: filtrados, atualizadoEm: admin.firestore.FieldValue.serverTimestamp() });
      removidas += itens.length - filtrados.length;
    }
    if (i > 2 && removidas === 0) break;
  }

  return { ok: true, removidas };
});

// ─── RECORRENTES (despesas fixas mensais) ─────────────────────────────────────

/**
 * Lista as despesas recorrentes de uma mentorada.
 * Espera: { uid }
 */
exports.getRecorrentes = onCall(async (request) => {
  requireAuth(request);
  const { uid } = request.data;
  requireSelfOrAdmin(request, uid);

  const snap = await db.collection('mentoradas').doc(uid)
    .collection('recorrentes').get();
  return snap.docs
    .map(d => ({ id: d.id, ...d.data() }))
    .sort((a, b) => {
      // Ordena por criadoEm se disponível; documentos sem o campo ficam no início
      const ta = a.criadoEm?._seconds ?? a.criadoEm?.seconds ?? 0;
      const tb = b.criadoEm?._seconds ?? b.criadoEm?.seconds ?? 0;
      if (ta !== tb) return ta - tb;
      return (a.descricao || '').localeCompare(b.descricao || '');
    });
});

// ─── Despesas/receitas fixas "puladas" (30/07/2026) ────────────────────────
// Antes ficava só em localStorage do navegador (js/orcamento-calc.js) — uma
// mentorada que usa PC e celular pulava uma ocorrência num aparelho e ela
// continuava aparecendo como pendente pro sempre no outro, porque o "pulei
// isso" nunca saía daquele navegador específico (achado de Flávia,
// 30/07/2026: "no app ainda aparecem despesas e receitas pendentes que não
// deveriam"). Guardado em `mentoradas/{uid}.fixasPuladas` (array de chaves
// "recorrenteId_YYYY-MM-DD", mesmo formato de chaveFixaPulada).

const _LIMITE_MESES_ANTIGOS_FIXA_PULADA = 2;
function _fixasPuladasSemAntigas(chaves) {
  const hoje = new Date();
  const limiteAntigo = new Date(hoje.getFullYear(), hoje.getMonth() - _LIMITE_MESES_ANTIGOS_FIXA_PULADA, 1);
  return chaves.filter(c => {
    const m = String(c).match(/_(\d{4})-(\d{2})-\d{2}$/);
    if (!m) return true;
    const d = new Date(Number(m[1]), Number(m[2]) - 1, 1);
    return d >= limiteAntigo;
  });
}

exports.getFixasPuladas = onCall(async (request) => {
  requireAuth(request);
  const { uid } = request.data;
  requireSelfOrAdmin(request, uid);
  const snap = await db.collection('mentoradas').doc(uid).get();
  return { fixasPuladas: snap.exists ? (snap.data().fixasPuladas || []) : [] };
});

/**
 * Adiciona uma ou mais chaves à lista de puladas (dedup + poda de meses
 * antigos). Serve tanto pro uso normal (pular 1 ocorrência) quanto pra
 * migrar de uma vez o que já existia em localStorage num aparelho.
 */
exports.adicionarFixasPuladas = onCall(async (request) => {
  requireAuth(request);
  const { uid, chaves } = request.data;
  requireSelfOrAdmin(request, uid);
  if (!Array.isArray(chaves) || !chaves.length || !chaves.every(c => typeof c === 'string'))
    throw new HttpsError('invalid-argument', 'chaves deve ser um array de strings não vazio.');

  const ref = db.collection('mentoradas').doc(uid);
  let resultado;
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const atuais = snap.exists ? (snap.data().fixasPuladas || []) : [];
    const combinadas = [...new Set([...atuais, ...chaves])];
    resultado = _fixasPuladasSemAntigas(combinadas);
    tx.set(ref, { fixasPuladas: resultado }, { merge: true });
  });
  return { fixasPuladas: resultado };
});

/**
 * Cria ou atualiza uma recorrente (despesa ou receita fixa).
 * Espera: { uid, recorrente: { id?, tipo?, categoria, descricao, valor, dia, ativo } }
 * tipo: 'despesa' (padrão) ou 'receita'. Cartão só se aplica a despesa.
 */
exports.saveRecorrente = onCall(async (request) => {
  requireAuth(request);
  const { uid, recorrente } = request.data;
  requireSelfOrAdmin(request, uid);
  await checkRateLimit(uid, 'saveRecorrente', 20, 60_000); // 20/min

  if (!recorrente?.categoria || typeof recorrente.categoria !== 'string')
    throw new HttpsError('invalid-argument', 'categoria é obrigatória.');
  if (typeof recorrente.valor !== 'number' || recorrente.valor < 0 || recorrente.valor > 10_000_000)
    throw new HttpsError('invalid-argument', 'valor inválido.');

  const frequencia = ['semanal', 'quinzenal', 'mensal', 'anual'].includes(recorrente.frequencia) ? recorrente.frequencia : 'mensal';
  const minDia = frequencia === 'semanal' ? 0 : 1;
  const maxDia = frequencia === 'quinzenal' ? 14 : 28;
  if (!Number.isInteger(recorrente.dia) || recorrente.dia < minDia || recorrente.dia > maxDia)
    throw new HttpsError('invalid-argument', 'dia inválido para a frequência informada.');

  // tipo: 'despesa' (padrão, compatível com todas as recorrentes já
  // cadastradas antes de 22/07/2026) ou 'receita' — cartão nunca se aplica a
  // receita (não existe "receita no cartão de crédito").
  const tipo = recorrente.tipo === 'receita' ? 'receita' : 'despesa';
  const cartao = tipo === 'despesa' && recorrente.cartao === true;
  // Anual (06/11/2026): uma vez por ano, no mês mesAnual. Sem prazo: o
  // "tempo determinado" conta meses lançados, não faz sentido para anual.
  const ehAnual = frequencia === 'anual';
  // Liberada para todas em 10/11/2026 (antes só a conta master e a de teste).
  const mesAnualInformado = Number.isInteger(recorrente.mesAnual) && recorrente.mesAnual >= 1 && recorrente.mesAnual <= 12
    ? recorrente.mesAnual : null;
  const mesesRestantes = !ehAnual && Number.isInteger(recorrente.mesesRestantes) && recorrente.mesesRestantes >= 0
    ? recorrente.mesesRestantes : null;

  // Mês final da recorrência por tempo determinado (achado 29/10/2026: a
  // projeção dos meses futuros ignorava mesesRestantes, que só diminui ao
  // lançar cada mês — uma fixa de 2 meses aparecia para sempre). Mês final
  // explícito (ex: o cliente reenviando o registro inteiro ao lançar um mês)
  // é mantido; sem ele, conta mesesRestantes a partir do mês-base (início da
  // recorrência na criação, mês atual numa edição). Sem prazo = sem fim.
  const fimInformado = Number.isInteger(recorrente.mesFim) && recorrente.mesFim >= 1 && recorrente.mesFim <= 12
    && Number.isInteger(recorrente.anoFim) && recorrente.anoFim >= 2020 && recorrente.anoFim <= 2100;
  const calcularFim = (mesBase, anoBase) => {
    if (mesesRestantes == null) return { mesFim: null, anoFim: null };
    if (fimInformado) return { mesFim: recorrente.mesFim, anoFim: recorrente.anoFim };
    const total = anoBase * 12 + (mesBase - 1) + Math.max(mesesRestantes, 1) - 1;
    return { mesFim: (total % 12) + 1, anoFim: Math.floor(total / 12) };
  };

  const col = db.collection('mentoradas').doc(uid).collection('recorrentes');
  const dados = {
    tipo,
    categoria:  recorrente.categoria.trim().slice(0, 200),
    descricao:  (recorrente.descricao || '').trim().slice(0, 500),
    valor:      recorrente.valor,
    dia:        recorrente.dia,
    frequencia,
    mesesRestantes,
    mesAnual:   ehAnual ? (mesAnualInformado || new Date().getMonth() + 1) : null,
    ativo:      recorrente.ativo !== false,
    cartao,
    cartaoId:   cartao ? String(recorrente.cartaoId || '').slice(0, 200) : '',
  };

  if (recorrente.id) {
    // mesInicio/anoInicio nunca mudam numa edição — só valem na criação, senão
    // editar valor/descrição empurraria o início da recorrência pra frente.
    const agoraEd = new Date();
    await col.doc(recorrente.id).update({ ...dados, ...calcularFim(agoraEd.getMonth() + 1, agoraEd.getFullYear()) });
    return { id: recorrente.id };
  } else {
    // Recorrente só vale a partir do mês em que foi criada — sem isso, uma
    // despesa fixa cadastrada hoje aparecia retroativamente em meses
    // passados também (achado em 06/07/2026). Se o cliente informar
    // mesInicio/anoInicio explícitos (ex: criada a partir de uma data
    // futura escolhida no modal de lançamento), usa esses; senão usa o mês
    // corrente do servidor.
    const hoje = new Date();
    const mesInicio = Number.isInteger(recorrente.mesInicio) && recorrente.mesInicio >= 1 && recorrente.mesInicio <= 12
      ? recorrente.mesInicio : hoje.getMonth() + 1;
    const anoInicio = Number.isInteger(recorrente.anoInicio) && recorrente.anoInicio >= 2020 && recorrente.anoInicio <= 2100
      ? recorrente.anoInicio : hoje.getFullYear();
    if (ehAnual && !mesAnualInformado) dados.mesAnual = mesInicio;
    const ref = await col.add({ ...dados, ...calcularFim(mesInicio, anoInicio), mesInicio, anoInicio, criadoEm: admin.firestore.FieldValue.serverTimestamp() });
    return { id: ref.id };
  }
});

/**
 * Exclui uma despesa recorrente.
 * Espera: { uid, id }
 */
exports.deleteRecorrente = onCall(async (request) => {
  requireAuth(request);
  const { uid, id } = request.data;
  requireSelfOrAdmin(request, uid);

  if (!id) throw new HttpsError('invalid-argument', 'id é obrigatório.');
  await db.collection('mentoradas').doc(uid).collection('recorrentes').doc(id).delete();
  return { ok: true };
});

/**
 * Atualiza valor/descrição de uma recorrente em TODOS os meses (passados e futuros)
 * que já tenham esse item lançado. Usa batch write para eficiência.
 * Espera: { uid, recorrenteId, valor, descricao }
 */
/**
 * `apartirDe` (opcional, "YYYY-MM"): se enviado, só atualiza documentos de
 * mês >= apartirDe — usado pelo escopo "este e os próximos meses" da edição
 * de fixa. Sem esse parâmetro (undefined/null), atualiza TODOS os meses,
 * inclusive passados — usado pelo escopo "todos incluindo passados".
 *
 * Antes desse parâmetro, "este e os próximos meses" só atualizava o molde
 * da recorrente (afetando só meses futuros ainda NÃO materializados) e o mês
 * em tela — um mês futuro que já tinha um lançamento real gerado (ex.: fixa
 * pré-lançada com antecedência) ficava com o valor antigo pra sempre, porque
 * só o escopo "todos" varria os documentos existentes (achado 05/08/2026,
 * Flávia: "fiz ajuste de valor, em agosto está ok, mas em setembro ainda
 * aparece valor antes do ajuste").
 */
exports.atualizarRecorrenteEmTodos = onCall(async (request) => {
  requireAuth(request);
  const { uid, recorrenteId, valor, descricao, apartirDe } = request.data;
  requireSelfOrAdmin(request, uid);

  if (!recorrenteId || typeof recorrenteId !== 'string')
    throw new HttpsError('invalid-argument', 'recorrenteId inválido.');
  if (typeof valor !== 'number' || valor < 0 || valor > 10_000_000)
    throw new HttpsError('invalid-argument', 'valor inválido.');
  if (apartirDe != null && !/^\d{4}-\d{2}$/.test(apartirDe))
    throw new HttpsError('invalid-argument', 'apartirDe deve estar no formato YYYY-MM.');

  const col  = db.collection('mentoradas').doc(uid).collection('orcamento');
  const snap = await col.get();

  const batch = db.batch();
  let mesesAlterados = 0;

  snap.forEach(doc => {
    // doc.id é o mesKey ("YYYY-MM") — comparação de string funciona porque
    // o formato é sempre zero-padded (achado acima).
    if (apartirDe && doc.id < apartirDe) return;
    const itens = doc.data().itens || [];
    let changed = false;
    const novosItens = itens.map(item => {
      if (item.recorrenteId !== recorrenteId) return item;
      changed = true;
      return { ...item, valor, descricao: descricao ?? item.descricao };
    });
    if (changed) {
      batch.update(doc.ref, { itens: novosItens });
      mesesAlterados++;
    }
  });

  if (mesesAlterados > 0) await batch.commit();
  return { ok: true, mesesAlterados };
});

// ─── CARTÕES DE CRÉDITO ───────────────────────────────────────────────────────

exports.getCartoes = onCall(async (request) => {
  requireAuth(request);
  const { uid } = request.data;
  requireSelfOrAdmin(request, uid);
  const snap = await db.collection('mentoradas').doc(uid)
    .collection('cartoes').orderBy('criadoEm', 'asc').get();
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
});

exports.saveCartao = onCall(async (request) => {
  requireAuth(request);
  const { uid, cartao } = request.data;
  requireSelfOrAdmin(request, uid);
  await checkRateLimit(uid, 'saveCartao', 10, 60_000); // 10/min

  if (!cartao?.nome || typeof cartao.nome !== 'string')
    throw new HttpsError('invalid-argument', 'nome é obrigatório.');
  if (!Number.isInteger(cartao.diaCorte) || cartao.diaCorte < 1 || cartao.diaCorte > 31)
    throw new HttpsError('invalid-argument', 'diaCorte deve ser entre 1 e 31.');
  if (cartao.diaVencimento != null && (!Number.isInteger(cartao.diaVencimento) || cartao.diaVencimento < 1 || cartao.diaVencimento > 31))
    throw new HttpsError('invalid-argument', 'diaVencimento deve ser entre 1 e 31.');

  const dados = {
    nome:           cartao.nome.trim().slice(0, 100),
    diaCorte:       cartao.diaCorte,
    diaVencimento:  cartao.diaVencimento || null,
    limite:         typeof cartao.limite === 'number' ? cartao.limite : null,
    ativo:          cartao.ativo !== false,
  };

  const col = db.collection('mentoradas').doc(uid).collection('cartoes');
  if (cartao.id) {
    await col.doc(cartao.id).update(dados);
    return { id: cartao.id };
  } else {
    const ref = await col.add({ ...dados, criadoEm: admin.firestore.FieldValue.serverTimestamp() });
    return { id: ref.id };
  }
});

exports.deleteCartao = onCall(async (request) => {
  requireAuth(request);
  const { uid, id } = request.data;
  requireSelfOrAdmin(request, uid);
  if (!id) throw new HttpsError('invalid-argument', 'id é obrigatório.');
  await db.collection('mentoradas').doc(uid).collection('cartoes').doc(id).delete();
  return { ok: true };
});

/**
 * Admin: corrige compras de cartão PF que ficaram gravadas na fatura errada
 * por causa de um diaCorte incorreto no momento do lançamento — mesmo
 * problema já corrigido do lado da leitura em getOrcamento/getFaturasCartaoPJ
 * (achado 26/08/2026), mas aqui o dado gravado em si precisa ser corrigido,
 * não só a exibição.
 *
 * Cada compra de cartão é salva no documento de orçamento cuja chave é a
 * PRÓPRIA fatura (`saveOrcamento(fatMes, fatAno, ...)`, ver orcamento.html)
 * — não necessariamente o mês da compra nem o mês que estava em tela. Um
 * diaCorte errado no momento do lançamento grava a compra no documento da
 * fatura ERRADA. Corrigir só o campo `fatura` no lugar, sem mover o item
 * pro documento certo, o deixaria invisível pra sempre: getOrcamento só
 * escaneia o mês em tela ± 1 mês, então um item "corrigido" que ficasse
 * fisicamente a 3 meses de distância da fatura certa nunca mais apareceria
 * em lugar nenhum. Por isso este recálculo MOVE o item pro documento da
 * fatura recalculada (remove de onde estava, adiciona lá), não só edita o
 * campo.
 *
 * aplicar=false (padrão): só simula, devolve as propostas sem gravar nada.
 * aplicar=true: aplica de verdade, grava com db.batch().
 */
exports.recalcularFaturasCartaoPF = onCall({}, async (request) => {
  requireAdmin(request);
  const { uid, cartaoId, aplicar } = request.data;
  if (!uid) throw new HttpsError('invalid-argument', 'uid é obrigatório.');
  if (!cartaoId) throw new HttpsError('invalid-argument', 'cartaoId é obrigatório.');

  const cartaoRef  = db.collection('mentoradas').doc(uid).collection('cartoes').doc(cartaoId);
  const cartaoSnap = await cartaoRef.get();
  if (!cartaoSnap.exists) throw new HttpsError('not-found', 'Cartão não encontrado.');
  const cartao = cartaoSnap.data();
  if (!cartao.diaCorte) throw new HttpsError('failed-precondition', 'Cartão sem dia de corte configurado — nada pra recalcular.');

  if (aplicar) await checkRateLimit(uid, 'recalcularFaturasCartaoPF', 5, 60_000); // 5/min — ação admin pesada, pouco frequente

  const orcamentoCol = db.collection('mentoradas').doc(uid).collection('orcamento');
  const docsSnap = await orcamentoCol.get();

  // docId (= mesKey) -> { itens (mutável), mes, ano } — carrega todos os
  // meses existentes primeiro; documentos novos (fatura recalculada aponta
  // pra um mês que ainda não tem doc) são criados sob demanda abaixo.
  const docsPorId = {};
  docsSnap.forEach(doc => {
    const d = doc.data();
    docsPorId[doc.id] = { itens: [...(d.itens || [])], mes: d.mes, ano: d.ano };
  });

  const propostas = [];

  for (const doc of docsSnap.docs) {
    const info = docsPorId[doc.id];
    const itensOriginais = info.itens;
    const permanecem = [];
    for (const item of itensOriginais) {
      if (!item || !item.cartao || item.cartaoId !== cartaoId || !item.data) { permanecem.push(item); continue; }
      const faturaCorreta = _sugerirFatura(item.data, cartao.diaCorte, cartao.diaVencimento || 1);
      if (faturaCorreta === item.fatura) { permanecem.push(item); continue; }

      propostas.push({
        descricao: item.descricao || item.categoria || 'Item',
        parcela: (item.parcelaAtual && item.parcelasTotal) ? `${item.parcelaAtual}/${item.parcelasTotal}` : null,
        valor: item.valor,
        faturaAntiga: item.fatura || '(sem fatura)',
        faturaNova: faturaCorreta,
      });

      if (!docsPorId[faturaCorreta]) {
        const [anoD, mesD] = faturaCorreta.split('-').map(Number);
        docsPorId[faturaCorreta] = { itens: [], mes: mesD, ano: anoD };
      }
      docsPorId[faturaCorreta].itens.push({ ...item, fatura: faturaCorreta });
    }
    info.itens = permanecem;
  }

  if (!aplicar) return { propostas };

  const batch = db.batch();
  Object.entries(docsPorId).forEach(([docId, info]) => {
    batch.set(orcamentoCol.doc(docId), {
      uid, mes: info.mes, ano: info.ano, itens: info.itens,
      atualizadoEm: admin.firestore.FieldValue.serverTimestamp(),
    }, { merge: true });
  });
  await batch.commit();

  return { totalPropostas: propostas.length };
});

/**
 * Migra os dados de orçamento do Sheets para o Firestore para todas as usuárias.
 * Pula meses que já existem no Firestore. Idempotente — seguro rodar múltiplas vezes.
 * Admin only.
 */
exports.migrarOrcamento = onCall({ secrets: SECRETS_SHEETS }, async (request) => {
  requireAdmin(request);
  const snap = await db.collection('mentoradas').get();
  let migradas = 0, erros = 0, mesesMigrados = 0;

  for (const doc of snap.docs) {
    const { sheetId } = doc.data();
    if (!sheetId) continue;
    try {
      const sheets = new SheetsClient(sheetId);
      let rows;
      try {
        rows = await sheets.read('orcamento!A2:I');
      } catch { continue; }

      // Agrupa por mes+ano
      const porMes = {};
      for (const r of rows) {
        const m = parseInt(r[0]), a = parseInt(r[1]);
        if (!m || !a) continue;
        const key = `${a}-${String(m).padStart(2, '0')}`;
        if (!porMes[key]) porMes[key] = { mes: m, ano: a, itens: [] };
        porMes[key].itens.push({
          categoria: r[2] || '', tipo: r[3] || 'despesa',
          valor: parseFloat(r[4]) || 0,
          data: r[5] || '', descricao: r[6] || '',
          cartao: r[7] === '1', fatura: r[8] || '',
        });
      }

      for (const [key, data] of Object.entries(porMes)) {
        const ref = db.collection('mentoradas').doc(doc.id)
          .collection('orcamento').doc(key);
        const existing = await ref.get();
        if (!existing.exists) {
          await ref.set({
            uid: doc.id, mes: data.mes, ano: data.ano, itens: data.itens,
            atualizadoEm: admin.firestore.FieldValue.serverTimestamp(),
          });
          mesesMigrados++;
        }
      }
      migradas++;
    } catch (err) {
      console.error(`[migrarOrcamento] Erro em ${doc.id}:`, err.message);
      erros++;
    }
  }
  return { ok: true, migradas, mesesMigrados, erros };
});

// ─── PLANEJAMENTO DE ORÇAMENTO POR MÊS ───────────────────────────────────────
// Armazena o orçamento planejado por categoria para um mês específico.
// Coleção: mentoradas/{uid}/planejamento/{YYYY-MM}
// Documento: { categorias: [{ nome, limite }], atualizadoEm }

/**
 * Retorna o planejamento de categorias para um mês/ano específico.
 * Retorna array vazio se ainda não configurou.
 */
exports.getCategoriasMes = onCall(async (request) => {
  requireAuth(request);
  const { uid, mes, ano } = request.data;
  requireSelfOrAdmin(request, uid);

  const mesKey = `${ano}-${String(mes).padStart(2, '0')}`;
  const snap = await db.collection('mentoradas').doc(uid)
    .collection('planejamento').doc(mesKey).get();
  if (!snap.exists) return { categorias: [], renda: null, percentual: null };
  const data = snap.data();
  return { categorias: data.categorias || [], renda: data.renda ?? null, percentual: data.percentual ?? null };
});

/**
 * Salva o planejamento de categorias para um mês/ano específico.
 * Espera: { uid, mes, ano, categorias: [{ nome, limite }] }
 */
exports.saveCategoriasMes = onCall(async (request) => {
  requireAuth(request);
  const { uid, mes, ano, categorias, permitirReducao } = request.data;
  requireSelfOrAdmin(request, uid);
  await checkRateLimit(uid, 'saveCategoriasMes', 20, 60_000); // 20/min

  if (!Array.isArray(categorias)) throw new HttpsError('invalid-argument', 'categorias deve ser um array.');
  if (categorias.length > 100) throw new HttpsError('invalid-argument', 'Máximo de 100 categorias por mês.');
  for (const c of categorias) {
    if (typeof c.nome !== 'string' || c.nome.length > 200) throw new HttpsError('invalid-argument', 'Nome de categoria inválido.');
    if (c.limite != null && (typeof c.limite !== 'number' || c.limite < 0)) throw new HttpsError('invalid-argument', 'Limite inválido.');
  }
  const mesKey = `${ano}-${String(mes).padStart(2, '0')}`;
  const ref = db.collection('mentoradas').doc(uid).collection('planejamento').doc(mesKey);

  // Histórico de versão + trava de encolhimento suspeito (mesma proteção do
  // saveOrcamento) — achado em 04/07/2026: "Copiar de mês anterior" substituía
  // a lista inteira e apagava categorias que só existiam no mês atual.
  const antesSnap = await ref.get();
  const categoriasAntes = antesSnap.exists ? (antesSnap.data().categorias || []) : [];
  if (categoriasAntes.length > 0) {
    await ref.collection('versoes').add({
      categorias: categoriasAntes,
      salvoEm: admin.firestore.FieldValue.serverTimestamp(),
    });
    const antigasSnap = await ref.collection('versoes').orderBy('salvoEm', 'desc').offset(30).limit(20).get();
    antigasSnap.forEach(d => d.ref.delete().catch(() => {}));

    if (!permitirReducao && categorias.length < categoriasAntes.length * 0.5) {
      throw new HttpsError('failed-precondition',
        `Salvamento bloqueado por segurança: iria de ${categoriasAntes.length} para ${categorias.length} categorias. Recarregue a página e tente de novo.`);
    }
  }

  // merge:true — o mesmo documento guarda `renda`/`percentual` (gravados por
  // savePlanejamentoMeta). Sem merge, salvar qualquer limite de categoria
  // apagava a renda/% que a usuária tinha acabado de definir (achado
  // 10/09/2026, Flávia: "defini renda e %, naveguei de mês, voltei e o
  // valor se perde").
  await ref.set({
    categorias,
    atualizadoEm: admin.firestore.FieldValue.serverTimestamp(),
  }, { merge: true });
  return { ok: true };
});

/**
 * Atualiza (ou remove, se limite <= 0 e sem categoria-mãe vinculada) o
 * limite/vínculo de UMA categoria no planejamento do mês, via transaction.
 * Ao contrário de saveCategoriasMes (que sobrescreve a lista inteira com o
 * que o cliente tinha em memória), esta função lê e funde no servidor —
 * evita que uma aba/dispositivo com dados desatualizados apague edições
 * feitas em outro lugar.
 * `mae` (opcional): vincula explicitamente a categoria a uma das 12
 * categorias-mãe (achado 05/08/2026 — antes o agrupamento do Planejamento
 * era só por nome batendo com a lista de subcategorias conhecidas; sem
 * vínculo explícito, categoria nova com nome não reconhecido sempre caía em
 * "Categorias soltas" sem jeito de corrigir). null/'' = sem vínculo.
 * Espera: { uid, mes, ano, nome, limite, mae? }
 */
exports.upsertCategoriaLimite = onCall(async (request) => {
  requireAuth(request);
  const { uid, mes, ano, nome, limite, mae } = request.data;
  requireSelfOrAdmin(request, uid);
  await checkRateLimit(uid, 'upsertCategoriaLimite', 20, 60_000); // 20/min

  if (typeof nome !== 'string' || !nome || nome.length > 200) throw new HttpsError('invalid-argument', 'Nome de categoria inválido.');
  if (typeof limite !== 'number' || limite < 0) throw new HttpsError('invalid-argument', 'Limite inválido.');
  if (mae != null && (typeof mae !== 'string' || mae.length > 60)) throw new HttpsError('invalid-argument', 'Categoria-mãe inválida.');
  const maeLimpa = mae ? mae.trim() : null;
  // Bloqueia CRIAR/MANTER limite ou vínculo pra linha sintética do ajuste,
  // mas deixa passar limite=0+mae=null — é o formato que REMOVE a entrada,
  // usado pra limpar um registro salvo por engano antes dessa trava existir
  // (achado 05/08/2026, Flávia).
  if (_normCat(nome) === _CATEGORIA_AJUSTE_NORM && (limite > 0 || maeLimpa))
    throw new HttpsError('invalid-argument', 'Essa categoria é calculada automaticamente e não pode receber limite.');

  const mesKey = `${ano}-${String(mes).padStart(2, '0')}`;
  const ref = db.collection('mentoradas').doc(uid).collection('planejamento').doc(mesKey);

  const categorias = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const atuais = snap.exists ? (snap.data().categorias || []) : [];
    // Compara por nome normalizado (maiúscula/minúscula e acento não geram
    // entrada duplicada) — evita que "Alimentação" e "alimentação" acabem
    // com limites diferentes e nenhum deles bata com o total exibido.
    const idx = atuais.findIndex(c => _normCat(c.nome) === _normCat(nome));
    let novas;
    if (limite > 0 || maeLimpa) {
      novas = idx === -1
        ? [...atuais, { nome, limite, mae: maeLimpa }]
        : atuais.map((c, i) => i === idx ? { ...c, nome, limite, mae: maeLimpa } : c);
    } else {
      novas = atuais.filter(c => _normCat(c.nome) !== _normCat(nome));
    }
    // merge:true — preserva `renda`/`percentual` do mesmo doc (achado 10/09/2026).
    tx.set(ref, { categorias: novas, atualizadoEm: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
    return novas;
  });

  return { ok: true, categorias };
});

/**
 * Renomeia uma categoria do Planejamento do mês. Se o novo nome já
 * corresponder a outra categoria existente (comparação normalizada, igual
 * upsertCategoriaLimite), os limites são somados automaticamente em vez de
 * criar uma entrada duplicada — pedido em 22/07/2026 (limpar categorias
 * "duplicadas" tipo "Mercado" / "Supermercado" juntando os limites).
 * Escopo: só o limite do Planejamento deste mês — não retroage em
 * lançamentos (despesas/receitas) já registrados.
 * Espera: { uid, mes, ano, nomeAntigo, nomeNovo }
 */
exports.renomearCategoriaLimite = onCall(async (request) => {
  requireAuth(request);
  const { uid, mes, ano, nomeAntigo, nomeNovo } = request.data;
  requireSelfOrAdmin(request, uid);
  await checkRateLimit(uid, 'renomearCategoriaLimite', 20, 60_000); // 20/min

  if (typeof nomeAntigo !== 'string' || !nomeAntigo) throw new HttpsError('invalid-argument', 'nomeAntigo é obrigatório.');
  if (typeof nomeNovo !== 'string' || !nomeNovo.trim() || nomeNovo.length > 200) throw new HttpsError('invalid-argument', 'nomeNovo inválido.');

  const mesKey = `${ano}-${String(mes).padStart(2, '0')}`;
  const ref = db.collection('mentoradas').doc(uid).collection('planejamento').doc(mesKey);
  const nomeNovoLimpo = nomeNovo.trim();

  const resultado = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const atuais = snap.exists ? (snap.data().categorias || []) : [];

    const idxAntiga = atuais.findIndex(c => _normCat(c.nome) === _normCat(nomeAntigo));
    if (idxAntiga === -1) throw new HttpsError('not-found', 'Categoria não encontrada neste mês.');
    const categoriaAntiga = atuais[idxAntiga];

    // Mesmo nome normalizado (só mudou acento/caixa) — renomeia sem mesclar.
    if (_normCat(nomeNovoLimpo) === _normCat(nomeAntigo)) {
      const novas = atuais.map((c, i) => i === idxAntiga ? { ...c, nome: nomeNovoLimpo } : c);
      tx.set(ref, { categorias: novas, atualizadoEm: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
      return { categorias: novas, mesclou: false };
    }

    const idxDestino = atuais.findIndex((c, i) => i !== idxAntiga && _normCat(c.nome) === _normCat(nomeNovoLimpo));
    let novas;
    let mesclou = false;
    let nomeDestino = nomeNovoLimpo;
    if (idxDestino === -1) {
      // Nome novo, sem conflito — troca o nome, mantém o limite.
      novas = atuais.map((c, i) => i === idxAntiga ? { ...c, nome: nomeNovoLimpo } : c);
    } else {
      // Já existe categoria com esse nome — soma os limites nela e remove a antiga.
      mesclou = true;
      nomeDestino = atuais[idxDestino].nome; // preserva a grafia já usada no destino
      const limiteSomado = (atuais[idxDestino].limite || 0) + (categoriaAntiga.limite || 0);
      novas = atuais
        .filter((c, i) => i !== idxAntiga)
        .map((c, i) => _normCat(c.nome) === _normCat(nomeNovoLimpo) ? { ...c, limite: limiteSomado } : c);
    }
    tx.set(ref, { categorias: novas, atualizadoEm: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
    return { categorias: novas, mesclou, nomeDestino };
  });

  return { ok: true, ...resultado };
});

/**
 * Vincula (ou desvincula, se mae for null/'') uma categoria a uma
 * categoria-mãe GLOBALMENTE — ao contrário do campo `mae` dentro de
 * upsertCategoriaLimite (que vive só dentro do documento do mês), esse
 * vínculo não pertence a nenhum mês específico. Uma vez definido, vale pra
 * todos os meses, passados e futuros, sem precisar refazer (achado
 * 05/08/2026, Flávia: "esses ajustes feitos em um mês não precisassem ser
 * refeitos no mês seguinte" — só o agrupamento; o limite em si continua por
 * mês, via "copiar mês anterior", porque valor de orçamento legitimamente
 * varia mês a mês).
 * Espera: { uid, nome, mae }
 */
exports.upsertCategoriaMaeGlobal = onCall(async (request) => {
  requireAuth(request);
  const { uid, nome, mae } = request.data;
  requireSelfOrAdmin(request, uid);
  await checkRateLimit(uid, 'upsertCategoriaMaeGlobal', 20, 60_000); // 20/min

  if (typeof nome !== 'string' || !nome || nome.length > 200) throw new HttpsError('invalid-argument', 'Nome de categoria inválido.');
  if (mae != null && (typeof mae !== 'string' || mae.length > 60)) throw new HttpsError('invalid-argument', 'Categoria-mãe inválida.');
  const maeLimpa = mae ? mae.trim() : null;
  // Mesma trava de upsertCategoriaLimite: bloqueia CRIAR o vínculo pra linha
  // sintética do ajuste, mas deixa passar mae=null (remove uma entrada
  // salva por engano antes dessa trava existir).
  if (_normCat(nome) === _CATEGORIA_AJUSTE_NORM && maeLimpa)
    throw new HttpsError('invalid-argument', 'Essa categoria é calculada automaticamente e não pode ser vinculada a uma mãe.');

  const ref = db.collection('mentoradas').doc(uid).collection('config').doc('categoriasMae');

  const vinculos = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const atuais = snap.exists ? (snap.data().vinculos || []) : [];
    const idx = atuais.findIndex(c => _normCat(c.nome) === _normCat(nome));
    let novos;
    if (maeLimpa) {
      novos = idx === -1
        ? [...atuais, { nome, mae: maeLimpa }]
        : atuais.map((c, i) => i === idx ? { nome, mae: maeLimpa } : c);
    } else {
      novos = atuais.filter(c => _normCat(c.nome) !== _normCat(nome));
    }
    tx.set(ref, { vinculos: novos, atualizadoEm: admin.firestore.FieldValue.serverTimestamp() });
    return novos;
  });

  return { ok: true, vinculos };
});

/**
 * Retorna todos os vínculos globais categoria → categoria-mãe da mentorada
 * (independentes de mês — ver upsertCategoriaMaeGlobal). `migrado` indica se
 * já rodou migrarCategoriasMaeLegado nesta conta — o cliente usa isso pra
 * saber se precisa disparar a migração (achado 05/08/2026).
 * Espera: { uid }
 */
exports.getCategoriasMaeGlobais = onCall(async (request) => {
  requireAuth(request);
  const { uid } = request.data;
  requireSelfOrAdmin(request, uid);

  const snap = await db.collection('mentoradas').doc(uid).collection('config').doc('categoriasMae').get();
  const data = snap.exists ? snap.data() : {};
  return { vinculos: data.vinculos || [], migrado: !!data.migrado };
});

/**
 * Migração ÚNICA (idempotente): antes do vínculo global existir, o campo
 * `mae` era salvo dentro de cada mês (upsertCategoriaLimite). Sem essa
 * migração, quem já linkou categorias em meses anteriores continuaria tendo
 * que refazer o vínculo pra cada mês novo — exatamente o problema que o
 * vínculo global resolve (achado 05/08/2026, Flávia: "isso vale pras
 * categorias mães que foram criadas em meses anteriores").
 *
 * Varre TODOS os documentos de mentoradas/{uid}/planejamento, junta o `mae`
 * mais recente salvo por categoria (mês mais recente vence em empate), e
 * promove pro vínculo global — sem sobrescrever vínculos globais já
 * definidos manualmente (essa migração só PREENCHE lacunas). Marca
 * `migrado: true` mesmo se não achar nada, pra nunca rodar de novo.
 * Espera: { uid }
 */
exports.migrarCategoriasMaeLegado = onCall(async (request) => {
  requireAuth(request);
  const { uid } = request.data;
  requireSelfOrAdmin(request, uid);
  await checkRateLimit(uid, 'migrarCategoriasMaeLegado', 5, 60_000); // 5/min — roda raramente, só até migrar

  const configRef = db.collection('mentoradas').doc(uid).collection('config').doc('categoriasMae');
  const planejamentosSnap = await db.collection('mentoradas').doc(uid).collection('planejamento').get();

  // ID do doc é o mesKey ("2026-07"), então ordem alfabética = ordem
  // cronológica — o mês mais recente processado por último vence em empate.
  const legadoPorNorm = {}; // normNome -> { nome, mae }
  planejamentosSnap.docs
    .sort((a, b) => a.id.localeCompare(b.id))
    .forEach((doc) => {
      const categorias = doc.data().categorias || [];
      categorias.forEach((c) => {
        if (c.mae) legadoPorNorm[_normCat(c.nome)] = { nome: c.nome, mae: c.mae };
      });
    });

  const resultado = await db.runTransaction(async (tx) => {
    const snap = await tx.get(configRef);
    const atuais = snap.exists ? (snap.data().vinculos || []) : [];
    const atuaisNorm = new Set(atuais.map((c) => _normCat(c.nome)));
    const novos = [...atuais];
    let adicionados = 0;
    Object.values(legadoPorNorm).forEach(({ nome, mae }) => {
      if (!atuaisNorm.has(_normCat(nome))) {
        novos.push({ nome, mae });
        adicionados++;
      }
    });
    tx.set(configRef, {
      vinculos: novos,
      migrado: true,
      atualizadoEm: admin.firestore.FieldValue.serverTimestamp(),
    }, { merge: true });
    return { vinculos: novos, adicionados };
  });

  return { ok: true, ...resultado };
});

/**
 * Atualiza renda planejada + percentual planejado do mês, sem tocar em
 * `categorias` — mesmo padrão de merge via transaction do upsertCategoriaLimite,
 * pra não sobrescrever categorias salvas em outra aba/dispositivo.
 * Espera: { uid, mes, ano, renda, percentual }
 */
exports.savePlanejamentoMeta = onCall(async (request) => {
  requireAuth(request);
  const { uid, mes, ano, renda, percentual } = request.data;
  requireSelfOrAdmin(request, uid);
  await checkRateLimit(uid, 'savePlanejamentoMeta', 20, 60_000); // 20/min

  if (typeof renda !== 'number' || renda < 0) throw new HttpsError('invalid-argument', 'Renda inválida.');
  if (typeof percentual !== 'number' || percentual < 0 || percentual > 100) throw new HttpsError('invalid-argument', 'Percentual inválido.');

  const mesKey = `${ano}-${String(mes).padStart(2, '0')}`;
  const ref = db.collection('mentoradas').doc(uid).collection('planejamento').doc(mesKey);

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const atuais = snap.exists ? snap.data() : {};
    tx.set(ref, { ...atuais, renda, percentual, atualizadoEm: admin.firestore.FieldValue.serverTimestamp() });
  });

  return { ok: true };
});

// ─── CONTAS CORRENTES (múltiplas contas) ─────────────────────────────────────
// Coleção: mentoradas/{uid}/contas/{contaId}. A conta "principal" nunca
// precisa de documento próprio — é sintetizada em getContas() quando não
// existe override salvo, pra quem nunca mexer nisso continuar exatamente
// como está hoje (saldoConta único, sem nenhuma configuração extra).
const CONTA_PRINCIPAL_ID = 'principal';
const CONTA_PRINCIPAL_PADRAO = { id: CONTA_PRINCIPAL_ID, nome: 'Conta principal', ativa: true, principal: true };
const MAX_CONTAS = 10;

/**
 * Lista as contas da mentorada, sempre incluindo a principal (sintetizada
 * se não houver override salvo). Ordena: principal primeiro, depois por nome.
 */
exports.getContas = onCall(async (request) => {
  requireAuth(request);
  const { uid } = request.data;
  requireSelfOrAdmin(request, uid);

  const snap = await db.collection('mentoradas').doc(uid).collection('contas').get();
  const porId = {};
  snap.docs.forEach(d => { porId[d.id] = { ...d.data(), id: d.id }; });

  const principal = { ...CONTA_PRINCIPAL_PADRAO, ...(porId[CONTA_PRINCIPAL_ID] || {}), id: CONTA_PRINCIPAL_ID, principal: true };
  delete porId[CONTA_PRINCIPAL_ID];

  const secundarias = Object.values(porId)
    .map(c => ({ ...c, principal: false }))
    .sort((a, b) => (a.nome || '').localeCompare(b.nome || ''));

  return { contas: [principal, ...secundarias] };
});

/**
 * Cria ou atualiza (rename/reativar) uma conta. Espera: { uid, id?, nome, ativa? }.
 * Sem id → cria nova. Com id (inclusive 'principal') → atualiza/renomeia.
 */
exports.saveConta = onCall(async (request) => {
  requireAuth(request);
  const { uid, id, nome, ativa } = request.data;
  requireSelfOrAdmin(request, uid);
  await checkRateLimit(uid, 'saveConta', 20, 60_000); // 20/min

  const nomeLimpo = String(nome || '').trim();
  if (!nomeLimpo || nomeLimpo.length > 100) throw new HttpsError('invalid-argument', 'Nome da conta inválido.');

  const colRef = db.collection('mentoradas').doc(uid).collection('contas');

  if (!id) {
    // Exclui a principal da contagem (pode ter documento próprio se já foi
    // renomeada) — o limite é sobre contas SECUNDÁRIAS, a principal não conta.
    const countSnap = await colRef.count().get();
    const totalSecundarias = countSnap.data().count - (await colRef.doc(CONTA_PRINCIPAL_ID).get()).exists;
    if (totalSecundarias >= MAX_CONTAS - 1) {
      throw new HttpsError('failed-precondition', `Limite de ${MAX_CONTAS - 1} contas secundárias atingido.`);
    }
    const novaRef = colRef.doc();
    await novaRef.set({ nome: nomeLimpo, ativa: true, criadaEm: admin.firestore.FieldValue.serverTimestamp() });
    return { id: novaRef.id, nome: nomeLimpo, ativa: true, principal: false };
  }

  const ref = colRef.doc(String(id));
  const snap = await ref.get();
  await ref.set({
    nome: nomeLimpo,
    ...(ativa != null ? { ativa: !!ativa } : {}),
    atualizadoEm: admin.firestore.FieldValue.serverTimestamp(),
    ...(snap.exists ? {} : { criadaEm: admin.firestore.FieldValue.serverTimestamp() }),
  }, { merge: true });

  return { id: String(id), nome: nomeLimpo, ativa: ativa != null ? !!ativa : true, principal: id === CONTA_PRINCIPAL_ID };
});

/**
 * Arquiva (ativa:false) ou reativa uma conta secundária — nunca a principal,
 * que é a base pra todo lançamento sem contaId explícito.
 */
exports.arquivarConta = onCall(async (request) => {
  requireAuth(request);
  const { uid, id, ativa } = request.data;
  requireSelfOrAdmin(request, uid);
  await checkRateLimit(uid, 'arquivarConta', 20, 60_000); // 20/min

  if (!id || id === CONTA_PRINCIPAL_ID) throw new HttpsError('invalid-argument', 'A conta principal não pode ser arquivada.');

  await db.collection('mentoradas').doc(uid).collection('contas').doc(String(id))
    .set({ ativa: !!ativa, atualizadoEm: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });

  return { ok: true };
});

/**
 * Exclui uma conta secundária permanentemente — nunca a principal. Não há
 * lançamento vinculado a excluir junto: despesas/receitas/cartões ainda não
 * têm campo contaId na interface (isso chega numa fase futura), então uma
 * conta secundária hoje só carrega nome + saldo inicial por mês.
 */
exports.deletarConta = onCall(async (request) => {
  requireAuth(request);
  const { uid, id } = request.data;
  requireSelfOrAdmin(request, uid);
  await checkRateLimit(uid, 'deletarConta', 20, 60_000); // 20/min

  if (!id || id === CONTA_PRINCIPAL_ID) throw new HttpsError('invalid-argument', 'A conta principal não pode ser excluída.');

  await db.collection('mentoradas').doc(uid).collection('contas').doc(String(id)).delete();

  return { ok: true };
});

// ─── SALDO INICIAL POR CONTA E MÊS ────────────────────────────────────────────
// Coleção: mentoradas/{uid}/saldosConta/{YYYY-MM} = { [contaId]: valor }.
// Substitui o item-sentinela "__saldo_conta__" (que vivia dentro do array de
// itens do orçamento) — o frontend decide o valor de cada mês (carryover do
// Saldo Final do mês anterior, ou fallback pro sentinela legado de meses já
// salvos antes dessa coleção existir) e persiste aqui via saveSaldoConta.

exports.getSaldosConta = onCall(async (request) => {
  requireAuth(request);
  const { uid, mes, ano } = request.data;
  requireSelfOrAdmin(request, uid);

  const mesKey = `${ano}-${String(mes).padStart(2, '0')}`;
  const snap = await db.collection('mentoradas').doc(uid).collection('saldosConta').doc(mesKey).get();
  return { saldos: snap.exists ? (snap.data().saldos || {}) : {} };
});

/**
 * Atualiza o saldo inicial de UMA conta no mês, via transaction (merge no
 * servidor — não sobrescreve o saldo de outras contas salvo em paralelo).
 * Espera: { uid, mes, ano, contaId, valor, manual? }
 *
 * manual: true = a usuária digitou o valor; ele fica marcado em `manuais` e o
 * ajuste automático (carryover/divergência, manual ausente) não sobrescreve
 * mais (achado 04/11/2026, Flávia: saldo da Isabella voltava ao navegar).
 */
exports.saveSaldoConta = onCall(async (request) => {
  requireAuth(request);
  const { uid, mes, ano, contaId, valor, manual } = request.data;
  requireSelfOrAdmin(request, uid);
  await checkRateLimit(uid, 'saveSaldoConta', 30, 60_000); // 30/min — carryover automático pode disparar em background

  if (!contaId || typeof contaId !== 'string') throw new HttpsError('invalid-argument', 'contaId inválido.');
  if (typeof valor !== 'number' || !Number.isFinite(valor)) throw new HttpsError('invalid-argument', 'Valor inválido.');

  const mesKey = `${ano}-${String(mes).padStart(2, '0')}`;
  const ref = db.collection('mentoradas').doc(uid).collection('saldosConta').doc(mesKey);

  let ignorado = false;
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const saldosAtuais = snap.exists ? (snap.data().saldos || {}) : {};
    const manuaisAtuais = snap.exists ? (snap.data().manuais || {}) : {};
    if (manual !== true && manuaisAtuais[contaId]) { ignorado = true; return; }
    tx.set(ref, {
      saldos: { ...saldosAtuais, [contaId]: valor },
      manuais: manual === true ? { ...manuaisAtuais, [contaId]: true } : manuaisAtuais,
      atualizadoEm: admin.firestore.FieldValue.serverTimestamp(),
    });
  });

  return { ok: true, ignorado };
});

// ─── CATEGORIAS GLOBAIS (legacy — mantido para compatibilidade) ───────────────
exports.getCategorias = onCall(async (request) => {
  requireAuth(request);
  const { uid } = request.data;
  requireSelfOrAdmin(request, uid);
  const snap = await db.collection('mentoradas').doc(uid)
    .collection('config').doc('categorias').get();
  if (!snap.exists) return { categorias: [] };
  return { categorias: snap.data().categorias || [] };
});

exports.saveCategorias = onCall(async (request) => {
  requireAuth(request);
  const { uid, categorias } = request.data;
  requireSelfOrAdmin(request, uid);
  if (!Array.isArray(categorias)) throw new HttpsError('invalid-argument', 'categorias deve ser um array.');
  if (categorias.length > 100) throw new HttpsError('invalid-argument', 'Máximo de 100 categorias.');
  for (const c of categorias) {
    if (typeof c.nome !== 'string' || c.nome.length > 200) throw new HttpsError('invalid-argument', 'Nome de categoria inválido.');
    if (c.limite != null && (typeof c.limite !== 'number' || c.limite < 0)) throw new HttpsError('invalid-argument', 'Limite inválido.');
  }
  await db.collection('mentoradas').doc(uid)
    .collection('config').doc('categorias').set({ categorias });
  return { ok: true };
});

// ─── PATRIMÔNIO (patrimonio.html) ─────────────────────────────────────────────

async function _buscarPatrimonioInterno(uid) {
  // ── Firestore first ───────────────────────────────────────────────────────
  const docSnap = await db.collection('mentoradas').doc(uid)
    .collection('patrimonio').doc('dados').get();
  if (docSnap.exists) {
    const { ir = [], corretora = [], dividas = [], atualizadoEm = null } = docSnap.data();
    return { ativos: consolidarAtivos(ir, corretora), dividas, corretoraPosicoes: agruparPosicoesCorretora(corretora), irDeclaracoes: agruparDeclaracoesIR(ir), atualizadoEm };
  }

  // ── Fallback: Sheets + auto-migra ────────────────────────────────────────
  const sheetId = await getSheetId(db, uid);
  if (!sheetId) return { ativos: [], dividas: [], corretoraPosicoes: [], irDeclaracoes: [] };
  const sheets  = new SheetsClient(sheetId);
  const [ir, corretora, dividas] = await Promise.all([
    sheets.getPatrimonio(), sheets.getInvestimentos(), sheets.getDividas(),
  ]);
  // Persiste no Firestore para próximas leituras
  db.collection('mentoradas').doc(uid).collection('patrimonio').doc('dados')
    .set({ ir, corretora, dividas, atualizadoEm: admin.firestore.FieldValue.serverTimestamp() })
    .catch(e => console.warn('[getPatrimonio] Falha ao migrar:', e.message));
  return { ativos: consolidarAtivos(ir, corretora), dividas, corretoraPosicoes: agruparPosicoesCorretora(corretora), irDeclaracoes: agruparDeclaracoesIR(ir) };
}

exports.getPatrimonio = onCall({ secrets: SECRETS_SHEETS }, async (request) => {
  const auth = requireAuth(request);
  const { uid } = request.data;
  requireSelfOrAdmin(request, uid);
  await _bloqueiaRaioX(request, uid); // plano Raio-X: só Orçamento
  return _buscarPatrimonioInterno(uid);
});

/**
 * Cria ou atualiza UMA posição nomeada da corretora (achado 20/07/2026:
 * antes, importar uma segunda posição — casal, mais de uma corretora —
 * sobrescrevia a primeira por inteiro). Sem posicaoId = nova posição; com
 * posicaoId = substitui só os itens dessa posição, sem tocar nas outras.
 * Espera: { uid, posicaoId?, nome, itens: [{classe, valor}] }
 */
exports.saveCorretoraPosicao = onCall({ secrets: SECRETS_SHEETS }, async (request) => {
  _limparCamposTexto(request.data, ['nome']); _limparItensTexto(request.data?.itens, ['classe', 'nome']); // XSS, auditoria 01/10/2026
  const auth = requireAuth(request);
  const { uid, posicaoId, nome, itens } = request.data;
  requireSelfOrAdmin(request, uid);
  await _bloqueiaRaioX(request, uid); // plano Raio-X: só Orçamento
  await checkRateLimit(uid, 'saveCorretoraPosicao', 10, 60_000);

  if (!nome || typeof nome !== 'string' || !nome.trim())
    throw new HttpsError('invalid-argument', 'nome da posição é obrigatório.');
  if (!Array.isArray(itens) || itens.length === 0)
    throw new HttpsError('invalid-argument', 'itens deve ser um array não vazio.');
  for (let i = 0; i < itens.length; i++) {
    const it = itens[i];
    if (!it.classe || typeof it.classe !== 'string' || it.classe.trim() === '')
      throw new HttpsError('invalid-argument', `Item ${i + 1}: classe é obrigatória.`);
    if (typeof it.valor !== 'number' || isNaN(it.valor) || it.valor < 0)
      throw new HttpsError('invalid-argument', `Item ${i + 1}: valor deve ser número não-negativo.`);
  }

  const patRef  = db.collection('mentoradas').doc(uid).collection('patrimonio').doc('dados');
  const patSnap = await patRef.get();
  const ir       = patSnap.exists ? (patSnap.data().ir       || []) : [];
  const dividas  = patSnap.exists ? (patSnap.data().dividas  || []) : [];
  let corretora  = patSnap.exists ? (patSnap.data().corretora || []) : [];

  const idFinal = posicaoId || `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  // Remove os itens antigos dessa MESMA posição (se for edição) — nunca mexe
  // nos itens de outras posições.
  corretora = corretora.filter(item => (item.posicaoId || '__legado__') !== idFinal);
  const agora = new Date().toISOString();
  corretora.push(...itens.map(it => ({
    classe: it.classe, valor: it.valor,
    posicaoId: idFinal, posicaoNome: nome.trim(), posicaoAtualizadoEm: agora,
  })));

  await patRef.set({ ir, corretora, dividas, atualizadoEm: admin.firestore.FieldValue.serverTimestamp() });

  const totalAtivos  = consolidarAtivos(ir, corretora).reduce((s, a) => s + a.valor, 0);
  const totalDividas = dividas.reduce((s, d) => s + d.saldo, 0);
  db.collection('mentoradas').doc(uid).update({
    pl: totalAtivos - totalDividas,
    dadosAtualizadoEm: admin.firestore.FieldValue.serverTimestamp(),
  }).catch(e => console.warn('[saveCorretoraPosicao] Cache PL falhou:', e.message));

  getSheetId(db, uid).then(sheetId => {
    if (!sheetId) return;
    return new SheetsClient(sheetId).saveInvestimentos(corretora);
  }).catch(e => console.warn('[saveCorretoraPosicao] Backup Sheets falhou:', e.message));

  return { ok: true, posicaoId: idFinal };
});

/**
 * Remove uma posição inteira da corretora (todos os itens com esse
 * posicaoId), sem afetar as demais posições.
 */
exports.deleteCorretoraPosicao = onCall({ secrets: SECRETS_SHEETS }, async (request) => {
  const auth = requireAuth(request);
  const { uid, posicaoId } = request.data;
  requireSelfOrAdmin(request, uid);
  await _bloqueiaRaioX(request, uid); // plano Raio-X: só Orçamento

  if (!posicaoId || typeof posicaoId !== 'string')
    throw new HttpsError('invalid-argument', 'posicaoId é obrigatório.');

  const patRef  = db.collection('mentoradas').doc(uid).collection('patrimonio').doc('dados');
  const patSnap = await patRef.get();
  if (!patSnap.exists) return { ok: true };

  const ir       = patSnap.data().ir      || [];
  const dividas  = patSnap.data().dividas || [];
  const corretora = (patSnap.data().corretora || [])
    .filter(item => (item.posicaoId || '__legado__') !== posicaoId);

  await patRef.set({ ir, corretora, dividas, atualizadoEm: admin.firestore.FieldValue.serverTimestamp() });

  const totalAtivos  = consolidarAtivos(ir, corretora).reduce((s, a) => s + a.valor, 0);
  const totalDividas = dividas.reduce((s, d) => s + d.saldo, 0);
  db.collection('mentoradas').doc(uid).update({
    pl: totalAtivos - totalDividas,
    dadosAtualizadoEm: admin.firestore.FieldValue.serverTimestamp(),
  }).catch(e => console.warn('[deleteCorretoraPosicao] Cache PL falhou:', e.message));

  getSheetId(db, uid).then(sheetId => {
    if (!sheetId) return;
    return new SheetsClient(sheetId).saveInvestimentos(corretora);
  }).catch(e => console.warn('[deleteCorretoraPosicao] Backup Sheets falhou:', e.message));

  return { ok: true };
});

/**
 * Cria ou atualiza UMA declaração de IR nomeada (achado 23/10/2026, Flávia:
 * casal precisa subir duas declarações sem uma sobrescrever a outra — mesma
 * lógica das posições da corretora). Sem declaracaoId = declaração nova; com
 * declaracaoId = substitui só os bens dessa declaração. '__legado__' é o
 * grupo dos bens antigos sem declaração: salvar nele dá nome a esse grupo.
 * Espera: { uid, declaracaoId?, nome, itens: [{classe, valor, compartilhado?}] }
 */
exports.saveIRDeclaracao = onCall({ secrets: SECRETS_SHEETS }, async (request) => {
  _limparCamposTexto(request.data, ['nome']); _limparItensTexto(request.data?.itens, ['classe']); // XSS
  requireAuth(request);
  const { uid, declaracaoId, nome, itens } = request.data;
  requireSelfOrAdmin(request, uid);
  await _bloqueiaRaioX(request, uid); // plano Raio-X: só Orçamento
  await checkRateLimit(uid, 'saveIRDeclaracao', 10, 60_000);

  if (!nome || typeof nome !== 'string' || !nome.trim())
    throw new HttpsError('invalid-argument', 'nome da declaração é obrigatório.');
  if (!Array.isArray(itens))
    throw new HttpsError('invalid-argument', 'itens deve ser um array.');
  if (itens.length > 200)
    throw new HttpsError('invalid-argument', 'Limite de 200 bens excedido.');
  for (let i = 0; i < itens.length; i++) {
    const it = itens[i];
    if (!it.classe || typeof it.classe !== 'string' || it.classe.trim() === '')
      throw new HttpsError('invalid-argument', `Item ${i + 1}: classe é obrigatória.`);
    if (typeof it.valor !== 'number' || isNaN(it.valor) || it.valor < 0)
      throw new HttpsError('invalid-argument', `Item ${i + 1}: valor deve ser número não-negativo.`);
    if (it.valor > 100_000_000)
      throw new HttpsError('invalid-argument', `Item ${i + 1}: valor acima do limite permitido.`);
    if (it.classe.length > 200) it.classe = it.classe.slice(0, 200);
  }

  const patRef  = db.collection('mentoradas').doc(uid).collection('patrimonio').doc('dados');
  const idFinal = (typeof declaracaoId === 'string' && declaracaoId) || `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const agora   = new Date().toISOString();

  const { ir, corretora, dividas } = await db.runTransaction(async (tx) => {
    const patSnap  = await tx.get(patRef);
    const corretora = patSnap.exists ? (patSnap.data().corretora || []) : [];
    const dividas   = patSnap.exists ? (patSnap.data().dividas   || []) : [];
    // Remove só os bens dessa MESMA declaração — nunca mexe nas outras.
    const ir = (patSnap.exists ? (patSnap.data().ir || []) : [])
      .filter(item => (item.declaracaoId || '__legado__') !== idFinal);
    ir.push(...itens.filter(it => it.valor > 0).map(it => ({
      classe: it.classe.trim(), valor: it.valor,
      ...(it.compartilhado ? { compartilhado: true } : {}),
      declaracaoId: idFinal, declaracaoNome: nome.trim(), declaracaoAtualizadoEm: agora,
    })));
    tx.set(patRef, { ir, corretora, dividas, atualizadoEm: admin.firestore.FieldValue.serverTimestamp() });
    return { ir, corretora, dividas };
  });

  const totalAtivos  = consolidarAtivos(ir, corretora).reduce((s, a) => s + a.valor, 0);
  const totalDividas = dividas.reduce((s, d) => s + d.saldo, 0);
  db.collection('mentoradas').doc(uid).update({
    pl: totalAtivos - totalDividas,
    dadosAtualizadoEm: admin.firestore.FieldValue.serverTimestamp(),
  }).catch(e => console.warn('[saveIRDeclaracao] Cache PL falhou:', e.message));

  getSheetId(db, uid).then(sheetId => {
    if (!sheetId) return;
    return new SheetsClient(sheetId).savePatrimonio(ir);
  }).catch(e => console.warn('[saveIRDeclaracao] Backup Sheets falhou:', e.message));

  return { ok: true, declaracaoId: idFinal };
});

/**
 * Remove uma declaração de IR inteira (todos os bens com esse declaracaoId),
 * sem afetar as demais.
 */
exports.deleteIRDeclaracao = onCall({ secrets: SECRETS_SHEETS }, async (request) => {
  requireAuth(request);
  const { uid, declaracaoId } = request.data;
  requireSelfOrAdmin(request, uid);
  await _bloqueiaRaioX(request, uid); // plano Raio-X: só Orçamento
  if (!declaracaoId || typeof declaracaoId !== 'string')
    throw new HttpsError('invalid-argument', 'declaracaoId é obrigatório.');

  const patRef = db.collection('mentoradas').doc(uid).collection('patrimonio').doc('dados');
  const resultado = await db.runTransaction(async (tx) => {
    const patSnap = await tx.get(patRef);
    if (!patSnap.exists) return null;
    const corretora = patSnap.data().corretora || [];
    const dividas   = patSnap.data().dividas   || [];
    const ir = (patSnap.data().ir || []).filter(item => (item.declaracaoId || '__legado__') !== declaracaoId);
    tx.set(patRef, { ir, corretora, dividas, atualizadoEm: admin.firestore.FieldValue.serverTimestamp() });
    return { ir, corretora, dividas };
  });
  if (!resultado) return { ok: true };
  const { ir, corretora, dividas } = resultado;

  const totalAtivos  = consolidarAtivos(ir, corretora).reduce((s, a) => s + a.valor, 0);
  const totalDividas = dividas.reduce((s, d) => s + d.saldo, 0);
  db.collection('mentoradas').doc(uid).update({
    pl: totalAtivos - totalDividas,
    dadosAtualizadoEm: admin.firestore.FieldValue.serverTimestamp(),
  }).catch(e => console.warn('[deleteIRDeclaracao] Cache PL falhou:', e.message));

  getSheetId(db, uid).then(sheetId => {
    if (!sheetId) return;
    return new SheetsClient(sheetId).savePatrimonio(ir);
  }).catch(e => console.warn('[deleteIRDeclaracao] Backup Sheets falhou:', e.message));

  return { ok: true };
});

// Só cuida do patrimônio IR (bem físico, 1x/ano, sempre uma posição só —
// não faz sentido "mais de uma declaração de IR" do mesmo jeito que faz
// sentido mais de uma posição de corretora). Corretora tem posições
// nomeadas independentes — ver saveCorretoraPosicao/deleteCorretoraPosicao
// (achado 20/07/2026: savePatrimonio(tipo='corretora') sobrescrevia tudo,
// perdendo a posição de quem já tinha importado antes).
exports.savePatrimonio = onCall({ secrets: SECRETS_SHEETS }, async (request) => {
  _limparItensTexto(request.data?.itens, ['classe']); // XSS, auditoria 01/10/2026
  const auth = requireAuth(request);
  const { uid, itens, tipo } = request.data; // tipo: 'ir' (único suportado)
  requireSelfOrAdmin(request, uid);
  await _bloqueiaRaioX(request, uid); // plano Raio-X: só Orçamento
  await checkRateLimit(uid, 'savePatrimonio', 10, 60_000); // 10/min

  // ── Validação ──────────────────────────────────────────────────────────────
  if (!Array.isArray(itens))
    throw new HttpsError('invalid-argument', 'itens deve ser um array.');
  if (tipo !== 'ir')
    throw new HttpsError('invalid-argument', 'tipo deve ser "ir" — corretora usa saveCorretoraPosicao.');
  if (itens.length > 200)
    throw new HttpsError('invalid-argument', 'Limite de 200 ativos excedido.');

  for (let i = 0; i < itens.length; i++) {
    const it = itens[i];
    if (!it.classe || typeof it.classe !== 'string' || it.classe.trim() === '')
      throw new HttpsError('invalid-argument', `Item ${i + 1}: classe é obrigatória.`);
    if (typeof it.valor !== 'number' || isNaN(it.valor) || it.valor < 0)
      throw new HttpsError('invalid-argument', `Item ${i + 1}: valor deve ser número não-negativo.`);
    if (it.valor > 100_000_000)
      throw new HttpsError('invalid-argument', `Item ${i + 1}: valor acima do limite permitido.`);
    if (it.classe.length > 200) it.classe = it.classe.slice(0, 200);
  }

  // ── Lê estado atual do Firestore (ou Sheets como fallback) ──────────────
  const patRef  = db.collection('mentoradas').doc(uid).collection('patrimonio').doc('dados');
  const patSnap = await patRef.get();
  let corretora = patSnap.exists ? (patSnap.data().corretora || []) : [];
  let dividas   = patSnap.exists ? (patSnap.data().dividas   || []) : [];

  if (!patSnap.exists) {
    // Fallback Sheets
    try {
      const sheetId = await getSheetId(db, uid);
      if (sheetId) {
        const sheets = new SheetsClient(sheetId);
        [, corretora, dividas] = await Promise.all([
          sheets.getPatrimonio(), sheets.getInvestimentos(), sheets.getDividas(),
        ]);
      }
    } catch (e) { console.warn('[savePatrimonio] Fallback Sheets falhou:', e.message); }
  }

  const ir = itens;

  await patRef.set({
    ir, corretora, dividas,
    atualizadoEm: admin.firestore.FieldValue.serverTimestamp(),
  });

  // Backup no Sheets (fire-and-forget, não bloqueia resposta)
  getSheetId(db, uid).then(sheetId => {
    if (!sheetId) return;
    return new SheetsClient(sheetId).savePatrimonio(itens);
  }).catch(e => console.warn('[savePatrimonio] Backup Sheets falhou:', e.message));

  // Atualiza cache de PL
  const totalAtivos  = consolidarAtivos(ir, corretora).reduce((s, a) => s + a.valor, 0);
  const totalDividas = dividas.reduce((s, d) => s + d.saldo, 0);
  db.collection('mentoradas').doc(uid).update({
    pl: totalAtivos - totalDividas,
    dadosAtualizadoEm: admin.firestore.FieldValue.serverTimestamp(),
  }).catch(e => console.warn('[savePatrimonio] Cache PL falhou:', e.message));

  return { ok: true };
});

// ─── DÉBITO PROPORCIONAL DE PATRIMÔNIO (retirada de reservas) ────────────────

/**
 * Debita `valor` proporcionalmente de todos os ativos financeiros do usuário.
 * Opera de forma ATÔMICA: lê uma vez, aplica todos os débitos, salva uma vez.
 * Evita race condition de múltiplas chamadas simultâneas ao aportePatrimonio.
 */
// exports.debitarPatrimonio — removido do deploy (fluxo manual preferido; código mantido para referência)
const debitarPatrimonio = async (request) => { // eslint-disable-line no-unused-vars
  requireAuth(request);
  const { uid, valor } = request.data;
  requireSelfOrAdmin(request, uid);

  if (!uid || typeof valor !== 'number' || valor <= 0) {
    throw new HttpsError('invalid-argument', 'uid e valor (positivo) são obrigatórios.');
  }

  const sheetId = await getSheetId(db, uid);
  const sheets  = new SheetsClient(sheetId);

  const [patrimonio, investimentos] = await Promise.all([
    sheets.getPatrimonio(),
    sheets.getInvestimentos(),
  ]);

  const CLASSES_NAO_FINANCEIRAS = new Set([
    'imoveis','imóveis','imovel','imóvel','imoveis e direitos','imóveis e direitos',
    'bens imoveis','bens imóveis','imovel residencial','imóvel residencial',
    'veiculos','veículos','veiculo','veículo','veiculos e embarcacoes','veículos e embarcações',
    'automovel','automóvel','carro','motocicleta','moto','caminhao','caminhão',
    'embarcacao','embarcação','lancha','barco','aeronave','aviao','avião',
    'joias','jóias','obras de arte','obra de arte','animais','semoventes','gado',
    'bens moveis','bens móveis','outros bens','outros bens e direitos',
  ]);

  // Consolida para identificar os ativos financeiros e seus valores
  const consolidado = consolidarAtivos(patrimonio, investimentos);
  const financeiros = consolidado.filter(a => {
    const lc = a.classe.toLowerCase();
    return !CLASSES_NAO_FINANCEIRAS.has(lc) && a.valor > 0;
  });

  const totalFin = financeiros.reduce((s, a) => s + a.valor, 0);
  if (totalFin <= 0) {
    throw new HttpsError('failed-precondition', 'Nenhum ativo financeiro encontrado no patrimônio.');
  }

  // Aplica débitos proporcionais — atualiza investimentos e patrimonio em memória
  let investimentosModificados = false;
  let patrimonioModificado = false;

  for (const ativo of financeiros) {
    const debito = -(valor * ativo.valor / totalFin);
    const classeLC = ativo.classe.toLowerCase();

    const idxInv = investimentos.findIndex(i => i.classe.toLowerCase() === classeLC);
    if (idxInv !== -1) {
      investimentos[idxInv].valor += debito;
      investimentosModificados = true;
    } else {
      const idxPat = patrimonio.findIndex(i => i.classe.toLowerCase() === classeLC);
      if (idxPat !== -1) {
        patrimonio[idxPat].valor += debito;
        patrimonioModificado = true;
      }
      // Se não encontrar (classe no consolidado mas não nas fontes), ignora
    }
  }

  // Salva cada fonte UMA ÚNICA VEZ (atômico — sem race condition)
  const saves = [];
  if (investimentosModificados) saves.push(sheets.saveInvestimentos(investimentos));
  if (patrimonioModificado)     saves.push(sheets.savePatrimonio(patrimonio));
  await Promise.all(saves);

  // Atualiza histórico com o novo total
  const consolidadoAtualizado = consolidarAtivos(patrimonio, investimentos);
  const totalAtivos = consolidadoAtualizado.reduce((s, i) => s + i.valor, 0);
  const data = hoje().slice(0, 7);
  await sheets.upsertHistorico(data, totalAtivos, 0);

  return { ok: true, debitado: valor };
}; // fim debitarPatrimonio (não exportado)

// ─── APORTE PATRIMÔNIO (orcamento.html) ──────────────────────────────────────

/**
 * Soma o valor aportado à classe indicada.
 * Prioridade: investimentos (posição corretora) > patrimônio (IR).
 * Assim o efeito é visível no consolidado exibido em patrimônio.html e reservas.html.
 */
exports.aportePatrimonio = onCall({ secrets: SECRETS_SHEETS }, async (request) => {
  const auth = requireAuth(request);
  const { uid, classe, valor } = request.data;
  requireSelfOrAdmin(request, uid);
  await _bloqueiaRaioX(request, uid); // plano Raio-X: só Orçamento

  if (!classe || typeof valor !== 'number' || valor === 0) {
    throw new HttpsError('invalid-argument', 'classe e valor são obrigatórios.');
  }

  const patRef = db.collection('mentoradas').doc(uid).collection('patrimonio').doc('dados');
  const classeLC = classe.toLowerCase();

  // Fallback Sheets pra semear o Firestore na primeira vez — fica FORA da
  // transação abaixo, porque I/O externo (Sheets API) não pode entrar numa
  // runTransaction, que o SDK pode reexecutar do zero em caso de conflito.
  let seed = null;
  const patSnapPrevio = await patRef.get();
  if (!patSnapPrevio.exists) {
    try {
      const sheetId = await getSheetId(db, uid);
      if (sheetId) {
        const sheets = new SheetsClient(sheetId);
        const [ir, corretora, dividas] = await Promise.all([
          sheets.getPatrimonio(), sheets.getInvestimentos(), sheets.getDividas(),
        ]);
        seed = { ir, corretora, dividas };
      }
    } catch (e) { console.warn('[aportePatrimonio] Fallback Sheets falhou:', e.message); }
  }

  // Um único aporte dividido em mais de uma classe dispara esta function em
  // paralelo, uma vez por classe (orcamento.html, Promise.allSettled) — sem
  // transação, cada chamada lia o doc, mexia só na própria classe e
  // regravava os arrays inteiros por cima, apagando a mudança da outra
  // chamada que tivesse terminado no meio (lost update). O snapshot do mês
  // em `historico` sofria o mesmo problema, ficando com um total menor que
  // o valor ao vivo (achado 28/07/2026, Flávia: aporte em mais de uma
  // classe deixou o gráfico de Evolução divergindo do card de Patrimônio
  // Líquido). runTransaction serializa as chamadas concorrentes — a que
  // perde a corrida reexecuta com o dado já atualizado pela outra.
  const { totalAtivos, totalDividas, ir: irFinal, corretora: corretoraFinal, mesKey } =
    await db.runTransaction(async (tx) => {
      const patSnap = await tx.get(patRef);
      const ir        = patSnap.exists ? (patSnap.data().ir        || []) : (seed?.ir        || []);
      const corretora = patSnap.exists ? (patSnap.data().corretora || []) : (seed?.corretora || []);
      const dividas   = patSnap.exists ? (patSnap.data().dividas   || []) : (seed?.dividas   || []);

      // Corretora tem prioridade — atualiza lá se a classe já existir
      const idxInv = corretora.findIndex(i => i.classe.toLowerCase() === classeLC);
      if (idxInv !== -1) {
        corretora[idxInv].valor += valor;
      } else {
        const idxPat = ir.findIndex(i => i.classe.toLowerCase() === classeLC);
        if (idxPat !== -1) ir[idxPat].valor += valor;
        else               ir.push({ classe, valor });
      }

      tx.set(patRef, {
        ir, corretora, dividas,
        atualizadoEm: admin.firestore.FieldValue.serverTimestamp(),
      });

      const consolidado = consolidarAtivos(ir, corretora);
      const totalAtivos  = consolidado.reduce((s, i) => s + i.valor, 0);
      const totalDividas = dividas.reduce((s, d) => s + d.saldo, 0);
      const mesKey = hoje().slice(0, 7);

      tx.update(db.collection('mentoradas').doc(uid), {
        pl: totalAtivos - totalDividas,
        dadosAtualizadoEm: admin.firestore.FieldValue.serverTimestamp(),
      });
      tx.set(db.collection('mentoradas').doc(uid).collection('historico').doc(mesKey), {
        data: mesKey, ativos: totalAtivos, dividas: totalDividas,
        pl: totalAtivos - totalDividas,
        atualizadoEm: admin.firestore.FieldValue.serverTimestamp(),
      }, { merge: true });

      return { totalAtivos, totalDividas, ir, corretora, mesKey };
    });

  // Backup Sheets (fire-and-forget) — usa o estado final pós-transação
  getSheetId(db, uid).then(sheetId => {
    if (!sheetId) return;
    const sheets = new SheetsClient(sheetId);
    return Promise.all([
      sheets.saveInvestimentos(corretoraFinal),
      sheets.savePatrimonio(irFinal),
      sheets.upsertHistorico(mesKey, totalAtivos, totalDividas),
    ]);
  }).catch(e => console.warn('[aportePatrimonio] Backup Sheets falhou:', e.message));

  return { ok: true };
});

// ─── VENDA DE BEM NÃO FINANCEIRO (patrimonio.html) ───────────────────────────

/**
 * Registra a venda de um bem não financeiro (imóvel, veículo, bem móvel) que
 * ainda não foi refletida na declaração de IR — o array `ir` só é reescrito
 * na reimportação anual. Sem essa função, lançar a venda como aporte comum
 * inflava o patrimônio: o dinheiro entrava do lado financeiro, mas o bem
 * continuava contando com o valor antigo do lado não financeiro até a
 * próxima importação de IR. Debita o valor declarado do bem e credita o
 * valor de venda na classe financeira de destino na mesma transação — a
 * diferença entre os dois valores é ganho ou perda de capital de verdade, e
 * deve mesmo aparecer no patrimônio líquido (achado 26/08/2026, Flávia).
 */
exports.venderBemPatrimonio = onCall({ secrets: SECRETS_SHEETS }, async (request) => {
  requireAuth(request);
  const { uid, classeBem, valorBaixa, classeDestino, valorVenda } = request.data;
  requireSelfOrAdmin(request, uid);
  await _bloqueiaRaioX(request, uid); // plano Raio-X: só Orçamento

  if (!classeBem || typeof valorBaixa !== 'number' || valorBaixa <= 0) {
    throw new HttpsError('invalid-argument', 'classeBem e valorBaixa (positivo) são obrigatórios.');
  }
  if (!classeDestino || typeof valorVenda !== 'number' || valorVenda <= 0) {
    throw new HttpsError('invalid-argument', 'classeDestino e valorVenda (positivo) são obrigatórios.');
  }

  const patRef = db.collection('mentoradas').doc(uid).collection('patrimonio').doc('dados');
  const classeBemLC     = classeBem.toLowerCase();
  const classeDestinoLC = classeDestino.toLowerCase();

  const { totalAtivos, totalDividas, ir: irFinal, corretora: corretoraFinal, mesKey } =
    await db.runTransaction(async (tx) => {
      const patSnap = await tx.get(patRef);
      if (!patSnap.exists) {
        throw new HttpsError('failed-precondition', 'Nenhum patrimônio importado ainda.');
      }
      const ir        = patSnap.data().ir        || [];
      const corretora = patSnap.data().corretora || [];
      const dividas   = patSnap.data().dividas   || [];

      // 1) Baixa do bem na declaração de IR — reduz ou remove a linha
      // (a mesma classe pode estar em mais de uma declaração de IR — baixa
      // linha a linha até cobrir o valor, achado 23/10/2026)
      if (!ir.some(i => i.classe.toLowerCase() === classeBemLC)) {
        throw new HttpsError('failed-precondition', `Bem "${classeBem}" não encontrado no patrimônio.`);
      }
      let restanteBaixa = valorBaixa;
      for (let k = 0; k < ir.length && restanteBaixa > 0.01; k++) {
        if (ir[k].classe.toLowerCase() !== classeBemLC) continue;
        const baixaAqui = Math.min(ir[k].valor, restanteBaixa);
        ir[k].valor -= baixaAqui;
        restanteBaixa -= baixaAqui;
      }
      for (let k = ir.length - 1; k >= 0; k--) {
        if (ir[k].classe.toLowerCase() === classeBemLC && ir[k].valor <= 0.01) ir.splice(k, 1);
      }

      // 2) Crédito do valor de venda — corretora tem prioridade, mesma regra do aportePatrimonio
      const idxInv = corretora.findIndex(i => i.classe.toLowerCase() === classeDestinoLC);
      if (idxInv !== -1) {
        corretora[idxInv].valor += valorVenda;
      } else {
        const idxPat = ir.findIndex(i => i.classe.toLowerCase() === classeDestinoLC);
        if (idxPat !== -1) ir[idxPat].valor += valorVenda;
        else               ir.push({ classe: classeDestino, valor: valorVenda });
      }

      tx.set(patRef, {
        ir, corretora, dividas,
        atualizadoEm: admin.firestore.FieldValue.serverTimestamp(),
      });

      const consolidado  = consolidarAtivos(ir, corretora);
      const totalAtivos  = consolidado.reduce((s, i) => s + i.valor, 0);
      const totalDividas = dividas.reduce((s, d) => s + d.saldo, 0);
      const mesKey = hoje().slice(0, 7);

      tx.update(db.collection('mentoradas').doc(uid), {
        pl: totalAtivos - totalDividas,
        dadosAtualizadoEm: admin.firestore.FieldValue.serverTimestamp(),
      });
      tx.set(db.collection('mentoradas').doc(uid).collection('historico').doc(mesKey), {
        data: mesKey, ativos: totalAtivos, dividas: totalDividas,
        pl: totalAtivos - totalDividas,
        atualizadoEm: admin.firestore.FieldValue.serverTimestamp(),
      }, { merge: true });

      return { totalAtivos, totalDividas, ir, corretora, mesKey };
    });

  // Backup Sheets (fire-and-forget)
  getSheetId(db, uid).then(sheetId => {
    if (!sheetId) return;
    const sheets = new SheetsClient(sheetId);
    return Promise.all([
      sheets.saveInvestimentos(corretoraFinal),
      sheets.savePatrimonio(irFinal),
      sheets.upsertHistorico(mesKey, totalAtivos, totalDividas),
    ]);
  }).catch(e => console.warn('[venderBemPatrimonio] Backup Sheets falhou:', e.message));

  return { ok: true };
});

// ─── HISTÓRICO DE PL ─────────────────────────────────────────────────────────

exports.getHistoricoPatrimonio = onCall({ secrets: SECRETS_SHEETS }, async (request) => {
  const auth = requireAuth(request);
  const { uid } = request.data;
  requireSelfOrAdmin(request, uid);
  await _bloqueiaRaioX(request, uid); // plano Raio-X: só Orçamento

  // ── Firestore first ───────────────────────────────────────────────────────
  const snap = await db.collection('mentoradas').doc(uid)
    .collection('historico').orderBy('data', 'asc').limit(12).get();
  if (!snap.empty) {
    return snap.docs.map(d => ({ data: d.id, ...d.data() }));
  }

  // ── Fallback Sheets + auto-migra ──────────────────────────────────────────
  const sheetId = await getSheetId(db, uid);
  if (!sheetId) return [];
  const historico = await new SheetsClient(sheetId).getHistorico();
  // Persiste no Firestore
  const batch = db.batch();
  historico.forEach(h => {
    if (!h.data) return;
    const ref = db.collection('mentoradas').doc(uid).collection('historico').doc(h.data);
    batch.set(ref, { ...h, atualizadoEm: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
  });
  batch.commit().catch(e => console.warn('[getHistorico] Falha ao migrar:', e.message));
  return historico;
});

/**
 * Grava (ou atualiza) o snapshot mensal de ativos/dívidas/PL.
 * Chamado pelo frontend após qualquer alteração de patrimônio.
 * Espera: { uid, ativos: number, dividas: number }
 */
exports.upsertHistoricoPatrimonio = onCall({ secrets: SECRETS_SHEETS }, async (request) => {
  const auth = requireAuth(request);
  const { uid, ativos, dividas } = request.data;
  requireSelfOrAdmin(request, uid);
  await _bloqueiaRaioX(request, uid); // plano Raio-X: só Orçamento

  const mesKey = hoje().slice(0, 7);
  const pl = (ativos ?? 0) - (dividas ?? 0);

  // Firestore primary
  await db.collection('mentoradas').doc(uid).collection('historico').doc(mesKey).set({
    data: mesKey, ativos: ativos ?? 0, dividas: dividas ?? 0, pl,
    atualizadoEm: admin.firestore.FieldValue.serverTimestamp(),
  }, { merge: true });

  // Backup Sheets (fire-and-forget)
  getSheetId(db, uid).then(sheetId => {
    if (!sheetId) return;
    return new SheetsClient(sheetId).upsertHistorico(mesKey, ativos ?? 0, dividas ?? 0);
  }).catch(e => console.warn('[upsertHistorico] Backup Sheets:', e.message));

  return { ok: true };
});

/**
 * Corrige manualmente o snapshot histórico de um mês específico (admin only).
 * Uso pontual: quando o auto-snapshot gravou um valor incorreto (ex: contaminado
 * por edição feita antes do fim do mês) e precisa ser reconciliado à mão.
 * Espera: { uid, mesKey (YYYY-MM), ativos, dividas }
 */
exports.corrigirHistoricoMes = onCall(async (request) => {
  requireAdmin(request);
  const { uid, mesKey, ativos, dividas } = request.data;

  if (!uid || typeof uid !== 'string') throw new HttpsError('invalid-argument', 'uid é obrigatório.');
  if (!mesKey || !/^\d{4}-\d{2}$/.test(mesKey)) throw new HttpsError('invalid-argument', 'mesKey deve estar no formato YYYY-MM.');
  if (typeof ativos !== 'number' || typeof dividas !== 'number') throw new HttpsError('invalid-argument', 'ativos e dividas devem ser números.');

  const pl = ativos - dividas;
  await db.collection('mentoradas').doc(uid).collection('historico').doc(mesKey).set({
    data: mesKey, ativos, dividas, pl,
    atualizadoEm: admin.firestore.FieldValue.serverTimestamp(),
  });

  return { ok: true, pl };
});

/**
 * Snapshot mensal automático do patrimônio de todas as mentoradas ativas —
 * roda nos dias 1 e 28 (início e fim do mês). Complementa os snapshots feitos
 * ao importar CSV, garantindo um ponto de referência no gráfico de evolução
 * mesmo em meses sem nenhuma importação/edição.
 */
async function snapshotMensalPatrimonioTodasAtivas() {
  const mesKey = hoje().slice(0, 7);
  const mentoradas = await getAtivas();
  for (const m of mentoradas) {
    try {
      const docSnap = await db.collection('mentoradas').doc(m.id).collection('patrimonio').doc('dados').get();
      if (!docSnap.exists) continue;
      const { ir = [], corretora = [], dividas = [] } = docSnap.data();
      const totalAtivos  = consolidarAtivos(ir, corretora).reduce((s, a) => s + a.valor, 0);
      const totalDividas = dividas.reduce((s, d) => s + d.saldo, 0);
      if (!totalAtivos && !totalDividas) continue;
      await db.collection('mentoradas').doc(m.id).collection('historico').doc(mesKey).set({
        data: mesKey, ativos: totalAtivos, dividas: totalDividas, pl: totalAtivos - totalDividas,
        atualizadoEm: admin.firestore.FieldValue.serverTimestamp(),
      }, { merge: true });
    } catch (e) {
      console.warn(`[snapshotMensalPatrimonio] Falha para ${m.id}:`, e.message);
    }
  }
}

exports.snapshotMensalPatrimonioDia1 = onSchedule(
  { schedule: '0 8 1 * *', timeZone: 'America/Sao_Paulo', secrets: [sGmail] }, // sGmail: alertarErro precisa (auditoria 01/10/2026)
  comMonitoramento('snapshotMensalPatrimonioDia1', async () => {
    if (await jaExecutouHoje('snapshotMensalPatrimonioDia1')) return;
    await snapshotMensalPatrimonioTodasAtivas();
  })
);

exports.snapshotMensalPatrimonioDia28 = onSchedule(
  { schedule: '0 8 28 * *', timeZone: 'America/Sao_Paulo', secrets: [sGmail] }, // sGmail: alertarErro precisa (auditoria 01/10/2026)
  comMonitoramento('snapshotMensalPatrimonioDia28', async () => {
    if (await jaExecutouHoje('snapshotMensalPatrimonioDia28')) return;
    await snapshotMensalPatrimonioTodasAtivas();
  })
);

// ─── DÍVIDAS ──────────────────────────────────────────────────────────────────

exports.saveDivida = onCall({ secrets: SECRETS_SHEETS }, async (request) => {
  _limparCamposTexto(request.data?.divida, ['nome']); // XSS, auditoria 01/10/2026
  const auth = requireAuth(request);
  const { uid, divida } = request.data;
  requireSelfOrAdmin(request, uid);
  await _bloqueiaRaioX(request, uid); // plano Raio-X: só Orçamento

  if (!divida?.id || !divida?.nome)
    throw new HttpsError('invalid-argument', 'id e nome são obrigatórios.');

  await checkRateLimit(uid, 'saveDivida', 10, 60_000);

  // Lê estado atual do Firestore
  const patRef  = db.collection('mentoradas').doc(uid).collection('patrimonio').doc('dados');
  const patSnap = await patRef.get();
  let ir        = patSnap.exists ? (patSnap.data().ir        || []) : [];
  let corretora = patSnap.exists ? (patSnap.data().corretora || []) : [];
  let dividas   = patSnap.exists ? (patSnap.data().dividas   || []) : [];

  // Fallback Sheets: garante que ir/corretora não ficam vazios se ainda não migrou
  if (!patSnap.exists) {
    try {
      const sheetId = await getSheetId(db, uid);
      if (sheetId) {
        const sheets = new SheetsClient(sheetId);
        [ir, corretora, dividas] = await Promise.all([
          sheets.getPatrimonio(), sheets.getInvestimentos(), sheets.getDividas(),
        ]);
      }
    } catch (e) { console.warn('[saveDivida] Fallback Sheets falhou:', e.message); }
  }

  // Upsert da dívida
  const idx = dividas.findIndex(d => d.id === divida.id);
  if (idx !== -1) dividas[idx] = divida;
  else            dividas.push(divida);

  await patRef.set({ ir, corretora, dividas, atualizadoEm: admin.firestore.FieldValue.serverTimestamp() });

  // Atualiza cache PL
  const totalAtivos  = consolidarAtivos(ir, corretora).reduce((s, a) => s + a.valor, 0);
  const totalDividas = dividas.reduce((s, d) => s + d.saldo, 0);
  db.collection('mentoradas').doc(uid).update({
    pl: totalAtivos - totalDividas,
    dadosAtualizadoEm: admin.firestore.FieldValue.serverTimestamp(),
  }).catch(e => console.warn('[saveDivida] Cache PL:', e.message));

  // Backup Sheets
  getSheetId(db, uid).then(sheetId => {
    if (!sheetId) return;
    return new SheetsClient(sheetId).saveDivida(divida);
  }).catch(e => console.warn('[saveDivida] Backup Sheets:', e.message));

  return { ok: true };
});

exports.deleteDivida = onCall({ secrets: SECRETS_SHEETS }, async (request) => {
  const auth = requireAuth(request);
  const { uid, dividaId } = request.data;
  requireSelfOrAdmin(request, uid);
  await _bloqueiaRaioX(request, uid); // plano Raio-X: só Orçamento

  const patRef  = db.collection('mentoradas').doc(uid).collection('patrimonio').doc('dados');
  const patSnap = await patRef.get();
  if (patSnap.exists) {
    const data = patSnap.data();
    const dividas = (data.dividas || []).filter(d => d.id !== dividaId);
    await patRef.update({ dividas, atualizadoEm: admin.firestore.FieldValue.serverTimestamp() });
  }

  // Backup Sheets
  getSheetId(db, uid).then(sheetId => {
    if (!sheetId) return;
    return new SheetsClient(sheetId).deleteDivida(dividaId);
  }).catch(e => console.warn('[deleteDivida] Backup Sheets:', e.message));

  return { ok: true };
});

// ─── RESERVAS (reservas.html) ─────────────────────────────────────────────────

async function _buscarReservasInterno(uid) {
  // ── Firestore first ───────────────────────────────────────────────────────
  const snap = await db.collection('mentoradas').doc(uid)
    .collection('reservas').orderBy('criadoEm', 'asc').get();
  if (!snap.empty) {
    return snap.docs.map(d => ({ ...d.data(), id: d.id }));
  }

  // ── Fallback Sheets + auto-migra ──────────────────────────────────────────
  const sheetId = await getSheetId(db, uid);
  if (!sheetId) return [];
  const reservas = await new SheetsClient(sheetId).getReservas();
  // Persiste no Firestore
  const batch = db.batch();
  reservas.forEach(r => {
    if (!r.id) return;
    const ref = db.collection('mentoradas').doc(uid).collection('reservas').doc(String(r.id));
    batch.set(ref, { ...r, criadoEm: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
  });
  batch.commit().catch(e => console.warn('[getReservas] Falha ao migrar:', e.message));
  return reservas;
}

exports.getReservas = onCall({ secrets: SECRETS_SHEETS }, async (request) => {
  const auth = requireAuth(request);
  const { uid } = request.data;
  requireSelfOrAdmin(request, uid);
  await _bloqueiaRaioX(request, uid); // plano Raio-X: só Orçamento
  return _buscarReservasInterno(uid);
});

exports.saveReserva = onCall({ secrets: SECRETS_SHEETS }, async (request) => {
  _limparCamposTexto(request.data?.reserva, ['nome']); // XSS, auditoria 01/10/2026
  const auth = requireAuth(request);
  const { uid, reserva } = request.data;
  requireSelfOrAdmin(request, uid);
  await _bloqueiaRaioX(request, uid); // plano Raio-X: só Orçamento

  if (!reserva?.id || !reserva?.nome)
    throw new HttpsError('invalid-argument', 'id e nome são obrigatórios.');

  await checkRateLimit(uid, 'saveReserva', 10, 60_000);

  // Firestore primary — criadoEm só é definido na criação (não sobrescreve em updates)
  const reservaRef = db.collection('mentoradas').doc(uid).collection('reservas').doc(String(reserva.id));
  const reservaSnap = await reservaRef.get();
  await reservaRef.set({
    ...reserva,
    atualizadoEm: admin.firestore.FieldValue.serverTimestamp(),
    ...(reservaSnap.exists ? {} : { criadoEm: admin.firestore.FieldValue.serverTimestamp() }),
  }, { merge: true });

  // Atualiza cache totalReservas
  const snap = await db.collection('mentoradas').doc(uid).collection('reservas').get();
  const totalReservas = snap.docs.reduce((s, d) => s + (d.data().acumulado || 0), 0);
  db.collection('mentoradas').doc(uid).update({
    totalReservas, dadosAtualizadoEm: admin.firestore.FieldValue.serverTimestamp(),
  }).catch(() => {});

  // Backup Sheets
  getSheetId(db, uid).then(sheetId => {
    if (!sheetId) return;
    return new SheetsClient(sheetId).saveReserva(reserva);
  }).catch(e => console.warn('[saveReserva] Backup Sheets:', e.message));

  return { ok: true };
});

exports.deleteReserva = onCall({ secrets: SECRETS_SHEETS }, async (request) => {
  const auth = requireAuth(request);
  const { uid, reservaId } = request.data;
  requireSelfOrAdmin(request, uid);
  await _bloqueiaRaioX(request, uid); // plano Raio-X: só Orçamento

  // Firestore primary
  await db.collection('mentoradas').doc(uid).collection('reservas').doc(String(reservaId)).delete();

  // Atualiza cache totalReservas
  const snap = await db.collection('mentoradas').doc(uid).collection('reservas').get();
  const totalReservas = snap.docs.reduce((s, d) => s + (d.data().acumulado || 0), 0);
  db.collection('mentoradas').doc(uid).update({
    totalReservas, dadosAtualizadoEm: admin.firestore.FieldValue.serverTimestamp(),
  }).catch(() => {});

  // Backup Sheets
  getSheetId(db, uid).then(sheetId => {
    if (!sheetId) return;
    return new SheetsClient(sheetId).deleteReserva(reservaId);
  }).catch(e => console.warn('[deleteReserva] Backup Sheets:', e.message));

  return { ok: true };
});

// ─── PERFIL DE INVESTIDOR (perfil.html) ───────────────────────────────────────

exports.getPerfil = onCall({ secrets: SECRETS_SHEETS }, async (request) => {
  const auth = requireAuth(request);
  const { uid } = request.data;
  requireSelfOrAdmin(request, uid);
  await _bloqueiaRaioX(request, uid); // plano Raio-X: só Orçamento

  // ── Firestore first ───────────────────────────────────────────────────────
  const snap = await db.collection('mentoradas').doc(uid)
    .collection('perfil').doc('dados').get();
  if (snap.exists) return snap.data();

  // ── Fallback Sheets + auto-migra ──────────────────────────────────────────
  const sheetId = await getSheetId(db, uid);
  if (!sheetId) return null;
  const perfilData = await new SheetsClient(sheetId).getPerfil();
  if (perfilData?.perfil) {
    db.collection('mentoradas').doc(uid).collection('perfil').doc('dados')
      .set({ ...perfilData, atualizadoEm: admin.firestore.FieldValue.serverTimestamp() }, { merge: true })
      .catch(() => {});
  }
  return perfilData;
});

exports.savePerfil = onCall({ secrets: SECRETS_SHEETS }, async (request) => {
  const auth = requireAuth(request);
  const { uid, perfil } = request.data;
  requireSelfOrAdmin(request, uid);
  await _bloqueiaRaioX(request, uid); // plano Raio-X: só Orçamento

  if (!perfil) throw new HttpsError('invalid-argument', 'perfil é obrigatório.');

  const dataAtualizacao = hoje();

  // Firestore primary
  await db.collection('mentoradas').doc(uid).collection('perfil').doc('dados').set({
    perfil, dataAtualizacao,
    atualizadoEm: admin.firestore.FieldValue.serverTimestamp(),
  });

  // Espelha no doc principal (para getDashboard e alertas de renovação)
  await db.collection('mentoradas').doc(uid).update({
    perfil,
    perfilData: dataAtualizacao,
  });

  // Backup Sheets
  getSheetId(db, uid).then(sheetId => {
    if (!sheetId) return;
    return new SheetsClient(sheetId).savePerfil(perfil, dataAtualizacao);
  }).catch(e => console.warn('[savePerfil] Backup Sheets:', e.message));

  return { ok: true };
});

// ─── ADMIN — Mentoradas (admin.html) ──────────────────────────────────────────

/**
 * Retorna a lista de todas as mentoradas com dados resumidos.
 * Exclusivo para admin.
 */
exports.getMentoradas = onCall({}, async (request) => {
  requireAdmin(request);

  const snap = await db.collection('mentoradas').orderBy('nome').get();
  const agora = new Date();
  const mesAtualKey = `${agora.getFullYear()}-${String(agora.getMonth() + 1).padStart(2, '0')}`;

  // setupPassosFeitos (0-4): mesma checagem do onboarding que a mentorada vê
  // em index.html (perfil, patrimônio, reservas, orçamento do mês) — usado
  // pro alerta "Onboarding incompleto" no admin, pra sinalizar quem começou
  // fora de ordem e pode travar numa ação sem saber o motivo (achado no
  // feedback da Juliana Valerio, 07/07/2026). Calculado ao vivo aqui, não
  // cacheado no doc, pra não repetir o bug de divergência do scoreMes.
  return Promise.all(snap.docs.map(async (doc) => {
    const m = { uid: doc.id, ...doc.data() };
    if (m.status === 'inativa') return m;

    const [resSnap, orcSnap, patSnap] = await Promise.all([
      doc.ref.collection('reservas').limit(1).get().catch(() => null),
      doc.ref.collection('orcamento').doc(mesAtualKey).get().catch(() => null),
      doc.ref.collection('patrimonio').doc('dados').get().catch(() => null),
    ]);

    const temPerfil     = !!m.perfil;
    // Dívida cadastrada também conta (mesma regra da home, 10/11/2026).
    const temPatrimonio = !!(patSnap?.exists && ((patSnap.data().ir || []).length > 0 || (patSnap.data().corretora || []).length > 0
      || (patSnap.data().dividas || []).length > 0));
    const temReservas   = !!(resSnap && !resSnap.empty);
    const temOrcamento  = (orcSnap?.exists ? (orcSnap.data().itens || []) : []).some(i => i.tipo === 'receita' && i.valor > 0);

    const setupPassosFeitos = [temPerfil, temPatrimonio, temReservas, temOrcamento].filter(Boolean).length;
    return { ...m, setupPassosFeitos };
  }));
});

/**
 * Cria conta Firebase Auth + documento Firestore + planilha Sheets para nova mentorada.
 * Exclusivo para admin.
 */
exports.createMentorada = onCall({ secrets: SECRETS_ALL }, async (request) => {
  requireAdmin(request);

  const { nome, email, inicio, perfil, produto, valorMensal, formaPagamento, dataExpiracao } = request.data;
  if (!nome || !email) throw new HttpsError('invalid-argument', 'nome e email são obrigatórios.');

  // 1. Criar usuária no Firebase Auth
  let userRecord;
  try {
    userRecord = await admin.auth().createUser({
      email,
      displayName: nome,
      password: gerarSenhaTemporaria(),
      emailVerified: false,
    });
  } catch (err) {
    if (err.code === 'auth/email-already-exists') {
      throw new HttpsError('already-exists', 'Já existe uma conta com esse e-mail.');
    }
    throw new HttpsError('internal', `Erro ao criar usuária: ${err.message}`);
  }

  // 2. Criar planilha no Google Sheets (falha não bloqueia criação da conta)
  let sheetId = null;
  try {
    sheetId = await provisionar(nome, DRIVE_FOLDER_ID);
  } catch (err) {
    console.error(`[createMentorada] Falha ao criar planilha para ${email}:`, err.message);
    // Alerta imediato — provável expiração do token OAuth2 do Drive
    alertarErro('createMentorada (Drive OAuth2)', new Error(
      `Falha ao criar planilha para ${email}: ${err.message}\n\n` +
      `Se o erro for "invalid_grant" ou "Token has been expired", o token OAuth2 expirou.\n` +
      `Acesse o Firebase Console → Functions → Secrets e regenere GOOGLE_REFRESH_TOKEN.`
    )).catch(() => {});
    // Continua — planilha pode ser criada/vinculada manualmente depois
  }

  // 3. Salvar no Firestore
  // Flags de assinatura derivadas do produto selecionado:
  // dashboard → assinaturaDashboard: true
  // clube     → assinaturaClube: true
  // combo     → ambos true
  const produtoNorm = (produto || '').toLowerCase();
  const flagsAssinatura = {};
  if (produtoNorm === 'dashboard' || produtoNorm === 'combo') flagsAssinatura.assinaturaDashboard = true;
  if (produtoNorm === 'clube'     || produtoNorm === 'combo') flagsAssinatura.assinaturaClube     = true;

  await db.collection('mentoradas').doc(userRecord.uid).set({
    nome,
    email,
    inicio:          inicio          || hoje().slice(0, 7),
    perfil:          perfil          || null,
    produto:         produto         || null,
    valorMensal:     valorMensal     || null,
    formaPagamento:  formaPagamento  || null,
    dataExpiracao:   dataExpiracao   || null,
    status:          'ativa',
    sheetId:         sheetId || null,
    nota:            '',
    ultimoAcesso:    null,
    totalAcessos:    0,
    lgpdAceite:      false,
    lgpdAceiteData:  null,
    criadoEm:        admin.firestore.FieldValue.serverTimestamp(),
    ...flagsAssinatura,
  });

  // 4. Enviar e-mail de boas-vindas SEM link de acesso.
  //    O link é gerado separadamente via "Reenviar acesso" no painel admin,
  //    garantindo que nunca chegue expirado à mentorada.
  let emailEnviado = false;
  let emailErro    = null;
  try {
    await sendEmail({
      to:      email,
      subject: 'Bem-vinda ao Dashboard Trilogia',
      html:    emailBoasVindas(_primeiroNome(nome)),
    });
    emailEnviado = true;
  } catch (err) {
    emailErro = err.message;
    console.error(`[createMentorada] Falha ao enviar e-mail de boas-vindas para ${email}:`, err.message);
  }

  return { uid: userRecord.uid, sheetId, emailEnviado, emailErro };
});

/**
 * Provisiona planilha para mentorada que ainda não tem sheetId.
 * Exclusivo para admin.
 */
exports.criarPlanilha = onCall({ secrets: SECRETS_ALL }, async (request) => {
  requireAdmin(request);
  const { uid } = request.data;
  if (!uid) throw new HttpsError('invalid-argument', 'uid é obrigatório.');

  const docRef  = db.collection('mentoradas').doc(uid);
  const docSnap = await docRef.get();
  if (!docSnap.exists) throw new HttpsError('not-found', 'Mentorada não encontrada.');

  const { sheetId: existente, nome } = docSnap.data();
  if (existente) throw new HttpsError('already-exists', 'Esta mentorada já tem planilha vinculada.');

  let sheetId;
  try {
    sheetId = await provisionar(nome, DRIVE_FOLDER_ID);
  } catch (err) {
    console.error('[criarPlanilha] Erro no provisionar:', err.message, err.stack);
    throw new HttpsError('internal', `Falha ao criar planilha: ${err.message}`);
  }
  await docRef.update({ sheetId });
  return { sheetId };
});

/**
 * Atualiza campos editáveis de uma mentorada (status, nota, perfil).
 * Exclusivo para admin.
 */
exports.updateMentorada = onCall({ secrets: [sGmail] }, async (request) => {
  requireAdmin(request);

  const { uid, campos } = request.data;
  if (!uid) throw new HttpsError('invalid-argument', 'uid é obrigatório.');

  const permitidos = [
    'status', 'nota', 'perfil', 'inicio',
    'produto', 'valorMensal', 'formaPagamento', 'dataExpiracao',
    'mentoriaEncerrada', 'assinaturaDashboard', 'assinaturaClube',
    'notionLicoesPendentes', 'nome', 'email',
    'telefone', 'dataNascimento',
  ];
  const atualizacao = {};
  for (const [k, v] of Object.entries(campos || {})) {
    // Ignora undefined e null — Firebase pode descartar nulos na serialização callable
    if (permitidos.includes(k) && v !== undefined && v !== null) atualizacao[k] = v;
  }

  if (Object.keys(atualizacao).length === 0) {
    throw new HttpsError('invalid-argument', 'Nenhum campo válido para atualizar.');
  }

  // Se produto foi alterado, sincroniza flags de assinatura automaticamente
  // para evitar estado inconsistente (ex: assinaturaClube: true sem assinaturaDashboard)
  if (atualizacao.produto) {
    const p = atualizacao.produto.toLowerCase();
    if (p === 'dashboard' || p === 'combo') atualizacao.assinaturaDashboard = true;
    if (p === 'clube'     || p === 'combo') atualizacao.assinaturaClube     = true;
  }

  await db.collection('mentoradas').doc(uid).update(atualizacao);

  // Espelha nome e e-mail no Firebase Auth
  const authUpdate = {};
  if (atualizacao.nome)  authUpdate.displayName = atualizacao.nome;
  if (atualizacao.email) authUpdate.email        = atualizacao.email;
  if (Object.keys(authUpdate).length > 0) {
    await admin.auth().updateUser(uid, authUpdate);
  }

  // Upgrade self-service: envia e-mail quando mentoria é encerrada
  if (atualizacao.mentoriaEncerrada === true) {
    const snap = await db.collection('mentoradas').doc(uid).get();
    const { nome, email } = snap.data() || {};
    if (email) {
      sendEmail({
        to:      email,
        subject: 'Sua mentoria chegou ao fim — e sua jornada continua',
        html:    emailUpgradeDashboard(_nomeTratamento(snap.data() || {})),
      }).catch(e => console.warn('[updateMentorada] Falha ao enviar e-mail de upgrade:', e.message));
    }
  }

  return { ok: true };
});

/**
 * Bloqueia o acesso de uma mentorada (desabilita no Firebase Auth).
 * Exclusivo para admin.
 */
exports.bloquearMentorada = onCall({}, async (request) => {
  requireAdmin(request);

  const { uid } = request.data;
  if (!uid) throw new HttpsError('invalid-argument', 'uid é obrigatório.');

  // Desabilita a conta E revoga todos os refresh tokens ativos
  // (elimina sessões abertas imediatamente, sem esperar o JWT de 1h expirar)
  await Promise.all([
    admin.auth().updateUser(uid, { disabled: true }),
    admin.auth().revokeRefreshTokens(uid),
  ]);
  await db.collection('mentoradas').doc(uid).update({ status: 'inativa' });
  return { ok: true };
});

/**
 * Reativa o acesso de uma mentorada.
 * Exclusivo para admin.
 */
exports.reativarMentorada = onCall({}, async (request) => {
  requireAdmin(request);

  const { uid } = request.data;
  if (!uid) throw new HttpsError('invalid-argument', 'uid é obrigatório.');

  await admin.auth().updateUser(uid, { disabled: false });
  await db.collection('mentoradas').doc(uid).update({ status: 'ativa' });
  return { ok: true };
});

/**
 * Remove permanentemente a mentorada: conta do Firebase Auth, documento
 * Firestore com todas as subcoleções, cobranças, dados de Dashboard PJ do
 * mesmo uid, WhatsApp agendado, planilha no Drive e página no Notion
 * (arquivada). Desfaz vínculo de casal sem apagar a conta do parceiro.
 * Exclusivo para admin.
 */
/**
 * Exclusão completa de uma mentorada (LGPD, direito de apagamento): conta
 * Auth, documento Firestore com todas as subcoleções, cobranças, dados de
 * Dashboard PJ do mesmo uid, WhatsApp agendado, planilha do Drive, página
 * do Notion (arquivada) e vínculo de casal (desfeito, sem apagar a conta
 * do parceiro). Grava/atualiza audit log com TTL de 5 anos em
 * mentoradas_deletadas (merge: true, pra não perder campos de um stub já
 * existente — ver limparDadosExpirados).
 *
 * Usada tanto pelo botão manual (deletarMentorada, admin) quanto pela
 * retenção automática (limparDadosExpirados) — extraída em 01/10/2026
 * pra a rotina automática deixar de só marcar "deletado" sem apagar nada
 * de verdade (achado Flávia: mentorada com `deletadoPor: auto-lgpd-retencao`
 * registrado desde junho/2026, conta inteira ainda viva no Firestore).
 */
async function _executarExclusaoCompleta(uid, { deletadoPor, extraLog = {} } = {}) {
  // Lê dados antes de apagar (audit log LGPD + preservar sheetId)
  const docSnap = await db.collection('mentoradas').doc(uid).get();
  const docData = docSnap.exists ? docSnap.data() : {};

  // Apaga conta Auth (ignora se já não existir)
  try {
    await admin.auth().deleteUser(uid);
  } catch (err) {
    if (err.code !== 'auth/user-not-found') {
      throw new HttpsError('internal', `Erro ao remover conta: ${err.message}`);
    }
  }

  // Apaga cobranças (coleção raiz)
  try {
    const cobsSnap = await db.collection('cobrancas').where('uidMentorada', '==', uid).get();
    if (!cobsSnap.empty) {
      const batch = db.batch();
      cobsSnap.docs.forEach(d => batch.delete(d.ref));
      await batch.commit();
    }
  } catch (err) {
    console.warn(`[deletarMentorada] Falha ao remover cobranças de ${uid}:`, err.message);
  }

  // Subcoleções (contratos, orcamento, patrimonio, cartoes, contas, etc.) são
  // apagadas no fim, junto com o doc principal, via recursiveDelete. Antes
  // havia uma lista fixa de 6 subcoleções e as criadas depois (patrimonio,
  // cartoes, contas, saldosConta, recorrentes, faturaEstados, analytics...)
  // ficavam órfãs (auditoria de segurança 01/10/2026, achado Alto LGPD).

  // Modo Casal: desfaz o vínculo. A conta do parceiro é de outra titular
  // (com aceite LGPD próprio) e não é apagada aqui; o uid dela vai no audit
  // log para decisão manual.
  let parceiroUid = null;
  if (docData.casalId) {
    try {
      const casalRef = db.collection('casais').doc(docData.casalId);
      const casalSnap = await casalRef.get();
      if (casalSnap.exists) {
        parceiroUid = casalSnap.data().uidB || null;
        await casalRef.update({ status: 'desvinculado', desvinculadoPorExclusao: true });
        if (parceiroUid) {
          await db.collection('contasParceiro').doc(parceiroUid)
            .update({ casalId: admin.firestore.FieldValue.delete() }).catch(() => {});
        }
      }
    } catch (err) {
      console.warn(`[deletarMentorada] Falha ao desfazer vínculo de casal de ${uid}:`, err.message);
    }
  }

  // Dashboard PJ do mesmo uid: a conta Auth já foi apagada acima, então a
  // conta PJ ficaria inacessível com o dado guardado.
  let contaPJApagada = false;
  try {
    const contaPJRef = db.collection('contasPJ').doc(uid);
    const contaPJSnap = await contaPJRef.get();
    await _apagarDadosPJ(uid);
    if (contaPJSnap.exists) {
      await db.recursiveDelete(contaPJRef);
      contaPJApagada = true;
    }
  } catch (err) {
    console.warn(`[deletarMentorada] Falha ao apagar dados PJ de ${uid}:`, err.message);
  }

  // WhatsApp pós-venda ainda não enviado (guarda nome, e-mail e telefone).
  if (docData.email) {
    try {
      const waSnap = await db.collection('whatsapp_agendado')
        .where('email', '==', String(docData.email).toLowerCase()).get();
      await _deleteDocsBatched(waSnap.docs.map(d => d.ref));
    } catch (err) {
      console.warn(`[deletarMentorada] Falha ao limpar whatsapp_agendado de ${uid}:`, err.message);
    }
  }

  // Apaga planilha do Google Drive (LGPD — direito de apagamento)
  let planilhaApagada = false;
  if (docData.sheetId) {
    try {
      await deletePlanilha(docData.sheetId);
      planilhaApagada = true;
    } catch (err) {
      console.warn(`[deletarMentorada] Falha ao apagar planilha ${docData.sheetId}:`, err.message);
    }
  }

  // Arquiva página no Notion (LGPD — dados de mentoria: temas, lições, notas comportamentais)
  if (docData.notionPageId) {
    try {
      const notionToken = process.env.NOTION_TOKEN;
      if (notionToken) {
        const resp = await fetch(`https://api.notion.com/v1/pages/${docData.notionPageId}`, {
          method: 'PATCH',
          headers: {
            'Authorization': `Bearer ${notionToken}`,
            'Content-Type': 'application/json',
            'Notion-Version': '2022-06-28',
          },
          body: JSON.stringify({ archived: true }),
        });
        if (!resp.ok) console.warn(`[deletarMentorada] Falha ao arquivar Notion ${docData.notionPageId}:`, resp.status);
      }
    } catch (err) {
      console.warn(`[deletarMentorada] Erro ao arquivar Notion:`, err.message);
    }
  }

  // Audit log LGPD — mesmo TTL de 5 anos usado em _lgpd_log (achado na
  // auditoria de segurança de 06/07/2026: esse log guardava nome/e-mail de
  // quem pediu exclusão sem nenhum prazo de retenção definido).
  const expireAtDeletada = new Date();
  expireAtDeletada.setFullYear(expireAtDeletada.getFullYear() + 5);
  try {
    await db.collection('mentoradas_deletadas').doc(uid).set({
      nome:            docData.nome            || null,
      email:           docData.email           || null,
      produto:         docData.produto         || null,
      inicio:          docData.inicio          || null,
      sheetId:         docData.sheetId         || null,
      notionPageId:    docData.notionPageId    || null,
      planilhaApagada,
      contaPJApagada,
      parceiroUid,
      contaApagada:    true,
      deletadoEm:      admin.firestore.FieldValue.serverTimestamp(),
      deletadoPor:     deletadoPor             || 'admin',
      expireAt:        expireAtDeletada,
      ...extraLog,
    }, { merge: true });
  } catch (err) {
    // Não bloqueia a deleção — apenas registra o problema
    console.warn(`[deletarMentorada] Falha ao criar audit log para ${uid}:`, err.message);
  }

  // Apaga documento principal + todas as subcoleções
  try {
    await db.recursiveDelete(db.collection('mentoradas').doc(uid));
  } catch (err) {
    throw new HttpsError('internal', `Erro ao remover dados: ${err.message}`);
  }

  return { ok: true };
}

exports.deletarMentorada = onCall({ secrets: [sClientId, sClientSec, sRefresh, sNotion] }, async (request) => {
  requireAdmin(request);
  const { uid } = request.data;
  if (!uid) throw new HttpsError('invalid-argument', 'uid é obrigatório.');
  return _executarExclusaoCompleta(uid, { deletadoPor: request.auth?.uid || 'admin' });
});

/**
 * Reenvía o link de acesso (definição de senha) para a mentorada.
 * Útil quando o e-mail inicial caiu no spam ou o link expirou.
 * Exclusivo para admin.
 */
exports.reenviarAcesso = onCall({ secrets: ['GMAIL_APP_PASSWORD'] }, async (request) => {
  requireAdmin(request);

  const { uid } = request.data;
  if (!uid) throw new HttpsError('invalid-argument', 'uid é obrigatório.');

  const userRecord = await admin.auth().getUser(uid);
  if (!userRecord.email) throw new HttpsError('failed-precondition', 'Mentorada sem e-mail cadastrado.');

  // Gera link de redefinição de senha
  let link;
  try {
    link = await admin.auth().generatePasswordResetLink(userRecord.email, {
      url: 'https://dashboard.flaviaschusciman.com/login.html',
    });
  } catch (err) {
    throw new HttpsError('failed-precondition', `Erro ao gerar link: ${err.message}`);
  }

  // Tenta enviar e-mail; se falhar, retorna o link para envio manual
  try {
    const snap = await db.collection('mentoradas').doc(uid).get();
    const nome = snap.exists ? (snap.data().nome || userRecord.displayName || 'Mentorada') : (userRecord.displayName || 'Mentorada');
    await sendEmail({
      to: userRecord.email,
      subject: 'Seu link de acesso — Dashboard Trilogia',
      html: emailReenvioAcesso(_primeiroNome(nome), link),
    });
    return { ok: true, emailEnviado: true };
  } catch (err) {
    // E-mail falhou mas link foi gerado — retorna link para o admin enviar manualmente
    console.error('[reenviarAcesso] Erro no e-mail:', err.message);
    return { ok: true, emailEnviado: false, link, email: userRecord.email };
  }
});

/**
 * Solicita redefinição de senha via Gmail — substitui o sendPasswordResetEmail
 * do Firebase (que usa noreply@firebaseapp.com e cai em spam).
 * Não requer autenticação. Sempre retorna ok=true (não revela se e-mail existe).
 */
exports.solicitarRedefinicaoSenha = onCall({ secrets: SECRETS_EMAIL }, async (request) => {
  const { email } = request.data;
  if (!email || typeof email !== 'string' || !email.includes('@')) {
    throw new HttpsError('invalid-argument', 'E-mail inválido.');
  }
  const emailNorm = email.trim().toLowerCase();

  // Limite de envio (auditoria de segurança 01/10/2026, item 4): a função é
  // pública, então sem limite dava pra encher a caixa de uma mentorada e
  // esgotar a cota diária do Gmail (o que derruba todo e-mail transacional
  // do dia). 3 por hora por e-mail e 10 por hora por IP. A chave é hash,
  // pra não guardar e-mail em texto na coleção rateLimit. Ao estourar,
  // responde ok:true do mesmo jeito, pra não revelar nada a quem chama.
  const crypto = require('crypto');
  const hash = (s) => crypto.createHash('sha256').update(String(s)).digest('hex').slice(0, 32);
  try {
    await checkRateLimit(hash(emailNorm), 'resetSenha', 3, 60 * 60 * 1000);
    const ip = request.rawRequest?.ip;
    if (ip) await checkRateLimit(hash(ip), 'resetSenhaIp', 10, 60 * 60 * 1000);
  } catch (err) {
    console.warn(`[solicitarRedefinicaoSenha] Limite atingido (${maskEmail(emailNorm)}), nenhum e-mail enviado.`);
    return { ok: true };
  }

  try {
    const userRecord = await admin.auth().getUserByEmail(emailNorm);
    // Volta pro login PJ quando veio do login PJ, ou quando a pessoa não tem
    // PF (conta PJ avulsa, admin ou Kiwify): antes, quem criava a senha pelo
    // PJ caía no login PF e não conseguia entrar (06/11/2026).
    const snap = await db.collection('mentoradas').doc(userRecord.uid).get();
    const voltarPJ = request.data?.destino === 'pj' || !snap.exists;
    const link = await admin.auth().generatePasswordResetLink(userRecord.email, {
      url: `https://dashboard.flaviaschusciman.com/${voltarPJ ? 'login-pj.html' : 'login.html'}`,
    });
    const nome = snap.exists ? (snap.data().nome || userRecord.displayName || 'mentorada') : (userRecord.displayName || 'mentorada');
    await sendEmail({
      to: userRecord.email,
      subject: 'Seu link de acesso — Dashboard Trilogia',
      html: emailReenvioAcesso(_primeiroNome(nome), link),
    });
    console.log(`[solicitarRedefinicaoSenha] e-mail enviado para ${maskEmail(emailNorm)}`);
  } catch (err) {
    // Silencia auth/user-not-found e outros erros — não revela se o e-mail existe
    console.warn(`[solicitarRedefinicaoSenha] ${maskEmail(emailNorm)}: ${err.message}`);
  }
  return { ok: true };
});

/**
 * Registra acesso da aluna: atualiza ultimoAcesso e incrementa contadores.
 * Chamado pelo client no load do dashboard.
 */
exports.registrarAcesso = onCall({}, async (request) => {
  const auth = requireAuth(request);
  const uid  = auth.uid;

  const agora = admin.firestore.FieldValue.serverTimestamp();

  // Dashboard PJ (28/11/2026): grava em contasPJ, nunca em mentoradas. Usa só
  // o uid logado, então o "ver como" do admin não marca acesso na cliente.
  if (request.data?.contexto === 'pj') {
    const titular = auth.token.pjOwnerUid;
    if (titular) {
      const contaRef = db.collection('contasPJ').doc(titular);
      const sub = await contaRef.collection('usuariosSecundarios').doc(uid).get();
      if (sub.exists && sub.data().ativo === true && (await contaRef.get()).exists) {
        await contaRef.update({ ultimoAcessoEquipePJ: agora });
      }
      return { ok: true };
    }
    const contaRef = db.collection('contasPJ').doc(uid);
    await db.runTransaction(async (tx) => {
      const conta = await tx.get(contaRef);
      if (!conta.exists) return;
      tx.update(contaRef, { ultimoAcessoPJ: agora, ...calcularAcessoPJ(conta.data(), new Date()) });
    });
    return { ok: true };
  }

  const mesAtual = new Date().toISOString().slice(0, 7); // YYYY-MM

  const docRef = db.collection('mentoradas').doc(uid);
  const snap   = await docRef.get();
  if (!snap.exists) return { ok: true }; // segurança

  const dados = snap.data();
  const ultimoMes = (dados.ultimoAcessoMes || '');

  await docRef.update({
    ultimoAcesso:  agora,
    totalAcessos:  admin.firestore.FieldValue.increment(1),
    // Reinicia contador mensal se mudou o mês
    acessosMes:    ultimoMes === mesAtual
      ? admin.firestore.FieldValue.increment(1)
      : 1,
    ultimoAcessoMes: mesAtual,
  });
  return { ok: true };
});

/**
 * Registra um evento de uso de feature (analytics de engajamento).
 * Espera: { evento, uid? } — evento é string ('csv_importado', etc.).
 * `uid` é o alvo real da ação (api.js manda uidAtual()): se vier e for
 * diferente do usuário autenticado, é admin "vendo como" / sub-usuário PJ —
 * NÃO registra, porque o dado 5.4 tem que refletir só o que a titular faz
 * sozinha (decisão Flávia 08/09/2026). Sem `uid` (clientes antigos) grava
 * como antes, no auth.uid.
 * Incrementa contador acumulado + mensal em analytics/geral e analytics/YYYY-MM,
 * no mapa aninhado `eventos.<nome>` (o formato antigo gravava campo achatado
 * "eventos.<nome>" por causa do set()+merge com chave pontuada — achado
 * 08/09/2026; getAnalytics normaliza os dois).
 */
const EVENTOS_VALIDOS = new Set([
  'csv_importado', 'aporte_registrado', 'patrimonio_atualizado',
  'reserva_salva', 'perfil_atualizado', 'planejamento_configurado',
  'fixa_cadastrada', 'cartao_cadastrado',
  'extrato_ia_importado', // categorizarExtratoIA — substitui o Agente Raio-X do ChatGPT
  // Eventos de abandono (5.3/5.4)
  'ir_importado', 'corretora_importada', 'divida_cadastrada',
  'reserva_retirada', 'aba_anual_aberta', 'divida_pagamento_confirmado',
]);

exports.registrarEvento = onCall({}, async (request) => {
  const auth = requireAuth(request);
  const { evento, uid: uidAlvo } = request.data;
  if (!evento || !EVENTOS_VALIDOS.has(evento)) return { ok: true }; // ignora silenciosamente

  // Admin "vendo como", sub-usuário PJ, etc.: uidAlvo != auth.uid → não conta.
  if (uidAlvo && uidAlvo !== auth.uid) return { ok: true };

  const uid    = auth.uid;
  const mesKey = new Date().toISOString().slice(0, 7); // YYYY-MM
  const inc    = admin.firestore.FieldValue.increment(1);
  const ts     = admin.firestore.FieldValue.serverTimestamp();

  const base = db.collection('mentoradas').doc(uid).collection('analytics');
  await Promise.allSettled([
    // Acumulado total — mapa aninhado eventos.<nome>
    base.doc('geral').set({
      eventos: { [evento]: inc },
      ultimoEventoEm: ts,
    }, { merge: true }),
    // Breakdown mensal
    base.doc(mesKey).set({
      eventos: { [evento]: inc },
      mes: mesKey,
      ultimoEventoEm: ts,
    }, { merge: true }),
  ]);

  return { ok: true };
});

/**
 * Registra aceite do termo LGPD pela aluna.
 */
// Versão da Política de Privacidade aceita (27/11/2026: seção de IA, vigência
// 12/12/2026). Gravada junto com todo aceite (PF, PJ e parceiro). A partir da
// vigência, quem tem versão diferente vê o modal de novo aceite.
const LGPD_VERSAO_ATUAL = '2026-11-27';
const { montarHistoricoLGPD } = require('./lib/lgpd');
const { calcularAcessoPJ }    = require('./lib/acesso-pj');

/**
 * Grava o aceite sem apagar os anteriores. Aceitar de novo a mesma versão não
 * muda a data registrada. Retorna false se o documento não existe.
 */
async function _registrarAceiteLGPD(ref, campoAceite, campoData) {
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return false;
    const dados = snap.data();
    const { historico, novo } = montarHistoricoLGPD(
      dados, [campoData], LGPD_VERSAO_ATUAL, admin.firestore.Timestamp.now());
    const update = { [campoAceite]: true, lgpdVersao: LGPD_VERSAO_ATUAL, lgpdHistorico: historico };
    if (novo || !dados[campoData]) update[campoData] = admin.firestore.FieldValue.serverTimestamp();
    tx.update(ref, update);
    return true;
  });
}

exports.aceitarLGPD = onCall({}, async (request) => {
  const auth = requireAuth(request);
  const ok = await _registrarAceiteLGPD(
    db.collection('mentoradas').doc(auth.uid), 'lgpdAceite', 'lgpdAceiteData');
  if (!ok) {
    // Parceiro de Modo Casal usa a mesma tela inicial (index.html): grava o
    // aceite na conta dele, em vez de falhar num doc de mentorada inexistente.
    const okParceiro = await _registrarAceiteLGPD(
      db.collection('contasParceiro').doc(auth.uid), 'lgpdAceite', 'lgpdAceiteEm');
    if (!okParceiro) throw new HttpsError('not-found', 'Conta não encontrada.');
  }
  return { ok: true, lgpdVersao: LGPD_VERSAO_ATUAL };
});

/**
 * Registra aceite do termo LGPD por uma conta de parceiro (Modo Casal) —
 * consentimento próprio, não reabre o LGPD geral da mentorada.
 * Ver dashboard/MODO_CASAL_SPEC.md, seção 7.
 */
exports.aceitarLGPDParceiro = onCall({}, async (request) => {
  const auth = requireAuth(request);
  const ok = await _registrarAceiteLGPD(
    db.collection('contasParceiro').doc(auth.uid), 'lgpdAceite', 'lgpdAceiteEm');
  if (!ok) throw new HttpsError('not-found', 'Conta de parceiro não encontrada.');
  return { ok: true, lgpdVersao: LGPD_VERSAO_ATUAL };
});

// ─── SCORE DE SAÚDE FINANCEIRA ───────────────────────────────────────────────

/**
 * Salva o score de saúde financeira do mês no Firestore.
 * Atualiza o campo scoreMes no doc principal (usado pela home)
 * e registra o histórico na subcoleção scores/{YYYY-MM}.
 */
exports.salvarScoreMes = onCall({}, async (request) => {
  const { mes, ano, score, componentes, uid: uidBody } = request.data;
  // Sem uid explícito, caía sempre em auth.uid — quando o admin testava via
  // "Visualizando como mentorada", o score calculado a partir dos dados DELA
  // era salvo no documento do ADMIN, e o score da mentorada nunca atualizava
  // (achado 16/07/2026: score da Luiza ficou preso num valor de dias atrás,
  // mesmo com testes extensivos feitos via ViewAs no mesmo dia).
  const uid = uidBody || requireAuth(request).uid;
  requireSelfOrAdmin(request, uid);
  if (!mes || !ano || score == null) throw new HttpsError('invalid-argument', 'mes, ano e score são obrigatórios.');

  const chave = `${ano}-${String(mes).padStart(2, '0')}`;

  await db.collection('mentoradas').doc(uid).update({
    scoreMes:          score,
    scoreChave:        chave,
    scoreAtualizadoEm: admin.firestore.FieldValue.serverTimestamp(),
  });

  await db.collection('mentoradas').doc(uid)
    .collection('scores').doc(chave).set({
      score,
      componentes: componentes || {},
      mes, ano,
      calculadoEm: admin.firestore.FieldValue.serverTimestamp(),
    });

  return { ok: true };
});

/**
 * Retorna os últimos 12 scores mensais da mentorada (ou da mentorada em viewAs).
 */
exports.getScoreHistorico = onCall({}, async (request) => {
  requireAuth(request);
  const { viewAsUid } = request.data || {};
  const targetUid = viewAsUid || request.auth.uid;
  requireSelfOrAdmin(request, targetUid);

  const snap = await db.collection('mentoradas').doc(targetUid)
    .collection('scores')
    .orderBy('calculadoEm', 'desc')
    .limit(12)
    .get();

  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
});

// ─── PUSH NOTIFICATIONS ──────────────────────────────────────────────────────

/**
 * Salva ou atualiza a subscription de push de uma mentorada.
 * Espera: { subscription } — objeto PushSubscription serializado pelo browser.
 */
exports.savePushSubscription = onCall({}, async (request) => {
  const auth = requireAuth(request);
  const { subscription } = request.data;

  if (!subscription?.endpoint) throw new HttpsError('invalid-argument', 'subscription inválida.');

  // Usa hash do endpoint como ID do doc (idempotente — mesmo browser não duplica)
  const id = Buffer.from(subscription.endpoint).toString('base64').slice(-40).replace(/[^a-zA-Z0-9]/g, '_');
  await db.collection('mentoradas').doc(auth.uid)
    .collection('pushSubscriptions').doc(id).set({
      ...subscription,
      atualizadoEm: admin.firestore.FieldValue.serverTimestamp(),
    });
  return { ok: true };
});

/**
 * Remove a subscription de push do dispositivo atual.
 * Espera: { endpoint }
 */
exports.deletePushSubscription = onCall({}, async (request) => {
  const auth = requireAuth(request);
  const { endpoint } = request.data;
  if (!endpoint) throw new HttpsError('invalid-argument', 'endpoint obrigatório.');

  const id = Buffer.from(endpoint).toString('base64').slice(-40).replace(/[^a-zA-Z0-9]/g, '_');
  await db.collection('mentoradas').doc(auth.uid)
    .collection('pushSubscriptions').doc(id).delete();
  return { ok: true };
});

// ─── EXPORTAÇÃO DE DADOS (LGPD — direito à portabilidade) ────────────────────

/**
 * Retorna todos os dados pessoais da usuária em formato estruturado.
 * LGPD Art. 18, inciso V: direito à portabilidade dos dados.
 * Inclui: conta, orçamento (todos os meses), patrimônio, investimentos,
 *         dívidas, reservas e perfil de investidor, mais todas as demais
 *         subcoleções da usuária (outrasColecoes) e o vínculo de casal.
 *         Dados do Dashboard PJ têm exportação própria (Ajuda → Seus dados).
 */
exports.exportarMeusDados = onCall({ secrets: SECRETS_SHEETS }, async (request) => {
  const auth = requireAuth(request);
  const uid  = request.data?.uid || auth.uid;
  requireSelfOrAdmin(request, uid);
  await checkRateLimit(uid, 'exportarMeusDados', 3, 3_600_000); // 3/hora

  // Dados do Firestore
  const docSnap = await db.collection('mentoradas').doc(uid).get();
  if (!docSnap.exists) throw new HttpsError('not-found', 'Usuária não encontrada.');
  const conta = docSnap.data();

  // Orçamento: todos os meses no Firestore
  const orcSnap = await db.collection('mentoradas').doc(uid)
    .collection('orcamento').orderBy('__name__').get();
  const orcamento = orcSnap.docs.map(d => ({
    periodo: d.id,
    ...d.data(),
    atualizadoEm: d.data().atualizadoEm?.toDate?.()?.toISOString() || null,
  }));

  // Patrimônio, dívidas: Firestore first → fallback Sheets
  let patrimonio = [], investimentos = [], dividas = [], reservas = [], perfil = null;
  const patSnap = await db.collection('mentoradas').doc(uid).collection('patrimonio').doc('dados').get();
  if (patSnap.exists) {
    patrimonio    = patSnap.data().ir        || [];
    investimentos = patSnap.data().corretora || [];
    dividas       = patSnap.data().dividas   || [];
  } else if (conta.sheetId) {
    const sheets = new SheetsClient(conta.sheetId);
    [patrimonio, investimentos, dividas] = await Promise.allSettled([
      sheets.getPatrimonio(), sheets.getInvestimentos(), sheets.getDividas(),
    ]).then(r => r.map(x => x.status === 'fulfilled' ? x.value : []));
  }

  // Reservas: Firestore first → fallback Sheets
  const resSnap = await db.collection('mentoradas').doc(uid).collection('reservas').get();
  if (!resSnap.empty) {
    reservas = resSnap.docs.map(d => ({ ...d.data(), id: d.id }));
  } else if (conta.sheetId) {
    reservas = await new SheetsClient(conta.sheetId).getReservas().catch(() => []);
  }

  // Perfil: Firestore first → fallback Sheets
  const perfilSnap = await db.collection('mentoradas').doc(uid).collection('perfil').doc('dados').get();
  if (perfilSnap.exists) {
    perfil = perfilSnap.data();
  } else if (conta.sheetId) {
    perfil = await new SheetsClient(conta.sheetId).getPerfil().catch(() => null);
  }

  // Demais subcoleções da usuária (cartões, contas, saldos, recorrentes, faturas,
  // scores, decisões, categorias aprendidas, jornada, config etc.). Dinâmico via
  // listCollections() para não ficar defasado quando surgir subcoleção nova
  // (auditoria 19/10/2026: a lista fixa deixava a exportação incompleta).
  const _serializar = (v) => {
    if (v === null || v === undefined) return v;
    if (typeof v.toDate === 'function') return v.toDate().toISOString();
    if (Array.isArray(v)) return v.map(_serializar);
    if (typeof v === 'object') {
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, _serializar(x)]));
    }
    return v;
  };
  const jaExportadas = new Set(['orcamento', 'patrimonio', 'reservas', 'perfil']);
  const outrasColecoes = {};
  const subcolecoes = await db.collection('mentoradas').doc(uid).listCollections();
  for (const col of subcolecoes) {
    if (jaExportadas.has(col.id)) continue;
    const snap = await col.get();
    outrasColecoes[col.id] = snap.docs.map(d => ({ id: d.id, ..._serializar(d.data()) }));
  }

  // Modo Casal: só os metadados do vínculo da própria usuária (nunca os dados do parceiro).
  const [casaisA, casaisB] = await Promise.all([
    db.collection('casais').where('uidA', '==', uid).get(),
    db.collection('casais').where('uidB', '==', uid).get(),
  ]);
  const casais = [...casaisA.docs, ...casaisB.docs].map(d => ({
    casalId: d.id,
    status:  d.data().status || null,
    papel:   d.data().uidA === uid ? 'A' : 'B',
  }));

  return {
    exportadoEm: new Date().toISOString(),
    conta: {
      nome:           conta.nome,
      email:          conta.email,
      inicio:         conta.inicio,
      produto:        conta.produto,
      lgpdAceite:     conta.lgpdAceite,
      lgpdAceiteData: conta.lgpdAceiteData?.toDate?.()?.toISOString() || null,
    },
    orcamento,
    patrimonio:     patrimonio   || [],
    investimentos:  investimentos || [],
    dividas:        dividas      || [],
    reservas:       reservas     || [],
    perfil:         perfil       || null,
    outrasColecoes,
    casais,
  };
});

// ─── ADMIN — Bootstrap inicial ───────────────────────────────────────────────

/**
 * Auto-configura a claim admin=true para a conta master (flaviasch@gmail.com).
 * Chamado uma vez pelo próprio usuário master quando ainda não tem a claim.
 * Não exige claim prévia — verifica o e-mail diretamente no token JWT.
 */
const ADMIN_MASTER_EMAIL = 'flaviasch@gmail.com';

/**
 * Verifica o escopo e validade da Service Account (diagnóstico de segurança).
 * Retorna: email da SA, escopos configurados, se o secret existe.
 */
exports.verificarSA = onCall({ secrets: SECRETS_SHEETS }, async (request) => {
  requireAdmin(request);
  try {
    const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
    if (!raw) return { ok: false, erro: 'Secret não configurado.' };
    const cred = JSON.parse(raw);
    return {
      ok:           true,
      email:        cred.client_email || '?',
      projeto:      cred.project_id   || '?',
      escopo:       'spreadsheets (somente Sheets — sem Drive, sem Gmail)',
      tipo:         cred.type         || '?',
      criado:       'verificar em GCP Console → IAM → Service Accounts',
    };
  } catch (e) {
    return { ok: false, erro: e.message };
  }
});

exports.bootstrapAdmin = onCall({}, async (request) => {
  const auth = requireAuth(request);
  if (auth.token.email !== ADMIN_MASTER_EMAIL) {
    throw new HttpsError('permission-denied', 'Endpoint reservado para a conta master.');
  }
  const uid  = auth.uid;
  const user = await admin.auth().getUser(uid);
  const claimsAtuais = user.customClaims || {};
  await admin.auth().setCustomUserClaims(uid, { ...claimsAtuais, admin: true });
  return { ok: true };
});

// ─── ADMIN — Custom Claims ────────────────────────────────────────────────────

/**
 * Concede ou revoga o acesso admin de uma conta.
 * Só pode ser chamado por quem já é admin.
 * Após executar, o usuário alvo precisa fazer logout/login para o token atualizar.
 *
 * Uso: { uid, conceder: true } ou { uid, conceder: false }
 */
exports.setAdminClaim = onCall({}, async (request) => {
  requireAdmin(request);

  const { uid, conceder } = request.data;
  if (!uid) throw new HttpsError('invalid-argument', 'uid é obrigatório.');

  if (uid === request.auth.uid && conceder === false) {
    throw new HttpsError('failed-precondition', 'Você não pode remover seu próprio acesso admin.');
  }

  const user         = await admin.auth().getUser(uid);
  const claimsAtuais = user.customClaims || {};
  await admin.auth().setCustomUserClaims(uid, { ...claimsAtuais, admin: conceder === true });

  return { ok: true, uid, admin: conceder === true };
});

// ─── MULTI-ADMIN ──────────────────────────────────────────────────────────────

/**
 * Lista todos os admins cadastrados (doc config/admins).
 */
exports.getAdmins = onCall({}, async (request) => {
  requireAdmin(request);
  const snap = await db.collection('config').doc('admins').get();
  return snap.exists ? (snap.data().lista || []) : [];
});

/**
 * Adiciona um novo admin por e-mail.
 * Espera: { email, nome }
 * Só o master (ADMIN_MASTER_EMAIL) pode conceder acesso admin.
 */
exports.addAdmin = onCall({}, async (request) => {
  const auth = requireAdmin(request);
  if (request.auth?.token?.email !== ADMIN_MASTER_EMAIL) {
    throw new HttpsError('permission-denied', 'Apenas a conta master pode adicionar admins.');
  }

  const { email, nome } = request.data;
  if (!email) throw new HttpsError('invalid-argument', 'email é obrigatório.');

  // Busca o usuário pelo e-mail no Firebase Auth
  let userRecord;
  try {
    userRecord = await admin.auth().getUserByEmail(email);
  } catch {
    throw new HttpsError('not-found', `Nenhuma conta encontrada com o e-mail ${email}. O usuário precisa ter feito login ao menos uma vez.`);
  }

  // Concede custom claim admin
  const claims = userRecord.customClaims || {};
  await admin.auth().setCustomUserClaims(userRecord.uid, { ...claims, admin: true });

  // Registra na lista de admins
  const configRef = db.collection('config').doc('admins');
  const snap = await configRef.get();
  const lista = snap.exists ? (snap.data().lista || []) : [];
  if (!lista.find(a => a.email === email)) {
    lista.push({ email, nome: nome || email, uid: userRecord.uid, addedAt: new Date().toISOString() });
    await configRef.set({ lista });
  }

  return { ok: true, uid: userRecord.uid };
});

/**
 * Remove um admin por uid.
 * Só o master pode remover. Não pode remover a si mesmo.
 */
exports.removeAdmin = onCall({}, async (request) => {
  requireAdmin(request);
  if (request.auth?.token?.email !== ADMIN_MASTER_EMAIL) {
    throw new HttpsError('permission-denied', 'Apenas a conta master pode remover admins.');
  }

  const { uid } = request.data;
  if (!uid) throw new HttpsError('invalid-argument', 'uid é obrigatório.');

  const userRecord = await admin.auth().getUser(uid);
  if (userRecord.email === ADMIN_MASTER_EMAIL) {
    throw new HttpsError('failed-precondition', 'Não é possível remover a conta master.');
  }

  // Revoga claim
  const claims = userRecord.customClaims || {};
  await admin.auth().setCustomUserClaims(uid, { ...claims, admin: false });

  // Remove da lista
  const configRef = db.collection('config').doc('admins');
  const snap = await configRef.get();
  if (snap.exists) {
    const lista = (snap.data().lista || []).filter(a => a.uid !== uid);
    await configRef.update({ lista });
  }

  return { ok: true };
});

// ─── CONTRATOS & COBRANÇAS ───────────────────────────────────────────────────

const ADMIN_EMAIL       = 'flaviasch@gmail.com';
const PRODUTOS_RECORRENTES = ['clube', 'dashboard', 'combo', 'combo_pj_pf', 'combo_pj_pf_clube'];

/** Avança uma data YYYY-MM-DD por uma periodicidade. */
function proximoVencimento(iso, periodicidade) {
  const d = new Date(iso + 'T12:00:00Z');
  if (periodicidade === 'mensal') d.setUTCMonth(d.getUTCMonth() + 1);
  else                            d.setUTCFullYear(d.getUTCFullYear() + 1);
  return d.toISOString().slice(0, 10);
}

/**
 * Cria um contrato e suas parcelas (cobrancas).
 * Para parcelado: recebe array de { valor, vencimento }.
 * Para recorrente: recebe { valor, vencimento } (só a primeira parcela).
 */
exports.createContrato = onCall({}, async (request) => {
  requireAdmin(request);
  const { uid, produto, tipo, periodicidade, formaPagamento, parcelas } = request.data;
  if (!uid || !produto || !tipo || !formaPagamento || !parcelas?.length) {
    throw new HttpsError('invalid-argument', 'Campos obrigatórios ausentes.');
  }

  const mDoc = await db.collection('mentoradas').doc(uid).get();
  if (!mDoc.exists) throw new HttpsError('not-found', 'Mentorada não encontrada.');
  const { nome, email } = mDoc.data();

  const valorTotal = parcelas.reduce((s, p) => s + (p.valor || 0), 0);
  const contratoRef = db.collection('mentoradas').doc(uid).collection('contratos').doc();

  const batch = db.batch();
  batch.set(contratoRef, {
    produto, tipo,
    periodicidade: tipo === 'recorrente' ? (periodicidade || 'mensal') : null,
    valorTotal, formaPagamento, status: 'ativo',
    criadoEm: admin.firestore.FieldValue.serverTimestamp(),
  });

  parcelas.forEach((p, i) => {
    const cobRef = db.collection('cobrancas').doc();
    batch.set(cobRef, {
      uidMentorada: uid, nomeAluna: nome, emailAluna: email,
      contratoId: contratoRef.id, produto, formaPagamento,
      tipo, periodicidade: tipo === 'recorrente' ? (periodicidade || 'mensal') : null,
      numero: i + 1, total: parcelas.length,
      valor: p.valor, vencimento: p.vencimento,
      pago: false, dataPagamento: null, valorRecebido: null,
      criadoEm: admin.firestore.FieldValue.serverTimestamp(),
    });
  });

  await batch.commit();
  return { contratoId: contratoRef.id };
});

/**
 * Lista contratos de uma mentorada com suas cobranças.
 */
exports.getContratos = onCall({}, async (request) => {
  requireAdmin(request);
  const { uid } = request.data;
  if (!uid) throw new HttpsError('invalid-argument', 'uid obrigatório.');

  const contratosSnap = await db.collection('mentoradas').doc(uid)
    .collection('contratos').orderBy('criadoEm', 'desc').get();

  const contratos = [];
  for (const doc of contratosSnap.docs) {
    const cobSnap = await db.collection('cobrancas')
      .where('uidMentorada', '==', uid)
      .where('contratoId', '==', doc.id)
      .orderBy('numero').get();
    contratos.push({
      id: doc.id,
      ...doc.data(),
      parcelas: cobSnap.docs.map(c => ({ id: c.id, ...c.data() })),
    });
  }
  return contratos;
});

/**
 * Registra pagamento de uma parcela (cobrança).
 * Para recorrente: gera próxima cobrança automaticamente.
 * Para dashboard/clube recorrente: atualiza dataExpiracao da mentorada.
 */
exports.pagarParcela = onCall({}, async (request) => {
  requireAdmin(request);
  const { cobrancaId, dataPagamento, valorRecebido } = request.data;
  if (!cobrancaId || !dataPagamento || valorRecebido == null) {
    throw new HttpsError('invalid-argument', 'cobrancaId, dataPagamento e valorRecebido são obrigatórios.');
  }

  const cobRef  = db.collection('cobrancas').doc(cobrancaId);
  const cobSnap = await cobRef.get();
  if (!cobSnap.exists) throw new HttpsError('not-found', 'Cobrança não encontrada.');
  const cob = cobSnap.data();
  if (cob.pago) throw new HttpsError('failed-precondition', 'Esta cobrança já foi paga.');

  await _aplicarPagamentoCobranca(cobRef, cob, dataPagamento, valorRecebido);
  return { ok: true };
});

/**
 * Efeitos de registrar o pagamento de uma cobrança: marca paga, libera
 * acesso (clube/dashboard), gera a próxima recorrente e quita contrato
 * parcelado. Compartilhado entre pagarParcela e o Espelho Financeiro (quando
 * a Flávia confirma o recebimento no Dashboard PJ).
 */
async function _aplicarPagamentoCobranca(cobRef, cob, dataPagamento, valorRecebido) {
  await cobRef.update({ pago: true, dataPagamento, valorRecebido });

  // Ativa flags de acesso conforme produto pago (espelha lógica do kiwifyWebhook)
  const ehClube     = cob.produto === 'clube'     || cob.produto === 'combo' || cob.produto === 'combo_pj_pf_clube';
  const ehDashboard = cob.produto === 'dashboard' || cob.produto === 'combo' || cob.produto === 'combo_pj_pf' || cob.produto === 'combo_pj_pf_clube';
  if (ehClube || ehDashboard) {
    const flagUpdates = {};
    if (ehClube)     flagUpdates.assinaturaClube     = true;
    if (ehDashboard) flagUpdates.assinaturaDashboard = true;
    await db.collection('mentoradas').doc(cob.uidMentorada).update(flagUpdates);
  }

  // Recorrente: gera próxima cobrança
  if (cob.tipo === 'recorrente') {
    const proxVenc = proximoVencimento(cob.vencimento, cob.periodicidade);

    await db.collection('cobrancas').add({
      uidMentorada:  cob.uidMentorada,
      nomeAluna:     cob.nomeAluna,
      emailAluna:    cob.emailAluna,
      contratoId:    cob.contratoId,
      produto:       cob.produto,
      formaPagamento: cob.formaPagamento,
      tipo:          'recorrente',
      periodicidade: cob.periodicidade,
      numero:        cob.numero + 1,
      total:         cob.total,
      valor:         cob.valor,
      vencimento:    proxVenc,
      pago: false, dataPagamento: null, valorRecebido: null,
      criadoEm: admin.firestore.FieldValue.serverTimestamp(),
    });

    // Atualiza dataExpiracao para produtos de acesso
    if (PRODUTOS_RECORRENTES.includes(cob.produto)) {
      await db.collection('mentoradas').doc(cob.uidMentorada).update({
        dataExpiracao: proxVenc,
      });
    }
  }

  // Verifica se todas as parcelas do contrato estão pagas (parcelado)
  if (cob.tipo === 'parcelado') {
    const abertas = await db.collection('cobrancas')
      .where('contratoId', '==', cob.contratoId)
      .where('pago', '==', false)
      .get();
    if (abertas.empty) {
      // Quita o contrato
      await db.collection('mentoradas').doc(cob.uidMentorada)
        .collection('contratos').doc(cob.contratoId)
        .update({ status: 'quitado' });
    }
  }
}

/**
 * Edita data e valor de um pagamento já registrado.
 */
exports.editarPagamento = onCall({}, async (request) => {
  requireAdmin(request);
  const { cobrancaId, dataPagamento, valorRecebido } = request.data;
  if (!cobrancaId || !dataPagamento || valorRecebido == null) {
    throw new HttpsError('invalid-argument', 'cobrancaId, dataPagamento e valorRecebido são obrigatórios.');
  }
  const cobRef  = db.collection('cobrancas').doc(cobrancaId);
  const cobSnap = await cobRef.get();
  if (!cobSnap.exists) throw new HttpsError('not-found', 'Cobrança não encontrada.');
  await cobRef.update({ dataPagamento, valorRecebido });
  return { ok: true };
});

/**
 * Estorna um pagamento já registrado — reverte cobrança para não paga
 * e, se o contrato estava quitado (todas pagas), volta para ativo.
 */
exports.estornarPagamento = onCall({}, async (request) => {
  requireAdmin(request);
  const { cobrancaId } = request.data;
  if (!cobrancaId) throw new HttpsError('invalid-argument', 'cobrancaId é obrigatório.');

  const cobRef  = db.collection('cobrancas').doc(cobrancaId);
  const cobSnap = await cobRef.get();
  if (!cobSnap.exists) throw new HttpsError('not-found', 'Cobrança não encontrada.');

  const cob = cobSnap.data();
  if (!cob.pago) throw new HttpsError('failed-precondition', 'Cobrança já está como pendente.');

  await cobRef.update({
    pago:           false,
    dataPagamento:  admin.firestore.FieldValue.delete(),
    valorRecebido:  admin.firestore.FieldValue.delete(),
    formaPagamento: admin.firestore.FieldValue.delete(),
  });

  // Se o contrato estava quitado (todas as parcelas pagas), reverter para ativo
  if (cob.contratoId && cob.uidMentorada) {
    const contratoRef = db.collection('mentoradas').doc(cob.uidMentorada)
      .collection('contratos').doc(cob.contratoId);
    const contratoSnap = await contratoRef.get();
    if (contratoSnap.exists && contratoSnap.data().status === 'quitado') {
      await contratoRef.update({ status: 'ativo' });
    }
  }

  return { ok: true };
});

/**
 * Edita o vencimento de uma cobrança pendente (não paga, não cancelada).
 */
exports.editarVencimento = onCall({}, async (request) => {
  requireAdmin(request);
  const { cobrancaId, novoVencimento } = request.data;
  if (!cobrancaId || !novoVencimento) throw new HttpsError('invalid-argument', 'cobrancaId e novoVencimento obrigatórios.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(novoVencimento)) throw new HttpsError('invalid-argument', 'novoVencimento deve estar no formato YYYY-MM-DD.');
  const ref  = db.collection('cobrancas').doc(cobrancaId);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'Cobrança não encontrada.');
  const data = snap.data();
  if (data.pago) throw new HttpsError('failed-precondition', 'Cobrança já paga — vencimento não pode ser alterado.');
  if (data.cancelada) throw new HttpsError('failed-precondition', 'Cobrança cancelada — vencimento não pode ser alterado.');
  await ref.update({ vencimento: novoVencimento });
  return { ok: true };
});

/**
 * Cancela um contrato (não apaga histórico de cobranças pagas).
 */
exports.cancelarCobranca = onCall({}, async (request) => {
  requireAdmin(request);
  const { cobrancaId } = request.data;
  if (!cobrancaId) throw new HttpsError('invalid-argument', 'cobrancaId obrigatório.');
  const ref  = db.collection('cobrancas').doc(cobrancaId);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'Cobrança não encontrada.');
  if (snap.data().pago) throw new HttpsError('failed-precondition', 'Cobrança já paga — não pode ser cancelada.');
  await ref.update({ cancelada: true });
  return { ok: true };
});

exports.cancelarContrato = onCall({}, async (request) => {
  requireAdmin(request);
  const { uid, contratoId } = request.data;
  if (!uid || !contratoId) throw new HttpsError('invalid-argument', 'uid e contratoId obrigatórios.');

  await db.collection('mentoradas').doc(uid)
    .collection('contratos').doc(contratoId)
    .update({ status: 'cancelado' });

  // Cancela cobranças futuras não pagas
  const futuras = await db.collection('cobrancas')
    .where('contratoId', '==', contratoId)
    .where('pago', '==', false)
    .get();
  const batch = db.batch();
  futuras.docs.forEach(d => batch.update(d.ref, { cancelada: true }));
  await batch.commit();

  return { ok: true };
});

/**
 * Edita um contrato: produto, formaPagamento, periodicidade.
 * Para contratos parcelados sem parcelas pagas, permite também recriar as parcelas
 * com nova quantidade e novo valor (parcelas = [{ valor, vencimento }]).
 */
exports.editarContrato = onCall({}, async (request) => {
  requireAdmin(request);
  const { uid, contratoId, produto, formaPagamento, periodicidade, parcelas } = request.data;
  if (!uid || !contratoId || !produto || !formaPagamento) {
    throw new HttpsError('invalid-argument', 'uid, contratoId, produto e formaPagamento são obrigatórios.');
  }

  const contratoRef = db.collection('mentoradas').doc(uid).collection('contratos').doc(contratoId);
  const contratoSnap = await contratoRef.get();
  if (!contratoSnap.exists) throw new HttpsError('not-found', 'Contrato não encontrado.');
  const contrato = contratoSnap.data();

  const mDoc = await db.collection('mentoradas').doc(uid).get();
  const { nome, email } = mDoc.data();

  const cobsSnap = await db.collection('cobrancas')
    .where('contratoId', '==', contratoId).get();

  const batch = db.batch();

  if (parcelas && parcelas.length && contrato.tipo === 'parcelado') {
    // Verifica se há parcelas já pagas — não pode recriar nesse caso
    const algumaPaga = cobsSnap.docs.some(d => d.data().pago);
    if (algumaPaga) {
      throw new HttpsError('failed-precondition', 'Não é possível alterar parcelas de um contrato com pagamentos já registrados.');
    }
    // Apaga cobranças antigas e cria novas
    cobsSnap.docs.forEach(d => batch.delete(d.ref));
    const valorTotal = parcelas.reduce((s, p) => s + (p.valor || 0), 0);
    batch.update(contratoRef, { produto, formaPagamento, valorTotal });
    parcelas.forEach((p, i) => {
      const cobRef = db.collection('cobrancas').doc();
      batch.set(cobRef, {
        uidMentorada: uid, nomeAluna: nome, emailAluna: email,
        contratoId, produto, formaPagamento,
        tipo: 'parcelado', periodicidade: null,
        numero: i + 1, total: parcelas.length,
        valor: p.valor, vencimento: p.vencimento,
        pago: false, dataPagamento: null, valorRecebido: null,
        criadoEm: admin.firestore.FieldValue.serverTimestamp(),
      });
    });
  } else {
    // Só atualiza campos básicos
    const updateContrato = { produto, formaPagamento };
    if (contrato.tipo === 'recorrente') updateContrato.periodicidade = periodicidade || 'mensal';
    batch.update(contratoRef, updateContrato);
    cobsSnap.docs.forEach(d => {
      const upd = { produto, formaPagamento };
      if (contrato.tipo === 'recorrente') upd.periodicidade = periodicidade || 'mensal';
      batch.update(d.ref, upd);
    });
  }

  await batch.commit();
  return { ok: true };
});

// ─── PÓS-VENDA: sequência de e-mail + WhatsApp agendado ──────────────────────

/**
 * Aciona a esteira de pós-venda para compradores de ebook ou curso:
 *  1. Inscreve o contato no grupo MailerLite correspondente (dispara a sequência de e-mail)
 *  2. Cria documentos em `whatsapp_agendado` para envio nos dias programados
 *
 * Sequências de WhatsApp por produto:
 *  ebook → D+14 (contato pessoal) e D+21 (oferta do curso)
 *  curso → D+60 (check de progresso) e D+75 (convite para mentoria)
 *
 * Chamada em background (fire-and-forget) — falha não bloqueia o webhook.
 */
async function acionarEsteiraPosVenda({ email, nome, telefone, produto, produtoEspecifico, dataPagamento }) {
  const PRODUTOS_ESTEIRA = ['ebook', 'curso'];
  if (!PRODUTOS_ESTEIRA.includes(produto)) return;

  const mailerApiKey = sMailerLite.value();
  if (!mailerApiKey) {
    console.warn('[posVenda] MAILERLITE_API_KEY não configurada — pulando MailerLite.');
  } else if (!produtoEspecifico) {
    console.warn(`[posVenda] produtoEspecifico ausente para produto "${produto}" — MailerLite ignorado.`);
  } else {
    try {
      const ml = new MailerLiteClient(mailerApiKey);
      await ml.inscreverNaSequencia(email, nome, produtoEspecifico);
    } catch (err) {
      console.error(`[posVenda] Erro ao inscrever ${email} no MailerLite:`, err.message);
    }
  }

  // Agenda mensagens WhatsApp no Firestore (processaWhatsAppAgendado as envia diariamente)
  // Esteira pela Z-API desligada em 07/12/2026: não agenda mais nada.
  if (!ESTEIRA_ZAPI_ATIVA) return;
  if (!telefone) {
    console.warn(`[posVenda] Telefone ausente para ${email} — WhatsApp não agendado.`);
    return;
  }

  const diasPorProduto = {
    ebook: [
      { dias: 14, mensagem: `Oi, ${nome.split(' ')[0]}! Aqui é a Flávia. Vi que você baixou o ebook — como está indo? Teve alguma dúvida ou travamento no caminho? Pode me chamar aqui. 😊` },
      { dias: 21, mensagem: `Oi, ${nome.split(' ')[0]}! Voltei para saber se o ebook ajudou. Se quiser dar um próximo passo e entender como organizar seu financeiro de verdade, posso te contar sobre o curso. Sem compromisso — é só me falar. 🙏` },
    ],
    curso: [
      { dias: 60, mensagem: `Oi, ${nome.split(' ')[0]}! Aqui é a Flávia. Você já está no curso há dois meses — como está sendo? O que mais te travou até agora? Quero entender sua experiência. 💙` },
      { dias: 75, mensagem: `Oi, ${nome.split(' ')[0]}! Vi que você está avançando no curso. Queria te convidar para uma conversa rápida sobre seu próximo passo financeiro — sem compromisso, só para entender onde você está e para onde quer ir. Topa? 🙏` },
    ],
  };

  const dataBase = new Date(dataPagamento + 'T12:00:00-03:00');
  const agendamentos = diasPorProduto[produto] || [];

  const batch = db.batch();
  for (const { dias, mensagem } of agendamentos) {
    const dataEnvio = new Date(dataBase);
    dataEnvio.setDate(dataEnvio.getDate() + dias);
    const dataEnvioStr = dataEnvio.toISOString().slice(0, 10);

    const ref = db.collection('whatsapp_agendado').doc();
    batch.set(ref, {
      email,
      nome,
      telefone,
      produto,
      mensagem,
      dataEnvio: dataEnvioStr,
      enviado:   false,
      criadoEm:  admin.firestore.FieldValue.serverTimestamp(),
    });
    console.log(`[posVenda] WhatsApp agendado para ${maskEmail(email)} em D+${dias} (${dataEnvioStr})`);
  }

  await batch.commit().catch(err =>
    console.error('[posVenda] Falha ao salvar WhatsApp agendado:', err.message)
  );
}

/**
 * Identifica o produto Kiwify a partir do nome (já em lowercase). Usada nos
 * dois branches do kiwifyWebhook (cancelamento e pagamento confirmado) — até
 * 29/07/2026 eram duas cópias de regex que já haviam divergido uma da outra.
 * Produtos com "pj" no nome são checados ANTES do dashboard/clube PF
 * genérico, porque "Dashboard PJ" contém a palavra "dashboard" e cairia por
 * engano no branch do Dashboard PF puro (ativaria assinaturaDashboard da
 * mentorada errada). Nomes esperados no Kiwify: "Dashboard PJ",
 * "Combo Dashboard PJ + PF", "Combo Dashboard PJ + PF + Clube".
 */
function _identificarProdutoKiwify(nomeProdutoLower) {
  const hasDash  = /dashboard|dash/i.test(nomeProdutoLower);
  const hasClube = /clube|club/i.test(nomeProdutoLower);
  const hasPJ    = /\bpj\b/i.test(nomeProdutoLower);
  let codigo = null;
  let especifico = null;
  // Raio-X vem antes de tudo: o plano novo se chama "Raio-X com 30 dias de
  // Dashboard" e cairia em 'dashboard' (assinatura completa sem fim) se o
  // teste de "dashboard" rodasse primeiro (achado 30/11/2026).
  if (/raio.?x/i.test(nomeProdutoLower)) return { codigo: 'ebook', especifico: 'raiox' };
  if (hasPJ) {
    if (hasClube) codigo = 'combo_pj_pf_clube';
    else if (/combo/i.test(nomeProdutoLower) || /\+\s*pf\b/i.test(nomeProdutoLower)) codigo = 'combo_pj_pf';
    else codigo = 'dashboard_pj';
  }
  else if ((hasDash && hasClube) || /combo/i.test(nomeProdutoLower)) codigo = 'combo';
  else if (/private/i.test(nomeProdutoLower))                        codigo = 'private';
  else if (/mentoria|mentoring/i.test(nomeProdutoLower))              codigo = 'mentoria';
  else if (hasClube)                                                   codigo = 'clube';
  else if (hasDash)                                                    codigo = 'dashboard';
  else if (/raio.?x/i.test(nomeProdutoLower))                      { codigo = 'ebook'; especifico = 'raiox'; }
  else if (/mapa da reserva|mapa reserva/i.test(nomeProdutoLower)) { codigo = 'ebook'; especifico = 'mapa'; }
  else if (/jornada domine|jdd/i.test(nomeProdutoLower))           { codigo = 'curso'; especifico = 'jdd'; }
  else if (/reserva que rende/i.test(nomeProdutoLower))            { codigo = 'curso'; especifico = 'reserva_rende'; }
  else if (/curso|course/i.test(nomeProdutoLower))                   codigo = 'curso';
  else if (/ebook|e-book|livro digital/i.test(nomeProdutoLower))     codigo = 'ebook';
  return { codigo, especifico };
}

/**
 * Confere a assinatura de um aviso da Kiwify. Formato real da Kiwify:
 * ?signature= na URL, HMAC-SHA1 (hex, 40 caracteres) do JSON do corpo com o
 * token do webhook. Testa o corpo cru e o JSON.stringify do corpo (é sobre
 * este que a Kiwify calcula; normalmente são iguais). Alternativa: header
 * X-Kiwify-Signature com HMAC-SHA256 do corpo cru (formato antigo do código).
 */
function _assinaturaKiwifyValida({ secret, rawBody, body, sigQuery, sigHeader }) {
  const crypto = require('crypto');
  const igual = (alg, dados, recebida) => {
    const esperada = crypto.createHmac(alg, secret).update(dados).digest();
    const rec = String(recebida || '').trim().toLowerCase();
    if (!/^[0-9a-f]+$/.test(rec) || rec.length !== esperada.length * 2) return false;
    return crypto.timingSafeEqual(esperada, Buffer.from(rec, 'hex'));
  };
  const corpos = [];
  if (rawBody && rawBody.length) corpos.push(Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody));
  if (body && typeof body === 'object') corpos.push(Buffer.from(JSON.stringify(body)));
  if (sigQuery && corpos.some(c => igual('sha1', c, sigQuery))) return true;
  const h = String(sigHeader || '').replace(/^sha(1|256)=/i, '');
  if (h && corpos.some(c => igual('sha256', c, h) || igual('sha1', c, h))) return true;
  return false;
}

/**
 * Webhook do Kiwify — registra pagamento automaticamente.
 * Endpoint público: POST /kiwifyWebhook
 *
 * Matching: e-mail da cliente + produto (nome do produto Kiwify deve conter
 * uma das palavras-chave: combo, mentoria, private, clube, dashboard, pj).
 * Cobrança alvo: a não paga com vencimento no mês atual; se não houver,
 * a mais antiga não paga.
 *
 * Eventos aceitos: order_approved, subscription_payment,
 *                  order.approved, subscription.payment (variações de formato)
 */
exports.kiwifyWebhook = onRequest({ cors: false, secrets: [...SECRETS_ALL, sKiwify, sMailerLite, sMailerLiteRaiox, sMailerLiteMapa, sMailerLiteJdd, sMailerLiteReserva] }, async (req, res) => {
  if (req.method !== 'POST') { res.status(405).send('Method Not Allowed'); return; }

  // Verificação de origem Kiwify — obrigatória.
  // A Kiwify manda a assinatura na URL: ?signature=<HMAC-SHA1 do corpo, hex>.
  // De 29/05 a 07/12/2026 o código só olhava o header X-Kiwify-Signature com
  // SHA-256, que a Kiwify não envia: TODO aviso real era recusado com 401
  // (renovações, compras novas, cancelamentos). O header SHA-256 continua
  // aceito como alternativa.
  // trim: o secret foi gravado com quebra de linha no fim (mesmo problema das
  // chaves VAPID, 581639a); a Kiwify assina com o token sem ela.
  const kiwifySecret = String(sKiwify.value() || '').trim();
  if (!kiwifySecret) {
    console.error('[kiwify] KIWIFY_WEBHOOK_SECRET não configurado.');
    res.status(500).json({ error: 'Server misconfigured' }); return;
  }

  const hmacValido = _assinaturaKiwifyValida({
    secret:     kiwifySecret,
    rawBody:    req.rawBody,
    body:       req.body,
    sigQuery:   req.query?.signature,
    sigHeader:  req.headers['x-kiwify-signature'] || req.headers['x-webhook-token'],
  });
  if (!hmacValido) {
    const onde = req.query?.signature ? 'na URL' : (req.headers['x-kiwify-signature'] || req.headers['x-webhook-token']) ? 'no header' : 'ausente';
    console.warn(`[kiwify] Requisição rejeitada — assinatura inválida (assinatura ${onde}).`);
    errors.report(new Error(`[kiwify] Tentativa com assinatura inválida (${onde})`));
    res.status(401).json({ error: 'Unauthorized' }); return;
  }

  // Idempotência por pedido: a Kiwify manda mais de um aviso para a mesma
  // cobrança (ex.: compra aprovada + assinatura renovada) e repete o envio
  // quando não recebe resposta. Sem esta trava, uma renovação baixaria duas
  // parcelas e daria dois meses de acesso. Se o processamento der erro, a
  // trava é desfeita para a próxima tentativa da Kiwify passar.
  let travaPedidoRef = null;

  try {
    const body = req.body || {};
    {
      const evBruto = String(body.webhook_event_type || body.event || body.type || '').toLowerCase().replace(/\./g, '_');
      const grupo = /cancel/.test(evBruto) ? 'cancelamento'
        : /overdue|delayed|atras/.test(evBruto) ? 'atraso'
        : 'pagamento';
      const pedidoId = String(
        body.order_id || body.Order?.id || body.Order?.order_id ||
        body.data?.order_id || body.data?.id || ''
      ).trim();
      if (pedidoId) {
        const chave = `${pedidoId}_${grupo}`.replace(/[\/\s]/g, '_').slice(0, 300);
        travaPedidoRef = db.collection('kiwifyPedidosProcessados').doc(chave);
        try {
          await travaPedidoRef.create({
            pedidoId, grupo, evento: evBruto,
            recebidoEm: admin.firestore.FieldValue.serverTimestamp(),
          });
        } catch (err) {
          if (err.code === 6 || /already exists/i.test(err.message || '')) {
            console.log(`[kiwify] Aviso repetido do pedido ${pedidoId} (${grupo}, ${evBruto}) — já processado, ignorado.`);
            res.status(200).json({ ok: true, msg: 'Pedido já processado.' });
            return;
          }
          throw err;
        }
      }
    }
    // Kiwify envia o evento no campo "webhook_event_type"; outros campos como fallback
    const rawEvent = body.webhook_event_type || body.event || body.type || '';
    const event = rawEvent.toLowerCase().replace(/\./g, '_');
    console.log(`[kiwify] Body keys: ${Object.keys(body).join(', ')}`);
    console.log(`[kiwify] Evento recebido: ${event}`);

    // Eventos de cancelamento/atraso → bloquear ou alertar mentorada
    const eventosCancelamento = ['subscription_canceled', 'subscription_cancelled', 'assinatura_cancelada'];
    const eventosAtraso       = ['subscription_overdue', 'subscription_delayed', 'assinatura_atrasada', 'assinatura_em_atraso'];

    if (eventosCancelamento.includes(event) || eventosAtraso.includes(event)) {
      const data2 = body.data || body;
      // Kiwify usa PascalCase: Customer, Subscription, etc.
      const emailCancelado = (
        body.Customer?.email || body.Subscription?.Customer?.email ||
        data2?.customer?.email || data2?.subscriber?.email || data2?.buyer?.email || ''
      ).toLowerCase().trim();

      // Identifica o produto do cancelamento — mesma função usada no fluxo de
      // pagamento confirmado (achado 29/07/2026: eram duas cópias de regex
      // divergentes; "Dashboard PJ" caía aqui como ehDashboard=true por engano).
      const nomeProdutoCancelado = (
        body.Product?.name || body.Subscription?.Product?.name ||
        data2?.product?.name || data2?.plan?.name || ''
      ).toLowerCase();
      const { codigo: codigoCancelado } = _identificarProdutoKiwify(nomeProdutoCancelado);
      const ehCombo          = codigoCancelado === 'combo';
      const ehDashboard      = codigoCancelado === 'dashboard';
      const ehClube          = codigoCancelado === 'clube';
      const ehMentoria       = codigoCancelado === 'mentoria' || codigoCancelado === 'private';
      const ehDashboardPJ    = codigoCancelado === 'dashboard_pj';
      const ehComboPJPF      = codigoCancelado === 'combo_pj_pf';
      const ehComboPJPFClube = codigoCancelado === 'combo_pj_pf_clube';

      if (!emailCancelado) {
        res.status(200).json({ ok: false, msg: 'E-mail ausente.' });
        return;
      }

      console.log(`[kiwify] Cancelamento/atraso: ${maskEmail(emailCancelado)} | produto: ${nomeProdutoCancelado} | ehDashboard: ${ehDashboard}`);

      // Dashboard PJ avulso não depende de `mentoradas` — uma cliente PJ pura
      // (nunca comprou nada PF) pode não ter doc nenhum lá. Resolve via Auth.
      if (ehDashboardPJ) {
        const userRecordPJ = await admin.auth().getUserByEmail(emailCancelado).catch(() => null);
        if (!userRecordPJ) {
          res.status(200).json({ ok: false, msg: 'Usuário não encontrado no Auth.' });
          return;
        }
        const pjUid = userRecordPJ.uid;
        if (eventosCancelamento.includes(event)) {
          const pjRefCancel = db.collection('contasPJ').doc(pjUid);
          if ((await pjRefCancel.get()).exists) await pjRefCancel.update({ ativo: false });
          // Só desabilita o Auth se não houver PF ativo pro mesmo uid.
          const mDocPJ = await db.collection('mentoradas').doc(pjUid).get();
          const temPFAtivo = mDocPJ.exists && (mDocPJ.data().assinaturaDashboard === true || mDocPJ.data().assinaturaClube === true);
          if (!temPFAtivo) {
            await admin.auth().updateUser(pjUid, { disabled: true });
            await admin.auth().revokeRefreshTokens(pjUid);
          }
          console.log(`[kiwify] 🔴 Dashboard PJ avulso cancelado: ${maskEmail(emailCancelado)}`);
          res.status(200).json({ ok: true, acao: 'pj_avulso_cancelado', uid: pjUid });
        } else {
          console.log(`[kiwify] ⚠️ Dashboard PJ avulso em atraso: ${maskEmail(emailCancelado)}`);
          res.status(200).json({ ok: true, acao: 'pj_avulso_atraso', uid: pjUid });
        }
        return;
      }

      const mSnap = await db.collection('mentoradas').where('email', '==', emailCancelado).limit(1).get();
      if (mSnap.empty) {
        console.warn(`[kiwify] Mentorada não encontrada para cancelamento: ${emailCancelado}`);
        res.status(200).json({ ok: false, msg: 'Mentorada não encontrada.' });
        return;
      }

      const mUid = mSnap.docs[0].id;
      const mRef = db.collection('mentoradas').doc(mUid);

      if (eventosCancelamento.includes(event)) {
        const mData = mSnap.docs[0].data();
        const temDashboardAtivo = mData.assinaturaDashboard === true;

        const flagsRevogados = {};
        if (ehDashboard || ehCombo || ehComboPJPF || ehComboPJPFClube) flagsRevogados.assinaturaDashboard = false;
        if (ehClube     || ehCombo || ehComboPJPFClube)                flagsRevogados.assinaturaClube     = false;
        if (ehMentoria) flagsRevogados.mentoriaEncerrada = true;

        // Combo PJ+PF cancelado também desativa o acesso PJ (mesmo uid).
        if (ehComboPJPF || ehComboPJPFClube) {
          const pjRefComboCancel = db.collection('contasPJ').doc(mUid);
          if ((await pjRefComboCancel.get()).exists) await pjRefComboCancel.update({ ativo: false });
        }

        // Só bloqueia Auth e marca inativa se não houver dashboard ativo nem
        // conta PJ ativa (Auth é compartilhado entre PF e PJ — achado
        // 26/07/2026: cancelar produto PF não pode derrubar acesso PJ dela).
        const mantemAcesso = (temDashboardAtivo && !ehDashboard && !ehCombo && !ehComboPJPF && !ehComboPJPFClube) || await _temAcessoPJAtivo(mUid);
        if (!mantemAcesso) {
          await Promise.all([
            admin.auth().updateUser(mUid, { disabled: true }),
            admin.auth().revokeRefreshTokens(mUid),
          ]);
          flagsRevogados.status = 'inativa';
        }

        await mRef.update(flagsRevogados);
        const acao = mantemAcesso ? 'mentoria_encerrada_dashboard_ativo' : 'bloqueada';
        console.log(`[kiwify] ${mantemAcesso ? '🟡' : '🔴'} ${acao} — ${nomeProdutoCancelado || 'produto'} cancelado: ${maskEmail(emailCancelado)}`);
        res.status(200).json({ ok: true, acao, flags: flagsRevogados, uid: mUid });
      } else {
        // Atraso: marca alerta (não bloqueia ainda) + registra quando começou
        await mRef.update({
          status:             'alerta',
          alertaSince:        admin.firestore.FieldValue.serverTimestamp(),
          alertaEmailsEnviados: [],
        });
        console.log(`[kiwify] ⚠️ Alerta de atraso marcado: ${emailCancelado}`);
        res.status(200).json({ ok: true, acao: 'alerta', uid: mUid });
      }
      return;
    }

    // Aceita todos os eventos de pagamento confirmado do Kiwify
    const eventosAceitos = [
      'order_approved', 'order_completed', 'purchase_approved',
      'subscription_payment', 'subscription_renewed', 'subscription_renewal',
      'assinatura_renovada', 'compra_aprovada',
    ];
    if (!eventosAceitos.includes(event)) {
      console.log(`[kiwify] Evento ignorado: ${event}`);
      res.status(200).json({ ok: true, msg: 'Evento ignorado.' });
      return;
    }

    const data = body.data || body;

    // Extrai e-mail do cliente
    // Kiwify usa PascalCase: Customer.email, Order.Customer.email, Subscription.Customer.email
    const email = (
      body.Customer?.email ||
      body.Order?.Customer?.email ||
      body.Subscription?.Customer?.email ||
      data?.customer?.email ||
      data?.subscriber?.email ||
      data?.buyer?.email ||
      ''
    ).toLowerCase().trim();

    if (!email) {
      console.error('[kiwify] E-mail do cliente ausente no payload:', JSON.stringify(body));
      res.status(200).json({ ok: false, msg: 'E-mail ausente.' });
      return;
    }

    // Extrai nome do produto
    // Kiwify usa PascalCase: Product.name
    const nomeProduto = (
      body.Product?.name ||
      body.Order?.Product?.name ||
      data?.product?.name ||
      data?.plan?.name ||
      data?.product_name ||
      ''
    ).toLowerCase();

    // Mapeia nome do produto para código interno — mesma função usada no
    // branch de cancelamento (ver _identificarProdutoKiwify).
    const produtoDetectado = _identificarProdutoKiwify(nomeProduto);
    let produtoCodigo     = produtoDetectado.codigo;
    let produtoEspecifico = produtoDetectado.especifico;

    // Extrai valor
    // Kiwify usa Order.amount (em reais), ou Subscription.charge_amount
    const valorBruto = (
      body.Order?.amount ||
      body.Subscription?.charge_amount ||
      data?.charges?.[0]?.amount ||
      data?.charge?.amount ||
      data?.total_price ||
      data?.amount ||
      0
    );
    // Heurística: se > 1000 provavelmente é centavos
    const valorRecebido = valorBruto > 1000
      ? valorBruto / 100
      : valorBruto;

    // Validação por range esperado por produto — alerta se valor for suspeito
    const RANGES_VALOR = {
      mentoria:          { min: 500,  max: 15000 },
      private:           { min: 2000, max: 30000 },
      dashboard:         { min: 60,   max: 1000  },  // R$67/mês ou R$670/ano standalone (atualizado 17/07/2026)
      clube:             { min: 50,   max: 200   },  // legado — fundadoras R$67
      combo:             { min: 60,   max: 1000  },  // R$97/mês ou R$970/ano com Clube (atualizado 17/07/2026)
      curso:             { min: 97,   max: 997   },  // produtos de entrada
      ebook:             { min: 9,    max: 97    },  // ebook / material digital
      dashboard_pj:      { min: 60,   max: 1000  },  // R$67/mês ou R$670/ano (29/07/2026)
      combo_pj_pf:       { min: 100,  max: 1500  },  // R$117/mês ou R$1.170/ano (29/07/2026)
      combo_pj_pf_clube: { min: 130,  max: 1800  },  // R$147/mês ou R$1.470/ano (29/07/2026)
    };
    const rangeValor = produtoCodigo ? RANGES_VALOR[produtoCodigo] : null;
    if (rangeValor && (valorRecebido < rangeValor.min || valorRecebido > rangeValor.max)) {
      console.warn(`[kiwify] ⚠️ Valor suspeito para "${produtoCodigo}": R$${valorRecebido} (bruto: ${valorBruto}). Verificar unidade no payload.`);
    }

    const dataPagamento = new Date().toISOString().slice(0, 10);

    console.log(`[kiwify] Evento: ${event} | E-mail: ${maskEmail(email)} | Produto: ${nomeProduto} (${produtoCodigo}) | Valor: R$${valorRecebido}`);

    // Dashboard PJ avulso não usa o sistema de cobrancas/contratos (é todo PF)
    // — resolvido direto via Auth, pra não arriscar cair no fallback de
    // "nenhuma cobranca bateu, usa a mais antiga pendente" e marcar como paga
    // uma cobrança PF de outra pessoa por coincidência (achado 29/07/2026).
    if (produtoCodigo === 'dashboard_pj') {
      let userRecordPJ = await admin.auth().getUserByEmail(email).catch(() => null);
      let acaoPJ;
      if (!userRecordPJ) {
        const nomeClientePJ = (
          body.Customer?.name        || body.Customer?.full_name ||
          body.Order?.Customer?.name || data?.customer?.name || ''
        ).trim();
        if (!nomeClientePJ) {
          console.warn(`[kiwify] Auto-criação PJ impossível — nome ausente para: ${maskEmail(email)}`);
          res.status(200).json({ ok: false, msg: 'Nome ausente para auto-criação PJ.' });
          return;
        }
        if (email.toLowerCase() === ADMIN_MASTER_EMAIL.toLowerCase()) {
          console.error(`[kiwify] Tentativa de auto-criação PJ bloqueada para e-mail admin.`);
          errors.report(new Error('[kiwify] Tentativa de auto-criação PJ com e-mail admin'));
          res.status(200).json({ ok: false, msg: 'Operação não permitida.' });
          return;
        }
        const senhaPJ = Math.random().toString(36).slice(-8) + 'Aa1!';
        userRecordPJ = await admin.auth().createUser({ email, password: senhaPJ, displayName: nomeClientePJ });
        try {
          await sendEmail({ to: email, subject: 'Bem-vinda ao Dashboard PJ', html: emailBoasVindas(_primeiroNome(nomeClientePJ), 'dashboard-pj') });
        } catch (err) {
          console.error(`[kiwify] Falha no e-mail de boas-vindas PJ para ${maskEmail(email)}:`, err.message);
        }
        acaoPJ = 'pj_avulso_criado';
      } else {
        if (userRecordPJ.disabled) await admin.auth().updateUser(userRecordPJ.uid, { disabled: false });
        const pjRefAvulso = db.collection('contasPJ').doc(userRecordPJ.uid);
        if ((await pjRefAvulso.get()).exists) await pjRefAvulso.update({ ativo: true });
        acaoPJ = 'pj_avulso_confirmado';
      }
      console.log(`[kiwify] ✅ ${acaoPJ}: ${maskEmail(email)}`);
      res.status(200).json({ ok: true, acao: acaoPJ, uid: userRecordPJ.uid });
      return;
    }

    // Busca mentorada pelo e-mail
    const mentSnap = await db.collection('mentoradas')
      .where('email', '==', email).limit(1).get();

    // ── AUTO-CRIAÇÃO: compra nova, mentorada não existe ainda ─────────────────
    // Produto que o nome não identifica: antes virava conta de mentoria completa
    // e sem prazo. Agora não cria nada e avisa a Flávia para liberar à mão
    // (pedido 04/12/2026, item 3 do plano Raio-X).
    if (mentSnap.empty && !produtoCodigo) {
      console.warn(`[kiwify] Produto não identificado ("${nomeProduto}") — conta NÃO criada: ${maskEmail(email)}`);
      try {
        await sendEmail({
          to: ADMIN_EMAIL,
          subject: 'Kiwify: compra de produto não reconhecido (conta não criada)',
          html: `<p>Chegou uma compra aprovada de um produto que o Dashboard não reconhece pelo nome, então nenhuma conta foi criada.</p>
            <p><strong>Produto:</strong> ${_semTagHtml(nomeProduto) || '(sem nome)'}<br>
            <strong>E-mail da cliente:</strong> ${_semTagHtml(email)}<br>
            <strong>Valor:</strong> R$ ${Number(valorRecebido || 0).toFixed(2)}</p>
            <p>Se ela deve ter acesso, crie a conta pelo admin. Se o produto é novo, me avise para incluir o nome no reconhecimento.</p>`,
        });
      } catch (err) {
        console.error('[kiwify] Falha no aviso de produto não reconhecido:', err.message);
      }
      res.status(200).json({ ok: false, msg: 'Produto não reconhecido; conta não criada.' });
      return;
    }
    if (mentSnap.empty) {
      const nomeCliente = (
        body.Customer?.name        || body.Customer?.full_name ||
        body.Order?.Customer?.name || data?.customer?.name || ''
      ).trim();

      if (!nomeCliente) {
        console.warn(`[kiwify] Auto-criação impossível — nome ausente para: ${maskEmail(email)}`);
        res.status(200).json({ ok: false, msg: 'Mentorada não encontrada e nome ausente no payload.' });
        return;
      }

      // Protege conta admin de ser recriada via webhook
      if (email.toLowerCase() === ADMIN_MASTER_EMAIL.toLowerCase()) {
        console.error(`[kiwify] Tentativa de auto-criação bloqueada para e-mail admin.`);
        errors.report(new Error('[kiwify] Tentativa de auto-criação com e-mail admin'));
        res.status(200).json({ ok: false, msg: 'Operação não permitida.' });
        return;
      }

      console.log(`[kiwify] 🆕 Auto-criando mentorada: (${maskEmail(email)})`);

      // 1. Firebase Auth
      const senha = Math.random().toString(36).slice(-8) + 'Aa1!';
      const userRecord = await admin.auth().createUser({ email, password: senha, displayName: nomeCliente });
      const novoUid = userRecord.uid;

      // 2. Planilha no Drive (falha não bloqueia o acesso)
      let sheetId = null;
      try {
        sheetId = await provisionar(nomeCliente, DRIVE_FOLDER_ID);
      } catch (err) {
        console.error(`[kiwify] Falha ao provisionar planilha para ${email}:`, err.message);
      }

      // 3. Flags de produto
      const PRODUTOS_COMBO_PJ = ['combo_pj_pf', 'combo_pj_pf_clube'];
      const produtoParaFS = (produtoCodigo === 'combo' || PRODUTOS_COMBO_PJ.includes(produtoCodigo)) ? 'dashboard' : (produtoCodigo || 'mentoria');
      const flagsNovaM   = { status: 'ativa' };
      if (produtoCodigo === 'dashboard' || produtoCodigo === 'combo' || PRODUTOS_COMBO_PJ.includes(produtoCodigo)) flagsNovaM.assinaturaDashboard = true;
      if (produtoCodigo === 'clube'     || produtoCodigo === 'combo' || produtoCodigo === 'combo_pj_pf_clube')    flagsNovaM.assinaturaClube     = true;

      // dataExpiracao para produtos recorrentes
      // Detecta anual pelo valor: >= R$500 após conversão de centavos = plano anual
      if (['dashboard', 'clube', 'combo', 'combo_pj_pf', 'combo_pj_pf_clube'].includes(produtoCodigo)) {
        const ehAnual = valorRecebido >= 500;
        const exp = new Date();
        if (ehAnual) exp.setFullYear(exp.getFullYear() + 1);
        else         exp.setMonth(exp.getMonth() + 1);
        flagsNovaM.dataExpiracao = exp.toISOString().slice(0, 10);
        console.log(`[kiwify] dataExpiracao nova mentorada: ${ehAnual ? 'anual' : 'mensal'} → ${flagsNovaM.dataExpiracao} (R$${valorRecebido})`);
      }

      // Raio-X: degustação de 30 dias no módulo Orçamento — pagamento único, sem
      // assinatura recorrente. Expira sozinho via verificarExpiracoes (mesmo cron
      // que já bloqueia dashboard/clube vencidos), a menos que a cliente assine o
      // Dashboard completo depois (assinaturaDashboard: true passa a manter acesso).
      if (produtoEspecifico === 'raiox') {
        const exp = new Date();
        exp.setDate(exp.getDate() + 30);
        flagsNovaM.dataExpiracao = exp.toISOString().slice(0, 10);
        flagsNovaM.nivelAcesso   = 'raio-x'; // gate de UI: só módulo Orçamento liberado
        console.log(`[kiwify] dataExpiracao nova mentorada (degustação Raio-X, 30 dias) → ${flagsNovaM.dataExpiracao}`);
      }

      // 4. Documento Firestore
      await db.collection('mentoradas').doc(novoUid).set({
        nome:              nomeCliente,
        email,
        produto:           produtoParaFS,
        produtoEspecifico: produtoEspecifico || null,
        valorMensal:       valorRecebido || 0,
        formaPagamento:    'kiwify',
        inicio:            new Date().toISOString().slice(0, 7),
        sheetId,
        criadoViaKiwify:   true,
        criadoEm:          admin.firestore.FieldValue.serverTimestamp(),
        // Telefone da compra (antes ia só para a esteira e se perdia; 30/11/2026).
        telefone: (body.Customer?.mobile_phone || body.Customer?.phone || data?.customer?.phone || '').replace(/\D/g, '') || null,
        ...flagsNovaM,
      });

      // 5. Criar contrato recorrente + primeira cobrança já paga
      const contratoRef = db.collection('mentoradas').doc(novoUid).collection('contratos').doc();
      await contratoRef.set({
        produto:        produtoCodigo || 'mentoria',
        tipo:           'recorrente',
        periodicidade:  'mensal',
        valorTotal:     valorRecebido,
        formaPagamento: 'kiwify',
        status:         'ativo',
        criadoEm:       admin.firestore.FieldValue.serverTimestamp(),
      });

      await db.collection('cobrancas').add({
        uidMentorada:   novoUid,
        nomeAluna:      nomeCliente,
        emailAluna:     email,
        contratoId:     contratoRef.id,
        produto:        produtoCodigo || 'mentoria',
        tipo:           'recorrente',
        periodicidade:  'mensal',
        numero:         1,
        valor:          valorRecebido,
        vencimento:     dataPagamento,
        pago:           true,
        dataPagamento,
        valorRecebido,
        formaPagamento: 'kiwify',
        cancelada:      false,
      });

      // 6. E-mail de boas-vindas (falha não bloqueia)
      try {
        const link = await admin.auth().generatePasswordResetLink(email, {
          url: 'https://dashboard.flaviaschusciman.com/login.html',
        });
        const contextoBoasVindas = produtoEspecifico === 'raiox' ? 'raio-x' : 'mentoria';
        const assuntoBoasVindas  = contextoBoasVindas === 'raio-x'
          ? 'Bem-vinda ao seu Raio-X Financeiro'
          : 'Bem-vinda ao Dashboard Trilogia';
        await sendEmail({ to: email, subject: assuntoBoasVindas, html: emailBoasVindas(_primeiroNome(nomeCliente), contextoBoasVindas) });
      } catch (err) {
        console.error(`[kiwify] Falha no e-mail de boas-vindas para ${maskEmail(email)}:`, err.message);
      }

      console.log(`[kiwify] ✅ Mentorada criada via compra Kiwify (uid: ${novoUid})`);

      // Esteira pós-venda para produtos de entrada (ebook / curso)
      const telefoneNovo = (
        body.Customer?.mobile_phone || body.Customer?.phone ||
        data?.customer?.phone || ''
      ).replace(/\D/g, '');
      acionarEsteiraPosVenda({
        email, nome: nomeCliente, telefone: telefoneNovo,
        produto: produtoCodigo, produtoEspecifico, dataPagamento,
      }).catch(err => console.error('[kiwify] Erro na esteira pós-venda (nova):', err.message));

      res.status(200).json({ ok: true, acao: 'criada', uid: novoUid, nome: nomeCliente, produto: produtoCodigo });
      return;
    }
    // ── FIM AUTO-CRIAÇÃO ──────────────────────────────────────────────────────

    let uidMentorada = mentSnap.docs[0].id;

    // Combos PJ+PF tratados à parte do sistema de cobranças (mesmo racional
    // do dashboard_pj acima): a primeira compra de um produto novo nunca tem
    // cobrança pendente correspondente, e o fallback abaixo pegaria a
    // cobrança pendente mais antiga de QUALQUER produto por engano.
    if (produtoCodigo === 'combo_pj_pf' || produtoCodigo === 'combo_pj_pf_clube') {
      const updatesCombo = { assinaturaDashboard: true };
      if (produtoCodigo === 'combo_pj_pf_clube') updatesCombo.assinaturaClube = true;
      const mDocCombo  = await db.collection('mentoradas').doc(uidMentorada).get();
      const mDataCombo = mDocCombo.data() || {};
      if (mDataCombo.status === 'inativa' || mDataCombo.status === 'alerta') updatesCombo.status = 'ativa';
      if (mDataCombo.status === 'alerta') {
        updatesCombo.alertaSince          = admin.firestore.FieldValue.delete();
        updatesCombo.alertaEmailsEnviados = admin.firestore.FieldValue.delete();
      }
      const ehAnualCombo = valorRecebido >= 500;
      const expCombo = new Date();
      if (ehAnualCombo) expCombo.setFullYear(expCombo.getFullYear() + 1);
      else              expCombo.setMonth(expCombo.getMonth() + 1);
      updatesCombo.dataExpiracao = expCombo.toISOString().slice(0, 10);
      await db.collection('mentoradas').doc(uidMentorada).update(updatesCombo);

      const authUserCombo = await admin.auth().getUser(uidMentorada).catch(() => null);
      if (authUserCombo && authUserCombo.disabled) {
        await admin.auth().updateUser(uidMentorada, { disabled: false });
      }

      const pjRefComboExist = db.collection('contasPJ').doc(uidMentorada);
      if ((await pjRefComboExist.get()).exists) await pjRefComboExist.update({ ativo: true });

      console.log(`[kiwify] ✅ ${produtoCodigo} confirmado: ${maskEmail(email)} | exp: ${updatesCombo.dataExpiracao}`);
      res.status(200).json({ ok: true, acao: produtoCodigo, uid: uidMentorada });
      return;
    }

    // ── Plano Raio-X (conta já existente) ────────────────────────────────────
    // Antes de 30/11/2026 esses dois casos caíam na busca de cobrança pendente,
    // não achavam nada e voltavam sem liberar: quem estava no Raio-X pagava a
    // assinatura de R$67 e continuava travada (ou bloqueada, se já tinha vencido).
    const mDataExist = mentSnap.docs[0].data() || {};
    const _reativarAuth = async () => {
      const u = await admin.auth().getUser(uidMentorada).catch(() => null);
      if (u && u.disabled) await admin.auth().updateUser(uidMentorada, { disabled: false });
    };
    const _registrarCompraPaga = async (produto, periodicidade) => {
      const ctrRef = db.collection('mentoradas').doc(uidMentorada).collection('contratos').doc();
      await ctrRef.set({
        produto, tipo: 'recorrente', periodicidade, valorTotal: valorRecebido,
        formaPagamento: 'kiwify', status: 'ativo',
        criadoEm: admin.firestore.FieldValue.serverTimestamp(),
      });
      await db.collection('cobrancas').add({
        uidMentorada, nomeAluna: mDataExist.nome || '', emailAluna: email,
        contratoId: ctrRef.id, produto, tipo: 'recorrente', periodicidade, numero: 1,
        valor: valorRecebido, vencimento: dataPagamento, pago: true, dataPagamento,
        valorRecebido, formaPagamento: 'kiwify', cancelada: false,
      });
    };

    // (a) Quem está no Raio-X assina o Dashboard (R$67) ou o Combo: mesma conta,
    //     mesmos dados, só libera o resto e tira o limite de 30 dias.
    if ((produtoCodigo === 'dashboard' || produtoCodigo === 'combo') && mDataExist.nivelAcesso === 'raio-x') {
      const ehAnualUp = valorRecebido >= 500;
      const expUp = new Date();
      if (ehAnualUp) expUp.setFullYear(expUp.getFullYear() + 1);
      else           expUp.setMonth(expUp.getMonth() + 1);
      const upd = {
        assinaturaDashboard: true,
        nivelAcesso:         admin.firestore.FieldValue.delete(),
        status:              'ativa',
        dataExpiracao:       expUp.toISOString().slice(0, 10),
        produto:             'dashboard',
        upgradeRaioXEm:      dataPagamento,
      };
      if (produtoCodigo === 'combo') upd.assinaturaClube = true;
      await db.collection('mentoradas').doc(uidMentorada).update(upd);
      await _reativarAuth();
      await _registrarCompraPaga(produtoCodigo, ehAnualUp ? 'anual' : 'mensal');
      console.log(`[kiwify] ✅ Upgrade Raio-X → ${produtoCodigo}: ${maskEmail(email)} | exp: ${upd.dataExpiracao}`);
      res.status(200).json({ ok: true, acao: 'upgrade_raiox', uid: uidMentorada });
      return;
    }

    // (b) Conta existente compra o Raio-X. Se já tem acesso completo e ativo
    //     (assinante ou mentoria em dia), não rebaixa nada. Se a conta está
    //     parada, reabre com o plano Raio-X por 30 dias, com os dados de antes.
    if (produtoEspecifico === 'raiox') {
      const jaTemAcesso = mDataExist.assinaturaDashboard === true
        || (mDataExist.status !== 'inativa' && mDataExist.nivelAcesso !== 'raio-x');
      if (jaTemAcesso) {
        console.log(`[kiwify] Raio-X comprado por conta que já tem acesso completo — sem mudança: ${maskEmail(email)}`);
        res.status(200).json({ ok: true, acao: 'raiox_ja_tem_acesso', uid: uidMentorada });
        return;
      }
      const expRx = new Date();
      expRx.setDate(expRx.getDate() + 30);
      await db.collection('mentoradas').doc(uidMentorada).update({
        nivelAcesso:   'raio-x',
        status:        'ativa',
        dataExpiracao: expRx.toISOString().slice(0, 10),
      });
      await _reativarAuth();
      await _registrarCompraPaga('ebook', 'mensal');
      console.log(`[kiwify] ✅ Raio-X (30 dias) reaberto em conta existente: ${maskEmail(email)} | exp: ${expRx.toISOString().slice(0, 10)}`);
      res.status(200).json({ ok: true, acao: 'raiox_reaberto', uid: uidMentorada });
      return;
    }

    // Busca cobranças pendentes desta mentorada
    let query = db.collection('cobrancas')
      .where('uidMentorada', '==', uidMentorada)
      .where('pago', '==', false);

    const cobsSnap = await query.get();
    let cobrancas = cobsSnap.docs
      .map(d => ({ id: d.id, ...d.data() }))
      .filter(c => !c.cancelada);

    // Filtra por produto se identificado
    if (produtoCodigo) {
      const filtrado = cobrancas.filter(c => c.produto === produtoCodigo);
      if (filtrado.length > 0) cobrancas = filtrado;
    }

    if (!cobrancas.length) {
      console.warn(`[kiwify] Nenhuma cobrança pendente para: ${email}`);
      res.status(200).json({ ok: false, msg: 'Nenhuma cobrança pendente encontrada.' });
      return;
    }

    // Prefere cobrança do mês atual, senão pega a mais antiga
    const hoje = new Date();
    const mesAtual = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}`;
    const doMes = cobrancas.filter(c => c.vencimento && c.vencimento.startsWith(mesAtual));
    const alvo = (doMes.length > 0 ? doMes : cobrancas)
      .sort((a, b) => (a.vencimento || '').localeCompare(b.vencimento || ''))[0];

    // Registra pagamento (mesma lógica de pagarParcela)
    const cobRef = db.collection('cobrancas').doc(alvo.id);
    await cobRef.update({
      pago: true,
      dataPagamento,
      valorRecebido: valorRecebido || alvo.valor,
      formaPagamento: 'kiwify',
    });

    // Atualiza flags de acesso conforme produto pago
    const ehClubePag     = produtoCodigo === 'clube'     || produtoCodigo === 'combo';
    const ehDashboardPag = produtoCodigo === 'dashboard' || produtoCodigo === 'combo';
    if (ehClubePag || ehDashboardPag) {
      const mDoc = await db.collection('mentoradas').doc(uidMentorada).get();
      const mData = mDoc.data() || {};
      const updates = {};
      if (ehClubePag)     updates.assinaturaClube     = true;
      if (ehDashboardPag) updates.assinaturaDashboard = true;
      if (mData.status === 'inativa' || mData.status === 'alerta') updates.status = 'ativa';
      // Limpa flags de alerta ao regularizar pagamento
      if (mData.status === 'alerta') {
        updates.alertaSince         = admin.firestore.FieldValue.delete();
        updates.alertaEmailsEnviados = admin.firestore.FieldValue.delete();
      }
      await db.collection('mentoradas').doc(uidMentorada).update(updates);
      // Desbloqueia no Auth se estava desabilitada
      const authUser = await admin.auth().getUser(uidMentorada).catch(() => null);
      if (authUser && authUser.disabled) {
        await admin.auth().updateUser(uidMentorada, { disabled: false });
        console.log(`[kiwify] ✅ Acesso reativado (${produtoCodigo}): ${maskEmail(email)}`);
      }
    }

    // Recorrente: gera próxima cobrança
    if (alvo.tipo === 'recorrente') {
      const proxVenc = proximoVencimento(alvo.vencimento, alvo.periodicidade);
      await db.collection('cobrancas').add({
        uidMentorada, nomeAluna: alvo.nomeAluna, emailAluna: alvo.emailAluna,
        contratoId: alvo.contratoId, produto: alvo.produto,
        formaPagamento: 'kiwify', tipo: 'recorrente',
        periodicidade: alvo.periodicidade,
        numero: alvo.numero + 1, total: alvo.total,
        valor: alvo.valor, vencimento: proxVenc,
        pago: false, dataPagamento: null, valorRecebido: null,
        criadoEm: admin.firestore.FieldValue.serverTimestamp(),
      });
      if (PRODUTOS_RECORRENTES.includes(alvo.produto)) {
        await db.collection('mentoradas').doc(uidMentorada).update({ dataExpiracao: proxVenc });
      }
    }

    // Parcelado: verifica se quita o contrato
    if (alvo.tipo === 'parcelado') {
      const abertas = await db.collection('cobrancas')
        .where('contratoId', '==', alvo.contratoId)
        .where('pago', '==', false).get();
      if (abertas.empty) {
        await db.collection('mentoradas').doc(uidMentorada)
          .collection('contratos').doc(alvo.contratoId)
          .update({ status: 'quitado' });
      }
    }

    console.log(`[kiwify] ✅ Pagamento registrado: ${maskEmail(email)} | cobrança ${alvo.id} | R$${valorRecebido || alvo.valor}`);

    // Esteira pós-venda para produtos de entrada (ebook / curso) — mentorada existente
    const telefoneMent = (() => {
      const mDoc = mentSnap.docs[0]?.data();
      return (mDoc?.telefone || '').replace(/\D/g, '');
    })();
    const nomeMent = mentSnap.docs[0]?.data()?.nome || '';
    acionarEsteiraPosVenda({
      email, nome: nomeMent, telefone: telefoneMent,
      produto: produtoCodigo, produtoEspecifico, dataPagamento,
    }).catch(err => console.error('[kiwify] Erro na esteira pós-venda (existente):', err.message));

    res.status(200).json({ ok: true, cobrancaId: alvo.id });

  } catch (err) {
    console.error('[kiwify] Erro interno:', err);
    if (travaPedidoRef) await travaPedidoRef.delete().catch(() => {});
    res.status(500).json({ ok: false, error: err.message });
  }
});

/**
 * Retorna cobranças filtradas por mês/ano (hub financeiro).
 * Opcionalmente filtra por uid de mentorada.
 */
exports.getCobrancas = onCall({}, async (request) => {
  requireAdmin(request);
  const { mes, ano, uid } = request.data;
  if (!mes || !ano) throw new HttpsError('invalid-argument', 'mes e ano são obrigatórios.');

  const mm     = String(mes).padStart(2, '0');
  const inicio = `${ano}-${mm}-01`;
  const fim    = `${ano}-${mm}-31`;

  // Firestore não permite filtros de desigualdade em dois campos distintos.
  // Filtramos 'cancelada' em memória depois de buscar por 'vencimento'.
  let q = uid
    ? db.collection('cobrancas')
        .where('uidMentorada', '==', uid)
        .where('vencimento', '>=', inicio)
        .where('vencimento', '<=', fim)
        .orderBy('vencimento')
    : db.collection('cobrancas')
        .where('vencimento', '>=', inicio)
        .where('vencimento', '<=', fim)
        .orderBy('vencimento');

  const snap = await q.get();
  return snap.docs
    .map(d => ({ id: d.id, ...d.data() }))
    .filter(c => c.cancelada !== true);
});

/**
 * Notificação diária de cobranças com vencimento hoje.
 * Enviada para a Flávia às 8h (horário de Brasília = 11h UTC).
 */
exports.notifCobrancasDia = onSchedule(
  { schedule: '0 8 * * *', timeZone: 'America/Sao_Paulo', secrets: ['GMAIL_APP_PASSWORD'] },
  async () => {
  if (await jaExecutouHoje('notifCobrancasDia')) return;
  const hoje = new Date().toISOString().slice(0, 10);

  const snap = await db.collection('cobrancas')
    .where('vencimento', '==', hoje)
    .where('pago', '==', false)
    .get();

  if (snap.empty) return;

  const cobrancas = snap.docs
    .map(d => d.data())
    .filter(c => !c.cancelada);

  if (!cobrancas.length) return;

  await sendEmail({
    to:      ADMIN_EMAIL,
    subject: `Cobranças de hoje — ${hoje}`,
    html:    emailCobrancasDia(cobrancas),
  });
  await marcarEnviado('notifCobrancasDia');
});

/**
 * Notificação diária de aniversariantes do dia — ativas E inativas (pedido
 * Flávia 09/09/2026, mesmo tratamento do notifCobrancasDia). Enviada pra
 * Flávia às 8h. Sem filtro de status: quem não é mais ativa continua
 * merecendo o lembrete de aniversário.
 */
/**
 * Texto de WhatsApp de aniversário. Mesma regra de conteúdo dos e-mails
 * (emailAniversarioAtiva/Inativa em mailer.js): inativa leva o gancho de
 * evoluir os pilares do plano, sem falar em "voltar".
 */
function mensagemWhatsappAniversario(nome, inativa) {
  if (inativa) {
    return `Feliz aniversário, ${nome}! 🎂 Lembrei de você hoje. Desejo um ano de clareza e boas decisões pra sua vida financeira. E se um dia fizer sentido evoluir os pilares do seu plano, a porta continua aberta. Abraço da Flávia.`;
  }
  return `Feliz aniversário, ${nome}! 🎉 Passando só pra desejar um ano novo de muita clareza e liberdade pra você. Abraço grande da Flávia.`;
}

exports.notifAniversarioDia = onSchedule(
  { schedule: '0 8 * * *', timeZone: 'America/Sao_Paulo', secrets: ['GMAIL_APP_PASSWORD', sZapiId, sZapiToken, sZapiClient] },
  async () => {
  if (await jaExecutouHoje('notifAniversarioDia')) return;

  const agora = new Date();
  const mes = agora.getMonth() + 1, dia = agora.getDate();

  const snap = await db.collection('mentoradas').get();
  const aniversariantes = snap.docs
    .map(d => ({ uid: d.id, ...d.data() }))
    .filter(m => m.dataNascimento)
    .filter(m => {
      const [, mNasc, dNasc] = String(m.dataNascimento).slice(0, 10).split('-').map(Number);
      return mNasc === mes && dNasc === dia;
    });

  if (!aniversariantes.length) return;

  // 1) Aviso interno pra Flávia — inalterado.
  await sendEmail({
    to:      ADMIN_EMAIL,
    subject: `🎂 Aniversário hoje — ${aniversariantes.map(m => m.nome).join(', ')}`,
    html:    emailAniversarioDia(aniversariantes),
  });

  // 2) Parabéns pra cada aniversariante (achado/pedido 16/09/2026) — e-mail
  //    sempre que houver endereço; WhatsApp só se houver telefone e a
  //    instância Z-API estiver conectada. Texto muda por status: 'inativa'
  //    leva o gancho de evoluir os pilares do plano; qualquer outro status
  //    (ativa, alerta) usa a versão de quem já está acompanhando.
  const zapiId     = sZapiId.value();
  const zapiToken  = sZapiToken.value();
  const zapiClient = sZapiClient.value();
  let zapi = null;
  if (zapiId && zapiToken) {
    const candidato = new ZApiClient(zapiId, zapiToken, zapiClient);
    const conectado = await candidato.verificarConexao().catch(() => false);
    if (conectado) zapi = candidato;
    else console.warn('[notifAniversarioDia] Z-API desconectada — pulando WhatsApp, e-mails seguem normalmente.');
  }

  for (const m of aniversariantes) {
    const nome      = _nomeTratamento(m, 'você');
    const ehInativa = m.status === 'inativa';

    if (m.email) {
      const html = ehInativa ? emailAniversarioInativa(nome) : emailAniversarioAtiva(nome);
      await sendEmail({ to: m.email, subject: `Feliz aniversário, ${nome}! 🎂`, html })
        .catch(err => console.error(`[notifAniversarioDia] Falha ao enviar e-mail de aniversário (uid=${m.uid}):`, err.message));
    }

    if (zapi && m.telefone) {
      await zapi.enviarTexto(m.telefone, mensagemWhatsappAniversario(nome, ehInativa))
        .catch(err => console.error(`[notifAniversarioDia] Falha ao enviar WhatsApp de aniversário (uid=${m.uid}):`, err.message));
    }
  }

  await marcarEnviado('notifAniversarioDia');
});

// ─── IMPOSTOS PREVISTOS (admin.html) ──────────────────────────────────────────
// Provisionamento de tributos a partir do valor de notas fiscais emitidas
// (23/07/2026, Flávia: hoje controla isso numa planilha à parte, quer trazer
// pra dentro do Financeiro do admin). Duas peças cadastráveis:
//   - tributosConfig: as regras (nome, tipo 'percentual'|'fixo', percentual OU
//     valorFixo, dia de vencimento, defasagem em meses entre a competência e o
//     vencimento). Cadastrada uma vez, revisada com a contadora.
//   - notasEmitidas: lançamento manual de cada nota emitida (valor + competência).
// Toda vez que uma nota é salva/removida, os tributos 'percentual' da mesma
// competência são recalculados automaticamente sobre a SOMA das notas do mês
// (impostosPrevistos, origem:'auto'). Os 'fixo' (ex: IRPJ/CSLL de Lucro
// Presumido, que não é % direto sobre a nota) são criados uma vez por
// competência com o valor padrão da config, mas se a usuária editar o valor
// manualmente (editarValorImpostoPrevisto) ele vira origem:'manual' e para de
// ser sobrescrito nas próximas regerações — mesma lógica pra qualquer linha já
// marcada como paga, nunca mexe de novo.

/**
 * A competência (mes/ano) cai dentro da vigência do tributo?
 * (achado 10/09/2026, Flávia: vai trocar o regime da empresa na virada do
 * exercício — Presumido→Simples a partir de janeiro do ano seguinte, e o
 * inverso pode acontecer depois. `ativo` sozinho não tinha noção de tempo:
 * editar uma nota de um mês antigo DEPOIS da troca recalculava aquele mês
 * com as alíquotas novas, corrompendo o histórico. Cada tributo agora tem
 * vigência — início (ausente = desde sempre) e fim (ausente/null = sem
 * previsão de encerrar). Tributo legado sem nenhum campo de vigência =
 * sempre vigente, nada trava.) `ativo` continua existindo, como pausa
 * manual independente de data.
 */
function _tributoVigenteEm(trib, mes, ano) {
  const comp = ano * 12 + (mes - 1);
  if (trib.vigenciaInicioAno) {
    const ini = trib.vigenciaInicioAno * 12 + ((trib.vigenciaInicioMes || 1) - 1);
    if (comp < ini) return false;
  }
  if (trib.vigenciaFimAno) {
    const fim = trib.vigenciaFimAno * 12 + ((trib.vigenciaFimMes || 12) - 1);
    if (comp > fim) return false;
  }
  return true;
}

/** Converte competência (mes/ano) + regra (dia, defasagem) em data de vencimento ISO. */
function _competenciaParaVencimento(mes, ano, dia, defasagemMeses) {
  let m = mes + (defasagemMeses || 0);
  let a = ano;
  while (m > 12) { m -= 12; a++; }
  while (m < 1)  { m += 12; a--; }
  const ultimoDiaMes = new Date(a, m, 0).getDate();
  const diaFinal = Math.min(dia, ultimoDiaMes);
  return `${a}-${String(m).padStart(2, '0')}-${String(diaFinal).padStart(2, '0')}`;
}

/**
 * Último dia útil (seg-sex, sem feriados) de um mês — usado pro vencimento
 * de DARF trimestral (IRPJ/CSLL Lucro Presumido), que a Receita define como
 * "último dia útil do mês seguinte ao trimestre". Não considera feriados
 * nacionais/municipais (só fins de semana) — ajuste manual na tela se cair
 * num feriado (achado 23/07/2026, pedido da Flávia pra separar tributos
 * mensais dos trimestrais em vez de provisionar tudo por mês).
 */
function _ultimoDiaUtilISO(ano, mes) {
  const d = new Date(ano, mes, 0); // dia 0 do mês seguinte = último dia do mês atual
  while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() - 1); // domingo=0, sábado=6
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Trimestre (1-4) de um mês, e o mês/ano de vencimento (mês seguinte ao trimestre). */
function _trimestreDoMes(mes) { return Math.ceil(mes / 3); }
function _mesesDoTrimestre(trimestre) { return [trimestre * 3 - 2, trimestre * 3 - 1, trimestre * 3]; }
function _vencimentoTrimestral(ultimoMesTrimestre, ano) {
  let m = ultimoMesTrimestre + 1, a = ano;
  if (m > 12) { m = 1; a++; }
  return _ultimoDiaUtilISO(a, m);
}

// Retrofit 24/07/2026 (auditoria de segurança, item 1 do plano de ação): as
// 3 coleções deste módulo ganharam campo `uid` pra segregar por conta —
// pré-requisito pro Dashboard PJ, que vai expor essas mesmas funções a
// contas de mentoradas, não só à Flávia via admin. Toda leitura/escrita
// abaixo agora filtra/grava por uid; sem isso, uma conta enxergaria dado da
// outra (Firestore rules não protegem essas coleções — o client nunca
// acessa Firestore direto neste projeto, a segurança é 100% nos guards
// destas Cloud Functions).
async function _regerarImpostosPrevistos(uid, mes, ano) {
  const tributosSnap = await db.collection('tributosConfig')
    .where('uid', '==', uid).where('ativo', '==', true).get();
  const todosAtivos = tributosSnap.docs.map(d => ({ id: d.id, ...d.data() }));
  // Só entra no cálculo desta competência o tributo cuja vigência cobre o
  // mês/ano DA NOTA (achado 10/09/2026, ver _tributoVigenteEm) — nunca a
  // configuração de hoje. É isso que protege o histórico quando a Flávia
  // troca de regime e depois edita/corrige uma nota de um mês antigo.
  const tributos = todosAtivos.filter(t => _tributoVigenteEm(t, mes, ano));
  // ids de tributos ativos que NÃO valem nesta competência — usados só pra
  // limpar linha 'auto' fantasma (ex: alguém encurtou a vigência à mão de um
  // mês que já tinha provisão gerada). No fluxo normal de troca por exercício
  // isso nunca dispara: janeiro futuro não tem nota nem linha ainda.
  const idsNaoVigentes = new Set(
    todosAtivos.filter(t => !_tributoVigenteEm(t, mes, ano)).map(t => t.id)
  );
  if (!tributos.length && !idsNaoVigentes.size) return;

  // Linha mensal — TODO tributo (mensal ou trimestral) continua gerando sua
  // provisão de referência sobre a nota do próprio mês, sem mudança nenhuma
  // (pedido explícito da Flávia, achado 23/07/2026: quer manter os valores
  // mensais de todos, com somatório, e ADICIONAR a provisão trimestral —
  // não substituir).
  const notasSnap  = await db.collection('notasEmitidas')
    .where('uid', '==', uid).where('mes', '==', mes).where('ano', '==', ano).get();
  // Notas 'legado' (venda antiga sem nota, recriada só pra pendurar parcelas
  // futuras em Contas a Receber — achado 31/07/2026) nunca entram em
  // faturamento pra imposto: a venda já aconteceu e já foi tributada no
  // passado, contar de novo geraria imposto fantasma sobre dinheiro antigo.
  const totalNotas = notasSnap.docs.filter(d => !d.data().legado).reduce((s, d) => s + (d.data().valor || 0), 0);

  const existentesSnap = await db.collection('impostosPrevistos')
    .where('uid', '==', uid).where('mes', '==', mes).where('ano', '==', ano).get();
  const existentesPorTributo = {};
  existentesSnap.docs.forEach(d => { existentesPorTributo[d.data().tributoId] = { id: d.id, ...d.data() }; });

  const batch = db.batch();
  // Limpa linha 'auto' de tributo que deixou de valer nesta competência (ver
  // idsNaoVigentes acima) — só as ainda não pagas e sem ajuste manual; linha
  // de trimestre acumulado (tem `.trimestre`) é gerida em _regerarProvisaoTrimestral.
  existentesSnap.docs.forEach(d => {
    const l = d.data();
    if (idsNaoVigentes.has(l.tributoId) && l.origem === 'auto' && !l.pago && !l.trimestre) {
      batch.delete(d.ref);
    }
  });
  // Anual (ex: TFE) não tem "competência" mensal — não depende de notas, não
  // entra nesse loop (ver _regerarTributoAnual, disparado só quando o
  // tributo é salvo/editado, achado 25/07/2026: TFE é valor fixo pago 1x por
  // ano, sem relação com o mês em que uma nota foi emitida).
  for (const trib of tributos.filter(t => t.periodicidade !== 'anual')) {
    const existente = existentesPorTributo[trib.id];
    if (existente?.pago) continue; // já paga — nunca recalcula
    if (trib.tipo === 'fixo' && existente?.origem === 'manual') continue; // valor já ajustado à mão

    const vencimento = _competenciaParaVencimento(mes, ano, trib.diaVencimento, trib.defasagemMeses);
    const valor = trib.tipo === 'percentual'
      ? Math.round(totalNotas * (trib.percentual / 100) * 100) / 100
      : (trib.valorFixo || 0);

    const ref = existente
      ? db.collection('impostosPrevistos').doc(existente.id)
      : db.collection('impostosPrevistos').doc();
    // referenciaTrimestral: true nos tributos 'trimestral' (IRPJ/CSLL) marca
    // que essa linha MENSAL é só informativa (mostra quanto seria sobre a
    // nota do mês) — quem é pago de verdade é a linha trimestral acumulada
    // em _regerarProvisaoTrimestral. Sem isso o KPI de total previsto/a
    // pagar soma a mesma competência duas vezes (achado 24/07/2026, Flávia:
    // "o valor do tri está sendo somado, não é pra somar").
    batch.set(ref, {
      uid, tributoId: trib.id, tributoNome: trib.nome, tipo: trib.tipo,
      mes, ano, vencimento, valor, pago: false, origem: 'auto',
      referenciaTrimestral: trib.periodicidade === 'trimestral',
    }, { merge: true });
  }
  await batch.commit();

  // Linha trimestral extra — só pros tributos marcados periodicidade:'trimestral'
  // (IRPJ/CSLL Lucro Presumido). Acumula as notas dos 3 meses do trimestre e
  // gera UMA linha adicional, com vencimento no último dia útil do mês
  // seguinte ao trimestre — ao lado das 3 linhas mensais de referência que
  // continuam existindo normalmente.
  const trimestrais = tributos.filter(t => t.periodicidade === 'trimestral');
  if (trimestrais.length) {
    await _regerarProvisaoTrimestral(uid, trimestrais, _trimestreDoMes(mes), ano);
  }
}

async function _regerarProvisaoTrimestral(uid, trimestrais, trimestre, ano) {
  const meses = _mesesDoTrimestre(trimestre);
  const ultimoMes = meses[2];

  // Soma as notas dos 3 meses do trimestre — busca por uid+ano (equality-only,
  // não exige índice composto novo) e filtra "mes" em memória, pra não
  // precisar de mais um índice composto.
  const notasSnap = await db.collection('notasEmitidas').where('uid', '==', uid).where('ano', '==', ano).get();
  // Mesma exclusão de notas 'legado' do cálculo mensal (ver comentário lá) —
  // venda antiga não pode gerar provisão trimestral nova.
  const totalNotasTrimestre = notasSnap.docs.reduce((s, d) => {
    const data = d.data();
    if (data.legado) return s;
    return meses.includes(data.mes) ? s + (data.valor || 0) : s;
  }, 0);

  // Guarda a linha trimestral no mês final do trimestre, com uma chave de
  // tributoId virtual ("<id>_tri") pra não colidir com a linha mensal do
  // mesmo tributo nesse mesmo mês (ex: setembro tem a linha mensal normal
  // de IRPJ + a linha trimestral acumulada do 3º tri, lado a lado).
  const existentesSnap = await db.collection('impostosPrevistos')
    .where('uid', '==', uid).where('mes', '==', ultimoMes).where('ano', '==', ano).get();
  const existentesPorChave = {};
  existentesSnap.docs.forEach(d => {
    const data = d.data();
    if (data.trimestre === trimestre) existentesPorChave[data.tributoId] = { id: d.id, ...data };
  });

  const vencimento = _vencimentoTrimestral(ultimoMes, ano);
  const batch = db.batch();
  for (const trib of trimestrais) {
    const chave = `${trib.id}_tri`;
    const existente = existentesPorChave[chave];
    if (existente?.pago) continue;
    if (trib.tipo === 'fixo' && existente?.origem === 'manual') continue;

    const valor = trib.tipo === 'percentual'
      ? Math.round(totalNotasTrimestre * (trib.percentual / 100) * 100) / 100
      : (trib.valorFixo || 0);

    const ref = existente
      ? db.collection('impostosPrevistos').doc(existente.id)
      : db.collection('impostosPrevistos').doc();
    batch.set(ref, {
      uid, tributoId: chave, tributoNome: `${trib.nome} — ${trimestre}º tri/${ano} acumulado`,
      tipo: trib.tipo, mes: ultimoMes, ano, trimestre, vencimento, valor,
      pago: false, origem: 'auto',
    }, { merge: true });
  }
  await batch.commit();
}

// Anual (ex: TFE — Taxa de Fiscalização de Estabelecimentos): valor fixo
// pago 1x por ano, no mês configurado (mesVencimento) — não depende de
// notas emitidas, então não é disparado pelo fluxo de save/delete de nota
// como mensal/trimestral; é gerado aqui, chamado direto no save do próprio
// tributo, sempre pro ano corrente (achado 25/07/2026, Flávia: TFE é anual,
// periodicidade não suportava isso ainda).
async function _regerarTributoAnual(uid, trib, ano) {
  // Vigência: não gera a guia anual de um ano fora do período em que o
  // tributo vale (ex: TFE do regime antigo não deve aparecer no ano em que
  // a empresa já migrou pro regime novo — achado 10/09/2026).
  if (!_tributoVigenteEm(trib, trib.mesVencimento, ano)) return;
  const vencimento = _competenciaParaVencimento(trib.mesVencimento, ano, trib.diaVencimento, 0);
  const existentesSnap = await db.collection('impostosPrevistos')
    .where('uid', '==', uid).where('tributoId', '==', trib.id).where('ano', '==', ano).get();
  const existente = existentesSnap.docs[0];
  if (existente?.data().pago) return; // já paga — nunca recalcula
  if (existente?.data().origem === 'manual') return; // valor já ajustado à mão

  const ref = existente ? existente.ref : db.collection('impostosPrevistos').doc();
  await ref.set({
    uid, tributoId: trib.id, tributoNome: trib.nome, tipo: 'fixo',
    mes: trib.mesVencimento, ano, vencimento, valor: trib.valorFixo || 0,
    pago: false, origem: 'auto',
  }, { merge: true });
}

exports.getTributosConfig = onCall({}, async (request) => {
  const { uid } = request.data;
  requireSelfOrAdmin(request, uid);
  const snap = await db.collection('tributosConfig').where('uid', '==', uid).get();
  // orderBy('ordem') tirado da query (evitaria precisar de índice composto
  // uid+ordem) — ordena em memória, coleção pequena por conta.
  return snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (a.ordem ?? 0) - (b.ordem ?? 0));
});

exports.saveTributoConfig = onCall({}, async (request) => {
  _limparCamposTexto(request.data, ['nome']); // XSS, auditoria 01/10/2026
  const { uid, id, nome, tipo, percentual, valorFixo, diaVencimento, defasagemMeses, mesVencimento, ativo, periodicidade,
          vigenciaInicioMes, vigenciaInicioAno, vigenciaFimMes, vigenciaFimAno } = request.data;
  requireSelfOrAdmin(request, uid);
  if (!nome || typeof nome !== 'string' || !nome.trim())
    throw new HttpsError('invalid-argument', 'nome é obrigatório.');
  if (tipo !== 'percentual' && tipo !== 'fixo')
    throw new HttpsError('invalid-argument', "tipo deve ser 'percentual' ou 'fixo'.");
  if (tipo === 'percentual' && (typeof percentual !== 'number' || percentual < 0 || percentual > 100))
    throw new HttpsError('invalid-argument', 'percentual deve ser um número entre 0 e 100.');
  if (tipo === 'fixo' && (typeof valorFixo !== 'number' || valorFixo < 0))
    throw new HttpsError('invalid-argument', 'valorFixo deve ser um número não-negativo.');
  const dia = Number(diaVencimento);
  if (!Number.isInteger(dia) || dia < 1 || dia > 28)
    throw new HttpsError('invalid-argument', 'diaVencimento deve ser um inteiro entre 1 e 28.');
  const defasagem = Number.isInteger(defasagemMeses) ? defasagemMeses : 0;
  // 'trimestral' (ex: IRPJ/CSLL Lucro Presumido) gera, além da linha mensal
  // de referência de sempre, uma linha extra acumulando as notas dos 3
  // meses do trimestre — ver _regerarProvisaoTrimestral (achado 23/07/2026).
  // 'anual' (ex: TFE) é valor fixo pago 1x por ano — não depende de notas,
  // não tem "competência" mensal, então exige tipo:'fixo' e um mês de
  // vencimento direto em vez de defasagem (achado 25/07/2026).
  if (periodicidade !== 'mensal' && periodicidade !== 'trimestral' && periodicidade !== 'anual')
    throw new HttpsError('invalid-argument', "periodicidade deve ser 'mensal', 'trimestral' ou 'anual'.");
  if (periodicidade === 'anual' && tipo !== 'fixo')
    throw new HttpsError('invalid-argument', "tributo anual só pode ser tipo 'fixo' (não calcula sobre notas).");
  const mesVenc = Number(mesVencimento);
  if (periodicidade === 'anual' && (!Number.isInteger(mesVenc) || mesVenc < 1 || mesVenc > 12))
    throw new HttpsError('invalid-argument', 'mesVencimento deve ser um inteiro entre 1 e 12.');

  // Vigência (achado 10/09/2026, ver _tributoVigenteEm). Início e fim são
  // opcionais e independentes — ausência de início = "vigente desde sempre"
  // (tributo legado nunca trava), ausência de fim = "sem previsão de encerrar".
  // Aceita só o par completo mês+ano; par incompleto vira null (ignora).
  const _parVigencia = (m, a) => {
    const mm = Number(m), aa = Number(a);
    if (!Number.isInteger(mm) || !Number.isInteger(aa)) return { mes: null, ano: null };
    if (mm < 1 || mm > 12) throw new HttpsError('invalid-argument', 'mês de vigência deve ser 1-12.');
    if (aa < 2020 || aa > 2100) throw new HttpsError('invalid-argument', 'ano de vigência deve ser 2020-2100.');
    return { mes: mm, ano: aa };
  };
  const vi = _parVigencia(vigenciaInicioMes, vigenciaInicioAno);
  const vf = _parVigencia(vigenciaFimMes, vigenciaFimAno);
  if (vi.ano && vf.ano && (vf.ano * 12 + vf.mes) < (vi.ano * 12 + vi.mes))
    throw new HttpsError('invalid-argument', 'fim da vigência não pode ser antes do início.');

  const dados = {
    nome: nome.trim().slice(0, 100),
    tipo,
    percentual: tipo === 'percentual' ? percentual : null,
    valorFixo: tipo === 'fixo' ? valorFixo : null,
    diaVencimento: dia,
    defasagemMeses: defasagem,
    periodicidade,
    mesVencimento: periodicidade === 'anual' ? mesVenc : null,
    ativo: ativo !== false,
    vigenciaInicioMes: vi.mes,
    vigenciaInicioAno: vi.ano,
    vigenciaFimMes: vf.mes,
    vigenciaFimAno: vf.ano,
  };

  let tributoId = id;
  if (id) {
    const ref  = db.collection('tributosConfig').doc(id);
    const snap = await ref.get();
    if (!snap.exists) throw new HttpsError('not-found', 'Tributo não encontrado.');
    if (snap.data().uid !== uid) throw new HttpsError('permission-denied', 'Acesso negado.');
    await ref.update(dados);
  } else {
    const countSnap = await db.collection('tributosConfig').where('uid', '==', uid).get();
    dados.uid = uid;
    dados.ordem = countSnap.size;
    const ref = await db.collection('tributosConfig').add(dados);
    tributoId = ref.id;
  }

  if (periodicidade === 'anual' && dados.ativo) {
    // Gera a guia do ano corrente e também a do 1º ano de vigência quando ele
    // é futuro (ex: TFE do regime novo cadastrada agora, valendo a partir do
    // ano que vem) — _regerarTributoAnual ignora anos fora da vigência.
    const anoAtual = new Date().getFullYear();
    const anosAlvo = new Set([anoAtual]);
    if (dados.vigenciaInicioAno && dados.vigenciaInicioAno > anoAtual) anosAlvo.add(dados.vigenciaInicioAno);
    for (const a of anosAlvo) {
      await _regerarTributoAnual(uid, { ...dados, id: tributoId }, a);
    }
  }

  return { id: tributoId, ok: true };
});

exports.deleteTributoConfig = onCall({}, async (request) => {
  const { uid, id } = request.data;
  requireSelfOrAdmin(request, uid);
  if (!id) throw new HttpsError('invalid-argument', 'id é obrigatório.');
  const ref  = db.collection('tributosConfig').doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'Tributo não encontrado.');
  if (snap.data().uid !== uid) throw new HttpsError('permission-denied', 'Acesso negado.');
  await ref.delete();
  // Limpa as linhas de "Provisão do mês" que esse tributo já tinha gerado —
  // sem isso, elas ficam órfãs pra sempre (nada mais referencia tributoId
  // depois que o config some, e _regerarImpostosPrevistos só olha tributos
  // ATIVOS, nunca revisita/apaga linha de um tributo excluído). Só as ainda
  // NÃO pagas — linha já paga é histórico real de pagamento, não deve sumir
  // só porque o cadastro que a gerou foi removido depois (achado 09/08/2026,
  // Flávia: excluiu tributo duplicado, deu F5, duplicidade continuou
  // aparecendo).
  const orfasSnap = await db.collection('impostosPrevistos')
    .where('uid', '==', uid).where('tributoId', '==', id).where('pago', '==', false).get();
  if (!orfasSnap.empty) {
    const batch = db.batch();
    orfasSnap.docs.forEach(d => batch.delete(d.ref));
    await batch.commit();
  }
  return { ok: true, linhasOrfasRemovidas: orfasSnap.size };
});

/**
 * Troca de regime de tributação (achado 10/09/2026, Flávia: vai migrar a
 * empresa de Lucro Presumido pra Simples Nacional na virada do exercício, e
 * o inverso pode acontecer depois). Fluxo guiado da tela "Configurar
 * tributos" (admin.html e impostos-pj.html): a usuária escolhe o ANO em que
 * o regime novo passa a valer (sempre 1º de janeiro — mudança de exercício)
 * e marca quais tributos vigentes hoje devem encerrar. Aqui só fechamos a
 * vigência dos marcados (vigenciaFim = dezembro do ano anterior); o cadastro
 * dos tributos do regime novo é feito depois, pelo formulário normal, com
 * vigenciaInicio pré-preenchido em janeiro do ano escolhido.
 *
 * Não recalcula nada: meses passados continuam com a provisão já
 * materializada em impostosPrevistos, e janeiro do ano novo (que ainda não
 * tem nota) materializa sozinho quando a primeira nota for lançada, já
 * pegando os tributos novos por vigência. Reversão usa esta mesma função.
 */
exports.trocarRegimeTributarioPJ = onCall({}, async (request) => {
  const { uid, anoNovoRegime, novoRegime, tributoIdsEncerrar } = request.data;
  requireSelfOrAdmin(request, uid);

  const anoNovo = Number(anoNovoRegime);
  const anoAtual = new Date().getFullYear();
  if (!Number.isInteger(anoNovo) || anoNovo < anoAtual || anoNovo > 2100)
    throw new HttpsError('invalid-argument', 'anoNovoRegime deve ser o ano atual ou um ano futuro.');
  if (!['mei', 'simples', 'presumido'].includes(novoRegime))
    throw new HttpsError('invalid-argument', "novoRegime deve ser 'mei', 'simples' ou 'presumido'.");
  const ids = Array.isArray(tributoIdsEncerrar) ? tributoIdsEncerrar.filter(x => typeof x === 'string' && x) : [];

  const anoFim = anoNovo - 1;
  const _hojeMoto = new Date();
  const motivoVigenciaFim = `Troca de regime (${String(_hojeMoto.getMonth() + 1).padStart(2, '0')}/${_hojeMoto.getFullYear()})`;
  const encerrados = [];
  if (ids.length) {
    const snaps = await Promise.all(ids.map(id => db.collection('tributosConfig').doc(id).get()));
    const batch = db.batch();
    snaps.forEach((s, i) => {
      if (!s.exists) throw new HttpsError('not-found', `Tributo ${ids[i]} não encontrado.`);
      if (s.data().uid !== uid) throw new HttpsError('permission-denied', 'Acesso negado.');
      const d = s.data();
      batch.update(s.ref, { vigenciaFimMes: 12, vigenciaFimAno: anoFim, vigenciaFimMotivo: motivoVigenciaFim });
      encerrados.push({
        id: ids[i], nome: d.nome,
        tipo: d.tipo, percentual: d.percentual ?? null, valorFixo: d.valorFixo ?? null,
      });
    });
    await batch.commit();
  }

  // Espelha o regime vigente em contasPJ (campo informativo — usado pela
  // sugestão de tributos por regime e pelos rótulos). Só se o doc existir:
  // a conta da própria Flávia no admin pode nunca ter passado pelo
  // onboarding-pj, e não é hora de criar um doc parcial.
  const contaRef = db.collection('contasPJ').doc(uid);
  const contaSnap = await contaRef.get();
  const regimeAnterior = contaSnap.exists ? (contaSnap.data().regime || null) : null;
  if (contaSnap.exists) {
    await contaRef.set({
      regime: novoRegime,
      regimeHistorico: admin.firestore.FieldValue.arrayUnion({ regime: novoRegime, desdeAno: anoNovo }),
      atualizadoEm: admin.firestore.FieldValue.serverTimestamp(),
    }, { merge: true });
  }

  // Registro de auditoria — independente de contasPJ existir. Sem isso a troca
  // não deixava rastro nenhum (achado 10/09/2026, Flávia: "não fica nenhum
  // registro de que essa mudança foi solicitada"). TTL de 5 anos, mesmo
  // padrão de mentoradas_deletadas / contasPJ_deletadas.
  const expireAt = new Date();
  expireAt.setFullYear(expireAt.getFullYear() + 5);
  await db.collection('trocasRegimePJ').add({
    uid,
    executadoPor: request.auth?.uid || null,
    executadoPorAdmin: request.auth?.token?.admin === true && request.auth.uid !== uid,
    executadoEm: admin.firestore.FieldValue.serverTimestamp(),
    regimeAnterior,
    regimeNovo: novoRegime,
    anoNovoRegime: anoNovo,
    vigenciaFimEncerrados: { mes: 12, ano: anoFim },
    tributosEncerrados: encerrados,
    expireAt,
  });

  return { ok: true, encerrados: encerrados.map(e => e.id), vigenciaInicioNovo: { mes: 1, ano: anoNovo } };
});

/** Histórico de trocas de regime da conta PJ, mais recente primeiro. */
exports.getTrocasRegimePJ = onCall({}, async (request) => {
  const { uid } = request.data;
  requireSelfOrAdmin(request, uid);
  const snap = await db.collection('trocasRegimePJ').where('uid', '==', uid).get();
  return snap.docs
    .map(d => {
      const x = d.data();
      return {
        id: d.id,
        executadoEm: x.executadoEm?.toDate ? x.executadoEm.toDate().toISOString() : null,
        executadoPorAdmin: !!x.executadoPorAdmin,
        regimeAnterior: x.regimeAnterior || null,
        regimeNovo: x.regimeNovo,
        anoNovoRegime: x.anoNovoRegime,
        tributosEncerrados: Array.isArray(x.tributosEncerrados) ? x.tributosEncerrados : [],
      };
    })
    .sort((a, b) => (b.executadoEm || '').localeCompare(a.executadoEm || ''));
});

exports.getNotasEmitidas = onCall({}, async (request) => {
  const { uid, mes, ano } = request.data;
  requireSelfOrAdmin(request, uid);
  if (!mes || !ano) throw new HttpsError('invalid-argument', 'mes e ano são obrigatórios.');
  const snap = await db.collection('notasEmitidas')
    .where('uid', '==', uid).where('mes', '==', mes).where('ano', '==', ano).orderBy('dataEmissao').get();
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
});

// Sugestão de prazo (dias) até o dinheiro cair, por forma de pagamento —
// achado 26/07/2026 (Flávia, CFP): PIX/dinheiro caem na hora e sem taxa, mas
// débito/crédito têm prazo de liquidação da adquirente E taxa descontada,
// mesmo em pagamento único. Só um ponto de partida, sempre editável depois
// (ver salvarRecebimento/_notaDoUid mais abaixo).
// 'credito_avista'/'credito_parcelado' existiam como formas separadas antes
// de 27/07/2026 — colapsadas em 'credito' porque parcelado é a CONDIÇÃO de
// pagamento, não a forma (achado 27/07/2026, Flávia: "parcelado é a condição
// de pgto e pix é a forma, são coisas separadas" — misturar as duas não
// deixava, por exemplo, registrar um boleto parcelado). Ver `parcelado`
// como parâmetro independente em _gerarRecebimentosIniciais/saveNotaEmitida/
// gerarParcelasRecebimento.
const SUGESTAO_PRAZO_DIAS = { pix: 0, dinheiro: 0, debito: 2, credito: 30, boleto: 3, outro: 0 };
const FORMAS_PAGAMENTO = Object.keys(SUGESTAO_PRAZO_DIAS);

function _somarDiasISO(iso, dias) {
  const d = new Date(iso + 'T00:00:00');
  d.setDate(d.getDate() + dias);
  return d.toISOString().slice(0, 10);
}

/**
 * Gera os recebimentos iniciais de uma nota nova, a partir de forma de
 * pagamento + condição (parcelado ou não, com nº de parcelas quando for) —
 * achado 27/07/2026 (Flávia: cadastrar parcela por parcela na mão é
 * trabalhoso). `parcelado` é independente de `formaPagamento` (qualquer
 * forma pode ser parcelada, ex: boleto parcelado — não só crédito). Faz o
 * split automático (valor e taxa divididos igualmente entre as parcelas,
 * resto na última pra fechar o total certinho) com datas espaçadas de 30 em
 * 30 dias a partir do prazo sugerido da forma de pagamento. É só um ponto de
 * partida: cada parcela continua editável individualmente depois
 * (salvarRecebimento) se a divisão real não for exatamente igual.
 */
function _gerarRecebimentosIniciais(valor, dataEmissao, formaPagamento, parcelado, numeroParcelas, taxaTotal) {
  const n = parcelado
    ? Math.max(2, Math.min(24, Number.isInteger(numeroParcelas) ? numeroParcelas : 2))
    : 1;
  const prazoBase   = SUGESTAO_PRAZO_DIAS[formaPagamento] ?? 0;
  const valorCents  = Math.round(valor * 100);
  const taxaCents   = Math.round((taxaTotal || 0) * 100);
  const baseValor   = Math.floor(valorCents / n);
  const baseTaxa    = Math.floor(taxaCents / n);

  const recebimentos = [];
  for (let i = 0; i < n; i++) {
    const ultima     = i === n - 1;
    const vBrutoCents = ultima ? valorCents - baseValor * (n - 1) : baseValor;
    const vTaxaCents  = ultima ? taxaCents  - baseTaxa  * (n - 1) : baseTaxa;
    const dias = parcelado ? prazoBase + 30 * i : prazoBase;
    recebimentos.push({
      formaPagamento,
      valorBruto:    vBrutoCents / 100,
      taxa:          vTaxaCents / 100,
      valorLiquido: (vBrutoCents - vTaxaCents) / 100,
      dataPrevista:  _somarDiasISO(dataEmissao, dias),
      dataRecebimento: null,
      parcelaAtual: n > 1 ? i + 1 : null,
      parcelaTotal: n > 1 ? n : null,
    });
  }
  return recebimentos;
}

exports.saveNotaEmitida = onCall({}, async (request) => {
  const { uid, id, valor, mes, ano, dataEmissao, formaPagamento, parcelado, numeroParcelas, taxaTotal } = request.data;
  requireSelfOrAdmin(request, uid);
  if (typeof valor !== 'number' || valor <= 0) throw new HttpsError('invalid-argument', 'valor deve ser maior que zero.');
  if (!Number.isInteger(mes) || mes < 1 || mes > 12) throw new HttpsError('invalid-argument', 'mes inválido.');
  if (!Number.isInteger(ano) || ano < 2020 || ano > 2100) throw new HttpsError('invalid-argument', 'ano inválido.');
  if (dataEmissao && !/^\d{4}-\d{2}-\d{2}$/.test(dataEmissao))
    throw new HttpsError('invalid-argument', 'dataEmissao deve estar no formato YYYY-MM-DD.');
  // formaPagamento só é usado na criação (gera os recebimentos iniciais);
  // numa edição de nota existente, os recebimentos já lançados não são
  // regerados/apagados — evita sobrescrever confirmações já feitas.
  const forma = id ? null : (formaPagamento || 'pix');
  if (forma && !FORMAS_PAGAMENTO.includes(forma))
    throw new HttpsError('invalid-argument', `formaPagamento deve ser uma de: ${FORMAS_PAGAMENTO.join(', ')}.`);

  const dados = { valor, mes, ano, dataEmissao: dataEmissao || new Date().toISOString().slice(0, 10) };
  let notaId = id;
  if (id) {
    const ref  = db.collection('notasEmitidas').doc(id);
    const snap = await ref.get();
    if (!snap.exists) throw new HttpsError('not-found', 'Nota não encontrada.');
    if (snap.data().uid !== uid) throw new HttpsError('permission-denied', 'Acesso negado.');
    await ref.update(dados);
  } else {
    const ref = await db.collection('notasEmitidas')
      .add({ ...dados, uid, criadoEm: admin.firestore.FieldValue.serverTimestamp() });
    notaId = ref.id;
    const recebimentos = _gerarRecebimentosIniciais(valor, dados.dataEmissao, forma, !!parcelado, numeroParcelas, taxaTotal);
    const batch = db.batch();
    recebimentos.forEach(r => {
      batch.set(ref.collection('recebimentos').doc(), {
        uid, ...r, dataEmissaoNota: dados.dataEmissao,
        criadoEm: admin.firestore.FieldValue.serverTimestamp(),
      });
    });
    await batch.commit();
  }
  await _regerarImpostosPrevistos(uid, mes, ano);
  return { id: notaId, ok: true };
});

/**
 * Recebimento de venda ANTIGA parcelada, sem nota cadastrada no sistema
 * (achado 30-31/07/2026, Flávia: importou um recebimento de cliente de uma
 * venda parcelada anterior ao uso do dashboard, indicou "parcela 2 de 6", e
 * as parcelas 3-6 não viravam pendência nenhuma em Contas a Receber). Em vez
 * de inventar uma estrutura nova, reaproveita nota+recebimentos: cria uma
 * nota com `legado:true` (nunca conta em faturamento pra imposto nem em
 * Receita Bruta da DRE — ver filtros em _regerarImpostosPrevistos,
 * _regerarProvisaoTrimestral e _calcularDRESimplificado) só pra pendurar as
 * parcelas restantes, usando toda a infraestrutura de Contas a Receber que
 * já existe (aparece pendente, confirma, mostra no Fluxo de Caixa). Só gera
 * recebimento da parcela atual em diante — parcelas 1..(parcelaAtual-1) já
 * aconteceram no passado e não têm o que fazer com elas.
 *
 * `dataEmissao` da nota é calculada de trás pra frente a partir da parcela
 * atual, com a MESMA fórmula de prazo por forma de pagamento que
 * _gerarRecebimentosIniciais usa pra frente — por isso não precisa excluir
 * essa nota do cálculo de PMR (_calcularPMR): o "dias até receber" da
 * parcela atual confirmada sai estatisticamente idêntico ao de uma venda
 * real com a mesma forma de pagamento, não distorce a média.
 */
exports.criarVendaAntigaParceladaPJ = onCall({}, async (request) => {
  const { uid, descricao, valorParcela, dataParcelaAtual, formaPagamento, parcelaAtual, parcelaTotal } = request.data;
  requireSelfOrAdmin(request, uid);
  if (!descricao || typeof descricao !== 'string' || !descricao.trim())
    throw new HttpsError('invalid-argument', 'descricao é obrigatória.');
  if (typeof valorParcela !== 'number' || valorParcela <= 0)
    throw new HttpsError('invalid-argument', 'valorParcela deve ser maior que zero.');
  if (!dataParcelaAtual || !/^\d{4}-\d{2}-\d{2}$/.test(dataParcelaAtual))
    throw new HttpsError('invalid-argument', 'dataParcelaAtual deve estar no formato YYYY-MM-DD.');
  if (!Number.isInteger(parcelaAtual) || !Number.isInteger(parcelaTotal) || parcelaAtual < 1 || parcelaTotal < parcelaAtual)
    throw new HttpsError('invalid-argument', 'parcelaAtual/parcelaTotal inválidos.');
  const forma = FORMAS_PAGAMENTO.includes(formaPagamento) ? formaPagamento : 'outro';

  const prazoBase = SUGESTAO_PRAZO_DIAS[forma] ?? 0;
  const diasAteParcelaAtual = prazoBase + 30 * (parcelaAtual - 1);
  const dataEmissao = _somarDiasISO(dataParcelaAtual, -diasAteParcelaAtual);
  const [ano, mes] = dataEmissao.split('-').map(Number);
  const valorTotal = Math.round(valorParcela * parcelaTotal * 100) / 100;

  const notaRef = db.collection('notasEmitidas').doc();
  await notaRef.set({
    uid, valor: valorTotal, mes, ano, dataEmissao,
    legado: true, legadoDescricao: descricao.trim().slice(0, 200),
    criadoEm: admin.firestore.FieldValue.serverTimestamp(),
  });

  const batch = db.batch();
  const nAGerar = parcelaTotal - parcelaAtual + 1;
  for (let i = 0; i < nAGerar; i++) {
    const numeroParcela = parcelaAtual + i;
    const dataPrevista = i === 0 ? dataParcelaAtual : _somarDiasISO(dataParcelaAtual, 30 * i);
    batch.set(notaRef.collection('recebimentos').doc(), {
      uid, formaPagamento: forma,
      valorBruto: valorParcela, taxa: 0, valorLiquido: valorParcela,
      dataPrevista, dataRecebimento: i === 0 ? dataParcelaAtual : null,
      dataEmissaoNota: dataEmissao,
      parcelaAtual: numeroParcela, parcelaTotal,
      criadoEm: admin.firestore.FieldValue.serverTimestamp(),
    });
  }
  await batch.commit();
  return { notaId: notaRef.id, ok: true };
});

exports.deleteNotaEmitida = onCall({}, async (request) => {
  const { uid, id } = request.data;
  requireSelfOrAdmin(request, uid);
  if (!id) throw new HttpsError('invalid-argument', 'id é obrigatório.');
  const ref  = db.collection('notasEmitidas').doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'Nota não encontrada.');
  if (snap.data().uid !== uid) throw new HttpsError('permission-denied', 'Acesso negado.');
  const { mes, ano } = snap.data();
  // Firestore não apaga subcoleção junto do documento pai — limpa os
  // recebimentos manualmente antes de excluir a nota.
  const recebSnap = await ref.collection('recebimentos').get();
  // Nota espelhada do admin: tira o vínculo antes, senão apagar os
  // recebimentos cancelaria as cobranças das alunas (Espelho Financeiro).
  await espelhoFinanceiro.desvincularNota(id, snap.data(), recebSnap.docs.map(d => d.data()));
  if (!recebSnap.empty) {
    const batchDel = db.batch();
    recebSnap.docs.forEach(d => batchDel.delete(d.ref));
    await batchDel.commit();
  }
  await ref.delete();
  await _regerarImpostosPrevistos(uid, mes, ano);
  return { ok: true };
});

// ─── Contas a Receber (recebimentos de notasEmitidas) ─────────────────────────
// Achado 26/07/2026 (Flávia, CFP): nota emitida é o valor faturado (regime de
// competência, usado na DRE — fatia futura). O que efetivamente cai no caixa
// é outra coisa: PIX/dinheiro caem na hora e sem desconto, mas débito,
// crédito à vista e crédito parcelado têm prazo de liquidação da adquirente E
// uma taxa descontada — isso vale mesmo pra pagamento único, não só parcelado.
// Por isso cada nota tem uma subcoleção de recebimentos (não um campo único):
// cada um com sua forma de pagamento, valor bruto, taxa (a usuária digita o
// que sabe que foi descontado — sem tentar automatizar tabela de adquirente),
// valor líquido calculado, data prevista (sugerida pela forma de pagamento,
// sempre editável) e data em que confirmou que caiu de verdade.
// (SUGESTAO_PRAZO_DIAS/FORMAS_PAGAMENTO ficam declarados mais acima, perto de
// saveNotaEmitida, que também precisa deles pra gerar as parcelas iniciais.)

async function _notaDoUid(uid, notaId) {
  const ref  = db.collection('notasEmitidas').doc(notaId);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'Nota não encontrada.');
  if (snap.data().uid !== uid) throw new HttpsError('permission-denied', 'Acesso negado.');
  return { ref, dataEmissao: snap.data().dataEmissao };
}

exports.getRecebimentosNota = onCall({}, async (request) => {
  const { uid, notaId } = request.data;
  requireSelfOrAdmin(request, uid);
  if (!notaId) throw new HttpsError('invalid-argument', 'notaId é obrigatório.');
  const { ref: notaRef } = await _notaDoUid(uid, notaId);
  const snap = await notaRef.collection('recebimentos').orderBy('dataPrevista').get();
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
});

exports.salvarRecebimento = onCall({}, async (request) => {
  const { uid, notaId, id, formaPagamento, valorBruto, taxa, dataPrevista, parcelaAtual, parcelaTotal } = request.data;
  requireSelfOrAdmin(request, uid);
  if (!notaId) throw new HttpsError('invalid-argument', 'notaId é obrigatório.');
  if (!FORMAS_PAGAMENTO.includes(formaPagamento))
    throw new HttpsError('invalid-argument', `formaPagamento deve ser uma de: ${FORMAS_PAGAMENTO.join(', ')}.`);
  if (typeof valorBruto !== 'number' || valorBruto <= 0)
    throw new HttpsError('invalid-argument', 'valorBruto deve ser maior que zero.');
  const taxaNum = typeof taxa === 'number' && taxa >= 0 ? taxa : 0;
  if (taxaNum > valorBruto) throw new HttpsError('invalid-argument', 'taxa não pode ser maior que o valor bruto.');
  if (!dataPrevista || !/^\d{4}-\d{2}-\d{2}$/.test(dataPrevista))
    throw new HttpsError('invalid-argument', 'dataPrevista deve estar no formato YYYY-MM-DD.');

  const { ref: notaRef, dataEmissao: dataEmissaoNota } = await _notaDoUid(uid, notaId);
  const col = notaRef.collection('recebimentos');
  const dados = {
    uid, formaPagamento, valorBruto, taxa: taxaNum,
    valorLiquido: Math.round((valorBruto - taxaNum) * 100) / 100,
    dataPrevista,
    parcelaAtual: Number.isInteger(parcelaAtual) ? parcelaAtual : null,
    parcelaTotal: Number.isInteger(parcelaTotal) ? parcelaTotal : null,
  };

  let recebimentoId = id;
  if (id) {
    const ref  = col.doc(id);
    const snap = await ref.get();
    if (!snap.exists) throw new HttpsError('not-found', 'Recebimento não encontrado.');
    if (snap.data().uid !== uid) throw new HttpsError('permission-denied', 'Acesso negado.');
    await ref.update(dados);
  } else {
    // dataEmissaoNota denormalizado aqui só pra _calcularPMR não precisar de
    // N+1 leituras (uma por recebimento) pra achar a competência da nota mãe
    // — fica um pouco desatualizado se a nota mudar de dataEmissao depois de
    // já ter recebimento (raro, e PMR é só sugestão, não trava nada).
    const ref = await col.add({ ...dados, dataEmissaoNota, dataRecebimento: null, criadoEm: admin.firestore.FieldValue.serverTimestamp() });
    recebimentoId = ref.id;
  }
  return { id: recebimentoId, ok: true };
});

/**
 * Gera N recebimentos parcelados de uma vez pra uma nota já existente —
 * achado 27/07/2026, Flávia: cadastrar parcela por parcela na mão em
 * "+ Adicionar recebimento" é impraticável. Reaproveita o mesmo split
 * automático (valor/taxa divididos, resto na última, datas de 30 em 30 dias)
 * já usado em saveNotaEmitida quando a forma é escolhida na criação da nota;
 * aqui serve pra quando a nota já foi criada (ex: como PIX por engano) e a
 * usuária precisa registrar que na verdade foi parcelado, em qualquer forma
 * de pagamento (não só crédito). Soma-se aos recebimentos que já existem —
 * não apaga nada; a usuária exclui manualmente o que não fizer mais sentido
 * (ex: o PIX default gerado na criação).
 */
exports.gerarParcelasRecebimento = onCall({}, async (request) => {
  const { uid, notaId, formaPagamento, valorTotal, numeroParcelas, taxaTotal, dataBase, entradaValor, entradaData,
    substituirPendentes, dataPrimeiraParcela } = request.data;
  requireSelfOrAdmin(request, uid);
  if (!notaId) throw new HttpsError('invalid-argument', 'notaId é obrigatório.');
  if (!FORMAS_PAGAMENTO.includes(formaPagamento))
    throw new HttpsError('invalid-argument', `formaPagamento deve ser uma de: ${FORMAS_PAGAMENTO.join(', ')}.`);
  if (typeof valorTotal !== 'number' || valorTotal <= 0)
    throw new HttpsError('invalid-argument', 'valorTotal deve ser maior que zero.');
  const taxaNum = typeof taxaTotal === 'number' && taxaTotal >= 0 ? taxaTotal : 0;
  if (taxaNum > valorTotal) throw new HttpsError('invalid-argument', 'taxaTotal não pode ser maior que valorTotal.');
  if (!dataBase || !/^\d{4}-\d{2}-\d{2}$/.test(dataBase))
    throw new HttpsError('invalid-argument', 'dataBase deve estar no formato YYYY-MM-DD.');

  // Entrada opcional: recebida fora do escalonamento automático de 30 em 30
  // dias, com valor e data próprios — não entra na divisão igual das N
  // parcelas (achado 13/10/2026, Flávia: "alguns eu peço pagamento no ato e
  // demais em dias específicos"). `valorTotal`/`taxaTotal` aqui já chegam só
  // com a parte que falta dividir (o frontend não soma a entrada nisso).
  const temEntrada = typeof entradaValor === 'number' && entradaValor > 0;
  if (temEntrada && (!entradaData || !/^\d{4}-\d{2}-\d{2}$/.test(entradaData)))
    throw new HttpsError('invalid-argument', 'entradaData deve estar no formato YYYY-MM-DD.');

  // "Editar formato" (achado 14/10/2026, Flávia: editar o recebimento da nota
  // inteira sem mexer parcela a parcela): troca TODOS os recebimentos ainda
  // pendentes por um conjunto novo, no mesmo batch — os já confirmados ficam
  // intactos. Nesse modo aceita 1 parcela (à vista) e a 1ª data vem explícita
  // (as seguintes de 30 em 30 dias), em vez de dataBase + prazo da forma.
  if (dataPrimeiraParcela && !/^\d{4}-\d{2}-\d{2}$/.test(dataPrimeiraParcela))
    throw new HttpsError('invalid-argument', 'dataPrimeiraParcela deve estar no formato YYYY-MM-DD.');

  const { ref: notaRef } = await _notaDoUid(uid, notaId);
  const nParcelas = Number.isInteger(numeroParcelas) ? numeroParcelas : 2;
  const recebimentos = _gerarRecebimentosIniciais(valorTotal, dataBase, formaPagamento,
    !(substituirPendentes && nParcelas === 1), nParcelas, taxaNum);
  if (dataPrimeiraParcela) {
    recebimentos.forEach((r, i) => { r.dataPrevista = _somarDiasISO(dataPrimeiraParcela, 30 * i); });
  }
  const batch = db.batch();
  let removidos = 0;
  if (substituirPendentes) {
    const existentes = await notaRef.collection('recebimentos').get();
    existentes.docs.forEach(d => {
      if (d.data().uid === uid && !d.data().dataRecebimento) { batch.delete(d.ref); removidos++; }
    });
  }
  if (temEntrada) {
    batch.set(notaRef.collection('recebimentos').doc(), {
      uid, formaPagamento,
      valorBruto: entradaValor, taxa: 0, valorLiquido: entradaValor,
      dataPrevista: entradaData, dataRecebimento: null,
      parcelaAtual: null, parcelaTotal: null,
      dataEmissaoNota: dataBase, criadoEm: admin.firestore.FieldValue.serverTimestamp(),
    });
  }
  recebimentos.forEach(r => {
    batch.set(notaRef.collection('recebimentos').doc(), {
      uid, ...r, dataEmissaoNota: dataBase, criadoEm: admin.firestore.FieldValue.serverTimestamp(),
    });
  });
  await batch.commit();
  return { ok: true, quantidade: recebimentos.length + (temEntrada ? 1 : 0), removidos };
});

exports.confirmarRecebimento = onCall({}, async (request) => {
  const { uid, notaId, id, dataRecebimento, valorBruto, taxa } = request.data;
  await requireContaPJAccess(db, request, uid, 'recebimentos');
  if (!notaId || !id) throw new HttpsError('invalid-argument', 'notaId e id são obrigatórios.');
  if (!dataRecebimento || !/^\d{4}-\d{2}-\d{2}$/.test(dataRecebimento))
    throw new HttpsError('invalid-argument', 'dataRecebimento deve estar no formato YYYY-MM-DD.');
  const { ref: notaRef } = await _notaDoUid(uid, notaId);
  const ref  = notaRef.collection('recebimentos').doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'Recebimento não encontrado.');
  if (snap.data().uid !== uid) throw new HttpsError('permission-denied', 'Acesso negado.');

  const dados = { dataRecebimento };
  // O valor efetivamente recebido pode diferir do previsto (juros por
  // atraso, taxa real da adquirente diferente da estimada na hora do
  // parcelamento) — mesmo padrão de pagarParcela no admin (achado
  // 27/07/2026, Flávia: "igual meu admin, qdo confirmar, registra qual foi
  // o valor recebido"). Sem valorBruto no request, mantém o valor já salvo.
  if (typeof valorBruto === 'number' && valorBruto > 0) {
    const taxaNum = typeof taxa === 'number' && taxa >= 0 ? taxa : 0;
    if (taxaNum > valorBruto) throw new HttpsError('invalid-argument', 'taxa não pode ser maior que o valor bruto.');
    dados.valorBruto = valorBruto;
    dados.taxa = taxaNum;
    dados.valorLiquido = Math.round((valorBruto - taxaNum) * 100) / 100;
  }
  await ref.update(dados);
  return { ok: true };
});

exports.estornarRecebimento = onCall({}, async (request) => {
  const { uid, notaId, id } = request.data;
  requireSelfOrAdmin(request, uid);
  if (!notaId || !id) throw new HttpsError('invalid-argument', 'notaId e id são obrigatórios.');
  const { ref: notaRef } = await _notaDoUid(uid, notaId);
  const ref  = notaRef.collection('recebimentos').doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'Recebimento não encontrado.');
  if (snap.data().uid !== uid) throw new HttpsError('permission-denied', 'Acesso negado.');
  await ref.update({ dataRecebimento: null });
  return { ok: true };
});

exports.deleteRecebimento = onCall({}, async (request) => {
  const { uid, notaId, id } = request.data;
  requireSelfOrAdmin(request, uid);
  if (!notaId || !id) throw new HttpsError('invalid-argument', 'notaId e id são obrigatórios.');
  const { ref: notaRef } = await _notaDoUid(uid, notaId);
  const ref  = notaRef.collection('recebimentos').doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'Recebimento não encontrado.');
  if (snap.data().uid !== uid) throw new HttpsError('permission-denied', 'Acesso negado.');
  await ref.delete();
  return { ok: true };
});

// ─── Espelho Financeiro: admin ↔ Dashboard PJ da Flávia (15/10/2026) ─────────
// Regras e mecanismo em lib/espelho-financeiro.js. Gatilhos em us-central1
// porque o Firestore do projeto é nam5 (gatilho precisa estar na região do
// banco); as callables seguem em southamerica-east1 como o resto.
const espelhoFinanceiro = require('./lib/espelho-financeiro').criarEspelho({
  db,
  FieldValue: admin.firestore.FieldValue,
  aplicarPagamento: (...args) => _aplicarPagamentoCobranca(...args),
  regerarImpostos: (...args) => _regerarImpostosPrevistos(...args),
});

exports.espelhoCobranca = onDocumentWritten({ document: 'cobrancas/{cobId}', region: 'us-central1' }, async (event) => {
  const antes  = event.data.before.exists ? event.data.before.data() : null;
  const depois = event.data.after.exists  ? event.data.after.data()  : null;
  const r = await espelhoFinanceiro.aoMudarCobranca(event.params.cobId, antes, depois);
  if (!['desligado', 'fora', 'igual', 'optout'].includes(r)) console.log(`[espelho] cobranca ${event.params.cobId}: ${r}`);
});

exports.espelhoRecebimento = onDocumentWritten({ document: 'notasEmitidas/{notaId}/recebimentos/{recId}', region: 'us-central1' }, async (event) => {
  const antes  = event.data.before.exists ? event.data.before.data() : null;
  const depois = event.data.after.exists  ? event.data.after.data()  : null;
  const r = await espelhoFinanceiro.aoMudarRecebimento(event.params.notaId, event.params.recId, antes, depois);
  if (!['desligado', 'fora', 'igual', 'optout', 'sem-gemeo'].includes(r)) console.log(`[espelho] recebimento ${event.params.recId}: ${r}`);
});

/** Estado do espelho (modo + e-mails de teste) e notas que pedem ação na NF. */
exports.getEspelhoFinanceiro = onCall({}, async (request) => {
  requireAdmin(request);
  const config = (await espelhoFinanceiro.lerConfig()) || { modo: 'desligado' };
  const alertas = await espelhoFinanceiro.listarAlertas();
  return { modo: config.modo || 'desligado', emailsTeste: config.emailsTeste || [], desde: config.desde || null, alertas };
});

/**
 * Liga/desliga o espelho. 'teste' espelha só as mentoradas dos e-mails de
 * teste; 'ligado' espelha todas. Só entra o que nascer depois de ligar.
 */
exports.salvarEspelhoFinanceiro = onCall({}, async (request) => {
  requireAdmin(request);
  if (request.auth?.token?.email !== ADMIN_MASTER_EMAIL) throw new HttpsError('permission-denied', 'Só a conta master liga o espelho.');
  const { modo, emailsTeste } = request.data;
  if (!['desligado', 'teste', 'ligado'].includes(modo)) throw new HttpsError('invalid-argument', 'modo inválido.');
  const emails = (Array.isArray(emailsTeste) ? emailsTeste : [])
    .map(e => String(e || '').trim().toLowerCase()).filter(Boolean).slice(0, 10);
  if (modo === 'teste' && !emails.length) throw new HttpsError('invalid-argument', 'Informe ao menos um e-mail de mentorada de teste.');
  const uidsTeste = [];
  for (const email of emails) {
    const s = await db.collection('mentoradas').where('email', '==', email).limit(1).get();
    if (s.empty) throw new HttpsError('not-found', `Nenhuma mentorada com o e-mail ${email}.`);
    uidsTeste.push(s.docs[0].id);
  }
  const ref = db.collection('config').doc('espelhoFinanceiro');
  const atual = (await ref.get()).data() || {};
  const agora = new Date().toISOString();
  const uidPJ = (await admin.auth().getUserByEmail(ADMIN_EMAIL)).uid;
  const novo = { modo, emailsTeste: emails, uidsTeste, uidPJ, atualizadoEm: agora };
  // "desde" marca o corte: o que nasceu antes de ligar não entra no espelho.
  if (modo === 'ligado' && atual.modo !== 'ligado') novo.desde = agora;
  if (modo !== 'desligado' && (!atual.desdeTeste || !atual.modo || atual.modo === 'desligado')) novo.desdeTeste = agora;
  await ref.set(novo, { merge: true });
  return { ok: true };
});

exports.resolverAlertaEspelho = onCall({}, async (request) => {
  requireAdmin(request);
  const { notaId, codigo } = request.data;
  if (!notaId || !codigo) throw new HttpsError('invalid-argument', 'notaId e codigo obrigatórios.');
  await espelhoFinanceiro.resolverAlerta(notaId, String(codigo));
  return { ok: true };
});

// ─── Despesas PJ (fatia 2) ─────────────────────────────────────────────────
// Schema deliberadamente mais simples que `recorrentes` do PF (que tem
// cartão, parcelamento, frequência semanal/quinzenal) — despesa fixa mensal
// só, mesmo espírito de `tributosConfig`. Se virar demanda real, é retrofit
// futuro, não construído agora (ver .build-scope.md).
exports.getDespesasPJ = onCall({}, async (request) => {
  const { uid } = request.data;
  requireSelfOrAdmin(request, uid);
  const snap = await db.collection('despesasPJ').where('uid', '==', uid).get();
  return snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (a.ordem ?? 0) - (b.ordem ?? 0));
});

exports.saveDespesaPJ = onCall({}, async (request) => {
  _limparCamposTexto(request.data, ['nome']); // XSS, auditoria 01/10/2026
  const { uid, id, nome, valor, diaVencimento, data, tipo, mesesRestantes, numeroParcelas, mesInicio, anoInicio, categoria, ativo } = request.data;
  requireSelfOrAdmin(request, uid);
  if (!nome || typeof nome !== 'string' || !nome.trim())
    throw new HttpsError('invalid-argument', 'nome é obrigatório.');
  // tipo 'fixa' (default, retrocompatível) recorre todo mês no diaVencimento,
  // opcionalmente com fim (mesesRestantes) — mesma lógica de `recorrentes` do
  // PF. 'parcelada' é um número fixo de parcelas (mesma lógica de
  // `saveParcelamento` do PF: valor digitado é o TOTAL, dividido aqui pelo
  // número de parcelas). 'unica' é lançamento avulso numa data específica,
  // não repete. Achado 27/07/2026, Flávia: Despesas PJ precisava das mesmas
  // 3 formas que o Orçamento PF já tem (fixa/parcelada/avulsa).
  const tipoDespesa = ['fixa', 'parcelada', 'unica'].includes(tipo) ? tipo : 'fixa';

  let valorFinal = valor;
  if (tipoDespesa === 'parcelada') {
    const n = Number(numeroParcelas);
    if (!Number.isInteger(n) || n < 2 || n > 60)
      throw new HttpsError('invalid-argument', 'numeroParcelas deve ser um inteiro entre 2 e 60.');
    if (typeof valor !== 'number' || valor <= 0)
      throw new HttpsError('invalid-argument', 'valor (total da compra) deve ser maior que zero.');
    valorFinal = Math.round((valor / n) * 100) / 100;
  } else if (typeof valor !== 'number' || valor < 0) {
    throw new HttpsError('invalid-argument', 'valor deve ser um número não-negativo.');
  }

  const dados = {
    nome: nome.trim().slice(0, 150),
    valor: valorFinal,
    // valorTotal só existe pra 'parcelada' — guardado à parte porque `valor`
    // vira o valor POR PARCELA; sem isso, reabrir pra editar e salvar de novo
    // dividiria o valor por n outra vez (frontend reexibe valorTotal, não
    // valor, no campo "Valor" quando tipo é parcelada).
    valorTotal: tipoDespesa === 'parcelada' ? valor : null,
    tipo: tipoDespesa,
    categoria: categoria ? String(categoria).trim().slice(0, 100) : null,
    ativo: ativo !== false,
  };

  if (tipoDespesa === 'unica') {
    if (!data || !/^\d{4}-\d{2}-\d{2}$/.test(data))
      throw new HttpsError('invalid-argument', 'data deve estar no formato YYYY-MM-DD.');
    dados.data = data;
    dados.diaVencimento = null;
    dados.mesesRestantes = null;
    dados.numeroParcelas = null;
  } else {
    const dia = Number(diaVencimento);
    if (!Number.isInteger(dia) || dia < 1 || dia > 28)
      throw new HttpsError('invalid-argument', 'diaVencimento deve ser um inteiro entre 1 e 28.');
    dados.diaVencimento = dia;
    dados.data = null;
    // Data inicial de cobrança (mesInicio/anoInicio) — achado 27/07/2026,
    // Flávia: editável de propósito (diferente de saveRecorrente do PF, que
    // trava isso). Uma despesa real pode já vir sendo paga há meses antes de
    // ser cadastrada aqui (ex: contador desde janeiro); travar o início na
    // data de cadastro geraria atraso retroativo falso em Contas a Pagar.
    const mi = Number(mesInicio), ai = Number(anoInicio);
    const hoje = new Date();
    dados.mesInicio = Number.isInteger(mi) && mi >= 1 && mi <= 12 ? mi : hoje.getMonth() + 1;
    dados.anoInicio = Number.isInteger(ai) && ai >= 2020 && ai <= 2100 ? ai : hoje.getFullYear();
    if (tipoDespesa === 'parcelada') {
      dados.numeroParcelas = Number(numeroParcelas);
      dados.mesesRestantes = null;
    } else {
      // mesesRestantes: null = recorre pra sempre (padrão); número = pára
      // automaticamente depois de N meses (ex: assinatura de 12 meses).
      const restantes = Number.isInteger(mesesRestantes) && mesesRestantes >= 1 ? mesesRestantes : null;
      dados.mesesRestantes = restantes;
      dados.numeroParcelas = null;
    }
  }

  let despesaId = id;
  if (id) {
    const ref  = db.collection('despesasPJ').doc(id);
    const snap = await ref.get();
    if (!snap.exists) throw new HttpsError('not-found', 'Despesa não encontrada.');
    if (snap.data().uid !== uid) throw new HttpsError('permission-denied', 'Acesso negado.');
    await ref.update(dados);
  } else {
    const countSnap = await db.collection('despesasPJ').where('uid', '==', uid).get();
    dados.uid = uid;
    dados.ordem = countSnap.size;
    const ref = await db.collection('despesasPJ').add(dados);
    despesaId = ref.id;
  }
  return { id: despesaId, ok: true };
});

exports.deleteDespesaPJ = onCall({}, async (request) => {
  const { uid, id } = request.data;
  requireSelfOrAdmin(request, uid);
  if (!id) throw new HttpsError('invalid-argument', 'id é obrigatório.');
  const ref  = db.collection('despesasPJ').doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'Despesa não encontrada.');
  if (snap.data().uid !== uid) throw new HttpsError('permission-denied', 'Acesso negado.');
  await ref.delete();
  return { ok: true };
});

// ─── Contas a Pagar (confirmação de ocorrências de despesasPJ) ─────────────
// Achado 27/07/2026, Flávia: precisava do mesmo caminho de confirmação que
// Contas a Receber tem — sem isso, uma despesa "fixa"/"parcelada" nunca tinha
// como ser marcada como paga de verdade (só uma checagem automática por
// data). Cada OCORRÊNCIA de uma despesa (um mês de uma fixa, uma parcela de
// uma parcelada, a data única de uma avulsa) vira um documento na subcoleção
// `despesasPJ/{id}/pagamentos/{mesAno}` só quando é confirmada — sem
// confirmação, a ocorrência continua sendo calculada na hora (não
// materializada), mesmo espírito de getFluxoCaixaPJ.

/**
 * Se a despesa `desp` tem uma ocorrência no mês (mesX,anoX), retorna
 * { mesAno, dataVenc, sufixo }; senão null (ainda não começou, já terminou,
 * ou é 'unica' de outro mês). Extraído pra ser reaproveitado por
 * getFluxoCaixaPJ e por getContasPagarPendentesPJ/confirmarPagamentoDespesaPJ.
 */
function _ocorrenciaDespesaPJ(desp, mesX, anoX) {
  const prefixoX = `${anoX}-${String(mesX).padStart(2, '0')}`;
  if (desp.tipo === 'unica') {
    if (!desp.data || !desp.data.startsWith(prefixoX)) return null;
    return { mesAno: prefixoX, dataVenc: desp.data, sufixo: '' };
  }
  const inicioM = desp.mesInicio || 1;
  const inicioA = desp.anoInicio || 0;
  const mesesDesdeInicio = (anoX - inicioA) * 12 + (mesX - inicioM);
  if (mesesDesdeInicio < 0) return null; // ainda não começou
  const dataVenc = `${prefixoX}-${String(desp.diaVencimento).padStart(2, '0')}`;
  if (desp.tipo === 'parcelada') {
    const n = desp.numeroParcelas || 1;
    if (mesesDesdeInicio >= n) return null; // já terminou
    return { mesAno: prefixoX, dataVenc, sufixo: ` (${mesesDesdeInicio + 1}/${n})` };
  }
  if (desp.mesesRestantes != null && mesesDesdeInicio >= desp.mesesRestantes) return null; // já terminou
  return { mesAno: prefixoX, dataVenc, sufixo: '' };
}

/**
 * Chaves `${despesaId}_${mesAno}` das ocorrências de despesa canceladas
 * (dispensadas em Contas a Pagar, `pagamentos/{mesAno}.cancelado`). Fatia 0
 * do Fechamento PJ (28/11/2026): DRE, reservas, pró-labore e ponto de
 * equilíbrio passam a excluir essas ocorrências, igual Fluxo de Caixa e
 * Contas a Pagar já faziam. Uma consulta por chamada de function: quem
 * calcula vários meses lê uma vez e repassa o resultado (ver
 * _calcularDRESimplificado, parâmetro `canceladas`).
 */
async function _ocorrenciasCanceladasPJ(uid) {
  const snap = await db.collectionGroup('pagamentos').where('uid', '==', uid).get();
  const canceladas = new Set();
  snap.docs.forEach(d => { if (d.data().cancelado) canceladas.add(`${d.ref.parent.parent.id}_${d.id}`); });
  return canceladas;
}

/** Soma o valor das ocorrências de despesa do mês, sem as canceladas. */
function _somaDespesasDoMesPJ(despesaDocs, mes, ano, canceladas) {
  return despesaDocs.reduce((s, d) => {
    const desp = d.data();
    const oc = _ocorrenciaDespesaPJ(desp, mes, ano);
    if (!oc || canceladas.has(`${d.id}_${oc.mesAno}`)) return s;
    return s + (desp.valor || 0);
  }, 0);
}

/**
 * Vencimentos DE HOJE (não "vencidos até hoje", que é escopo mais amplo já
 * coberto por getContasPagarPendentesPJ) — usado pelo banner no dashboard
 * e pelo e-mail diário (achado 27/08/2026, Flávia: alertas devem incluir
 * contas a pagar e a receber vencendo no dia, por e-mail E dentro do
 * dashboard). Cartão fica de fora de contasAPagar: tem fluxo próprio de
 * fatura (getFaturasCartaoPJ), somar aqui duplicaria o aviso.
 */
async function _vencimentosHojePJ(uid) {
  const hojeISO = new Date().toISOString().slice(0, 10);
  const hoje = new Date();
  const mesAtual = hoje.getMonth() + 1, anoAtual = hoje.getFullYear();

  const [despesasSnap, pagamentosSnap, impSnap, recebSnap] = await Promise.all([
    db.collection('despesasPJ').where('uid', '==', uid).where('ativo', '==', true).get(),
    db.collectionGroup('pagamentos').where('uid', '==', uid).get(),
    db.collection('impostosPrevistos').where('uid', '==', uid).where('vencimento', '==', hojeISO).where('pago', '==', false).get(),
    db.collectionGroup('recebimentos').where('uid', '==', uid).where('dataPrevista', '==', hojeISO).get(),
  ]);

  const pagamentosPorChave = new Map();
  pagamentosSnap.docs.forEach(d => pagamentosPorChave.set(`${d.ref.parent.parent.id}_${d.id}`, d.data()));

  const contasAPagar = [];
  despesasSnap.docs.forEach(doc => {
    const desp = doc.data();
    if (desp.cartao) return;
    let oc = null;
    if (desp.tipo === 'unica') {
      if (!desp.data) return;
      const [anoU, mesU] = desp.data.split('-').map(Number);
      oc = _ocorrenciaDespesaPJ(desp, mesU, anoU);
    } else {
      oc = _ocorrenciaDespesaPJ(desp, mesAtual, anoAtual);
    }
    if (!oc || oc.dataVenc !== hojeISO) return;
    const pagamento = pagamentosPorChave.get(`${doc.id}_${oc.mesAno}`);
    if (pagamento) return; // já confirmada ou cancelada
    contasAPagar.push({ despesaId: doc.id, mesAno: oc.mesAno, nome: `${desp.nome}${oc.sufixo}`, valor: desp.valor });
  });

  const impostos = impSnap.docs.map(d => {
    const i = d.data();
    return { id: d.id, tributoNome: i.tributoNome, valor: i.valor };
  });

  const contasAReceber = [];
  recebSnap.docs.forEach(d => {
    const r = d.data();
    if (r.dataRecebimento) return; // já confirmado
    contasAReceber.push({
      notaId: d.ref.parent.parent.id, id: d.id,
      valorLiquido: r.valorLiquido, valorBruto: r.valorBruto,
    });
  });

  return { contasAPagar, impostos, contasAReceber };
}

exports.getVencimentosHojePJ = onCall({}, async (request) => {
  const { uid } = request.data;
  requireSelfOrAdmin(request, uid);
  return _vencimentosHojePJ(uid);
});

async function _despesaDoUid(uid, despesaId) {
  const ref  = db.collection('despesasPJ').doc(despesaId);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'Despesa não encontrada.');
  if (snap.data().uid !== uid) throw new HttpsError('permission-denied', 'Acesso negado.');
  return { ref, desp: snap.data() };
}

exports.confirmarPagamentoDespesaPJ = onCall({}, async (request) => {
  const { uid, despesaId, mesAno, dataPagamento } = request.data;
  requireSelfOrAdmin(request, uid);
  if (!despesaId || !mesAno) throw new HttpsError('invalid-argument', 'despesaId e mesAno são obrigatórios.');
  if (!dataPagamento || !/^\d{4}-\d{2}-\d{2}$/.test(dataPagamento))
    throw new HttpsError('invalid-argument', 'dataPagamento deve estar no formato YYYY-MM-DD.');
  const { ref } = await _despesaDoUid(uid, despesaId);
  await ref.collection('pagamentos').doc(mesAno).set({
    uid, dataPagamento, confirmadoEm: admin.firestore.FieldValue.serverTimestamp(),
  });
  return { ok: true };
});

exports.estornarPagamentoDespesaPJ = onCall({}, async (request) => {
  const { uid, despesaId, mesAno } = request.data;
  requireSelfOrAdmin(request, uid);
  if (!despesaId || !mesAno) throw new HttpsError('invalid-argument', 'despesaId e mesAno são obrigatórios.');
  const { ref } = await _despesaDoUid(uid, despesaId);
  await ref.collection('pagamentos').doc(mesAno).delete();
  return { ok: true };
});

/**
 * Dispensa uma ocorrência sem marcar como paga — achado 27/07/2026, Flávia:
 * uma despesa cadastrada com data inicial errada (ou legado sem mesInicio)
 * gera ocorrências passadas que nunca aconteceram de verdade; "Confirmar"
 * mentiria (não foi pago), então precisa de um jeito de dispensar sem
 * confirmar. Reaproveita o mesmo documento de pagamentos (mesma chave),
 * marcado com `cancelado: true` em vez de `dataPagamento` — em ambos os
 * lugares que leem essa subcoleção (getFluxoCaixaPJ, getContasPagarPendentesPJ)
 * a ocorrência cancelada some da lista de pendentes e NÃO vira saída no
 * Fluxo de Caixa (diferente de confirmada, que vira saída "paga").
 */
exports.cancelarOcorrenciaDespesaPJ = onCall({}, async (request) => {
  const { uid, despesaId, mesAno } = request.data;
  requireSelfOrAdmin(request, uid);
  if (!despesaId || !mesAno) throw new HttpsError('invalid-argument', 'despesaId e mesAno são obrigatórios.');
  const { ref } = await _despesaDoUid(uid, despesaId);
  await ref.collection('pagamentos').doc(mesAno).set({
    uid, cancelado: true, canceladoEm: admin.firestore.FieldValue.serverTimestamp(),
  });
  return { ok: true };
});

/**
 * Lista consolidada de ocorrências de despesas ainda não pagas, pra "Contas
 * a Pagar" — mesmo papel de getRecebimentosPendentesPJ, adaptado pro fato de
 * despesa fixa sem mesesRestantes gerar ocorrência infinita: em vez de
 * enumerar tudo, só considera ocorrências até o mês real de hoje (o que
 * ainda não chegou não tem o que confirmar). KPIs (previsto/pago no mês) são
 * calculados só pro mês pedido; "aPagar" soma tudo que está vencido/a vencer
 * até hoje e ainda não foi confirmado, de qualquer mês.
 */
exports.getContasPagarPendentesPJ = onCall({}, async (request) => {
  const { uid, mes, ano } = request.data;
  requireSelfOrAdmin(request, uid);
  if (!Number.isInteger(mes) || mes < 1 || mes > 12) throw new HttpsError('invalid-argument', 'mes inválido.');
  if (!Number.isInteger(ano) || ano < 2020 || ano > 2100) throw new HttpsError('invalid-argument', 'ano inválido.');
  return _contasPagarPendentesPJ(uid, mes, ano);
});

/**
 * Contas a Pagar PJ do mês (pendentes, vencidos, faturas fechadas). Usada pela tela e pelos e-mails mensais PJ.
 * Extraída do handler em 30/11/2026, sem mudar o cálculo.
 */
async function _contasPagarPendentesPJ(uid, mes, ano, agora = new Date()) {
  const prefixoMes = `${ano}-${String(mes).padStart(2, '0')}`;
  const hoje = agora;
  const hojeMes = hoje.getMonth() + 1, hojeAno = hoje.getFullYear();

  const despesasSnap = await db.collection('despesasPJ').where('uid', '==', uid).where('ativo', '==', true).get();
  const pagamentosSnap = await db.collectionGroup('pagamentos').where('uid', '==', uid).get();
  const pagamentosPorChave = {};
  pagamentosSnap.docs.forEach(d => {
    const despesaId = d.ref.parent.parent.id;
    pagamentosPorChave[`${despesaId}_${d.id}`] = d.data();
  });

  let previstoNoMes = 0, pagoNoMes = 0, aPagar = 0;
  const pendentes = [];
  const hojeISO = hoje.toISOString().slice(0, 10);

  function _processarOcorrencia(despesaId, desp, oc) {
    const pagamento = pagamentosPorChave[`${despesaId}_${oc.mesAno}`];
    // Cancelada: dispensada, nunca aconteceu de verdade — não entra em
    // previsto/pago/pendente, some da lista inteira.
    if (pagamento?.cancelado) return;
    if (oc.mesAno === prefixoMes) previstoNoMes += desp.valor;
    if (pagamento?.dataPagamento && pagamento.dataPagamento.startsWith(prefixoMes)) pagoNoMes += desp.valor;
    if (pagamento) return; // já confirmada, não entra em pendentes/aPagar
    // Ainda não venceu: aparece (com "A vencer" + botão Confirmar) só se for
    // do mês que está sendo visto, mesmo padrão de "Impostos devidos" —
    // achado 14/10/2026, Flávia: despesa fixa vencendo no fim do mês sumia
    // da lista e não dava pra confirmar pagamento antecipado. Não soma em
    // aPagar (KPI é "vencido ou a vencer até hoje").
    const aVencer = oc.dataVenc > hojeISO;
    if (aVencer && oc.mesAno !== prefixoMes) return;
    if (!aVencer) aPagar += desp.valor;
    pendentes.push({
      despesaId, mesAno: oc.mesAno,
      nome: `${desp.nome}${oc.sufixo}`, categoria: desp.categoria || null,
      valor: desp.valor, dataVencimento: oc.dataVenc,
      vencido: oc.dataVenc < hojeISO,
    });
  }

  despesasSnap.docs.forEach(doc => {
    const desp = doc.data();
    if (desp.tipo === 'unica') {
      // Compra de cartão (cartao:true): não entra individualmente aqui —
      // fica agrupada por fatura no bloco abaixo (getFaturasCartaoPJ usa a
      // mesma coleção pra montar a aba Cartões com o detalhe por item).
      if (desp.cartao) return;
      // 'unica' não usa mesInicio/anoInicio pra determinar a ocorrência (só
      // tem uma, na sua própria `data`) — usar mesInicio/anoInicio aqui seria
      // o mês em que a despesa foi CADASTRADA, não o mês da despesa em si.
      if (!desp.data) return;
      const [anoU, mesU] = desp.data.split('-').map(Number);
      const oc = _ocorrenciaDespesaPJ(desp, mesU, anoU);
      if (oc) _processarOcorrencia(doc.id, desp, oc);
      return;
    }
    const inicioM = desp.mesInicio || 1;
    // Documento legado sem anoInicio (criado antes desse campo existir) não
    // pode virar `anoInicio || 0` aqui como em _ocorrenciaDespesaPJ — lá é só
    // uma checagem de 1 mês, aqui é o LIMITE DE UM LOOP, e ano 0 geraria
    // dezenas de milhares de iterações. Cap de 60 meses (5 anos) pra trás é
    // mais que suficiente pra pendência real de pagamento.
    const inicioA = desp.anoInicio || hojeAno;
    // Vai até o mês de hoje OU o mês visto, o que for mais tarde — navegando
    // pra um mês futuro, as ocorrências dele também aparecem pra confirmar.
    const limiteAbs = Math.max(hojeAno * 12 + hojeMes, ano * 12 + mes);
    const totalMesesAteHoje = limiteAbs - (inicioA * 12 + inicioM);
    const maxIter = Math.min(Math.max(0, totalMesesAteHoje), 60);
    for (let i = 0; i <= maxIter; i++) {
      const dIter = new Date(inicioA, inicioM - 1 + i, 1);
      const oc = _ocorrenciaDespesaPJ(desp, dIter.getMonth() + 1, dIter.getFullYear());
      if (oc) _processarOcorrencia(doc.id, desp, oc);
    }
  });

  // Faturas de cartão FECHADAS e ainda não pagas entram como 1 linha cada
  // (o total da fatura), em vez dos lançamentos individuais que a compõem —
  // mesmo princípio da aba "Faturas" do PF, adaptado pra caber na lista
  // única de Contas a Pagar do PJ. A fatura ainda ABERTA (em formação, ciclo
  // de hoje) não entra — ainda não fechou, não é "a pagar" de verdade.
  const [cartoesSnap, itensCartaoSnap, estadosCartaoSnap] = await Promise.all([
    db.collection('cartoesPJ').where('uid', '==', uid).get(),
    db.collection('despesasPJ').where('uid', '==', uid).where('cartao', '==', true).get(),
    db.collection('faturaEstadosPJ').where('uid', '==', uid).get(),
  ]);
  const cartaoMap = {};
  cartoesSnap.docs.forEach(d => { cartaoMap[d.id] = { id: d.id, ...d.data() }; });
  const abertaKeyPorCartao = {};
  Object.values(cartaoMap).forEach(c => {
    if (c.diaCorte) abertaKeyPorCartao[c.id] = _sugerirFatura(hojeISO, c.diaCorte, c.diaVencimento || 1);
  });
  const estadosPorChave = {};
  estadosCartaoSnap.docs.forEach(d => { estadosPorChave[d.id] = d.data(); });
  const gruposFatura = {};
  itensCartaoSnap.docs.forEach(d => {
    const it = d.data();
    const chave = `${it.cartaoId}_${it.fatura}`;
    if (!gruposFatura[chave]) gruposFatura[chave] = { cartaoId: it.cartaoId, faturaKey: it.fatura, total: 0 };
    gruposFatura[chave].total += it.valor;
  });
  Object.values(gruposFatura).forEach(g => {
    const cartao = cartaoMap[g.cartaoId];
    if (!cartao) return;
    const estadoDoc = estadosPorChave[`${uid}_${g.cartaoId}_${g.faturaKey}`];
    // Mesma regra de getFaturasCartaoPJ: só é "ainda aberta" (fora de Contas
    // a Pagar) se bater com o ciclo de hoje E nunca ter recebido ESTADO DE
    // PAGAMENTO — sem o segundo critério, editar o dia de corte podia fazer
    // uma fatura JÁ FECHADA (com estado salvo) sumir daqui, ou uma fatura
    // realmente pendente aparecer como "ainda aberta" e sumir por engano
    // (achado 26/08/2026, Flávia). `estadoDoc` só com `ajusteValor`/
    // `ajusteTotal` (sem `estado`) não conta como fechada — mesmo bug
    // corrigido no lado PF em 01/10/2026 (ver _buscarItensOrcamento).
    if (!estadoDoc?.estado && abertaKeyPorCartao[g.cartaoId] === g.faturaKey) return;
    if (estadoDoc?.estado === 'paga_total') return; // já paga
    const totalDevido = estadoDoc?.ajusteTotal != null ? estadoDoc.ajusteTotal
      : (estadoDoc?.estado === 'paga_parcial' ? (g.total - (estadoDoc.valorPago || 0)) : g.total);
    if (totalDevido <= 0) return;
    const dataVenc = `${g.faturaKey}-${String(cartao.diaVencimento || cartao.diaCorte).padStart(2, '0')}`;
    const valorArred = Math.round(totalDevido * 100) / 100;
    if (g.faturaKey === prefixoMes) previstoNoMes += valorArred;
    aPagar += valorArred;
    pendentes.push({
      despesaId: null, cartaoId: g.cartaoId, faturaKey: g.faturaKey, mesAno: g.faturaKey,
      nome: `Fatura ${cartao.nome}`, categoria: 'Cartão de crédito',
      valor: valorArred, dataVencimento: dataVenc,
      vencido: dataVenc < hojeISO,
      tipoItem: 'faturaCartao',
    });
  });

  pendentes.sort((a, b) => a.dataVencimento.localeCompare(b.dataVencimento));

  return {
    kpis: {
      previstoNoMes: Math.round(previstoNoMes * 100) / 100,
      pagoNoMes: Math.round(pagoNoMes * 100) / 100,
      aPagar: Math.round(aPagar * 100) / 100,
    },
    pendentes,
  };
}

// ─── Cartões de crédito PJ ──────────────────────────────────────────────────
// Mesma lógica de fatura do PF (cadastro de cartões, sugerirFatura, estado de
// pagamento por ciclo) portada pra PJ. Diferença de modelo: no PF os itens de
// cartão vivem dentro do array `itens` de um doc mensal (por isso getOrcamento
// precisa "emprestar" itens de meses vizinhos). Aqui cada compra é um doc
// próprio na coleção plana `despesasPJ` (mesmo padrão já usado pras despesas
// comuns), com campos extras cartao/cartaoId/fatura — não existe fronteira de
// mês-documento pra contornar, então getFaturasCartaoPJ é só uma query direta
// agrupada em memória.

exports.getCartoesPJ = onCall({}, async (request) => {
  const { uid } = request.data;
  requireSelfOrAdmin(request, uid);
  const snap = await db.collection('cartoesPJ').where('uid', '==', uid).get();
  return snap.docs.map(d => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (a.criadoEmMs ?? 0) - (b.criadoEmMs ?? 0));
});

exports.saveCartaoPJ = onCall({}, async (request) => {
  _limparCamposTexto(request.data?.cartao, ['nome']); // XSS, auditoria 01/10/2026
  const { uid, cartao } = request.data;
  requireSelfOrAdmin(request, uid);
  await checkRateLimit(uid, 'saveCartaoPJ', 10, 60_000); // 10/min

  if (!cartao?.nome || typeof cartao.nome !== 'string' || !cartao.nome.trim())
    throw new HttpsError('invalid-argument', 'nome é obrigatório.');
  if (!Number.isInteger(cartao.diaCorte) || cartao.diaCorte < 1 || cartao.diaCorte > 31)
    throw new HttpsError('invalid-argument', 'diaCorte deve ser entre 1 e 31.');
  if (cartao.diaVencimento != null && (!Number.isInteger(cartao.diaVencimento) || cartao.diaVencimento < 1 || cartao.diaVencimento > 31))
    throw new HttpsError('invalid-argument', 'diaVencimento deve ser entre 1 e 31.');

  const dados = {
    nome:          cartao.nome.trim().slice(0, 100),
    diaCorte:      cartao.diaCorte,
    diaVencimento: cartao.diaVencimento || null,
    limite:        typeof cartao.limite === 'number' ? cartao.limite : null,
    ativo:         cartao.ativo !== false,
  };

  if (cartao.id) {
    const ref  = db.collection('cartoesPJ').doc(cartao.id);
    const snap = await ref.get();
    if (!snap.exists) throw new HttpsError('not-found', 'Cartão não encontrado.');
    if (snap.data().uid !== uid) throw new HttpsError('permission-denied', 'Acesso negado.');
    await ref.update(dados);
    return { id: cartao.id };
  }
  const ref = await db.collection('cartoesPJ').add({
    ...dados, uid, criadoEm: admin.firestore.FieldValue.serverTimestamp(), criadoEmMs: Date.now(),
  });
  return { id: ref.id };
});

exports.deleteCartaoPJ = onCall({}, async (request) => {
  const { uid, id } = request.data;
  requireSelfOrAdmin(request, uid);
  if (!id) throw new HttpsError('invalid-argument', 'id é obrigatório.');
  const ref  = db.collection('cartoesPJ').doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'Cartão não encontrado.');
  if (snap.data().uid !== uid) throw new HttpsError('permission-denied', 'Acesso negado.');
  await ref.delete();
  return { ok: true };
});

// ─── CRM PJ (18/11/2026, pedido Flávia para a Lica) ──────────────────────────
// Leads da empresa da usuária PJ, com a mesma régua de estágios do CRM do
// admin (Novo → Conexão → Diagnóstico → Proposta → Perdido / Convertido).
// Cada projeto é único: o valor é sempre digitado. O porte (P, M ou G) serve
// para o prazo médio de fechamento, que projeta em que mês cada lead em
// aberto deve fechar. Enquanto o porte não tem 3 projetos convertidos, vale a
// estimativa que a usuária informa (crmConfigPJ/{uid}.prazoEstimado).
// Gate de teste: só as contas abaixo até a Flávia validar.
const CRM_PJ_UIDS_TESTE = [
  'SmbehlGYm5gmB2S5J2iZrTsPuqD2', // Lica Cukier
  'zHqnrTmtbsPJMis66kf4pplH3cl2', // Flávia (master)
  'j4HCspHe6oTNaGdP4DWh6LMEhCz1', // Flavia (teste)
  'tqrwd6BpreXKBJhNtKtjGEaBq712', // Luiza (teste)
];
const CRM_PJ_ESTAGIOS = ['Novo', 'Conexão', 'Diagnóstico', 'Proposta', 'Perdido', 'Convertido'];
const CRM_PJ_FECHADOS = ['Perdido', 'Convertido'];
const _dataISO = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) ? v : null;

function _requireCrmPJ(uid) {
  if (!CRM_PJ_UIDS_TESTE.includes(uid))
    throw new HttpsError('permission-denied', 'O CRM ainda não está liberado para esta conta.');
}

exports.getCrmPJ = onCall({}, async (request) => {
  const { uid } = request.data || {};
  requireSelfOrAdmin(request, uid);
  _requireCrmPJ(uid);
  const [snap, cfg] = await Promise.all([
    db.collection('crmLeadsPJ').where('uid', '==', uid).get(),
    db.collection('crmConfigPJ').doc(uid).get(),
  ]);
  const leads = snap.docs.map(d => {
    const x = d.data();
    delete x.criadoEm; delete x.atualizadoEm; // timestamps não serializam bem no callable
    return { id: d.id, ...x };
  }).sort((a, b) => (b.atualizadoEmMs ?? 0) - (a.atualizadoEmMs ?? 0));
  const c = cfg.exists ? cfg.data() : {};
  return { leads, prazoEstimado: c.prazoEstimado || { P: null, M: null, G: null } };
});

exports.saveLeadPJ = onCall({}, async (request) => {
  _limparCamposTexto(request.data?.lead, ['nome', 'whatsapp', 'email', 'origem', 'proximoPasso', 'notas']);
  const { uid, lead } = request.data || {};
  requireSelfOrAdmin(request, uid);
  _requireCrmPJ(uid);
  await checkRateLimit(uid, 'saveLeadPJ', 30, 60_000);

  const nome = String(lead?.nome || '').trim();
  if (!nome) throw new HttpsError('invalid-argument', 'Nome é obrigatório.');
  const estagio = CRM_PJ_ESTAGIOS.includes(lead.estagio) ? lead.estagio : 'Novo';
  const valor = Number(lead.valor);
  if (lead.valor != null && lead.valor !== '' && (!isFinite(valor) || valor < 0 || valor > 100000000))
    throw new HttpsError('invalid-argument', 'Valor inválido.');
  const hoje = new Date().toISOString().slice(0, 10);
  const fechado = CRM_PJ_FECHADOS.includes(estagio);

  const dados = {
    nome:             nome.slice(0, 200),
    whatsapp:         String(lead.whatsapp || '').trim().slice(0, 40),
    email:            String(lead.email || '').trim().slice(0, 200),
    origem:           String(lead.origem || '').trim().slice(0, 60),
    porte:            ['P', 'M', 'G'].includes(lead.porte) ? lead.porte : '',
    valor:            isFinite(valor) && valor > 0 ? Math.round(valor * 100) / 100 : 0,
    estagio,
    proximoPasso:     String(lead.proximoPasso || '').trim().slice(0, 300),
    dataProximoPasso: _dataISO(lead.dataProximoPasso),
    notas:            String(lead.notas || '').trim().slice(0, 3000),
    dataEntrada:      _dataISO(lead.dataEntrada) || hoje,
    // Fechou: guarda a data (a informada ou hoje). Reabriu: limpa.
    dataFechamento:   fechado ? (_dataISO(lead.dataFechamento) || hoje) : null,
    atualizadoEm:     admin.firestore.FieldValue.serverTimestamp(),
    atualizadoEmMs:   Date.now(),
  };

  if (lead.id) {
    const ref = db.collection('crmLeadsPJ').doc(String(lead.id));
    const snap = await ref.get();
    if (!snap.exists) throw new HttpsError('not-found', 'Lead não encontrado.');
    if (snap.data().uid !== uid) throw new HttpsError('permission-denied', 'Acesso negado.');
    await ref.update(dados);
    return { id: ref.id, dataEntrada: dados.dataEntrada, dataFechamento: dados.dataFechamento };
  }
  const ref = await db.collection('crmLeadsPJ').add({
    ...dados, uid, criadoEm: admin.firestore.FieldValue.serverTimestamp(), criadoEmMs: Date.now(),
  });
  return { id: ref.id, dataEntrada: dados.dataEntrada, dataFechamento: dados.dataFechamento };
});

exports.deleteLeadPJ = onCall({}, async (request) => {
  const { uid, id } = request.data || {};
  requireSelfOrAdmin(request, uid);
  _requireCrmPJ(uid);
  if (!id) throw new HttpsError('invalid-argument', 'id é obrigatório.');
  const ref = db.collection('crmLeadsPJ').doc(String(id));
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'Lead não encontrado.');
  if (snap.data().uid !== uid) throw new HttpsError('permission-denied', 'Acesso negado.');
  await ref.delete();
  return { ok: true };
});

exports.saveCrmConfigPJ = onCall({}, async (request) => {
  const { uid, prazoEstimado } = request.data || {};
  requireSelfOrAdmin(request, uid);
  _requireCrmPJ(uid);
  const limpo = {};
  for (const p of ['P', 'M', 'G']) {
    const v = prazoEstimado?.[p];
    if (v == null || v === '') { limpo[p] = null; continue; }
    const n = Number(v);
    if (!Number.isInteger(n) || n < 1 || n > 1000)
      throw new HttpsError('invalid-argument', 'O prazo do porte ' + p + ' deve ser um número de dias entre 1 e 1000.');
    limpo[p] = n;
  }
  await db.collection('crmConfigPJ').doc(uid).set({
    prazoEstimado: limpo, uid, atualizadoEm: admin.firestore.FieldValue.serverTimestamp(),
  }, { merge: true });
  return { prazoEstimado: limpo };
});

/**
 * Lança uma compra no cartão — única ou parcelada. Cada parcela vira um doc
 * próprio em `despesasPJ` (tipo 'unica', cartao:true), ligados por
 * parcelamentoId — mesmo modelo do PF (N itens físicos, não 1 item com
 * contador dinâmico).
 */
exports.lancarCompraCartaoPJ = onCall({}, async (request) => {
  const { uid, cartaoId, data, valor, descricao, categoria, parcelado, numeroParcelas } = request.data;
  requireSelfOrAdmin(request, uid);
  await checkRateLimit(uid, 'lancarCompraCartaoPJ', 30, 60_000); // 30/min

  if (!cartaoId || typeof cartaoId !== 'string')
    throw new HttpsError('invalid-argument', 'cartaoId é obrigatório.');
  if (!data || !/^\d{4}-\d{2}-\d{2}$/.test(data))
    throw new HttpsError('invalid-argument', 'data deve estar no formato YYYY-MM-DD.');
  if (typeof valor !== 'number' || valor <= 0)
    throw new HttpsError('invalid-argument', 'valor deve ser número positivo.');
  if (!descricao || typeof descricao !== 'string' || !descricao.trim())
    throw new HttpsError('invalid-argument', 'descricao é obrigatória.');

  const cartaoRef  = db.collection('cartoesPJ').doc(cartaoId);
  const cartaoSnap = await cartaoRef.get();
  if (!cartaoSnap.exists) throw new HttpsError('not-found', 'Cartão não encontrado.');
  const cartao = cartaoSnap.data();
  if (cartao.uid !== uid) throw new HttpsError('permission-denied', 'Acesso negado.');

  const descricaoSafe = descricao.trim().slice(0, 150);
  const categoriaSafe = categoria ? String(categoria).trim().slice(0, 100) : null;
  const nParcelas = parcelado ? Number(numeroParcelas) : 1;
  if (parcelado && (!Number.isInteger(nParcelas) || nParcelas < 2 || nParcelas > 60))
    throw new HttpsError('invalid-argument', 'numeroParcelas deve ser um inteiro entre 2 e 60.');

  const valorParcela = nParcelas > 1 ? Math.round((valor / nParcelas) * 100) / 100 : valor;
  const parcelamentoId = nParcelas > 1 ? require('crypto').randomUUID() : null;

  // Mesma aritmética de sugerirFatura, avançando 1 mês por parcela a partir
  // da fatura da 1ª parcela (idêntico ao fluxo do PF).
  const faturaBase = _sugerirFatura(data, cartao.diaCorte, cartao.diaVencimento || 1);
  const [fAnoBase, fMesBase] = faturaBase.split('-').map(Number);

  const batch = db.batch();
  const idsGerados = [];
  for (let i = 0; i < nParcelas; i++) {
    const d = new Date(fAnoBase, fMesBase - 1 + i, 1);
    const faturaKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const ref = db.collection('despesasPJ').doc();
    idsGerados.push(ref.id);
    batch.set(ref, {
      uid,
      nome: nParcelas > 1 ? `${descricaoSafe} — Parcela ${i + 1}/${nParcelas}` : descricaoSafe,
      categoria: categoriaSafe,
      valor: valorParcela,
      valorTotal: nParcelas > 1 ? valor : null,
      tipo: 'unica',
      data: i === 0 ? data : `${faturaKey}-01`,
      diaVencimento: null, mesesRestantes: null, numeroParcelas: null,
      ativo: true,
      cartao: true,
      cartaoId,
      fatura: faturaKey,
      origem: nParcelas > 1 ? 'parcelamento' : 'manual',
      ...(parcelamentoId ? { parcelamentoId, parcelaAtual: i + 1, parcelasTotal: nParcelas } : {}),
    });
  }
  await batch.commit();
  return { ok: true, ids: idsGerados, fatura: faturaBase, parcelamentoId };
});

/**
 * Remove parcelas futuras (a partir de hoje) de uma compra parcelada no
 * cartão — mesmo espírito de cancelarParcelamento do PF. Parcelas já
 * vencidas/passadas são preservadas como histórico.
 */
exports.cancelarParcelasCartaoPJ = onCall({}, async (request) => {
  const { uid, parcelamentoId } = request.data;
  requireSelfOrAdmin(request, uid);
  if (!parcelamentoId) throw new HttpsError('invalid-argument', 'parcelamentoId é obrigatório.');
  const hojeISO = new Date().toISOString().slice(0, 10);
  const snap = await db.collection('despesasPJ')
    .where('uid', '==', uid).where('parcelamentoId', '==', parcelamentoId).get();
  const batch = db.batch();
  let removidas = 0;
  snap.docs.forEach(d => {
    const it = d.data();
    if (it.data >= hojeISO) { batch.delete(d.ref); removidas++; }
  });
  await batch.commit();
  return { ok: true, removidas };
});

/**
 * Agrega os lançamentos de cartão em faturas por cartaoId+fatura, pra
 * alimentar a aba Faturas de cartoes-pj.html.
 */
exports.getFaturasCartaoPJ = onCall({}, async (request) => {
  const { uid } = request.data;
  requireSelfOrAdmin(request, uid);

  const [cartoesSnap, itensSnap, estadosSnap] = await Promise.all([
    db.collection('cartoesPJ').where('uid', '==', uid).get(),
    db.collection('despesasPJ').where('uid', '==', uid).where('cartao', '==', true).get(),
    db.collection('faturaEstadosPJ').where('uid', '==', uid).get(),
  ]);

  const cartoes = cartoesSnap.docs.map(d => ({ id: d.id, ...d.data() }));
  const hojeStr = hoje();
  const abertaKeyPorCartao = {};
  cartoes.forEach(c => {
    if (c.diaCorte) abertaKeyPorCartao[c.id] = _sugerirFatura(hojeStr, c.diaCorte, c.diaVencimento || 1);
  });

  const estadosPorChave = {};
  estadosSnap.docs.forEach(d => { estadosPorChave[d.id] = d.data(); });

  const grupos = {};
  itensSnap.docs.forEach(d => {
    const it = { id: d.id, ...d.data() };
    const chave = `${it.cartaoId}_${it.fatura}`;
    if (!grupos[chave]) grupos[chave] = { cartaoId: it.cartaoId, faturaKey: it.fatura, itens: [] };
    grupos[chave].itens.push(it);
  });

  const faturas = Object.values(grupos).map(g => {
    const total = Math.round(g.itens.reduce((s, it) => s + it.valor, 0) * 100) / 100;
    const estadoDoc = estadosPorChave[`${uid}_${g.cartaoId}_${g.faturaKey}`] || null;
    // "Aberta" é recalculada a cada leitura a partir do diaCorte ATUAL do
    // cartão — editar o diaCorte (corrigir um erro de digitação, por
    // exemplo) muda o que "hoje" mapeia pra qual fatura, e uma fatura já
    // fechada/paga podia voltar a aparecer como aberta, com o total antigo
    // (ajusteTotal) da época em que foi paga, divergindo dos lançamentos
    // reais. Uma fatura com ESTADO DE PAGAMENTO salvo (paga total/parcial)
    // nunca mais volta a ser "aberta" — o ciclo dela já fechou de verdade,
    // independente do que o diaCorte disser agora (achado 26/08/2026, Flávia:
    // Márcia editou o dia de corte e a fatura aberta mudou de valor
    // sozinha). `estadoDoc` só com `ajusteValor` (sem `estado`) não conta —
    // mesmo bug corrigido no lado PF em 01/10/2026 (ver _buscarItensOrcamento).
    const aberta = !estadoDoc?.estado && abertaKeyPorCartao[g.cartaoId] === g.faturaKey;
    return {
      cartaoId: g.cartaoId,
      faturaKey: g.faturaKey,
      itens: g.itens.sort((a, b) => (a.data || '').localeCompare(b.data || '')),
      total,
      totalExibido: estadoDoc?.ajusteTotal != null ? estadoDoc.ajusteTotal : total,
      estado: estadoDoc?.estado || null,
      valorPago: estadoDoc?.valorPago ?? null,
      rollover: estadoDoc?.rollover ?? null,
      aberta,
    };
  }).sort((a, b) => a.faturaKey.localeCompare(b.faturaKey));

  return { cartoes, faturas };
});

/**
 * Salva o estado de pagamento de uma fatura PJ (total/parcial/ajuste). Mesmo
 * comportamento de saveFaturaEstado do PF — se parcial com rollover>0, cria
 * automaticamente uma despesa (doc despesasPJ cartao:true) na fatura seguinte.
 */
exports.saveFaturaEstadoPJ = onCall({}, async (request) => {
  const { uid, cartaoId, faturaKey, ajusteTotal, estado, valorPago, rollover, nomeCartao, nextFaturaKey } = request.data;
  requireSelfOrAdmin(request, uid);
  await checkRateLimit(uid, 'saveFaturaEstadoPJ', 20, 60_000); // 20/min

  if (!cartaoId || typeof cartaoId !== 'string')
    throw new HttpsError('invalid-argument', 'cartaoId é obrigatório.');
  if (!faturaKey || !/^\d{4}-\d{2}$/.test(faturaKey))
    throw new HttpsError('invalid-argument', 'faturaKey deve estar no formato YYYY-MM.');

  const docId = `${uid}_${cartaoId}_${faturaKey}`;
  const update = { uid, cartaoId, faturaKey, atualizadoEm: admin.firestore.FieldValue.serverTimestamp() };
  if (ajusteTotal === null) update.ajusteTotal = admin.firestore.FieldValue.delete();
  else if (ajusteTotal != null) update.ajusteTotal = ajusteTotal;
  if (estado    != null) update.estado    = estado;
  if (valorPago != null) update.valorPago = valorPago;
  if (rollover  != null) update.rollover  = rollover;

  const ops = [db.collection('faturaEstadosPJ').doc(docId).set(update, { merge: true })];

  if (estado === 'paga_parcial' && rollover > 0 && nextFaturaKey && /^\d{4}-\d{2}$/.test(nextFaturaKey)) {
    const nomeCartaoSafe = (nomeCartao || cartaoId).slice(0, 60);
    const [fAno, fMes] = faturaKey.split('-').map(Number);
    const MESES_PT = ['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez'];
    ops.push(db.collection('despesasPJ').add({
      uid, nome: `Saldo pendente ${nomeCartaoSafe} - Fatura ${MESES_PT[fMes - 1]}/${fAno}`,
      categoria: 'Cartão de crédito',
      valor: Math.round(rollover * 100) / 100, valorTotal: null,
      tipo: 'unica', data: `${nextFaturaKey}-01`,
      diaVencimento: null, mesesRestantes: null, numeroParcelas: null,
      ativo: true, cartao: true, cartaoId, fatura: nextFaturaKey, origem: 'rollover',
    }));
  }

  await Promise.all(ops);
  return { ok: true };
});

// ─── Outras entradas PJ (fatia 2, achado 27/07/2026) ───────────────────────
// Nem toda entrada de caixa é venda: aporte de sócio (capital, não é
// receita) e reembolso (dinheiro que volta, não é venda) são eventos reais
// que o Fluxo de Caixa precisa refletir sem passar por nota fiscal. Categoria
// é fechada nessas duas + "outro" — NÃO existe categoria pra receita não
// declarada: isso é sonegação fiscal (Lei 8.137/90), fora de questão como
// funcionalidade suportada por este sistema.
// "venda_sem_nota" (30/07/2026, achado de Flávia na importação de extrato):
// venda ANTIGA, cuja nota fiscal já foi emitida fora deste sistema (a venda é
// anterior ao uso do dashboard) — não é receita não declarada, é só recebimento
// que nunca teve `notaEmitida` cadastrada aqui. Não entra na Receita Bruta da
// DRE (que só soma `notasEmitidas`), entra certo no Fluxo de Caixa (mesmo
// caminho de `outrasEntradasPJ` já usado pelas outras 3 categorias).
const CATEGORIA_OUTRA_ENTRADA = ['aporte_socio', 'reembolso', 'outro', 'venda_sem_nota'];

exports.getOutrasEntradasPJ = onCall({}, async (request) => {
  const { uid, mes, ano } = request.data;
  requireSelfOrAdmin(request, uid);
  if (!mes || !ano) throw new HttpsError('invalid-argument', 'mes e ano são obrigatórios.');
  const snap = await db.collection('outrasEntradasPJ')
    .where('uid', '==', uid).where('mes', '==', mes).where('ano', '==', ano).orderBy('data').get();
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
});

exports.saveOutraEntradaPJ = onCall({}, async (request) => {
  _limparCamposTexto(request.data, ['descricao']); // XSS, auditoria 01/10/2026
  const { uid, id, descricao, valor, data, categoria } = request.data;
  requireSelfOrAdmin(request, uid);
  if (!descricao || typeof descricao !== 'string' || !descricao.trim())
    throw new HttpsError('invalid-argument', 'descricao é obrigatória.');
  if (typeof valor !== 'number' || valor <= 0) throw new HttpsError('invalid-argument', 'valor deve ser maior que zero.');
  if (!data || !/^\d{4}-\d{2}-\d{2}$/.test(data))
    throw new HttpsError('invalid-argument', 'data deve estar no formato YYYY-MM-DD.');
  if (!CATEGORIA_OUTRA_ENTRADA.includes(categoria))
    throw new HttpsError('invalid-argument', `categoria deve ser uma de: ${CATEGORIA_OUTRA_ENTRADA.join(', ')}.`);

  const [ano, mes] = data.split('-').map(Number);
  const dados = { descricao: descricao.trim().slice(0, 200), valor, data, categoria, mes, ano };

  let entradaId = id;
  if (id) {
    const ref  = db.collection('outrasEntradasPJ').doc(id);
    const snap = await ref.get();
    if (!snap.exists) throw new HttpsError('not-found', 'Lançamento não encontrado.');
    if (snap.data().uid !== uid) throw new HttpsError('permission-denied', 'Acesso negado.');
    await ref.update(dados);
  } else {
    const ref = await db.collection('outrasEntradasPJ')
      .add({ ...dados, uid, criadoEm: admin.firestore.FieldValue.serverTimestamp() });
    entradaId = ref.id;
  }
  return { id: entradaId, ok: true };
});

exports.deleteOutraEntradaPJ = onCall({}, async (request) => {
  const { uid, id } = request.data;
  requireSelfOrAdmin(request, uid);
  if (!id) throw new HttpsError('invalid-argument', 'id é obrigatório.');
  const ref  = db.collection('outrasEntradasPJ').doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'Lançamento não encontrado.');
  if (snap.data().uid !== uid) throw new HttpsError('permission-denied', 'Acesso negado.');
  await ref.delete();
  return { ok: true };
});

exports.getImpostosPrevistos = onCall({}, async (request) => {
  const { uid, mes, ano } = request.data;
  requireSelfOrAdmin(request, uid);
  if (!mes || !ano) throw new HttpsError('invalid-argument', 'mes e ano são obrigatórios.');

  const porId = new Map();

  // 1) Linhas da própria competência (mês pra provisionar/acompanhar) — só
  // leitura quando o vencimento cai num mês diferente da competência (o
  // caso comum: defasagemMeses>0), porque a ação de pagar só faz sentido
  // no mês do vencimento real (ver bloco 3 abaixo). referenciaTrimestral
  // (linha mensal do IRPJ/CSLL, só informativa) nunca tem ação, em
  // nenhum mês.
  const snap = await db.collection('impostosPrevistos')
    .where('uid', '==', uid).where('mes', '==', mes).where('ano', '==', ano).orderBy('vencimento').get();
  snap.docs.forEach(d => {
    const data = d.data();
    const mesVenc = Number((data.vencimento || '').slice(5, 7));
    const somenteLeitura = !!data.referenciaTrimestral || mesVenc !== mes;
    porId.set(d.id, { id: d.id, ...data, ...(somenteLeitura ? { somenteLeitura: true } : {}) });
  });

  // 2) Linha trimestral acumulada (IRPJ/CSLL) fica guardada no último mês do
  // trimestre, mas mostra em TODOS os 3 meses do trimestre — a usuária quer
  // ver o valor acumulado assim que existir, não só no mês de fechamento
  // (achado 23/07/2026). Sempre só leitura aqui — a ação de pagar só libera
  // no mês do vencimento real (bloco 3), que não é nenhum dos 3 meses do
  // trimestre (vencimento é no mês SEGUINTE ao trimestre fechar).
  const trimestre = _trimestreDoMes(mes);
  const ultimoMesTrimestre = _mesesDoTrimestre(trimestre)[2];
  if (mes !== ultimoMesTrimestre) {
    const snapTri = await db.collection('impostosPrevistos')
      .where('uid', '==', uid).where('mes', '==', ultimoMesTrimestre).where('ano', '==', ano).get();
    snapTri.docs
      .filter(d => d.data().trimestre === trimestre)
      .forEach(d => porId.set(d.id, { id: d.id, ...d.data(), somenteLeitura: true }));
  }

  // 3) Linhas cujo VENCIMENTO cai neste mês, não importa em que competência
  // foram geradas (ex: DARF de julho vence em agosto; provisão trimestral
  // de julho/agosto/setembro vence em outubro) — aqui a ação de pagar
  // libera de verdade, sobrescrevendo o somenteLeitura dos blocos acima se
  // a mesma linha também apareceu como competência/acumulado de outro mês
  // (achado 25/07/2026, Flávia: "o botão de pagamento deve aparecer
  // somente no mês de vencimento" — mais fácil baixar o boleto no mês que
  // ele realmente vence do que voltar pro mês de competência).
  // referenciaTrimestral nunca entra aqui — nunca tem ação, em mês nenhum.
  const inicioMes = `${ano}-${String(mes).padStart(2, '0')}-01`;
  const fimMes = `${ano}-${String(mes).padStart(2, '0')}-${String(new Date(ano, mes, 0).getDate()).padStart(2, '0')}`;
  const snapVencimento = await db.collection('impostosPrevistos')
    .where('uid', '==', uid).where('vencimento', '>=', inicioMes).where('vencimento', '<=', fimMes).get();
  snapVencimento.docs.forEach(d => {
    const data = d.data();
    if (data.referenciaTrimestral) return;
    porId.set(d.id, { id: d.id, ...data });
  });

  return [...porId.values()].sort((a, b) => (a.vencimento || '').localeCompare(b.vencimento || ''));
});

exports.editarValorImpostoPrevisto = onCall({}, async (request) => {
  const { uid, id, valor } = request.data;
  requireSelfOrAdmin(request, uid);
  if (!id) throw new HttpsError('invalid-argument', 'id é obrigatório.');
  if (typeof valor !== 'number' || valor < 0) throw new HttpsError('invalid-argument', 'valor deve ser um número não-negativo.');
  const ref  = db.collection('impostosPrevistos').doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'Imposto previsto não encontrado.');
  if (snap.data().uid !== uid) throw new HttpsError('permission-denied', 'Acesso negado.');
  // origem 'manual' pra essa linha nunca mais ser sobrescrita por uma
  // regeração automática futura (relevante pros tributos tipo 'fixo').
  await ref.update({ valor, origem: 'manual' });
  return { ok: true };
});

exports.marcarImpostoPago = onCall({}, async (request) => {
  const { uid, id, pago, dataPagamento } = request.data;
  requireSelfOrAdmin(request, uid);
  if (!id) throw new HttpsError('invalid-argument', 'id é obrigatório.');
  // dataPagamento é opcional (retrocompatível — botão manual de "✓ Pago"
  // não manda esse campo, cai no padrão de hoje). Passado explicitamente
  // pela importação de extrato com IA (28/07/2026), pra não gravar a data de
  // hoje quando o pagamento na verdade aconteceu numa data passada do
  // extrato importado.
  if (dataPagamento != null && !/^\d{4}-\d{2}-\d{2}$/.test(dataPagamento)) {
    throw new HttpsError('invalid-argument', 'dataPagamento deve estar no formato YYYY-MM-DD.');
  }
  const ref  = db.collection('impostosPrevistos').doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'Imposto previsto não encontrado.');
  if (snap.data().uid !== uid) throw new HttpsError('permission-denied', 'Acesso negado.');
  const marcarPago = pago !== false;
  await ref.update({
    pago: marcarPago,
    ...(marcarPago
      ? { pagoEm: dataPagamento || new Date().toISOString().slice(0, 10) }
      : { pagoEm: admin.firestore.FieldValue.delete() }),
  });
  return { ok: true };
});

exports.deleteImpostoPrevisto = onCall({}, async (request) => {
  const { uid, id } = request.data;
  requireSelfOrAdmin(request, uid);
  if (!id) throw new HttpsError('invalid-argument', 'id é obrigatório.');
  const ref  = db.collection('impostosPrevistos').doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'Imposto previsto não encontrado.');
  if (snap.data().uid !== uid) throw new HttpsError('permission-denied', 'Acesso negado.');
  await ref.delete();
  return { ok: true };
});

/**
 * Notificação diária de tributos PJ com vencimento hoje.
 * Enviada para a Flávia às 8h (horário de Brasília), mesmo horário e mesmo
 * padrão do notifCobrancasDia (pedido 24/07/2026: "quero aviso para me
 * lembrar desses vcto assim como vc fez para lembrar as cobranças").
 *
 * Retrofit 24/07/2026: escopo continua só a conta admin da Flávia (uid
 * resolvido em runtime pelo e-mail master) — vira multi-conta quando o
 * Dashboard PJ estiver no ar de verdade, cada PJ com seu próprio lembrete.
 */
exports.notifImpostosDia = onSchedule(
  { schedule: '0 8 * * *', timeZone: 'America/Sao_Paulo', secrets: ['GMAIL_APP_PASSWORD'] },
  async () => {
  if (await jaExecutouHoje('notifImpostosDia')) return;
  const hoje = new Date().toISOString().slice(0, 10);

  const adminUser = await admin.auth().getUserByEmail(ADMIN_MASTER_EMAIL);
  const snap = await db.collection('impostosPrevistos')
    .where('uid', '==', adminUser.uid)
    .where('vencimento', '==', hoje)
    .where('pago', '==', false)
    .get();

  if (snap.empty) return;

  // Exclui as linhas mensais de referência dos tributos trimestrais — o
  // vencimento delas não é um prazo de pagamento real (só a linha
  // trimestral acumulada é paga de fato), avisar dessa data confundiria.
  const impostos = snap.docs.map(d => d.data()).filter(i => !i.referenciaTrimestral);
  if (!impostos.length) return;

  await sendEmail({
    to:      ADMIN_EMAIL,
    subject: `Tributos de hoje — ${hoje}`,
    html:    emailImpostosDia(impostos),
  });
  await marcarEnviado('notifImpostosDia');
});

// ─── DASHBOARD PJ (fatia 1: conta + onboarding + Impostos) ────────────────────
// 24/07/2026. Decisão de Flávia: login separado (login-pj.html), mas MESMO
// Firebase Auth do projeto — uma mentorada pode usar o mesmo e-mail/senha na
// conta PF e na PJ. A separação é de coleção (`contasPJ`, nunca `mentoradas`)
// e de páginas, não de identidade de autenticação. As 3 coleções do módulo de
// Impostos (retrofit multi-tenant, ver acima) já funcionam com qualquer uid
// sem mudança nenhuma — a conta PJ simplesmente passa o próprio uid.

/**
 * Devolve o doc de onboarding da conta PJ do uid, ou null se ainda não
 * completou (usado por login-pj.html pra decidir onboarding-pj x impostos-pj).
 */
// minInstances:1 removido (02/10/2026) — mesmo motivo de getDashboardHome
// logo acima: ~R$60/mês fixo pra ~10 chamadas/dia não compensa.
exports.getContaPJ = onCall(async (request) => {
  const { uid } = request.data;
  await requireContaPJAccess(db, request, uid);
  const snap = await db.collection('contasPJ').doc(uid).get();
  return snap.exists ? { id: snap.id, ...snap.data() } : null;
});

/**
 * Existência/status do lado PF pra este uid — usado pelo atalho recíproco
 * PF↔PJ (achado 27/08/2026, Flávia: se a mentorada tem os dois ativos,
 * mostra um atalho de um dashboard pro outro). Uma conta PJ avulsa (Kiwify
 * "dashboard_pj") NÃO cria doc em `mentoradas` — por isso `ativa: false`
 * quando o doc simplesmente não existe, em vez de lançar erro (diferente de
 * getNivelAcesso, que lança not-found — aqui "não tem PF" é uma resposta
 * válida, não uma exceção).
 */
exports.getStatusContaPF = onCall({}, async (request) => {
  const { uid } = request.data;
  requireSelfOrAdmin(request, uid);
  const snap = await db.collection('mentoradas').doc(uid).get();
  return { ativa: snap.exists && snap.data().status === 'ativa' };
});

/**
 * Status de onboarding FUNCIONAL do Dashboard PJ (não confundir com o
 * onboarding de cadastro em onboarding-pj.html, que só grava nome/CNPJ/
 * regime). Usado por notas-pj.html pra montar o checklist de primeiros
 * passos (achado 03/08/2026, Flávia: nada ensina a usuária a ordem de uso
 * — tributos configurados antes de Impostos Previstos calcular certo,
 * despesas fixas antes do DRE fechar certo, reserva criada antes de dar
 * pra registrar aporte). Todas as checagens são de existência (limit 1,
 * baratas) e rodam em paralelo — não vira mais uma sequência de round
 * trips na página que acabamos de otimizar.
 */
exports.getOnboardingStatusPJ = onCall({}, async (request) => {
  const { uid } = request.data;
  requireSelfOrAdmin(request, uid);

  const [tribSnap, despSnap, resSnap, notaSnap] = await Promise.all([
    db.collection('tributosConfig').where('uid', '==', uid).limit(1).get(),
    db.collection('despesasPJ').where('uid', '==', uid).limit(1).get(),
    db.collection('reservasPJ').where('uid', '==', uid).get(),
    db.collection('notasEmitidas').where('uid', '==', uid).limit(1).get(),
  ]);

  // Aporte fica em subcoleção por reserva (sem índice de collection group,
  // mesma limitação já documentada em getFluxoCaixaPJ) — só checa se
  // existir ao menos 1 reserva, pra não gastar leitura à toa.
  let temAporte = false;
  if (!resSnap.empty) {
    const movSnaps = await Promise.all(
      resSnap.docs.map(d => d.ref.collection('movimentos').where('tipo', '==', 'aporte').limit(1).get())
    );
    temAporte = movSnaps.some(s => !s.empty);
  }

  return {
    temTributos: !tribSnap.empty,
    temDespesas: !despSnap.empty,
    temReserva: !resSnap.empty,
    temNota: !notaSnap.empty,
    temAporte,
  };
});

/**
 * Cria ou atualiza o onboarding da conta PJ (nome da empresa, CNPJ opcional,
 * regime tributário — campo informativo, não aciona cálculo nenhum, ver
 * BLUEPRINT do Dashboard PJ). `ativo` só é setado na criação (true por
 * padrão) — depois disso é controlado só pelo admin via definirAcessoPJ,
 * nunca reescrito aqui num reenvio do formulário de onboarding.
 */
exports.salvarOnboardingPJ = onCall({}, async (request) => {
  const { uid, nomeEmpresa, cnpj, regime } = request.data;
  const auth = requireSelfOrAdmin(request, uid);
  if (!nomeEmpresa || typeof nomeEmpresa !== 'string' || !nomeEmpresa.trim())
    throw new HttpsError('invalid-argument', 'nomeEmpresa é obrigatório.');
  if (!['mei', 'simples', 'presumido'].includes(regime))
    throw new HttpsError('invalid-argument', "regime deve ser 'mei', 'simples' ou 'presumido'.");
  if (cnpj && !/^\d{14}$/.test(String(cnpj).replace(/\D/g, '')))
    throw new HttpsError('invalid-argument', 'cnpj deve ter 14 dígitos.');

  const ref  = db.collection('contasPJ').doc(uid);
  const jaExiste = (await ref.get()).exists;
  await ref.set({
    nomeEmpresa: nomeEmpresa.trim().slice(0, 150),
    cnpj:        cnpj ? String(cnpj).replace(/\D/g, '') : null,
    regime,
    ...(jaExiste ? {} : {
      ativo: true,
      criadoEm: admin.firestore.FieldValue.serverTimestamp(),
      // Só a própria titular gera aceite (auditoria 28/11/2026). Conta criada
      // pelo admin fica sem aceite e a titular vê o modal no primeiro login.
      // Consentimento LGPD registrado no mesmo momento da criação — o
      // formulário de onboarding-pj.html exige o checkbox de ciência antes de
      // habilitar o botão "Continuar", então concluir o onboarding já
      // significa aceite (29/07/2026, ver .build-scope.md). Contas já
      // existentes (onboarding feito antes desta fatia) recebem o consentimento
      // separadamente via aceitarLGPDPJ, no primeiro login após o deploy.
      ...(auth.uid === uid ? {
        lgpdAceitePJ: true,
        lgpdAceiteDataPJ: admin.firestore.FieldValue.serverTimestamp(),
        lgpdVersao: LGPD_VERSAO_ATUAL,
        lgpdHistorico: [{ versao: LGPD_VERSAO_ATUAL, data: admin.firestore.Timestamp.now() }],
      } : {}),
    }),
    atualizadoEm: admin.firestore.FieldValue.serverTimestamp(),
  }, { merge: true });
  return { ok: true };
});

/**
 * Registra o consentimento LGPD de uma conta PJ que já existia antes desta
 * fatia (29/07/2026) — só é chamada quando `contasPJ` já existe (login-pj.html
 * mostra o modal de consentimento só nesse caso; onboarding novo já grava o
 * aceite dentro de salvarOnboardingPJ, sem precisar desta function).
 */
exports.aceitarLGPDPJ = onCall({}, async (request) => {
  const { uid } = request.data;
  // Aceite é ato da titular: nem o admin grava em nome dela (auditoria 28/11/2026).
  if (requireAuth(request).uid !== uid) throw new HttpsError('permission-denied', 'Acesso negado.');
  const ok = await _registrarAceiteLGPD(
    db.collection('contasPJ').doc(uid), 'lgpdAceitePJ', 'lgpdAceiteDataPJ');
  if (!ok) throw new HttpsError('not-found', 'Conta PJ não encontrada.');
  return { ok: true };
});

// ─── Usuários secundários do Dashboard PJ (02/09/2026) ────────────────────────
// Caso Isabela: quem cuida das contas a receber é a funcionária dela, não a
// titular. A titular passa a poder cadastrar, dentro do próprio Dashboard PJ,
// usuários secundários com login/senha próprios (mesmo Firebase Auth do
// projeto) e permissão granular por aba — sem precisar compartilhar a
// própria senha nem pedir pra Flávia fazer isso manualmente. Ver
// requireContaPJAccess em lib/auth.js pra como a permissão é checada nas
// functions de leitura/escrita de cada aba.
//
// Fase 1 cobre só a aba "recebimentos" (Contas a Receber) — as demais abas
// entram depois, conforme validação com a Isabela.
const ABAS_PJ_VALIDAS = [
  'notas', 'recebimentos', 'impostos', 'contasAPagar', 'cartoes',
  'dre', 'proLabore', 'fluxoCaixa', 'reservas',
];

function _validarAbasPermitidas(abas) {
  if (!Array.isArray(abas) || abas.length === 0) {
    throw new HttpsError('invalid-argument', 'abasPermitidas deve ter ao menos uma aba.');
  }
  const invalidas = abas.filter(a => !ABAS_PJ_VALIDAS.includes(a));
  if (invalidas.length > 0) {
    throw new HttpsError('invalid-argument', `Aba(s) inválida(s): ${invalidas.join(', ')}.`);
  }
}

/**
 * Cria um usuário secundário com acesso ao Dashboard PJ de `uidTitular`.
 * Exclusivo para a titular da conta (ou admin). Cria conta no Firebase Auth
 * (mesma base do projeto), grava a custom claim `pjOwnerUid` — quem é a
 * titular, estável, só muda com refresh de token — e o doc de permissão em
 * `contasPJ/{uidTitular}/usuariosSecundarios/{subUid}`, que é a fonte de
 * verdade lida a cada chamada (ver requireContaPJAccess). Envia e-mail de
 * convite com link pra definir senha.
 */
exports.criarUsuarioSecundarioPJ = onCall({ secrets: SECRETS_EMAIL }, async (request) => {
  _limparCamposTexto(request.data, ['nome']); // XSS, auditoria 01/10/2026
  const { uidTitular, nome, email, abasPermitidas } = request.data;
  requireSelfOrAdmin(request, uidTitular);

  if (!nome || typeof nome !== 'string' || !nome.trim())
    throw new HttpsError('invalid-argument', 'nome é obrigatório.');
  if (!email || typeof email !== 'string' || !email.includes('@'))
    throw new HttpsError('invalid-argument', 'e-mail inválido.');
  _validarAbasPermitidas(abasPermitidas);

  const contaSnap = await db.collection('contasPJ').doc(uidTitular).get();
  if (!contaSnap.exists) throw new HttpsError('not-found', 'Conta PJ não encontrada.');
  const nomeEmpresa = contaSnap.data().nomeEmpresa || 'sua empresa';

  const emailNorm = email.trim().toLowerCase();
  let userRecord;
  try {
    userRecord = await admin.auth().createUser({
      email: emailNorm,
      displayName: nome.trim().slice(0, 150),
      password: gerarSenhaTemporaria(),
      emailVerified: false,
    });
  } catch (err) {
    if (err.code === 'auth/email-already-exists') {
      throw new HttpsError('already-exists', 'Já existe uma conta com esse e-mail.');
    }
    throw new HttpsError('internal', `Erro ao criar usuário: ${err.message}`);
  }

  await admin.auth().setCustomUserClaims(userRecord.uid, { pjOwnerUid: uidTitular });

  await db.collection('contasPJ').doc(uidTitular)
    .collection('usuariosSecundarios').doc(userRecord.uid)
    .set({
      nome: nome.trim().slice(0, 150),
      email: emailNorm,
      abasPermitidas,
      ativo: true,
      criadoEm: admin.firestore.FieldValue.serverTimestamp(),
    });

  try {
    const link = await admin.auth().generatePasswordResetLink(emailNorm, {
      url: 'https://dashboard.flaviaschusciman.com/login-pj.html',
    });
    await sendEmail({
      to: emailNorm,
      subject: `Você foi convidada para o Dashboard PJ — ${nomeEmpresa}`,
      html: emailConviteUsuarioSecundarioPJ(_primeiroNome(nome, ''), nomeEmpresa, link),
    });
  } catch (err) {
    console.error(`[criarUsuarioSecundarioPJ] Falha ao enviar convite (uid=${userRecord.uid}):`, err.message);
    // Não falha a criação — a titular pode reenviar depois; a conta já existe.
  }

  return { ok: true, uid: userRecord.uid };
});

/**
 * Lista os usuários secundários da conta PJ de `uidTitular`.
 */
exports.listarUsuariosSecundariosPJ = onCall({}, async (request) => {
  const { uidTitular } = request.data;
  requireSelfOrAdmin(request, uidTitular);
  const snap = await db.collection('contasPJ').doc(uidTitular)
    .collection('usuariosSecundarios').get();
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
});

/**
 * Autoconsulta de permissões — chamável por qualquer usuário logado,
 * inclusive um secundário verificando as próprias permissões (não precisa
 * de acesso à conta da titular pra isso, diferente de
 * listarUsuariosSecundariosPJ que é exclusivo da titular/admin). Usado por
 * login-pj.html pra decidir destino após o login.
 */
exports.minhasPermissoesPJ = onCall({}, async (request) => {
  const auth = requireAuth(request);
  const uidTitular = auth.token.pjOwnerUid;
  if (!uidTitular) return { ehSecundario: false };

  const snap = await db.collection('contasPJ').doc(uidTitular)
    .collection('usuariosSecundarios').doc(auth.uid).get();
  if (!snap.exists) return { ehSecundario: true, ativo: false, abasPermitidas: [], uidTitular };

  const d = snap.data();
  return {
    ehSecundario: true,
    ativo: d.ativo === true,
    abasPermitidas: Array.isArray(d.abasPermitidas) ? d.abasPermitidas : [],
    uidTitular,
  };
});

/**
 * Edita permissões (abas) e/ou ativa/desativa um usuário secundário.
 * Desativar aqui bloqueia o acesso imediatamente (checado no Firestore a
 * cada chamada) e também desabilita a conta no Firebase Auth, por segurança
 * — mesmo padrão de definirAcessoPJ pra conta titular.
 */
exports.editarUsuarioSecundarioPJ = onCall({}, async (request) => {
  const { uidTitular, subUid, abasPermitidas, ativo } = request.data;
  requireSelfOrAdmin(request, uidTitular);
  if (!subUid) throw new HttpsError('invalid-argument', 'subUid é obrigatório.');

  const ref = db.collection('contasPJ').doc(uidTitular)
    .collection('usuariosSecundarios').doc(subUid);
  if (!(await ref.get()).exists) throw new HttpsError('not-found', 'Usuário secundário não encontrado.');

  const dados = {};
  if (abasPermitidas !== undefined) {
    _validarAbasPermitidas(abasPermitidas);
    dados.abasPermitidas = abasPermitidas;
  }
  if (ativo !== undefined) {
    if (typeof ativo !== 'boolean') throw new HttpsError('invalid-argument', 'ativo deve ser true ou false.');
    dados.ativo = ativo;
  }
  if (Object.keys(dados).length === 0)
    throw new HttpsError('invalid-argument', 'Informe abasPermitidas e/ou ativo.');

  await ref.update(dados);
  if (ativo !== undefined) {
    await admin.auth().updateUser(subUid, { disabled: !ativo }).catch(err => {
      console.error(`[editarUsuarioSecundarioPJ] Falha ao (des)ativar Auth (subUid=${subUid}):`, err.message);
    });
  }
  return { ok: true };
});

/**
 * Remove um usuário secundário — apaga a conta do Firebase Auth e o doc de
 * permissão. Irreversível (a titular pode recriar do zero se precisar).
 */
exports.excluirUsuarioSecundarioPJ = onCall({}, async (request) => {
  const { uidTitular, subUid } = request.data;
  requireSelfOrAdmin(request, uidTitular);
  if (!subUid) throw new HttpsError('invalid-argument', 'subUid é obrigatório.');

  const ref = db.collection('contasPJ').doc(uidTitular)
    .collection('usuariosSecundarios').doc(subUid);
  if (!(await ref.get()).exists) throw new HttpsError('not-found', 'Usuário secundário não encontrado.');

  await admin.auth().deleteUser(subUid).catch(err => {
    console.error(`[excluirUsuarioSecundarioPJ] Falha ao remover do Auth (subUid=${subUid}):`, err.message);
  });
  await ref.delete();
  return { ok: true };
});

/**
 * Liga/desliga o acesso PJ de um uid (independente do PF — achado 26/07/2026:
 * uma mentorada pode ter PF, PJ, ou os dois, e cada um precisa ser
 * controlável separado, sem depender do Auth `disabled` compartilhado).
 * Exclusivo para admin.
 */
exports.definirAcessoPJ = onCall({}, async (request) => {
  requireAdmin(request);
  const { uid, ativo } = request.data;
  if (!uid) throw new HttpsError('invalid-argument', 'uid é obrigatório.');
  if (typeof ativo !== 'boolean') throw new HttpsError('invalid-argument', 'ativo deve ser true ou false.');
  const ref  = db.collection('contasPJ').doc(uid);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'Esta conta ainda não tem onboarding PJ.');
  await ref.update({ ativo });
  return { ok: true };
});

/**
 * Cria o acesso ao Dashboard PJ pelo admin (06/11/2026, Flávia: igual ao
 * "Nova mentorada" do PF). Só cria o login (Auth) e manda o e-mail de
 * boas-vindas PJ: a empresa (contasPJ) nasce no primeiro acesso, quando a
 * usuária preenche onboarding-pj.html (nome, CNPJ, regime e aceite LGPD),
 * mesmo caminho da compra avulsa pela Kiwify. Se a pessoa já tem login (ex:
 * mentorada PF), não cria nada novo: só manda o e-mail, porque ela entra no
 * PJ com a mesma senha.
 */
exports.criarContaPJ = onCall({ secrets: SECRETS_EMAIL }, async (request) => {
  requireAdmin(request);
  const nome  = String(request.data?.nome || '').trim();
  const email = String(request.data?.email || '').trim().toLowerCase();
  if (!nome || !email || !email.includes('@'))
    throw new HttpsError('invalid-argument', 'Nome e e-mail válido são obrigatórios.');
  if (email === ADMIN_MASTER_EMAIL.toLowerCase())
    throw new HttpsError('permission-denied', 'Operação não permitida para o e-mail admin.');

  let userRecord = await admin.auth().getUserByEmail(email).catch(() => null);
  const jaTinhaLogin = !!userRecord;
  if (userRecord) {
    const pjSnap = await db.collection('contasPJ').doc(userRecord.uid).get();
    if (pjSnap.exists)
      throw new HttpsError('already-exists', 'Esse e-mail já tem empresa cadastrada no Dashboard PJ.');
    if (userRecord.customClaims?.pjOwnerUid)
      throw new HttpsError('failed-precondition', 'Esse e-mail é de um usuário secundário de outra empresa.');
  } else {
    userRecord = await admin.auth().createUser({
      email,
      displayName: nome,
      password: gerarSenhaTemporaria(),
      emailVerified: false,
    });
  }

  let emailEnviado = false;
  let emailErro    = null;
  try {
    await sendEmail({
      to:      email,
      subject: 'Bem-vinda ao Dashboard PJ',
      html:    emailBoasVindas(_primeiroNome(nome), jaTinhaLogin ? 'dashboard-pj-existente' : 'dashboard-pj'),
    });
    emailEnviado = true;
  } catch (err) {
    emailErro = err.message;
    console.error(`[criarContaPJ] Falha no e-mail de boas-vindas PJ para ${maskEmail(email)}:`, err.message);
  }
  return { uid: userRecord.uid, jaTinhaLogin, emailEnviado, emailErro };
});

/**
 * Edição pelo admin dos dados cadastrais da conta PJ (09/11/2026, Flávia: a
 * Lica cadastrou o nome errado). Mexe só em nome da empresa, CNPJ e nome da
 * usuária (displayName no Auth). Regime fica de fora de propósito: troca de
 * regime tem fluxo próprio com vigência (trocarRegimeTributarioPJ).
 */
exports.editarContaPJ = onCall({}, async (request) => {
  requireAdmin(request);
  const { uid } = request.data || {};
  if (!uid) throw new HttpsError('invalid-argument', 'uid é obrigatório.');
  const nomeEmpresa = String(request.data.nomeEmpresa || '').trim();
  const nomeUsuaria = String(request.data.nomeUsuaria || '').trim();
  const cnpjLimpo   = String(request.data.cnpj || '').replace(/\D/g, '');
  if (!nomeEmpresa) throw new HttpsError('invalid-argument', 'Nome da empresa é obrigatório.');
  if (cnpjLimpo && cnpjLimpo.length !== 14) throw new HttpsError('invalid-argument', 'CNPJ deve ter 14 dígitos.');

  const ref = db.collection('contasPJ').doc(uid);
  if (!(await ref.get()).exists) throw new HttpsError('not-found', 'Conta PJ não encontrada.');
  await ref.update({
    nomeEmpresa: nomeEmpresa.slice(0, 150),
    cnpj: cnpjLimpo || null,
    atualizadoEm: admin.firestore.FieldValue.serverTimestamp(),
  });
  if (nomeUsuaria) await admin.auth().updateUser(uid, { displayName: nomeUsuaria.slice(0, 150) });
  return { ok: true };
});

/**
 * true se o uid tem conta PJ com acesso ativo (ativo !== false — contas
 * criadas antes deste campo existir contam como ativas por padrão).
 * Usado pra decidir se `verificarExpiracoes`/webhook Kiwify podem desabilitar
 * o Auth compartilhado: se a PJ dela ainda está ativa, o Auth continua
 * habilitado mesmo com a mentoria PF expirada (mesma lógica já aplicada a
 * assinaturaDashboard/assinaturaClube, agora simétrica pro PJ).
 */
async function _temAcessoPJAtivo(uid) {
  const snap = await db.collection('contasPJ').doc(uid).get();
  return snap.exists && snap.data().ativo !== false;
}

/**
 * Lista todas as contas PJ pro painel admin (achado 29/07/2026: contasPJ não
 * guarda e-mail/nome — o doc id É o uid, compartilhado com o Auth (e às
 * vezes com `mentoradas`, quando a mesma pessoa também tem PF). Busca e-mail
 * e nome direto no Auth, já que contas PJ avulsas (Kiwify "Dashboard PJ" sem
 * combo) podem não ter doc nenhum em `mentoradas`.
 */
exports.getContasPJTodas = onCall({}, async (request) => {
  requireAdmin(request);
  const snap = await db.collection('contasPJ').orderBy('nomeEmpresa').get();
  return Promise.all(snap.docs.map(async (doc) => {
    const conta = { uid: doc.id, ...doc.data() };
    try {
      const userRecord = await admin.auth().getUser(doc.id);
      conta.email = userRecord.email || null;
      conta.nome  = userRecord.displayName || null;
    } catch (err) {
      conta.email = null;
      conta.nome  = null;
    }
    return conta;
  }));
});

/**
 * Engajamento de uma conta PJ para o detalhe no admin (28/11/2026). Só admin.
 * O PJ não conta eventos de uso, então o uso sai dos próprios dados da
 * empresa: quantos lançamentos ela tem em cada tela. Só contagens, nenhum
 * valor financeiro nem nome de cliente sai daqui.
 */
exports.getEngajamentoPJ = onCall({}, async (request) => {
  requireAdmin(request);
  const { uid } = request.data || {};
  if (!uid || typeof uid !== 'string') throw new HttpsError('invalid-argument', 'uid é obrigatório.');
  const contaRef = db.collection('contasPJ').doc(uid);
  const contaSnap = await contaRef.get();
  if (!contaSnap.exists) throw new HttpsError('not-found', 'Conta PJ não encontrada.');
  const conta = contaSnap.data();

  const contar = async (nome) => (await db.collection(nome).where('uid', '==', uid).count().get()).data().count;
  const [notas, despesas, cartoes, reservas, leadsCrm, outrasEntradas, recebSnap, proLabore, equipeSnap] = await Promise.all([
    contar('notasEmitidas'), contar('despesasPJ'), contar('cartoesPJ'), contar('reservasPJ'),
    contar('crmLeadsPJ'), contar('outrasEntradasPJ'),
    db.collectionGroup('recebimentos').where('uid', '==', uid).select('dataRecebimento').get(),
    db.collection('proLaborePJ').doc(uid).get(),
    contaRef.collection('usuariosSecundarios').get(),
  ]);

  return {
    uso: {
      notas, despesas, cartoes, reservas, leadsCrm, outrasEntradas,
      recebimentosConfirmados: recebSnap.docs.filter(d => d.get('dataRecebimento')).length,
      proLabore: proLabore.exists,
    },
    caixa: {
      saldoAtualizadoEm: conta.saldoCaixaAtualizadoEm || null,
      reservaMinimaDefinida: Number(conta.reservaMinimaCaixa) > 0,
    },
    equipe: {
      ativos: equipeSnap.docs.filter(d => d.get('ativo') === true).length,
      ultimoAcesso: conta.ultimoAcessoEquipePJ || null,
    },
  };
});

// ─── Fluxo de Caixa PJ (fatia 2) ───────────────────────────────────────────
// Saldo projetado: entradas de recebimentos (reais na dataRecebimento, ou
// projetadas na dataPrevista enquanto não confirmado) menos saídas de
// despesasPJ + impostosPrevistos (na data de vencimento real, não na
// competência) — ver .build-scope.md pro racional completo.

exports.atualizarSaldoCaixaPJ = onCall({}, async (request) => {
  const { uid, saldo } = request.data;
  requireSelfOrAdmin(request, uid);
  if (typeof saldo !== 'number') throw new HttpsError('invalid-argument', 'saldo deve ser um número.');
  await db.collection('contasPJ').doc(uid).update({
    saldoCaixaAtual: saldo,
    saldoCaixaAtualizadoEm: admin.firestore.FieldValue.serverTimestamp(),
  });
  return { ok: true };
});

/**
 * Prazo médio de recebimento sugerido (dias), calculado a partir dos
 * recebimentos já confirmados (dataRecebimento preenchida), ponderado por
 * valorLiquido. null se não houver histórico suficiente (< 3 recebimentos) —
 * quem chama decide o fallback (ver getFluxoCaixaPJ).
 */
async function _calcularPMR(uid) {
  const snap = await db.collectionGroup('recebimentos').where('uid', '==', uid).get();
  const confirmados = snap.docs
    .map(d => d.data())
    .filter(r => r.dataRecebimento && r.dataEmissaoNota);
  if (confirmados.length < 3) return null;

  let somaDiasPonderada = 0;
  let somaValor = 0;
  for (const r of confirmados) {
    const dias = (new Date(r.dataRecebimento) - new Date(r.dataEmissaoNota)) / 86_400_000;
    if (dias < 0) continue; // dado inconsistente (recebeu antes de emitir) — ignora
    somaDiasPonderada += dias * r.valorLiquido;
    somaValor += r.valorLiquido;
  }
  if (somaValor === 0) return null;
  return Math.round(somaDiasPonderada / somaValor);
}

/**
 * Prazo médio de pagamento sugerido (dias), calculado a partir das
 * ocorrências de despesasPJ já confirmadas (`despesasPJ/*​/pagamentos` com
 * `dataPagamento`), ponderado por valor. Espelha `_calcularPMR`, com uma
 * diferença deliberada: aqui NÃO descarta dias negativos — pagar antes do
 * vencimento é normal (diferente de "receber antes de emitir a nota", que é
 * dado inconsistente no PMR). null se < 3 pagamentos confirmados válidos —
 * quem chama decide o fallback (ver getIndicadoresReservasPJ).
 */
async function _calcularPMP(uid) {
  const despesasSnap = await db.collection('despesasPJ').where('uid', '==', uid).get();
  const despesasPorId = {};
  despesasSnap.docs.forEach(d => { despesasPorId[d.id] = d.data(); });

  const pagSnap = await db.collectionGroup('pagamentos').where('uid', '==', uid).get();
  let somaDiasPonderada = 0;
  let somaValor = 0;
  let validos = 0;
  for (const d of pagSnap.docs) {
    const pagamento = d.data();
    if (pagamento.cancelado || !pagamento.dataPagamento) continue;
    const despesaId = d.ref.parent.parent.id;
    const desp = despesasPorId[despesaId];
    if (!desp) continue;
    const [anoStr, mesStr] = d.id.split('-'); // id do doc = mesAno "YYYY-MM"
    const oc = _ocorrenciaDespesaPJ(desp, Number(mesStr), Number(anoStr));
    if (!oc) continue;
    const dias = (new Date(pagamento.dataPagamento) - new Date(oc.dataVenc)) / 86_400_000;
    somaDiasPonderada += dias * (desp.valor || 0);
    somaValor += (desp.valor || 0);
    validos++;
  }
  if (validos < 3 || somaValor === 0) return null;
  return Math.round(somaDiasPonderada / somaValor);
}

exports.getFluxoCaixaPJ = onCall({}, async (request) => {
  const { uid, mes, ano } = request.data;
  requireSelfOrAdmin(request, uid);
  if (!Number.isInteger(mes) || mes < 1 || mes > 12) throw new HttpsError('invalid-argument', 'mes inválido.');
  if (!Number.isInteger(ano) || ano < 2020 || ano > 2100) throw new HttpsError('invalid-argument', 'ano inválido.');
  return _fluxoCaixaPJ(uid, mes, ano);
});

/**
 * Fluxo de Caixa PJ do mês. Usada pela tela e pelos e-mails mensais PJ.
 * Extraída do handler em 30/11/2026, sem mudar o cálculo.
 */
async function _fluxoCaixaPJ(uid, mes, ano, agora = new Date()) {
  const prefixoMes = `${ano}-${String(mes).padStart(2, '0')}`;

  const contaSnap = await db.collection('contasPJ').doc(uid).get();
  const conta = contaSnap.exists ? contaSnap.data() : {};
  const pmrCalculado = await _calcularPMR(uid);
  // Sem histórico suficiente (< 3 recebimentos confirmados), cai num padrão
  // de 30 dias só pra exibição/contexto — nada trava nem exige configuração
  // manual, já que cada recebimento já tem sua própria dataPrevista real
  // (sugerida por forma de pagamento em SUGESTAO_PRAZO_DIAS).
  const pmrEfetivo = pmrCalculado ?? 30;

  // Entradas: todos os recebimentos da conta, projetando quem ainda não foi
  // confirmado na dataPrevista (a própria dataPrevista já é a melhor
  // estimativa por forma de pagamento — só cai no PMR genérico se a nota tiver
  // sido criada sem recebimento próprio, o que não deveria acontecer já que
  // saveNotaEmitida sempre cria um default, mas o fallback protege contra
  // dado legado/editado na mão).
  const recebSnap = await db.collectionGroup('recebimentos').where('uid', '==', uid).get();
  // Outras entradas (aporte de sócio, reembolso, outro) — busca tudo (não só
  // o mês pedido) porque agora também é usado pra rolar o saldo de meses
  // anteriores pra frente (ver _movimentosDoMes/diffMeses abaixo).
  const CATEGORIA_LABEL_ENTRADA = { aporte_socio: 'Aporte de sócio', reembolso: 'Reembolso', outro: 'Outra entrada', venda_sem_nota: 'Recebimento de venda (nota fora do sistema)' };
  const outrasSnap = await db.collection('outrasEntradasPJ').where('uid', '==', uid).get();
  const despesasSnap = await db.collection('despesasPJ').where('uid', '==', uid).where('ativo', '==', true).get();
  // Saídas: impostos previstos (exclui linhas só-informativas do trimestral —
  // referenciaTrimestral nunca é saída de caixa própria, quem paga de fato é
  // a linha acumulada no mês de fechamento).
  const impSnap = await db.collection('impostosPrevistos').where('uid', '==', uid).get();
  // Confirmação de ocorrências de despesa (Contas a Pagar) — sem isso, uma
  // despesa fixa/parcelada nunca teria como ser marcada como paga de
  // verdade, só uma checagem automática por data (achado 27/07/2026).
  const pagamentosSnap = await db.collectionGroup('pagamentos').where('uid', '==', uid).get();
  const pagamentosPorChave = {};
  pagamentosSnap.docs.forEach(d => {
    pagamentosPorChave[`${d.ref.parent.parent.id}_${d.id}`] = d.data();
  });

  // Movimentos de reservasPJ (aporte/retirada) — achado 30/07/2026: dinheiro
  // que sai/entra de verdade na conta corrente pra aplicação/resgate de
  // investimento (inclusive o vindo da importação de extrato com IA) não
  // aparecia em lugar nenhum do Fluxo de Caixa, porque `reservasPJ/movimentos`
  // nunca era lido aqui. `ajuste` fica de fora de propósito — é reconciliação
  // de saldo (rendimento/IR), não dinheiro mudando de mão. Sem
  // `collectionGroup` (mesma restrição de índice já mapeada na fatia de
  // LGPD): busca as reservas do uid primeiro, depois a subcoleção de cada uma.
  const reservasSnapFluxo = await db.collection('reservasPJ').where('uid', '==', uid).get();
  const movimentosReservaSnaps = await Promise.all(
    reservasSnapFluxo.docs.map(d => d.ref.collection('movimentos').get())
  );
  const movimentosReserva = [];
  reservasSnapFluxo.docs.forEach((d, i) => {
    const nomeReserva = d.data().nome;
    movimentosReservaSnaps[i].docs.forEach(m => {
      const mov = m.data();
      if (mov.tipo !== 'aporte' && mov.tipo !== 'retirada') return;
      movimentosReserva.push({ data: mov.data, tipo: mov.tipo, valor: mov.valor, nomeReserva });
    });
  });

  /**
   * Monta a lista de movimentos de um mês específico — extraído numa função
   * porque agora é chamado tanto pro mês pedido quanto pra cada mês
   * intermediário entre a última atualização do saldo e o mês pedido (rolar
   * o saldo pra frente, ver mais abaixo).
   */
  function _movimentosDoMes(mesX, anoX) {
    const prefixoX = `${anoX}-${String(mesX).padStart(2, '0')}`;
    const movs = [];

    recebSnap.docs.forEach(d => {
      const r = d.data();
      const dataEfetiva = r.dataRecebimento || r.dataPrevista || r.dataEmissaoNota;
      if (!dataEfetiva || !dataEfetiva.startsWith(prefixoX)) return;
      movs.push({
        data: dataEfetiva, tipo: 'entrada',
        descricao: `Recebimento (${r.formaPagamento})${r.parcelaTotal ? ` ${r.parcelaAtual}/${r.parcelaTotal}` : ''}`,
        valor: r.valorLiquido, confirmado: !!r.dataRecebimento,
      });
    });

    outrasSnap.docs.forEach(d => {
      const o = d.data();
      if (o.mes !== mesX || o.ano !== anoX) return;
      movs.push({
        data: o.data, tipo: 'entrada',
        descricao: `${CATEGORIA_LABEL_ENTRADA[o.categoria] || 'Outra entrada'}: ${o.descricao}`,
        valor: o.valor, confirmado: true,
      });
    });

    movimentosReserva.forEach(m => {
      if (!m.data || !m.data.startsWith(prefixoX)) return;
      movs.push({
        data: m.data, tipo: m.tipo === 'aporte' ? 'saida' : 'entrada',
        descricao: `${m.tipo === 'aporte' ? 'Aplicação em investimento' : 'Resgate de investimento'} — ${m.nomeReserva}`,
        valor: m.valor, confirmado: true, origem: 'reserva',
      });
    });

    // 'unica' usa a própria data como ocorrência; 'fixa'/'parcelada' recorrem
    // conforme mesInicio/anoInicio (ver _ocorrenciaDespesaPJ). Confirmado só
    // quando existe um pagamento registrado em Contas a Pagar — mesmo
    // caminho de confirmação que Contas a Receber tem (achado 27/07/2026,
    // antes disso a confirmação era automática só pela data, sem lugar pra
    // registrar um pagamento de verdade).
    despesasSnap.docs.forEach(d => {
      const desp = d.data();
      // _ocorrenciaDespesaPJ(desp, mesX, anoX) já cuida de 'unica' (só bate
      // se desp.data estiver em mesX/anoX) e de 'fixa'/'parcelada' (calcula
      // se essa despesa tem ocorrência nesse mês específico).
      const oc = _ocorrenciaDespesaPJ(desp, mesX, anoX);
      if (!oc) return;
      const pagamento = pagamentosPorChave[`${d.id}_${oc.mesAno}`];
      if (pagamento?.cancelado) return; // dispensada em Contas a Pagar — nunca aconteceu, não é saída
      movs.push({
        data: pagamento?.dataPagamento || oc.dataVenc, tipo: 'saida',
        descricao: `${desp.nome}${oc.sufixo}`, valor: desp.valor,
        confirmado: !!pagamento?.dataPagamento,
      });
    });

    impSnap.docs.forEach(d => {
      const imp = d.data();
      if (imp.referenciaTrimestral) return;
      if (!imp.vencimento || !imp.vencimento.startsWith(prefixoX)) return;
      movs.push({ data: imp.vencimento, tipo: 'saida', descricao: imp.tributoNome, valor: imp.valor, confirmado: !!imp.pago });
    });

    return movs;
  }

  // Rola o saldo informado pra frente até o mês pedido — sem isso, todo mês
  // futuro começava do mesmo saldo informado, ignorando as entradas/saídas
  // dos meses entre a última atualização e o mês visto (achado 27/07/2026,
  // Flávia: "agosto não pode começar com o mesmo saldo de julho"). Mês
  // anterior ao da última atualização não é reconstruído (não temos como
  // saber o saldo de antes) — continua mostrando o valor informado, igual
  // antes desta correção.
  const anchorDate = conta.saldoCaixaAtualizadoEm?.toDate ? conta.saldoCaixaAtualizadoEm.toDate() : new Date();
  const anchorMes = anchorDate.getMonth() + 1;
  const anchorAno = anchorDate.getFullYear();
  const diffMeses = (ano - anchorAno) * 12 + (mes - anchorMes);

  let saldoInicial = conta.saldoCaixaAtual ?? 0;
  for (let i = 0; i < diffMeses; i++) {
    const dIter = new Date(anchorAno, anchorMes - 1 + i, 1);
    const netMes = _movimentosDoMes(dIter.getMonth() + 1, dIter.getFullYear())
      .reduce((s, m) => s + (m.tipo === 'entrada' ? m.valor : -m.valor), 0);
    saldoInicial += netMes;
  }
  saldoInicial = Math.round(saldoInicial * 100) / 100;

  const movimentos = _movimentosDoMes(mes, ano);
  movimentos.sort((a, b) => a.data.localeCompare(b.data));

  let saldo = saldoInicial;
  const linhas = movimentos.map(m => {
    saldo += m.tipo === 'entrada' ? m.valor : -m.valor;
    return { ...m, saldoAcumulado: Math.round(saldo * 100) / 100 };
  });

  return {
    movimentos: linhas,
    saldoInicial,
    saldoCaixaAtualizadoEm: conta.saldoCaixaAtualizadoEm || null,
    saldoFinal: linhas.length ? linhas[linhas.length - 1].saldoAcumulado : saldoInicial,
    pmrEfetivo,
    pmrCalculado: pmrCalculado !== null,
  };
}

// ─── DRE Simplificado + Ponto de Equilíbrio (27/07/2026) ──────────────────────
// Retomado do desenho fechado em 02-estrutura/RESULTADO-dossie.md. DRE é
// regime de COMPETÊNCIA (difere do Fluxo de Caixa, que é regime de caixa) —
// por isso soma impostosPrevistos pela própria competência (mes/ano), não
// pelo vencimento, e inclui as linhas informativas do trimestral
// (referenciaTrimestral:true — uma estimativa por mês, exatamente o que uma
// DRE de competência precisa), excluindo só a linha acumulada REAL do
// trimestre (tem campo `trimestre` mas não `referenciaTrimestral` — essa é
// vencimento de caixa, contada à parte no Fluxo de Caixa, não na DRE).
// Extraído em 28/07/2026 (fatia Reservas) pra ser reaproveitado também por
// getIndicadoresReservasPJ (Retirada Sugerida precisa do mesmo Lucro Líquido)
// sem duplicar a lógica — mesmo cálculo de sempre, só virou helper interno.
// `canceladas` (opcional): Promise<Set> de _ocorrenciasCanceladasPJ, para
// quem calcula vários meses na mesma chamada ler os pagamentos uma vez só.
async function _calcularDRESimplificado(uid, mes, ano, canceladas = null) {
  // As queries não dependem uma da outra — disparar em paralelo em vez de
  // em série corta o tempo de resposta em ~3x (achado de performance
  // 14/08/2026, mesmo padrão já aplicado em _calcularSugestaoSalarioPJ).
  const [notasSnap, impSnap, despesasSnap, canceladasSet] = await Promise.all([
    db.collection('notasEmitidas').where('uid', '==', uid).where('mes', '==', mes).where('ano', '==', ano).get(),
    db.collection('impostosPrevistos').where('uid', '==', uid).where('mes', '==', mes).where('ano', '==', ano).get(),
    db.collection('despesasPJ').where('uid', '==', uid).where('ativo', '==', true).get(),
    canceladas || _ocorrenciasCanceladasPJ(uid),
  ]);

  // Notas 'legado' (venda antiga sem nota, reconstruída só pra Contas a
  // Receber — achado 31/07/2026) não contam como Receita Bruta do mês: a
  // venda já aconteceu no passado, contar de novo infla o Lucro Líquido do
  // mês errado.
  const notasDoMes = notasSnap.docs.filter(d => !d.data().legado);
  const receitaBruta = notasDoMes.reduce((s, d) => s + (d.data().valor || 0), 0);

  const impostos = impSnap.docs.reduce((s, d) => {
    const imp = d.data();
    if (imp.trimestre && !imp.referenciaTrimestral) return s; // linha acumulada real — é vencimento de caixa, não competência
    return s + (imp.valor || 0);
  }, 0);

  const receitaLiquida = receitaBruta - impostos;

  // Sem as ocorrências canceladas em Contas a Pagar (fatia 0, 28/11/2026).
  const despesasOperacionais = _somaDespesasDoMesPJ(despesasSnap.docs, mes, ano, canceladasSet);

  // Despesas financeiras: taxa de cartão/adquirente e juros de atraso das
  // vendas emitidas NESTE mês — competência da venda, não do recebimento
  // (achado 07/09/2026, Flávia: "cruzar o valor da nota pelo valor
  // efetivamente recebido e ajustar o DRE"; escolha dela: o ajuste entra no
  // mês da venda, não no mês em que o recebimento foi confirmado). Cada
  // recebimento já guarda valorBruto/taxa — confirmarRecebimento sobrescreve
  // esses dois com o valor real quando ele difere do estimado, então esta
  // soma já reflete automaticamente o real assim que confirmado, e o
  // estimado enquanto ainda não recebeu. Isso reabre o resultado de um mês
  // já "fechado" quando um recebimento atrasado é confirmado depois — é a
  // consequência esperada da escolha por competência da venda.
  const recebimentosPorNota = await Promise.all(
    notasDoMes.map(d => d.ref.collection('recebimentos').get())
  );
  const despesasFinanceiras = recebimentosPorNota.reduce(
    (s, snap) => s + snap.docs.reduce((s2, r) => s2 + (r.data().taxa || 0), 0),
    0
  );

  const lucroLiquido = receitaLiquida - despesasOperacionais - despesasFinanceiras;

  const arredonda = v => Math.round(v * 100) / 100;
  return {
    receitaBruta: arredonda(receitaBruta),
    impostos: arredonda(impostos),
    receitaLiquida: arredonda(receitaLiquida),
    despesasOperacionais: arredonda(despesasOperacionais),
    despesasFinanceiras: arredonda(despesasFinanceiras),
    lucroLiquido: arredonda(lucroLiquido),
  };
}

exports.getDRESimplificadoPJ = onCall({}, async (request) => {
  const { uid, mes, ano } = request.data;
  requireSelfOrAdmin(request, uid);
  if (!Number.isInteger(mes) || mes < 1 || mes > 12) throw new HttpsError('invalid-argument', 'mes inválido.');
  if (!Number.isInteger(ano) || ano < 2020 || ano > 2100) throw new HttpsError('invalid-argument', 'ano inválido.');
  return _calcularDRESimplificado(uid, mes, ano);
});

/**
 * Relatório anual consolidado PJ (achado 27/08/2026, Flávia: item 2 do
 * escopo aprovado — fecha o ano pra reunião com a contadora/planejamento
 * tributário). Reaproveita _calcularDRESimplificado mês a mês (mesma lógica
 * já usada no DRE mensal — nada de recalcular receita/despesa de outro
 * jeito aqui) e soma dois blocos que o DRE mensal não cobre:
 *   - Impostos EFETIVAMENTE pagos no ano (por dataPagamento, não por
 *     competência/vencimento) — é o caixa real que saiu, o número que
 *     interessa pra fechamento anual.
 *   - Reservas: saldo atual de cada uma (reservasPJ não guarda snapshot
 *     mensal como o patrimônio PF guarda em historico/{mesKey} — não dá
 *     pra reconstruir "o saldo em 31/12" retroativamente, só o saldo de
 *     hoje) + quanto entrou/saiu de cada uma DENTRO do ano pedido, pelos
 *     movimentos.
 */
exports.getRelatorioAnualPJ = onCall({}, async (request) => {
  const { uid, ano } = request.data;
  requireSelfOrAdmin(request, uid);
  if (!Number.isInteger(ano) || ano < 2020 || ano > 2100) throw new HttpsError('invalid-argument', 'ano inválido.');

  const arredonda = v => Math.round((v || 0) * 100) / 100;

  const canceladas = _ocorrenciasCanceladasPJ(uid); // lida uma vez para os 12 meses
  const dresMensais = await Promise.all(
    Array.from({ length: 12 }, (_, i) => _calcularDRESimplificado(uid, i + 1, ano, canceladas))
  );
  const meses = dresMensais.map((d, i) => ({ mes: i + 1, ...d }));
  const totais = meses.reduce((acc, m) => ({
    receitaBruta:          acc.receitaBruta + m.receitaBruta,
    impostos:              acc.impostos + m.impostos,
    receitaLiquida:        acc.receitaLiquida + m.receitaLiquida,
    despesasOperacionais:  acc.despesasOperacionais + m.despesasOperacionais,
    despesasFinanceiras:   acc.despesasFinanceiras + m.despesasFinanceiras,
    lucroLiquido:          acc.lucroLiquido + m.lucroLiquido,
  }), { receitaBruta: 0, impostos: 0, receitaLiquida: 0, despesasOperacionais: 0, despesasFinanceiras: 0, lucroLiquido: 0 });
  Object.keys(totais).forEach(k => { totais[k] = arredonda(totais[k]); });

  const impPagosSnap = await db.collection('impostosPrevistos')
    .where('uid', '==', uid).where('pago', '==', true).get();
  const impPagosDoAno = impPagosSnap.docs
    .map(d => d.data())
    .filter(i => typeof i.dataPagamento === 'string' && i.dataPagamento.slice(0, 4) === String(ano));
  const impostosPagosPorTributo = {};
  impPagosDoAno.forEach(i => {
    const nome = i.tributoNome || 'Outro';
    impostosPagosPorTributo[nome] = arredonda((impostosPagosPorTributo[nome] || 0) + (i.valor || 0));
  });
  const impostosPagosTotal = arredonda(impPagosDoAno.reduce((s, i) => s + (i.valor || 0), 0));

  const reservasSnap = await db.collection('reservasPJ').where('uid', '==', uid).get();
  const reservasAtivas = reservasSnap.docs.filter(d => d.data().ativa !== false);
  const movimentosPorReserva = await Promise.all(
    reservasAtivas.map(d => d.ref.collection('movimentos').get())
  );
  let aportesNoAno = 0, retiradasNoAno = 0;
  const porReserva = reservasAtivas.map((d, i) => {
    const r = d.data();
    const movsDoAno = movimentosPorReserva[i].docs
      .map(m => m.data())
      .filter(m => typeof m.data === 'string' && m.data.slice(0, 4) === String(ano));
    const aportes   = movsDoAno.filter(m => m.tipo === 'aporte').reduce((s, m) => s + (m.valor || 0), 0);
    const retiradas = movsDoAno.filter(m => m.tipo === 'retirada').reduce((s, m) => s + (m.valor || 0), 0);
    aportesNoAno   += aportes;
    retiradasNoAno += retiradas;
    return {
      nome: r.nome, tipo: r.tipo, saldoAtual: arredonda(r.saldoAtual || 0),
      aportesNoAno: arredonda(aportes), retiradasNoAno: arredonda(retiradas),
    };
  });
  const saldoFinalReservas = arredonda(reservasAtivas.reduce((s, d) => s + (d.data().saldoAtual || 0), 0));

  return {
    ano, meses, totais,
    impostos: { total: impostosPagosTotal, porTributo: impostosPagosPorTributo },
    reservas: {
      saldoFinal: saldoFinalReservas,
      aportesNoAno: arredonda(aportesNoAno),
      retiradasNoAno: arredonda(retiradasNoAno),
      porReserva,
    },
  };
});

// Ponto de Equilíbrio é sobre a CONFIGURAÇÃO atual (tributos + despesas
// fixas), não sobre o histórico de um mês — por isso só usa tributosConfig e
// despesasPJ tipo 'fixa' (a base estável do negócio), não notasEmitidas nem
// impostosPrevistos. `mes`/`ano` servem só pra resolver ocorrência de
// despesas fixas com mesInicio/mesesRestantes (mesma função já usada no
// Fluxo de Caixa e na DRE) — não representa "o ponto de equilíbrio de julho",
// e sim "dado o que está configurado hoje, quanto preciso faturar por mês".
// Só tributos periodicidade:'mensal' entram — trimestral/anual ficam de fora
// (simplificação assumida: indicador direcional, não contábil exato).
// Vigência (10/09/2026): usa o regime vigente HOJE, não o do mês/ano do
// request (esse par só resolve ocorrência de despesa fixa). Se a Flávia já
// deixou o regime novo cadastrado com vigência futura, o Ponto de Equilíbrio
// continua mostrando o regime atual até a virada — só muda quando de fato virar.
exports.getPontoEquilibrioPJ = onCall({}, async (request) => {
  const { uid, mes, ano } = request.data;
  requireSelfOrAdmin(request, uid);
  if (!Number.isInteger(mes) || mes < 1 || mes > 12) throw new HttpsError('invalid-argument', 'mes inválido.');
  if (!Number.isInteger(ano) || ano < 2020 || ano > 2100) throw new HttpsError('invalid-argument', 'ano inválido.');
  return _pontoEquilibrioPJ(uid, mes, ano);
});

/**
 * Ponto de equilíbrio PJ com a configuração atual. Usada pela tela e pelos e-mails mensais PJ.
 * Extraída do handler em 30/11/2026, sem mudar o cálculo.
 */
async function _pontoEquilibrioPJ(uid, mes, ano, agora = new Date()) {

  const _hoje = agora;
  const _mesHoje = _hoje.getMonth() + 1, _anoHoje = _hoje.getFullYear();
  const tribSnap = await db.collection('tributosConfig')
    .where('uid', '==', uid).where('ativo', '==', true).where('periodicidade', '==', 'mensal').get();
  let somaPercentuais = 0;
  let tributosFixosMensais = 0;
  tribSnap.docs.forEach(d => {
    const t = d.data();
    if (!_tributoVigenteEm(t, _mesHoje, _anoHoje)) return;
    if (t.tipo === 'percentual') somaPercentuais += (t.percentual || 0);
    else tributosFixosMensais += (t.valorFixo || 0);
  });

  const despesasSnap = await db.collection('despesasPJ')
    .where('uid', '==', uid).where('ativo', '==', true).where('tipo', '==', 'fixa').get();
  const despesasFixas = despesasSnap.docs.reduce((s, d) => {
    const desp = d.data();
    const oc = _ocorrenciaDespesaPJ(desp, mes, ano);
    return oc ? s + (desp.valor || 0) : s;
  }, 0);

  const contaSnap = await db.collection('contasPJ').doc(uid).get();
  const conta = contaSnap.exists ? contaSnap.data() : {};
  const retiradaMinima = typeof conta.retiradaMinimaDesejada === 'number' ? conta.retiradaMinimaDesejada : 0;
  // Ajuste manual (02/09/2026, Flávia): despesa importada via extrato/IA vira
  // 'unica' (já paga — o extrato prova que o dinheiro já saiu), nunca 'fixa'
  // automaticamente, então quem nunca recadastrou despesas recorrentes na
  // aba Despesas via getSugestoesDespesaFixaPJ fica com despesasFixas
  // zerado ou subestimado aqui. Este número soma direto ao cálculo, sem
  // depender de cadastro nenhum — cobre o que a detecção de recorrência
  // ainda não pegou.
  const despesasFixasAjusteManual = typeof conta.despesasFixasAjusteManual === 'number' ? conta.despesasFixasAjusteManual : 0;

  const arredonda = v => Math.round(v * 100) / 100;
  const base = {
    despesasFixas: arredonda(despesasFixas),
    despesasFixasAjusteManual: arredonda(despesasFixasAjusteManual),
    tributosFixosMensais: arredonda(tributosFixosMensais),
    somaPercentuais: arredonda(somaPercentuais),
    retiradaMinima: arredonda(retiradaMinima),
  };

  // Custo de cartão assumido (achado 07/09/2026, Flávia: "assumir que as
  // vendas nunca serão à vista ou no pix, podem ser no cartão e
  // parceladas" — sem integração com a maquininha/adquirente pra saber a
  // taxa real por venda, assume-se um custo fixo de 10% do faturamento,
  // tratado igual a um tributo percentual pra efeito do cálculo).
  const CUSTO_CARTAO_PERCENTUAL_PJ = 10;
  const percentualTotal = somaPercentuais + CUSTO_CARTAO_PERCENTUAL_PJ;

  if (percentualTotal >= 100) {
    return { ...base, custoCartaoPercentual: CUSTO_CARTAO_PERCENTUAL_PJ, faturamentoMinimo: null, erro: 'A soma dos tributos percentuais mensais configurados com o custo de cartão assumido (10%) é maior ou igual a 100% — não dá pra calcular um faturamento mínimo viável com essa configuração. Revise os tributos em Impostos.' };
  }
  const faturamentoMinimo = (despesasFixas + despesasFixasAjusteManual + tributosFixosMensais + retiradaMinima) / (1 - percentualTotal / 100);
  return { ...base, custoCartaoPercentual: CUSTO_CARTAO_PERCENTUAL_PJ, faturamentoMinimo: arredonda(faturamentoMinimo), erro: null };
}

exports.salvarRetiradaMinimaPJ = onCall({}, async (request) => {
  const { uid, valor } = request.data;
  requireSelfOrAdmin(request, uid);
  if (typeof valor !== 'number' || valor < 0) throw new HttpsError('invalid-argument', 'valor deve ser um número não-negativo.');
  await db.collection('contasPJ').doc(uid).set({ retiradaMinimaDesejada: valor }, { merge: true });
  return { ok: true };
});

exports.salvarDespesasFixasAjusteManualPJ = onCall({}, async (request) => {
  const { uid, valor } = request.data;
  requireSelfOrAdmin(request, uid);
  if (typeof valor !== 'number' || valor < 0) throw new HttpsError('invalid-argument', 'valor deve ser um número não-negativo.');
  await db.collection('contasPJ').doc(uid).set({ despesasFixasAjusteManual: valor }, { merge: true });
  return { ok: true };
});

// ─── Sugestão de despesa recorrente → Fixa (02/09/2026) ───────────────────────
// Despesa importada via extrato/IA (categorizarExtratoPJIA →
// criarDespesaAvulsaJaPaga) sempre nasce tipo 'unica' e já paga — correto pro
// Fluxo de Caixa (o extrato prova que o dinheiro já saiu naquela data), mas
// isso deixa Ponto de Equilíbrio (e a projeção de meses FUTUROS do Fluxo de
// Caixa) cegos pra despesas que na prática são recorrentes, porque só
// tipo:'fixa' entra nesses cálculos. Em vez de pedir recadastro manual,
// detecta o padrão (mesmo nome normalizado aparecendo em 2+ meses distintos,
// nenhuma despesa 'fixa' já cadastrada com esse nome, sugestão ainda não
// dispensada) e sugere converter a ocorrência MAIS RECENTE em 'fixa' — as
// ocorrências antigas continuam intactas como histórico avulso (já
// confirmadas, com seu próprio pagamento registrado), só a mais recente vira
// a "semente" da despesa fixa daqui pra frente (mesInicio/anoInicio/
// diaVencimento saem da própria data dela, então o mês dela mesma já bate
// como primeira ocorrência — nada duplica).
function _normalizarNomeDespesaPJ(nome) {
  return String(nome || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

exports.getSugestoesDespesaFixaPJ = onCall({}, async (request) => {
  const { uid } = request.data;
  requireSelfOrAdmin(request, uid);

  const [despesasSnap, contaSnap] = await Promise.all([
    db.collection('despesasPJ').where('uid', '==', uid).where('ativo', '==', true).get(),
    db.collection('contasPJ').doc(uid).get(),
  ]);

  const dispensadas = new Set(
    (contaSnap.exists && Array.isArray(contaSnap.data().sugestoesFixaDispensadas))
      ? contaSnap.data().sugestoesFixaDispensadas : []
  );

  const nomesFixaExistentes = new Set();
  const candidatosPorNome = {};
  despesasSnap.docs.forEach(d => {
    const desp = d.data();
    const nomeNorm = _normalizarNomeDespesaPJ(desp.nome);
    if (desp.tipo === 'fixa') { nomesFixaExistentes.add(nomeNorm); return; }
    if (desp.tipo !== 'unica' || !desp.data) return;
    (candidatosPorNome[nomeNorm] ||= []).push({ id: d.id, nome: desp.nome, valor: desp.valor || 0, data: desp.data });
  });

  const sugestoes = [];
  for (const [nomeNorm, ocorrencias] of Object.entries(candidatosPorNome)) {
    if (nomesFixaExistentes.has(nomeNorm) || dispensadas.has(nomeNorm)) continue;
    const mesesDistintos = new Set(ocorrencias.map(o => o.data.slice(0, 7)));
    if (mesesDistintos.size < 2) continue;

    ocorrencias.sort((a, b) => a.data.localeCompare(b.data));
    const maisRecente = ocorrencias[ocorrencias.length - 1];
    const valorMedio = ocorrencias.reduce((s, o) => s + o.valor, 0) / ocorrencias.length;

    sugestoes.push({
      nomeNormalizado: nomeNorm,
      nomeExemplo: maisRecente.nome,
      despesaIdTemplate: maisRecente.id,
      valorSugerido: Math.round(maisRecente.valor * 100) / 100,
      valorMedio: Math.round(valorMedio * 100) / 100,
      diaVencimentoSugerido: parseInt(maisRecente.data.slice(8, 10), 10),
      quantidadeMeses: mesesDistintos.size,
      ocorrencias: ocorrencias.map(o => ({ data: o.data, valor: o.valor })),
    });
  }

  sugestoes.sort((a, b) => b.quantidadeMeses - a.quantidadeMeses || b.valorSugerido - a.valorSugerido);
  return sugestoes;
});

exports.converterDespesaParaFixaPJ = onCall({}, async (request) => {
  const { uid, despesaId } = request.data;
  requireSelfOrAdmin(request, uid);
  if (!despesaId) throw new HttpsError('invalid-argument', 'despesaId é obrigatório.');
  const ref  = db.collection('despesasPJ').doc(despesaId);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'Despesa não encontrada.');
  const desp = snap.data();
  if (desp.uid !== uid) throw new HttpsError('permission-denied', 'Acesso negado.');
  if (desp.tipo !== 'unica' || !desp.data)
    throw new HttpsError('failed-precondition', 'Só dá pra converter uma despesa do tipo Única com data definida.');

  const [anoInicio, mesInicio, dia] = desp.data.split('-').map(Number);
  await ref.update({
    tipo: 'fixa',
    diaVencimento: dia,
    mesInicio, anoInicio,
    mesesRestantes: null,
  });
  return { ok: true };
});

exports.dispensarSugestaoDespesaFixaPJ = onCall({}, async (request) => {
  const { uid, nomeNormalizado } = request.data;
  requireSelfOrAdmin(request, uid);
  if (!nomeNormalizado || typeof nomeNormalizado !== 'string')
    throw new HttpsError('invalid-argument', 'nomeNormalizado é obrigatório.');
  await db.collection('contasPJ').doc(uid).set({
    sugestoesFixaDispensadas: admin.firestore.FieldValue.arrayUnion(nomeNormalizado),
  }, { merge: true });
  return { ok: true };
});

// ─── Retirada Sugerida + 3 Reservas (28/07/2026, fatia final) ─────────────────
// Retomado do desenho fechado em 02-estrutura/RESULTADO-dossie.md, seção
// "Reservas — 3 cálculos distintos" + item 7 (Retirada Sugerida). Aba própria
// "Reservas". Reserva de Investimento tem rastreamento completo (saldo
// acumulado + aportes/retiradas), diferente do cartão de Ponto de Equilíbrio
// (que é só cálculo, sem persistir meta) — decisão de Flávia em 28/07.
//
// `reservaMinimaCaixa` (contasPJ) é um campo NOVO, deliberadamente separado de
// `retiradaMinimaDesejada` (usado no Ponto de Equilíbrio): o primeiro é
// "quanto deixar de colchão antes de tirar o lucro", o segundo é "quanto
// preciso faturar pra bater minha meta de retirada" — perguntas diferentes,
// mesmo se o número escolhido pela usuária for o mesmo por coincidência.

exports.getIndicadoresReservasPJ = onCall({}, async (request) => {
  const { uid, mes, ano } = request.data;
  requireSelfOrAdmin(request, uid);
  if (!Number.isInteger(mes) || mes < 1 || mes > 12) throw new HttpsError('invalid-argument', 'mes inválido.');
  if (!Number.isInteger(ano) || ano < 2020 || ano > 2100) throw new HttpsError('invalid-argument', 'ano inválido.');

  // Média móvel de 6 meses (mês em tela + 5 anteriores) pra despesa
  // operacional e lucro líquido — usar só o mês em tela deixava os dois
  // indicadores instáveis mês a mês: receita de serviço varia bastante (uma
  // nota grande num mês, nenhuma no seguinte, acabou gerando -R$58 mil de
  // "retirada sugerida" num mês ruim isolado), e despesa operacional também
  // varia com despesas 'unica'/'parcelada' que só existem em alguns meses
  // (achado 13/10/2026, Flávia: "preciso usar médias pra esses valores pq
  // todo mês vão ser gerados números diferentes"). PMR/PMP já são média
  // sobre todo o histórico, não precisam desse tratamento.
  const JANELA_MESES = 6;
  const mesesJanela = [];
  for (let i = 0; i < JANELA_MESES; i++) {
    let m = mes - i, a = ano;
    while (m < 1) { m += 12; a -= 1; }
    mesesJanela.push({ mes: m, ano: a });
  }

  const canceladas = _ocorrenciasCanceladasPJ(uid); // lida uma vez para os 6 meses
  const [dresJanela, pmrCalculado, pmpCalculado, contaSnap, despesasSnap, canceladasSet] = await Promise.all([
    Promise.all(mesesJanela.map(({ mes: m, ano: a }) => _calcularDRESimplificado(uid, m, a, canceladas))),
    _calcularPMR(uid),
    _calcularPMP(uid),
    db.collection('contasPJ').doc(uid).get(),
    db.collection('despesasPJ').where('uid', '==', uid).where('ativo', '==', true).get(),
    canceladas,
  ]);

  // Sem as ocorrências canceladas (fatia 0, 28/11/2026).
  const despesaOperacionalPorMes = mesesJanela.map(({ mes: m, ano: a }) =>
    _somaDespesasDoMesPJ(despesasSnap.docs, m, a, canceladasSet)
  );
  const despesaOperacionalMensal = despesaOperacionalPorMes.reduce((s, v) => s + v, 0) / JANELA_MESES;
  const lucroLiquido = dresJanela.reduce((s, d) => s + d.lucroLiquido, 0) / JANELA_MESES;

  // Sem histórico suficiente (< 3 confirmados), cai num padrão de 30 dias
  // pros dois — mesmo espírito do fallback já usado em getFluxoCaixaPJ.
  const pmr = pmrCalculado ?? 30;
  const pmp = pmpCalculado ?? 30;
  const cicloFinanceiro = pmr - pmp;
  const capitalDeGiroBruto = (despesaOperacionalMensal / 30) * cicloFinanceiro;
  const capitalDeGiro = Math.max(0, capitalDeGiroBruto);
  const autofinanciado = capitalDeGiroBruto <= 0;

  const conta = contaSnap.exists ? contaSnap.data() : {};
  const reservaMinimaCaixa = typeof conta.reservaMinimaCaixa === 'number' ? conta.reservaMinimaCaixa : 0;
  const retiradaSugerida = lucroLiquido - reservaMinimaCaixa;

  const arredonda = v => Math.round(v * 100) / 100;
  return {
    despesaOperacionalMensal: arredonda(despesaOperacionalMensal),
    lucroLiquido: arredonda(lucroLiquido),
    pmr, pmp, cicloFinanceiro,
    pmrCalculado: pmrCalculado !== null, pmpCalculado: pmpCalculado !== null,
    capitalDeGiro: arredonda(capitalDeGiro), autofinanciado,
    reservaMinimaCaixa: arredonda(reservaMinimaCaixa),
    retiradaSugerida: arredonda(retiradaSugerida),
    janelaMeses: JANELA_MESES,
  };
});

exports.salvarReservaMinimaCaixaPJ = onCall({}, async (request) => {
  const { uid, valor } = request.data;
  requireSelfOrAdmin(request, uid);
  if (typeof valor !== 'number' || valor < 0) throw new HttpsError('invalid-argument', 'valor deve ser um número não-negativo.');
  await db.collection('contasPJ').doc(uid).set({ reservaMinimaCaixa: valor }, { merge: true });
  return { ok: true };
});

// 'sazonalidade' e 'imprevistos' são tipos NOVOS, distintos de 'emergencia'
// (que já significa "sazonalidade" na UI de Reservas desde 29/07/2026 — ver
// TIPO_LABEL em reservas-pj.html). Decisão de Flávia (14/08/2026, fatia
// Pró-labore): são conceitos diferentes na prática — sazonalidade cobre
// meses de faturamento baixo pra manter o pró-labore, "imprevistos" é
// reserva de emergência de verdade (máquina quebrar etc). Reaproveitar
// 'emergencia' pros dois colidiria/confundiria com reservas que a
// mentorada já tenha criado manualmente na aba Reservas.
const TIPOS_RESERVA_PJ = new Set(['emergencia', 'investimento', 'outro', 'sazonalidade', 'imprevistos']);

exports.criarReservaPJ = onCall({}, async (request) => {
  _limparCamposTexto(request.data, ['nome']); // XSS, auditoria 01/10/2026
  const { uid, nome, tipo, valorMeta, dataMeta } = request.data;
  requireSelfOrAdmin(request, uid);
  if (!nome || typeof nome !== 'string' || !nome.trim()) throw new HttpsError('invalid-argument', 'nome é obrigatório.');
  if (!TIPOS_RESERVA_PJ.has(tipo)) throw new HttpsError('invalid-argument', 'tipo inválido.');
  if (typeof valorMeta !== 'number' || valorMeta <= 0) throw new HttpsError('invalid-argument', 'valorMeta deve ser um número positivo.');
  if (dataMeta != null && !/^\d{4}-\d{2}-\d{2}$/.test(dataMeta)) throw new HttpsError('invalid-argument', 'dataMeta deve estar no formato YYYY-MM-DD.');

  const ref = await db.collection('reservasPJ').add({
    uid, nome: nome.trim(), tipo, valorMeta, dataMeta: dataMeta || null,
    saldoAtual: 0, ativa: true, criadaEm: admin.firestore.FieldValue.serverTimestamp(),
  });
  return { id: ref.id };
});

exports.getReservasPJ = onCall({}, async (request) => {
  const { uid } = request.data;
  requireSelfOrAdmin(request, uid);
  const snap = await db.collection('reservasPJ').where('uid', '==', uid).where('ativa', '==', true).get();
  const reservas = snap.docs.map(d => {
    const r = d.data();
    return {
      id: d.id, nome: r.nome, tipo: r.tipo, valorMeta: r.valorMeta,
      dataMeta: r.dataMeta || null, saldoAtual: r.saldoAtual || 0,
      progresso: r.valorMeta > 0 ? Math.min(1, (r.saldoAtual || 0) / r.valorMeta) : 0,
    };
  });
  reservas.sort((a, b) => (a.nome || '').localeCompare(b.nome || ''));
  return { reservas };
});

async function _reservaDoUid(uid, reservaId) {
  const ref = db.collection('reservasPJ').doc(reservaId);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'Reserva não encontrada.');
  if (snap.data().uid !== uid) throw new HttpsError('permission-denied', 'Acesso negado.');
  return { ref, reserva: snap.data() };
}

exports.registrarMovimentoReservaPJ = onCall({}, async (request) => {
  const { uid, reservaId, tipoMov, valor, data } = request.data;
  requireSelfOrAdmin(request, uid);
  if (!reservaId) throw new HttpsError('invalid-argument', 'reservaId é obrigatório.');
  if (tipoMov !== 'aporte' && tipoMov !== 'retirada') throw new HttpsError('invalid-argument', 'tipoMov deve ser "aporte" ou "retirada".');
  if (typeof valor !== 'number' || valor <= 0) throw new HttpsError('invalid-argument', 'valor deve ser um número positivo.');
  if (!data || !/^\d{4}-\d{2}-\d{2}$/.test(data)) throw new HttpsError('invalid-argument', 'data deve estar no formato YYYY-MM-DD.');

  const { ref, reserva } = await _reservaDoUid(uid, reservaId);
  const saldoAtual = reserva.saldoAtual || 0;
  if (tipoMov === 'retirada' && valor > saldoAtual) {
    throw new HttpsError('failed-precondition', `Saldo insuficiente: a reserva tem ${saldoAtual.toFixed(2)} e a retirada é de ${valor.toFixed(2)}. Se a reserva rendeu mais do que isso, use "Ajustar saldo" antes de registrar a retirada.`);
  }
  const novoSaldo = tipoMov === 'aporte' ? saldoAtual + valor : saldoAtual - valor;

  await db.runTransaction(async (tx) => {
    tx.update(ref, { saldoAtual: novoSaldo });
    tx.set(ref.collection('movimentos').doc(), {
      uid, tipo: tipoMov, valor, data, criadoEm: admin.firestore.FieldValue.serverTimestamp(),
    });
  });
  return { ok: true, saldoAtual: novoSaldo };
});

/**
 * Ajuste direto de saldo (30/07/2026, achado de Flávia): a reserva é um
 * livro-caixa puro (aporte soma, retirada subtrai) — não modela rendimento
 * nem IR retido na fonte. Em vez de o sistema tentar calcular isso, a
 * usuária reconcilia manualmente vendo o saldo real no extrato da corretora
 * (mesma filosofia dos tributos configuráveis: campo que ela mesma informa,
 * não motor de cálculo automático). Grava a diferença como `movimento` tipo
 * `ajuste` (não é dinheiro saindo/entrando na conta — por isso `ajuste`
 * fica de fora do Fluxo de Caixa, diferente de `aporte`/`retirada`). Sem a
 * validação de saldo mínimo da retirada normal: é correção, não saída real.
 */
exports.ajustarSaldoReservaPJ = onCall({}, async (request) => {
  const { uid, reservaId, novoSaldo, data } = request.data;
  requireSelfOrAdmin(request, uid);
  if (!reservaId) throw new HttpsError('invalid-argument', 'reservaId é obrigatório.');
  if (typeof novoSaldo !== 'number' || novoSaldo < 0) throw new HttpsError('invalid-argument', 'novoSaldo deve ser um número não-negativo.');
  if (!data || !/^\d{4}-\d{2}-\d{2}$/.test(data)) throw new HttpsError('invalid-argument', 'data deve estar no formato YYYY-MM-DD.');

  const { ref, reserva } = await _reservaDoUid(uid, reservaId);
  const saldoAnterior = reserva.saldoAtual || 0;
  const diferenca = Math.round((novoSaldo - saldoAnterior) * 100) / 100;

  await db.runTransaction(async (tx) => {
    tx.update(ref, { saldoAtual: novoSaldo });
    tx.set(ref.collection('movimentos').doc(), {
      uid, tipo: 'ajuste', valor: diferenca, saldoAnterior, saldoNovo: novoSaldo, data,
      criadoEm: admin.firestore.FieldValue.serverTimestamp(),
    });
  });
  return { ok: true, saldoAtual: novoSaldo, diferenca };
});

exports.excluirReservaPJ = onCall({}, async (request) => {
  const { uid, reservaId } = request.data;
  requireSelfOrAdmin(request, uid);
  if (!reservaId) throw new HttpsError('invalid-argument', 'reservaId é obrigatório.');
  const { ref } = await _reservaDoUid(uid, reservaId);
  await ref.update({ ativa: false });
  return { ok: true };
});

// ─── Pró-labore com previsibilidade (14/08/2026, fatia fechada em
// dashboard-pj/BLUEPRINT.md) ────────────────────────────────────────────────
// Origem: nem Ponto de Equilíbrio (só despesas fixas) nem Retirada Sugerida
// (aba Reservas, recalcula a cada visita) respondem "quanto posso tirar de
// salário com previsibilidade". Aqui o salário é travado por trimestre civil
// (calculado 1x, aprovado pela mentorada, só muda na próxima virada) e o
// excedente mensal (Lucro Líquido do mês − salário travado) é distribuído em
// 4 baldes: sazonalidade/emergência/reinvestimento (reservas de verdade,
// mesmo mecanismo de reservasPJ) e distribuição de lucro (saldo simples
// acumulado, sem reserva). Não recalcula nada de DRE/Reservas/Fluxo de
// Caixa — só LÊ (_calcularDRESimplificado) e usa o aporte de reserva já
// existente (registrarMovimentoReservaPJ via _reservaDoUid).

const PROLABORE_REDUTOR_PADRAO = 20; // % de segurança sobre a média (Profit First, revisável)
const PROLABORE_JANELA_MAX_MESES = 6;
const META_SENTINELA_SEM_META_PJ = 999999999; // reinvestimento sem meta definida (criarReservaPJ exige valorMeta > 0)

const NOME_RESERVA_SAZONALIDADE_PL = 'Sazonalidade (Pró-labore)';
const NOME_RESERVA_EMERGENCIA_PL   = 'Emergência (Pró-labore)';
const NOME_RESERVA_REINVEST_PL     = 'Reinvestimento (Pró-labore)';

// Reinvestimento usa reserva DEDICADA de nome fixo (não a primeira reserva
// tipo 'investimento' que aparecer) — decisão de Flávia 14/08/2026: evita
// ambiguidade se a mentorada já tiver metas livres tipo 'investimento'
// criadas manualmente na aba Reservas.
const BALDE_RESERVA_CONFIG_PJ = {
  sazonalidade:   { tipo: 'sazonalidade', nome: NOME_RESERVA_SAZONALIDADE_PL, mesesMeta: 6 },
  emergencia:     { tipo: 'imprevistos',  nome: NOME_RESERVA_EMERGENCIA_PL,   mesesMeta: 3 },
  reinvestimento: { tipo: 'investimento', nome: NOME_RESERVA_REINVEST_PL,     mesesMeta: null },
};

function _trimestreDoMesPJ(mes) { return Math.floor((mes - 1) / 3) + 1; }
function _primeiroMesDoTrimestrePJ(trimestre) { return (trimestre - 1) * 3 + 1; }

/**
 * Janela adaptativa de até 6 meses FECHADOS imediatamente antes do início do
 * trimestre, andando pra trás a partir do 1º mês do trimestre — pára no
 * primeiro mês sem nenhuma nota emitida (limite real do histórico da
 * empresa), mesmo que isso dê menos de 6 meses.
 */
async function _calcularSugestaoSalarioPJ(uid, trimestre, ano, canceladas = null) {
  canceladas = canceladas || _ocorrenciasCanceladasPJ(uid); // lida uma vez para todos os meses da janela
  const primeiroMes = _primeiroMesDoTrimestrePJ(trimestre);

  // Monta os até 6 candidatos (mês anterior ao início do trimestre, indo pra
  // trás) antes de qualquer query, e dispara as buscas de notasEmitidas em
  // paralelo — achado de performance 14/08/2026: o loop sequencial original
  // fazia até 12+ idas e voltas ao Firestore em série (1 query de nota + 1
  // DRE por mês, cada um esperando o anterior terminar).
  const candidatos = [];
  let cursorMes = primeiroMes, cursorAno = ano;
  for (let i = 0; i < PROLABORE_JANELA_MAX_MESES; i++) {
    cursorMes--; if (cursorMes < 1) { cursorMes = 12; cursorAno--; }
    candidatos.push({ mes: cursorMes, ano: cursorAno });
  }

  const temNotaPorCandidato = await Promise.all(candidatos.map(c =>
    db.collection('notasEmitidas').where('uid', '==', uid).where('mes', '==', c.mes).where('ano', '==', c.ano).limit(1).get()
      .then(snap => !snap.empty)
  ));

  // Mesmo comportamento do loop sequencial original: pára no primeiro
  // candidato (do mais recente pro mais antigo) sem nota — assume histórico
  // contíguo pra trás, não "pula buracos" pegando meses mais antigos ainda.
  const candidatosValidos = [];
  for (let i = 0; i < candidatos.length; i++) {
    if (!temNotaPorCandidato[i]) break;
    candidatosValidos.push(candidatos[i]);
  }

  const dres = await Promise.all(candidatosValidos.map(c => _calcularDRESimplificado(uid, c.mes, c.ano, canceladas)));
  const meses = candidatosValidos
    .map((c, i) => ({ mes: c.mes, ano: c.ano, lucroLiquido: dres[i].lucroLiquido }))
    .reverse(); // candidatos vêm do mais recente pro mais antigo; meses precisa cronológico (mais antigo primeiro), igual ao unshift() da versão sequencial

  const mediaUsada = meses.length ? Math.round((meses.reduce((s, m) => s + m.lucroLiquido, 0) / meses.length) * 100) / 100 : 0;
  const valor = Math.max(0, Math.round(mediaUsada * (1 - PROLABORE_REDUTOR_PADRAO / 100) * 100) / 100);
  return { valor, baseCalculo: { meses, mediaUsada, redutorPercentual: PROLABORE_REDUTOR_PADRAO } };
}

/** Salário aprovado (ou 0 se nunca aprovado) vigente num trimestre/ano específico — olha trimestreAtual ou o histórico arquivado. */
async function _salarioAprovadoNoTrimestrePJ(uid, trimestre, ano, dadosAtuais) {
  if (dadosAtuais.trimestreAtual && dadosAtuais.trimestreAtual.trimestre === trimestre && dadosAtuais.trimestreAtual.ano === ano) {
    return dadosAtuais.trimestreAtual.aprovadoEm ? (dadosAtuais.trimestreAtual.salarioTravado || 0) : 0;
  }
  const histSnap = await db.collection('proLaborePJ').doc(uid).collection('trimestres').doc(`${trimestre}-${ano}`).get();
  if (!histSnap.exists) return 0;
  const h = histSnap.data();
  return h.aprovadoEm ? (h.salarioTravado || 0) : 0;
}

/**
 * Acumula no saldoADistribuir a fração do excedente dos meses que FECHARAM
 * desde a última chamada (idempotente via `ultimoMesProcessado` salvo no
 * doc) — nunca processa o mês corrente (ainda em andamento). Na primeira
 * chamada de sempre (sem ultimoMesProcessado salvo), não varre retroativo:
 * só passa a valer a partir de agora, pra não jogar de uma vez vários meses
 * de excedente pré-Pró-labore no saldo a distribuir.
 */
async function _processarMesesFechadosProLaborePJ(uid, dados, canceladas = null) {
  const hoje = new Date();
  const mesAtualNum = hoje.getMonth() + 1, anoAtualNum = hoje.getFullYear();

  if (!dados.ultimoMesProcessado) {
    return { saldoADistribuirDelta: 0, novoUltimoMesProcessado: { mes: mesAtualNum, ano: anoAtualNum } };
  }

  let { mes: cursorMes, ano: cursorAno } = dados.ultimoMesProcessado;
  const pct = (dados.percentuaisBaldes?.distribuicao ?? 20) / 100;
  let delta = 0;
  let avancou = false;

  while (true) {
    let proxMes = cursorMes + 1, proxAno = cursorAno;
    if (proxMes > 12) { proxMes = 1; proxAno++; }
    if (proxAno > anoAtualNum || (proxAno === anoAtualNum && proxMes >= mesAtualNum)) break; // não processa o mês corrente

    canceladas = canceladas || _ocorrenciasCanceladasPJ(uid);
    const dre = await _calcularDRESimplificado(uid, proxMes, proxAno, canceladas);
    const trimestreDoMes = _trimestreDoMesPJ(proxMes);
    const salario = await _salarioAprovadoNoTrimestrePJ(uid, trimestreDoMes, proxAno, dados);
    const excedente = dre.lucroLiquido - salario;
    delta += excedente * pct;
    cursorMes = proxMes; cursorAno = proxAno;
    avancou = true;
  }

  if (!avancou) return { saldoADistribuirDelta: 0, novoUltimoMesProcessado: dados.ultimoMesProcessado };
  return { saldoADistribuirDelta: Math.round(delta * 100) / 100, novoUltimoMesProcessado: { mes: cursorMes, ano: cursorAno } };
}

/** Acha (ou cria, com meta calculada) a reserva dedicada de um balde. */
async function _resolverReservaBaldePJ(uid, balde) {
  const cfg = BALDE_RESERVA_CONFIG_PJ[balde];
  const snap = await db.collection('reservasPJ')
    .where('uid', '==', uid).where('tipo', '==', cfg.tipo).where('nome', '==', cfg.nome).limit(1).get();
  if (!snap.empty) return snap.docs[0].id;

  let valorMeta = META_SENTINELA_SEM_META_PJ;
  if (cfg.mesesMeta != null) {
    const hoje = new Date();
    const despesasSnap = await db.collection('despesasPJ').where('uid', '==', uid).where('ativo', '==', true).get();
    const despesaOperacionalMensal = despesasSnap.docs.reduce((s, d) => {
      const desp = d.data();
      const oc = _ocorrenciaDespesaPJ(desp, hoje.getMonth() + 1, hoje.getFullYear());
      return oc ? s + (desp.valor || 0) : s;
    }, 0);
    const calculada = Math.round(despesaOperacionalMensal * cfg.mesesMeta * 100) / 100;
    if (calculada > 0) valorMeta = calculada; // sem despesa configurada ainda -- fica sem meta visível até ter dado
  }

  const ref = await db.collection('reservasPJ').add({
    uid, nome: cfg.nome, tipo: cfg.tipo, valorMeta, dataMeta: null,
    saldoAtual: 0, ativa: true, criadaEm: admin.firestore.FieldValue.serverTimestamp(),
  });
  return ref.id;
}

// minInstances:1 removido (31/08/2026) — dados de uso (Cloud Monitoring, 14
// dias) mostraram tráfego praticamente nulo (3 picos isolados em 14 dias,
// taxa média arredonda pra 0/s). Custava ~R$60/mês fixo pra evitar cold
// start que afetaria só essas raras chamadas. Não compensa.
exports.getProLaborePJ = onCall(async (request) => {
  const { uid } = request.data;
  requireSelfOrAdmin(request, uid);

  const ref = db.collection('proLaborePJ').doc(uid);
  const snap = await ref.get();
  let dados = snap.exists ? snap.data() : {
    uid, trimestreAtual: null,
    percentuaisBaldes: { sazonalidade: 40, emergencia: 20, reinvestimento: 20, distribuicao: 20 },
    saldoADistribuir: 0,
  };
  if (!snap.exists) await ref.set({ ...dados, atualizadoEm: admin.firestore.FieldValue.serverTimestamp() });

  const hoje = new Date();
  const mesAtualNum = hoje.getMonth() + 1, anoAtualNum = hoje.getFullYear();
  const trimestreAtualNum = _trimestreDoMesPJ(mesAtualNum);

  // Ocorrências canceladas lidas uma vez para todos os DREs desta chamada.
  const canceladas = _ocorrenciasCanceladasPJ(uid);
  const proc = await _processarMesesFechadosProLaborePJ(uid, dados, canceladas);
  if (proc.saldoADistribuirDelta !== 0 || !dados.ultimoMesProcessado) {
    const novoSaldoADistribuir = Math.round(((dados.saldoADistribuir || 0) + proc.saldoADistribuirDelta) * 100) / 100;
    await ref.set({ saldoADistribuir: novoSaldoADistribuir, ultimoMesProcessado: proc.novoUltimoMesProcessado, atualizadoEm: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
    dados = { ...dados, saldoADistribuir: novoSaldoADistribuir, ultimoMesProcessado: proc.novoUltimoMesProcessado };
  }

  const trimestreBate = dados.trimestreAtual && dados.trimestreAtual.trimestre === trimestreAtualNum && dados.trimestreAtual.ano === anoAtualNum;
  const aprovado = trimestreBate && !!dados.trimestreAtual.aprovadoEm;
  // salarioVigente = o que está de fato TRAVADO (0 se ainda não aprovado —
  // usado só pra exibir "salário travado" com precisão). O excedente do mês
  // é outra conta: mesmo sem aprovação, o excedente real já precisa
  // descontar o salário sugerido pro trimestre, senão o card mostra o Lucro
  // Líquido inteiro como se fosse "sobra", escondendo que grande parte dele
  // já tem destino (achado 14/08/2026, Flávia: "o excedente é o lucro -
  // salário", não lucro - 0 até a aprovação).
  const salarioVigente = aprovado ? (dados.trimestreAtual.salarioTravado || 0) : 0;

  // Sugestão de salário, DRE do mês atual e reservas não dependem uma da
  // outra — disparar em paralelo em vez de em série (achado de performance
  // 14/08/2026, mesma otimização aplicada em _calcularDRESimplificado).
  // 02/09/2026, Flávia: a sugestão recalculada precisa continuar aparecendo
  // mesmo DEPOIS de travar o salário do trimestre (referência de comparação
  // contra o valor travado) — por isso passou a ser calculada sempre, não só
  // enquanto está pendente de aprovação. Renomeado sugestaoPendente →
  // sugestaoAtual pra refletir isso (não é mais "só até aprovar").
  const [sugestaoAtual, dreAtual, reservasSnap] = await Promise.all([
    _calcularSugestaoSalarioPJ(uid, trimestreAtualNum, anoAtualNum, canceladas),
    _calcularDRESimplificado(uid, mesAtualNum, anoAtualNum, canceladas),
    db.collection('reservasPJ').where('uid', '==', uid).where('ativa', '==', true).get(),
  ]);

  const salarioParaExcedente = aprovado ? salarioVigente : (sugestaoAtual?.valor || 0);
  const excedenteMesAtual = Math.round((dreAtual.lucroLiquido - salarioParaExcedente) * 100) / 100;
  const reservasPorNome = {};
  reservasSnap.docs.forEach(d => { reservasPorNome[d.data().nome] = { id: d.id, ...d.data() }; });
  const statusBaldes = {};
  for (const [balde, cfg] of Object.entries(BALDE_RESERVA_CONFIG_PJ)) {
    const r = reservasPorNome[cfg.nome];
    statusBaldes[balde] = r ? {
      reservaId: r.id, saldoAtual: r.saldoAtual || 0, valorMeta: r.valorMeta,
      metaBatida: r.valorMeta < META_SENTINELA_SEM_META_PJ && (r.saldoAtual || 0) >= r.valorMeta,
    } : { reservaId: null, saldoAtual: 0, valorMeta: null, metaBatida: false };
  }

  return {
    trimestreAtual: dados.trimestreAtual || null,
    sugestaoAtual,
    percentuaisBaldes: dados.percentuaisBaldes,
    saldoADistribuir: dados.saldoADistribuir || 0,
    excedenteMesAtual,
    lucroLiquidoMesAtual: dreAtual.lucroLiquido,
    salarioVigente,
    salarioParaExcedente,
    salarioAprovado: aprovado,
    statusBaldes,
  };
});

exports.aprovarSalarioTrimestrePJ = onCall({}, async (request) => {
  const { uid, valor } = request.data;
  requireSelfOrAdmin(request, uid);
  if (typeof valor !== 'number' || valor <= 0) throw new HttpsError('invalid-argument', 'valor deve ser um número positivo.');

  const hoje = new Date();
  const mesAtualNum = hoje.getMonth() + 1, anoAtualNum = hoje.getFullYear();
  const trimestreAtualNum = _trimestreDoMesPJ(mesAtualNum);

  const ref = db.collection('proLaborePJ').doc(uid);
  const snap = await ref.get();
  const dados = snap.exists ? snap.data() : {};

  const sugestao = await _calcularSugestaoSalarioPJ(uid, trimestreAtualNum, anoAtualNum);
  const agora = admin.firestore.FieldValue.serverTimestamp();
  const novoTrimestreAtual = {
    trimestre: trimestreAtualNum, ano: anoAtualNum,
    salarioTravado: valor, baseCalculo: sugestao.baseCalculo,
    calculadoEm: agora, aprovadoEm: agora,
  };

  const batch = db.batch();
  if (dados.trimestreAtual && (dados.trimestreAtual.trimestre !== trimestreAtualNum || dados.trimestreAtual.ano !== anoAtualNum)) {
    const idAnterior = `${dados.trimestreAtual.trimestre}-${dados.trimestreAtual.ano}`;
    batch.set(ref.collection('trimestres').doc(idAnterior), { ...dados.trimestreAtual, arquivadoEm: agora });
  }
  batch.set(ref, {
    uid, trimestreAtual: novoTrimestreAtual,
    percentuaisBaldes: dados.percentuaisBaldes || { sazonalidade: 40, emergencia: 20, reinvestimento: 20, distribuicao: 20 },
    saldoADistribuir: dados.saldoADistribuir || 0,
    ultimoMesProcessado: dados.ultimoMesProcessado || { mes: mesAtualNum, ano: anoAtualNum },
    atualizadoEm: agora,
  }, { merge: true });
  await batch.commit();

  return { ok: true, trimestreAtual: { trimestre: trimestreAtualNum, ano: anoAtualNum, salarioTravado: valor } };
});

exports.salvarPercentuaisBaldesProLaborePJ = onCall({}, async (request) => {
  const { uid, sazonalidade, emergencia, reinvestimento, distribuicao } = request.data;
  requireSelfOrAdmin(request, uid);
  const campos = { sazonalidade, emergencia, reinvestimento, distribuicao };
  for (const [k, v] of Object.entries(campos)) {
    if (typeof v !== 'number' || v < 0) throw new HttpsError('invalid-argument', `${k} deve ser um número não-negativo.`);
  }
  const soma = sazonalidade + emergencia + reinvestimento + distribuicao;
  if (Math.abs(soma - 100) > 0.5) throw new HttpsError('invalid-argument', `Os percentuais devem somar 100% (soma atual: ${soma}%).`);

  await db.collection('proLaborePJ').doc(uid).set({
    uid, percentuaisBaldes: campos, atualizadoEm: admin.firestore.FieldValue.serverTimestamp(),
  }, { merge: true });
  return { ok: true };
});

exports.confirmarAporteBaldeExcedentePJ = onCall({}, async (request) => {
  const { uid, balde, valor } = request.data;
  requireSelfOrAdmin(request, uid);
  if (!BALDE_RESERVA_CONFIG_PJ[balde] || balde === 'distribuicao') throw new HttpsError('invalid-argument', 'balde deve ser sazonalidade, emergencia ou reinvestimento.');
  if (typeof valor !== 'number' || valor <= 0) throw new HttpsError('invalid-argument', 'valor deve ser um número positivo.');

  const reservaId = await _resolverReservaBaldePJ(uid, balde);
  const { ref, reserva } = await _reservaDoUid(uid, reservaId);
  const novoSaldo = Math.round(((reserva.saldoAtual || 0) + valor) * 100) / 100;
  const hojeISO = new Date().toISOString().slice(0, 10);

  await db.runTransaction(async (tx) => {
    tx.update(ref, { saldoAtual: novoSaldo });
    tx.set(ref.collection('movimentos').doc(), {
      uid, tipo: 'aporte', valor, data: hojeISO, origem: 'prolabore',
      criadoEm: admin.firestore.FieldValue.serverTimestamp(),
    });
  });
  return { ok: true, reservaId, saldoAtual: novoSaldo };
});

exports.registrarDistribuicaoLucroPJ = onCall({}, async (request) => {
  const { uid, valor } = request.data;
  requireSelfOrAdmin(request, uid);
  if (typeof valor !== 'number' || valor <= 0) throw new HttpsError('invalid-argument', 'valor deve ser um número positivo.');

  const ref = db.collection('proLaborePJ').doc(uid);
  const hojeISO = new Date().toISOString().slice(0, 10);

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const saldoAtual = snap.exists ? (snap.data().saldoADistribuir || 0) : 0;
    if (valor > saldoAtual) {
      throw new HttpsError('failed-precondition', `Saldo insuficiente: você tem ${saldoAtual.toFixed(2)} a distribuir e tentou retirar ${valor.toFixed(2)}.`);
    }
    const novoSaldo = Math.round((saldoAtual - valor) * 100) / 100;
    tx.set(ref, { uid, saldoADistribuir: novoSaldo, atualizadoEm: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
    tx.set(ref.collection('distribuicoes').doc(), {
      uid, valor, data: hojeISO, saldoAntesDaRetirada: saldoAtual, criadoEm: admin.firestore.FieldValue.serverTimestamp(),
    });
  });
  return { ok: true };
});

// ─── LGPD — PJ (29/07/2026, Fase Venda) ───────────────────────────────────────
// Mesmo princípio do lado PF (aceitarLGPD/exportarMeusDados/deletarMentorada):
// consentimento, portabilidade e exclusão. Uma conta PJ avulsa pode não ter
// doc em `mentoradas` — nenhuma function abaixo depende dessa coleção.

/**
 * Portabilidade de dados (LGPD Art. 18, inciso V) — versão PJ. Agrega todas
 * as coleções/subcoleções da empresa num JSON só. Rate limit igual ao PF
 * (3/hora) — dado de negócio, mas ainda é dado pessoal da dona da empresa.
 */
exports.exportarMeusDadosPJ = onCall({}, async (request) => {
  const auth = requireAuth(request);
  const uid  = request.data?.uid || auth.uid;
  requireSelfOrAdmin(request, uid);
  await checkRateLimit(uid, 'exportarMeusDadosPJ', 3, 3_600_000); // 3/hora

  const contaSnap = await db.collection('contasPJ').doc(uid).get();
  if (!contaSnap.exists) throw new HttpsError('not-found', 'Conta PJ não encontrada.');
  const conta = contaSnap.data();

  const [tributosSnap, notasSnap, impostosSnap, despesasSnap, outrasSnap, reservasSnap] = await Promise.all([
    db.collection('tributosConfig').where('uid', '==', uid).get(),
    db.collection('notasEmitidas').where('uid', '==', uid).get(),
    db.collection('impostosPrevistos').where('uid', '==', uid).get(),
    db.collection('despesasPJ').where('uid', '==', uid).get(),
    db.collection('outrasEntradasPJ').where('uid', '==', uid).get(),
    db.collection('reservasPJ').where('uid', '==', uid).get(), // inclui inativas — dado dela também
  ]);

  const notasEmitidas = await Promise.all(notasSnap.docs.map(async (d) => {
    const recSnap = await d.ref.collection('recebimentos').get();
    return { id: d.id, ...d.data(), recebimentos: recSnap.docs.map(r => ({ id: r.id, ...r.data() })) };
  }));

  const despesasPJ = await Promise.all(despesasSnap.docs.map(async (d) => {
    const pagSnap = await d.ref.collection('pagamentos').get();
    return { id: d.id, ...d.data(), pagamentos: pagSnap.docs.map(p => ({ id: p.id, ...p.data() })) };
  }));

  const reservasPJ = await Promise.all(reservasSnap.docs.map(async (d) => {
    const movSnap = await d.ref.collection('movimentos').get();
    return { id: d.id, ...d.data(), movimentos: movSnap.docs.map(m => ({ id: m.id, ...m.data() })) };
  }));

  return {
    conta:             { id: uid, ...conta },
    tributosConfig:    tributosSnap.docs.map(d => ({ id: d.id, ...d.data() })),
    notasEmitidas,
    impostosPrevistos: impostosSnap.docs.map(d => ({ id: d.id, ...d.data() })),
    despesasPJ,
    outrasEntradasPJ:  outrasSnap.docs.map(d => ({ id: d.id, ...d.data() })),
    reservasPJ,
    exportadoEm: new Date().toISOString(),
  };
});

/** Apaga em lotes de até 450 (limite do Firestore é 500 por batch). */
/**
 * Apaga todo dado de Dashboard PJ de um uid (coleções raiz filtradas por
 * uid, com as subcoleções de cada doc, e proLaborePJ/{uid}). Não apaga o
 * doc contasPJ/{uid} nem grava audit log: isso fica com quem chama
 * (excluirContaPJ ou deletarMentorada). Extraído de excluirContaPJ na
 * auditoria de segurança de 01/10/2026, que também incluiu cartoesPJ e
 * faturaEstadosPJ (antes ficavam para trás). trocasRegimePJ fica de fora de
 * propósito: é log de auditoria com TTL próprio de 5 anos.
 */
async function _apagarDadosPJ(uid) {
  const colecoes = ['notasEmitidas', 'despesasPJ', 'reservasPJ', 'cartoesPJ', 'faturaEstadosPJ',
                    'tributosConfig', 'impostosPrevistos', 'outrasEntradasPJ', 'crmLeadsPJ'];
  for (const nomeColecao of colecoes) {
    const snap = await db.collection(nomeColecao).where('uid', '==', uid).get();
    for (const doc of snap.docs) await db.recursiveDelete(doc.ref); // leva recebimentos/pagamentos/movimentos
  }
  await db.recursiveDelete(db.collection('proLaborePJ').doc(uid));
  await db.collection('crmConfigPJ').doc(uid).delete();
}

async function _deleteDocsBatched(refs) {
  for (let i = 0; i < refs.length; i += 450) {
    const chunk = refs.slice(i, i + 450);
    const batch = db.batch();
    chunk.forEach(ref => batch.delete(ref));
    await batch.commit();
  }
}

/**
 * Exclusão de conta PJ (LGPD — direito de apagamento). Só admin, mesmo
 * padrão de deletarMentorada (PF). NÃO apaga o Firebase Auth — é
 * compartilhado com o lado PF, e a mesma pessoa pode ter outro produto ativo
 * na mesma conta; quem decide desativar o login por completo é o fluxo de
 * exclusão do PF, não este.
 */
exports.excluirContaPJ = onCall({}, async (request) => {
  requireAdmin(request);
  const { uid } = request.data;
  if (!uid) throw new HttpsError('invalid-argument', 'uid é obrigatório.');

  const contaRef  = db.collection('contasPJ').doc(uid);
  const contaSnap = await contaRef.get();
  const contaData = contaSnap.exists ? contaSnap.data() : {};

  let email = null;
  try { email = (await admin.auth().getUser(uid)).email || null; } catch (_) { /* segue sem e-mail no log */ }

  await _apagarDadosPJ(uid);

  // Audit log LGPD — mesmo TTL de 5 anos usado em mentoradas_deletadas/_lgpd_log
  const expireAt = new Date();
  expireAt.setFullYear(expireAt.getFullYear() + 5);
  try {
    await db.collection('contasPJ_deletadas').doc(uid).set({
      nomeEmpresa: contaData.nomeEmpresa || null,
      cnpj:        contaData.cnpj        || null,
      regime:      contaData.regime      || null,
      email,
      deletadoEm:  admin.firestore.FieldValue.serverTimestamp(),
      deletadoPor: request.auth?.uid     || 'admin',
      expireAt,
    });
  } catch (err) {
    console.warn(`[excluirContaPJ] Falha ao criar audit log para ${uid}:`, err.message);
  }

  // Documento principal por último. recursiveDelete leva junto a subcoleção
  // usuariosSecundarios (contaRef.delete() deixava os docs órfãos).
  if (contaSnap.exists) await db.recursiveDelete(contaRef);

  return { ok: true };
});

// ─── Importação de extrato/fatura com IA (28/07/2026) ─────────────────────────
// Mesmo padrão de categorizarExtratoIA (PF): Claude Haiku 4.5, mesmo secret já
// configurado. Diferenças deliberadas pro contexto PJ: (1) categoria de
// despesa é texto livre, não código de uma lista fechada — despesasPJ.categoria
// já é campo livre; (2) sem lógica de fatura de cartão — despesasPJ não tem
// nenhum conceito de cartão hoje, fora do v1; (3) o matching contra despesas
// já cadastradas e recebimentos pendentes é feito em CÓDIGO depois da IA
// responder (_sugerirMatchesExtratoPJ), não pedido ao modelo — mais
// determinístico e mais barato que embutir listas inteiras no prompt.

/**
 * Depois que a IA classifica cada linha do extrato em despesa/receita, esta
 * function tenta casar cada uma com o que já existe: PRIMEIRO com um imposto
 * previsto ainda não pago (achado 28/07/2026, Flávia: sem isso, pagamento de
 * DAS/ISS/imposto virava despesa nova duplicada E o imposto continuava
 * pendente em "Impostos devidos" — duplicidade dupla); se não achar, com uma
 * ocorrência de despesasPJ ainda não confirmada (evita duplicar em Contas a
 * Pagar); receita com um recebimento pendente (evita confundir venda de
 * verdade com aporte de sócio). Tolerância: ±10 dias de data, valor dentro de
 * max(R$2, 5% do valor cadastrado) — cobre juros/desconto pequenos sem
 * aceitar coincidência falsa. Cada imposto/despesa/recebimento só pode ser
 * sugerido uma vez por importação (evita duas linhas parecidas "roubarem" o
 * mesmo candidato).
 *
 * (30/07/2026, achados de Flávia testando em produção) Ganhou também:
 * - `pareceInvestimento`: heurística por palavra-chave no texto da linha
 *   (aplicação, resgate, CDB, tesouro, LCI/LCA/RDB, fundo de investimento) —
 *   sinaliza pro frontend oferecer a ação "Aplicação"/"Resgate" (grava direto
 *   num `movimento` de `reservasPJ`, tipo `investimento`) em vez de despesa/
 *   entrada comum. Puramente informativo: quem decide é a usuária na revisão.
 * - `possivelDuplicata`: pra linha de despesa/receita SEM nenhum match acima
 *   (ou seja, que viraria lançamento novo), checa se já existe algo muito
 *   parecido (mesma data, valor dentro de R$1/1% — tolerância mais apertada
 *   que o matching normal, porque aqui o objetivo é achar "a mesma transação
 *   de novo", não "uma parecida") lançado nos últimos 60 dias, em
 *   despesasPJ/outrasEntradasPJ. Não bloqueia — é aviso, decisão continua
 *   sendo da usuária (achado: reimportar o mesmo extrato não tinha nenhuma
 *   proteção contra duplicar).
 */
async function _sugerirMatchesExtratoPJ(uid, itensBrutos) {
  const DIAS_TOLERANCIA = 10;
  const MS_DIA = 86_400_000;
  const dentroDaJanela = (dataA, dataB) => Math.abs((new Date(dataA) - new Date(dataB)) / MS_DIA) <= DIAS_TOLERANCIA;
  const dentroDoValor = (valorCadastrado, valorLinha) => Math.abs(valorCadastrado - valorLinha) <= Math.max(2, valorCadastrado * 0.05);

  const REGEX_INVESTIMENTO = /aplica[cç][ãa]o|resgate|\bcdb\b|tesouro( direto)?|\blci\b|\blca\b|\brdb\b|fundo de investimento|renda fixa|\binvest/i;

  // ── Candidatos de imposto: previstos, ainda não pagos, com vencimento real
  // (referenciaTrimestral nunca tem ação de pagamento própria — é só a linha
  // informativa mensal; quem é pago de fato é a linha acumulada do
  // trimestre, que não tem essa flag) ──
  const impostosSnap = await db.collection('impostosPrevistos')
    .where('uid', '==', uid).where('pago', '==', false).get();
  const candidatosImposto = impostosSnap.docs
    .filter(d => !d.data().referenciaTrimestral)
    .map(d => ({ id: d.id, tributoNome: d.data().tributoNome, vencimento: d.data().vencimento, valor: d.data().valor }));

  // ── Candidatos de despesa: ocorrências ainda não confirmadas/canceladas ──
  const despesasSnap = await db.collection('despesasPJ').where('uid', '==', uid).where('ativo', '==', true).get();
  const pagamentosSnap = await db.collectionGroup('pagamentos').where('uid', '==', uid).get();
  // Map (não Set) pra guardar a data do pagamento também — usado no índice de
  // duplicata abaixo, além do `.has()` já usado no matching de despesa.
  const pagamentosPorChave = new Map();
  pagamentosSnap.docs.forEach(d => pagamentosPorChave.set(`${d.ref.parent.parent.id}_${d.id}`, d.data()));

  const candidatosDespesa = [];
  despesasSnap.docs.forEach(dSnap => {
    const desp = dSnap.data();
    const itensData = itensBrutos.filter(i => i.tipo === 'despesa').map(i => i.data);
    const mesesRelevantes = new Set();
    itensData.forEach(dataStr => {
      const [ano, mes] = dataStr.split('-').map(Number);
      for (const delta of [-1, 0, 1]) {
        let m = mes + delta, a = ano;
        if (m < 1) { m = 12; a--; } else if (m > 12) { m = 1; a++; }
        mesesRelevantes.add(`${a}-${m}`);
      }
    });
    mesesRelevantes.forEach(chave => {
      const [ano, mes] = chave.split('-').map(Number);
      const oc = _ocorrenciaDespesaPJ(desp, mes, ano);
      if (!oc) return;
      if (pagamentosPorChave.has(`${dSnap.id}_${oc.mesAno}`)) return; // já confirmada ou cancelada
      candidatosDespesa.push({ despesaId: dSnap.id, mesAno: oc.mesAno, dataVenc: oc.dataVenc, nome: `${desp.nome}${oc.sufixo}`, valor: desp.valor });
    });
  });

  // ── Candidatos de recebimento: pendentes (sem dataRecebimento) ──
  const recebSnap = await db.collectionGroup('recebimentos').where('uid', '==', uid).get();
  const candidatosRecebimento = [];
  recebSnap.docs.forEach(d => {
    const r = d.data();
    if (r.dataRecebimento) return; // já confirmado
    candidatosRecebimento.push({
      notaId: d.ref.parent.parent.id, id: d.id, dataPrevista: r.dataPrevista,
      valorLiquido: r.valorLiquido, valorBruto: r.valorBruto, taxa: r.taxa,
    });
  });

  // ── Índice de "lançamentos recentes" pra checagem de duplicata (30/07/2026) ──
  // Junta: despesas 'unica' já criadas, ocorrências de despesa fixa/parcelada
  // já com pagamento confirmado (join despesasSnap × pagamentosSnap), e
  // outrasEntradasPJ — os 3 tipos de registro que uma reimportação do mesmo
  // extrato recriaria como "novo" se não fosse checado aqui.
  const JANELA_DUPLICATA_DIAS = 60;
  const hojeMs = Date.now();
  const dentroDaJanelaDuplicata = (dataStr) => {
    if (!dataStr) return false;
    return (hojeMs - new Date(dataStr).getTime()) / MS_DIA <= JANELA_DUPLICATA_DIAS;
  };
  const despesasPorId = new Map();
  despesasSnap.docs.forEach(d => despesasPorId.set(d.id, d.data()));

  const lancamentosRecentes = [];
  despesasSnap.docs.forEach(d => {
    const desp = d.data();
    if (desp.tipo === 'unica' && desp.data && dentroDaJanelaDuplicata(desp.data)) {
      lancamentosRecentes.push({ nome: desp.nome, valor: desp.valor, data: desp.data });
    }
  });
  pagamentosSnap.docs.forEach(d => {
    const pag = d.data();
    if (pag.cancelado || !pag.dataPagamento) return;
    const despesaId = d.ref.parent.parent.id;
    const desp = despesasPorId.get(despesaId);
    if (!desp || desp.tipo === 'unica') return; // 'unica' já coberto acima pela própria data
    if (!dentroDaJanelaDuplicata(pag.dataPagamento)) return;
    lancamentosRecentes.push({ nome: desp.nome, valor: desp.valor, data: pag.dataPagamento });
  });
  const outrasSnap = await db.collection('outrasEntradasPJ').where('uid', '==', uid).get();
  outrasSnap.docs.forEach(d => {
    const o = d.data();
    if (o.data && dentroDaJanelaDuplicata(o.data)) {
      lancamentosRecentes.push({ nome: o.descricao, valor: o.valor, data: o.data });
    }
  });

  const dentroDoValorDuplicata = (a, b) => Math.abs(a - b) <= Math.max(1, a * 0.01);
  function _checarDuplicata(item) {
    const achado = lancamentosRecentes.find(l => l.data === item.data && dentroDoValorDuplicata(l.valor, item.valor));
    return achado ? { nome: achado.nome, valor: achado.valor, data: achado.data } : null;
  }

  const impostoUsado = new Set();
  const despesaUsada = new Set();
  const recebimentoUsado = new Set();

  return itensBrutos.map(item => {
    const pareceInvestimento = REGEX_INVESTIMENTO.test(item.descricao || '');

    if (item.tipo === 'despesa') {
      // Imposto primeiro — é o match mais específico (coleção própria, sem
      // ambiguidade com despesa comum) e evita a duplicidade dupla descrita
      // acima.
      let melhorImp = null, melhorImpDiff = Infinity;
      for (const cand of candidatosImposto) {
        if (impostoUsado.has(cand.id)) continue;
        if (!cand.vencimento || !dentroDaJanela(cand.vencimento, item.data)) continue;
        if (!dentroDoValor(cand.valor, item.valor)) continue;
        const diff = Math.abs(new Date(cand.vencimento) - new Date(item.data));
        if (diff < melhorImpDiff) { melhorImp = cand; melhorImpDiff = diff; }
      }
      if (melhorImp) {
        impostoUsado.add(melhorImp.id);
        return { ...item, matchImposto: { id: melhorImp.id, tributoNome: melhorImp.tributoNome, vencimento: melhorImp.vencimento }, matchDespesa: null, matchRecebimento: null, pareceInvestimento, possivelDuplicata: null };
      }

      let melhor = null, melhorDiff = Infinity;
      for (const cand of candidatosDespesa) {
        const chave = `${cand.despesaId}_${cand.mesAno}`;
        if (despesaUsada.has(chave)) continue;
        if (!dentroDaJanela(cand.dataVenc, item.data)) continue;
        if (!dentroDoValor(cand.valor, item.valor)) continue;
        const diff = Math.abs(new Date(cand.dataVenc) - new Date(item.data));
        if (diff < melhorDiff) { melhor = cand; melhorDiff = diff; }
      }
      if (melhor) {
        despesaUsada.add(`${melhor.despesaId}_${melhor.mesAno}`);
        return { ...item, matchImposto: null, matchDespesa: { despesaId: melhor.despesaId, mesAno: melhor.mesAno, nome: melhor.nome, dataVenc: melhor.dataVenc }, matchRecebimento: null, pareceInvestimento, possivelDuplicata: null };
      }
      return { ...item, matchImposto: null, matchDespesa: null, matchRecebimento: null, pareceInvestimento, possivelDuplicata: _checarDuplicata(item) };
    }
    if (item.tipo === 'receita') {
      let melhor = null, melhorDiff = Infinity;
      for (const cand of candidatosRecebimento) {
        const chave = `${cand.notaId}_${cand.id}`;
        if (recebimentoUsado.has(chave)) continue;
        if (!cand.dataPrevista || !dentroDaJanela(cand.dataPrevista, item.data)) continue;
        if (!dentroDoValor(cand.valorLiquido, item.valor)) continue;
        const diff = Math.abs(new Date(cand.dataPrevista) - new Date(item.data));
        if (diff < melhorDiff) { melhor = cand; melhorDiff = diff; }
      }
      if (melhor) {
        recebimentoUsado.add(`${melhor.notaId}_${melhor.id}`);
        return { ...item, matchImposto: null, matchDespesa: null, matchRecebimento: { notaId: melhor.notaId, id: melhor.id, valorPrevisto: melhor.valorLiquido, valorBruto: melhor.valorBruto, taxa: melhor.taxa }, pareceInvestimento, possivelDuplicata: null };
      }
      return { ...item, matchImposto: null, matchDespesa: null, matchRecebimento: null, pareceInvestimento, possivelDuplicata: _checarDuplicata(item) };
    }
    return { ...item, matchImposto: null, matchDespesa: null, matchRecebimento: null, pareceInvestimento, possivelDuplicata: null };
  });
}

exports.categorizarExtratoPJIA = onCall(
  { secrets: [sAnthropic], timeoutSeconds: 300, memory: '512MiB' },
  async (request) => {
    const { uid, conteudo, tipoConteudo } = request.data;
    requireSelfOrAdmin(request, uid);
    // Mesmo limite do padrão PF — uso típico é 1-2 importações por mês.
    await checkRateLimit(uid, 'categorizarExtratoPJIA', 10, 600_000);

    if (!conteudo || typeof conteudo !== 'string') {
      throw new HttpsError('invalid-argument', 'conteudo é obrigatório (texto colado ou base64 do arquivo).');
    }
    const TIPOS_CONTEUDO = new Set(['texto', 'pdf', 'imagem', 'ofx']);
    if (!TIPOS_CONTEUDO.has(tipoConteudo)) {
      throw new HttpsError('invalid-argument', 'tipoConteudo deve ser "texto", "pdf", "imagem" ou "ofx".');
    }
    if (tipoConteudo === 'texto' && conteudo.length > 60_000) {
      throw new HttpsError('invalid-argument', 'Texto muito longo (máximo ~60.000 caracteres). Envie em partes menores.');
    }
    if (tipoConteudo === 'ofx' && conteudo.length > 5_000_000) {
      throw new HttpsError('invalid-argument', 'Arquivo OFX muito grande (máximo ~5MB).');
    }
    if (tipoConteudo !== 'texto' && tipoConteudo !== 'ofx' && conteudo.length > 15_000_000) {
      throw new HttpsError('invalid-argument', 'Arquivo muito grande (máximo ~10MB).');
    }

    // OFX é texto puro (não base64) — vira uma tabela e segue pelo MESMO
    // caminho de 'texto' daqui pra baixo, sem duplicar o resto da function.
    let conteudoEfetivo = conteudo;
    let tipoEfetivo = tipoConteudo;
    if (tipoConteudo === 'ofx') {
      const { texto, total } = _ofxParaTextoTabular(conteudo);
      if (!total) {
        throw new HttpsError('invalid-argument', 'Não encontrei nenhuma transação (tag <STMTTRN>) neste arquivo OFX. Confira se é mesmo um arquivo OFX válido exportado do banco.');
      }
      if (texto.length > 60_000) {
        throw new HttpsError('invalid-argument', `Extrato OFX muito longo (${total} transações). Exporte um período menor do banco.`);
      }
      conteudoEfetivo = texto;
      tipoEfetivo = 'texto';
    }

    const systemPrompt = `Você extrai e classifica transações de extratos bancários e faturas de cartão de crédito de uma EMPRESA brasileira (não pessoa física).

Regras obrigatórias:
- Formato do documento: extratos e faturas variam muito entre bancos — PDF, foto, ou texto/CSV com qualquer delimitador, qualquer ordem de colunas, datas em DD/MM/AAAA ou AAAA-MM-DD, valores como "1.234,56" ou "1234.56". Leia os cabeçalhos/estrutura reais do documento, não assuma um layout fixo.
- Ignore saldos e linhas de resumo/cabeçalho. Duas linhas com a mesma descrição/valor em datas diferentes são DUAS transações reais, nunca duplicata — na dúvida, inclua as duas.
- "tipo" (despesa/receita) é determinado SOMENTE pela coluna Crédito/Débito ou sinal (+/-) impresso no documento, nunca pelo texto da descrição. Se genuinamente não houver indicador estrutural, marque "tipoIncerto": true e preencha "tipo" com seu melhor palpite.
- "categoriaSugerida" para DESPESA: um texto curto e livre descrevendo o gasto (ex: "Aluguel", "Contador", "Fornecedor", "Marketing", "Software", "Impostos", "Salários"). Não existe lista fechada — use o nome mais natural para o tipo de gasto.
- "categoriaEntradaSugerida" para RECEITA: escolha exatamente uma destas três, como texto: "aporte_socio" (sócio colocando dinheiro próprio na empresa), "reembolso" (devolução de algo pago antes) ou "outro" (qualquer outra entrada que não pareça claramente uma dessas duas, incluindo venda/recebimento de cliente — o sistema já cruza isso separadamente com as vendas cadastradas).
- "categoriaIncerta": marque true quando genuinamente não tiver confiança na categoria/categoriaEntrada escolhida.
- "valor" sempre positivo, tipo número (não string), com ponto decimal.
- "data" no formato AAAA-MM-DD. Se o ano não estiver explícito, use o ano corrente (${new Date().getFullYear()}).
- Responda APENAS com um objeto JSON válido, sem markdown, sem texto antes ou depois, COMPACTO (uma linha só). Formato:
  {"itens": [{"tipo": "despesa"|"receita", "valor": <número>, "data": "AAAA-MM-DD", "descricao": "<nome do estabelecimento ou lançamento>", "categoriaSugerida": "<texto ou null>", "categoriaEntradaSugerida": "aporte_socio"|"reembolso"|"outro"|null, "categoriaIncerta": true|false, "tipoIncerto": true|false}, ...]}`;

    const contentBlock = tipoEfetivo === 'texto'
      ? { type: 'text', text: conteudoEfetivo }
      : tipoEfetivo === 'pdf'
        ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: conteudoEfetivo } }
        : { type: 'image', source: { type: 'base64', media_type: tipoImagemBase64(conteudoEfetivo), data: conteudoEfetivo } };

    let respostaIA;
    try {
      const resp = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': sAnthropic.value(),
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: 'claude-haiku-4-5-20251001',
          max_tokens: 16000,
          system: systemPrompt,
          messages: [{ role: 'user', content: [contentBlock, { type: 'text', text: 'Extraia e classifique todas as transações deste documento.' }] }],
        }),
      });
      if (!resp.ok) {
        const errBody = await resp.text().catch(() => '');
        throw new Error(`Anthropic API retornou ${resp.status}: ${errBody.slice(0, 300)}`);
      }
      const json = await resp.json();
      // achado 02/09/2026, Isabella: documento com muitas transações estourava
      // o max_tokens (8192, metade do da versão PF) e a resposta vinha cortada
      // no meio de uma string — JSON.parse falhava com "Unterminated string",
      // erro cru vazado pro modal. stop_reason:'max_tokens' identifica esse
      // caso especificamente, pra dar uma mensagem acionável (dividir o
      // período) em vez do erro de parsing. max_tokens também subiu pra 16000
      // (igual ao categorizarExtratoIA/PF) pra reduzir a chance de acontecer.
      if (json?.stop_reason === 'max_tokens') {
        throw new HttpsError('invalid-argument', 'Este documento tem transações demais para processar de uma vez. Envie um período menor (ex: quinzena a quinzena, em vez do mês inteiro).');
      }
      const textoResposta = json?.content?.[0]?.text || '';
      // Remove eventuais cercas de markdown (```json ... ```) que o modelo às vezes inclui.
      // Às vezes vem um comentário depois do bloco ```json (achado 04/11/2026,
      // extrato PJ da Isabella: "Unexpected non-whitespace character after
      // JSON"). Usa só o bloco, igual ao categorizarPatrimonioIA.
      const bloco = textoResposta.match(/```(?:json)?\s*([\s\S]*?)```/);
      const limpo = (bloco ? bloco[1] : textoResposta).trim();
      respostaIA = JSON.parse(limpo);
    } catch (err) {
      if (err instanceof HttpsError) throw err;
      const msgOriginal = err.message || '';
      if (/protegid[ao] por senha|password/i.test(msgOriginal)) {
        throw new HttpsError('invalid-argument', 'O arquivo parece estar protegido por senha. Remova a senha e tente novamente.');
      }
      console.error(`[categorizarExtratoPJIA] Falha ao processar (uid=${uid}):`, msgOriginal.slice(0, 500));
      throw new HttpsError('internal', 'Não consegui interpretar esse arquivo. Tente novamente ou envie um extrato mais claro.');
    }

    const itensBrutos = Array.isArray(respostaIA.itens) ? respostaIA.itens : [];
    const itensComMatch = await _sugerirMatchesExtratoPJ(uid, itensBrutos);
    return { itens: itensComMatch };
  },
);

// ─── Contas a Receber consolidada (achado 27/07/2026) ─────────────────────────
// A fatia 2 entregou o auto-split de parcelas e o registro de recebimentos
// por nota, mas não entregou nenhuma visão que cruze todas as notas — pra ver
// o que está pendente era preciso abrir nota por nota. Esta function agrega
// os recebimentos ainda não confirmados de todas as notas da conta, junto
// com os totais do mês em foco, pra alimentar uma tela única (mesmo espírito
// da sub-aba "Recebimentos" de Financeiro no admin.html).
exports.getRecebimentosPendentesPJ = onCall({}, async (request) => {
  const { uid, mes, ano } = request.data;
  await requireContaPJAccess(db, request, uid, 'recebimentos');
  if (!Number.isInteger(mes) || mes < 1 || mes > 12) throw new HttpsError('invalid-argument', 'mes inválido.');
  if (!Number.isInteger(ano) || ano < 2020 || ano > 2100) throw new HttpsError('invalid-argument', 'ano inválido.');
  return _recebimentosPendentesPJ(uid, mes, ano);
});

/**
 * Contas a Receber PJ (pendentes e KPIs do mês). Usada pela tela e pelos e-mails mensais PJ.
 * Extraída do handler em 30/11/2026, sem mudar o cálculo.
 */
async function _recebimentosPendentesPJ(uid, mes, ano, agora = new Date()) {
  const prefixoMes = `${ano}-${String(mes).padStart(2, '0')}`;
  const hoje = agora.toISOString().slice(0, 10);

  // Mesmo padrão de getFluxoCaixaPJ/_calcularPMR: filtra só por uid no
  // Firestore (já coberto pelo fieldOverride de collectionGroup criado na
  // fatia 2), resto — período e status — em memória. Volume por conta é
  // baixo o suficiente pra não justificar índice composto novo.
  const snap = await db.collectionGroup('recebimentos').where('uid', '==', uid).get();

  let previstoNoMes = 0, recebidoNoMes = 0, aReceber = 0;
  const pendentes = [];

  snap.docs.forEach(d => {
    const r = d.data();
    if (r.dataPrevista && r.dataPrevista.startsWith(prefixoMes)) previstoNoMes += r.valorLiquido;
    if (r.dataRecebimento && r.dataRecebimento.startsWith(prefixoMes)) recebidoNoMes += r.valorLiquido;
    if (r.dataRecebimento) return; // já confirmado, não entra na lista de pendentes

    // "A receber" não é filtrado por mês de propósito — um recebimento
    // vencido em mês anterior continua pendente até ser confirmado, não
    // pode sumir só porque a usuária navegou pro mês seguinte.
    aReceber += r.valorLiquido;
    pendentes.push({
      id: d.id,
      notaId: d.ref.parent.parent.id,
      formaPagamento: r.formaPagamento,
      valorBruto: r.valorBruto,
      taxa: r.taxa || 0,
      valorLiquido: r.valorLiquido,
      dataPrevista: r.dataPrevista,
      parcelaAtual: r.parcelaAtual || null,
      parcelaTotal: r.parcelaTotal || null,
      clienteNome: r.clienteNome || null,
      vencido: !!r.dataPrevista && r.dataPrevista < hoje,
    });
  });

  pendentes.sort((a, b) => (a.dataPrevista || '').localeCompare(b.dataPrevista || ''));

  return {
    kpis: {
      previstoNoMes: Math.round(previstoNoMes * 100) / 100,
      recebidoNoMes: Math.round(recebidoNoMes * 100) / 100,
      aReceber: Math.round(aReceber * 100) / 100,
    },
    pendentes,
  };
}

// Bootstrap de conta de teste PJ é feito via script (scripts/criar-conta-pj-teste.js),
// mesmo padrão de criar-perfil-admin.js — não precisa de Cloud Function pra
// isso, e evita expor mais um endpoint admin-only sem produto Kiwify real
// por trás ainda (fase Venda, fora do escopo desta fatia).

// ─── Helpers internos ─────────────────────────────────────────────────────────

/**
 * Consolida patrimônio do IR com posição atual da corretora.
 * Usa o valor mais recente para cada classe de ativo.
 */
function consolidarAtivos(patrimonioIR, investimentos) {
  const mapa = {};

  // Mais de uma declaração de IR (casal — achado 23/10/2026) pode repetir a
  // classe (ex: "Imóveis" nas duas): soma por classe, igual à corretora.
  for (const item of patrimonioIR) {
    const { declaracaoId, declaracaoNome, declaracaoAtualizadoEm, ...resto } = item;
    const atual = mapa[item.classe];
    if (atual) {
      atual.valor += item.valor;
      if (item.compartilhado) atual.compartilhado = true;
    } else {
      mapa[item.classe] = { ...resto, source: 'ir' };
    }
  }

  // `investimentos` pode ter mais de um item pra mesma classe quando vêm de
  // posições diferentes da corretora (casal, mais de uma corretora — achado
  // 20/07/2026) — soma por classe em vez de sobrescrever, senão a segunda
  // posição importada apagava o valor da primeira na tela consolidada.
  const somaPorClasse = {};
  for (const item of investimentos) {
    if (item.valor > 0) somaPorClasse[item.classe] = (somaPorClasse[item.classe] || 0) + item.valor;
  }
  for (const classe in somaPorClasse) {
    mapa[classe] = { classe, valor: somaPorClasse[classe], source: 'investimentos' };
  }

  return Object.values(mapa).filter(a => a.valor > 0);
}

/**
 * Agrupa o array flat de `corretora` (itens com posicaoId/posicaoNome) em
 * posições nomeadas, pra exibição/gestão na UI. Itens legados (importados
 * antes dessa funcionalidade existir, sem posicaoId) caem numa posição
 * implícita "legado" — nunca ficam invisíveis, só sem nome próprio até a
 * usuária reimportar ou renomear.
 */
function agruparPosicoesCorretora(investimentos) {
  const porPosicao = {};
  for (const item of investimentos) {
    const id   = item.posicaoId || '__legado__';
    const nome = item.posicaoNome || 'Corretora (sem nome)';
    if (!porPosicao[id]) porPosicao[id] = { id, nome, itens: [], atualizadoEm: item.posicaoAtualizadoEm || null };
    porPosicao[id].itens.push({ classe: item.classe, valor: item.valor });
  }
  return Object.values(porPosicao).map(p => ({
    ...p,
    total: p.itens.reduce((s, i) => s + i.valor, 0),
  }));
}

/**
 * Agrupa o array flat de `ir` (bens com declaracaoId/declaracaoNome) em
 * declarações nomeadas, pra exibição/gestão na UI. Bens antigos, sem
 * declaracaoId, caem no grupo '__legado__' — nunca ficam invisíveis.
 */
function agruparDeclaracoesIR(ir) {
  const porDecl = {};
  for (const item of ir) {
    const id   = item.declaracaoId || '__legado__';
    const nome = item.declaracaoNome || 'Meus bens';
    if (!porDecl[id]) porDecl[id] = { id, nome, itens: [], atualizadoEm: item.declaracaoAtualizadoEm || null };
    porDecl[id].itens.push({ classe: item.classe, valor: item.valor, ...(item.compartilhado ? { compartilhado: true } : {}) });
  }
  return Object.values(porDecl).map(d => ({ ...d, total: d.itens.reduce((s, i) => s + i.valor, 0) }));
}

function gerarSenhaTemporaria() {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789!@#';
  return Array.from({ length: 16 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
}

// ─── Helpers de e-mail ────────────────────────────────────────────────────────

const NOMES_MESES_PT = [
  'janeiro','fevereiro','março','abril','maio','junho',
  'julho','agosto','setembro','outubro','novembro','dezembro',
];

function nomeMesPt(mes, ano) {
  return `${NOMES_MESES_PT[mes - 1]} de ${ano}`;
}

/**
 * Retorna todas as mentoradas ativas do Firestore.
 * @returns {Promise<Array<{id, nome, email, perfil}>>}
 */
async function getAtivas() {
  const snap = await db.collection('mentoradas').where('status', '==', 'ativa').get();
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

// Mentoradas com assinatura ativa do Clube — subconjunto independente de
// `status === 'ativa'` (uma mentorada pode ter só o Clube, ou o Clube junto
// com o Dashboard). Usado pra notificar (banner + e-mail) só quem realmente
// tem acesso ao conteúdo novo (achado 04/09/2026, Flávia: "somente para as
// ativas nele").
async function getAtivasClube() {
  const snap = await db.collection('mentoradas').where('assinaturaClube', '==', true).get();
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

// Lê os contadores de evento de engajamento de uma mentorada (item 5.4), já
// normalizados (soma o formato achatado antigo com o aninhado novo — ver
// registrarEvento / _normalizarAnalytics). Usado pelas notificações pra não
// lembrar quem já fez a ação.
//   - acumulado: analytics/geral
//   - do mês:    analytics/{mesKey} (só se mesKey passado)
//   - doAno:     soma de analytics/{ano}-* (só se anoKey passado; p/ IR anual)
async function lerEngajamento(uid, { mesKey, anoKey } = {}) {
  const base = db.collection('mentoradas').doc(uid).collection('analytics');
  const eventosDe = (snap) => {
    if (!snap || !snap.exists) return {};
    const n = _normalizarAnalytics(snap.data());
    return (n && n.eventos) || {};
  };
  const [geralSnap, todosSnap] = await Promise.all([
    base.doc('geral').get(),
    (mesKey || anoKey) ? base.get() : Promise.resolve(null),
  ]);
  const acumulado = eventosDe(geralSnap);
  let doMes = {}, doAno = {};
  if (todosSnap) {
    for (const d of todosSnap.docs) {
      if (mesKey && d.id === mesKey) doMes = eventosDe(d);
      if (anoKey && d.id.startsWith(`${anoKey}-`)) {
        const ev = eventosDe(d);
        for (const [k, v] of Object.entries(ev)) doAno[k] = (doAno[k] || 0) + v;
      }
    }
  }
  return { acumulado, doMes, doAno };
}

// ─── NOTIFICAÇÕES AGENDADAS ───────────────────────────────────────────────────

// SECRETS_EMAIL já definido no topo do arquivo

// ─── FECHAMENTO MENSAL (projeto fechamento-mensal, fase 03) ─────────────────
//
// Evolução do e-mail do dia 1 (notifDia1). Fica DESLIGADO por padrão: sem o
// documento config/fechamentoMensal, tudo se comporta como antes. Modos:
//   { modo: 'off' }                                   → e-mail antigo para todas
//   { modo: 'teste', emailsTeste: ['a@b.com'] }       → fechamento novo só para esses e-mails
//   { modo: 'on' }                                    → fechamento novo para todas as ativas
// Se montar o fechamento falhar para uma pessoa, ela recebe o e-mail antigo.

async function _lerCfgFechamento() {
  try {
    const snap = await db.collection('config').doc('fechamentoMensal').get();
    return snap.exists ? (snap.data() || {}) : {};
  } catch (err) {
    console.warn('[fechamento] Falha ao ler config, seguindo no modo off:', err.message);
    return {};
  }
}

function _usarNovoFechamento(cfg, m) {
  const modo = cfg && cfg.modo;
  if (modo === 'on') return true;
  if (modo === 'teste') {
    const lista = Array.isArray(cfg.emailsTeste) ? cfg.emailsTeste.map(e => String(e).trim().toLowerCase()) : [];
    return lista.includes(String(m.email || '').trim().toLowerCase());
  }
  return false;
}

/**
 * Receita, despesa, aporte e sobra de um mês, com a MESMA reconciliação e o MESMO
 * calcularAgregadosOrcamento que o resumo antigo do notifDia1 usa. O bloco é
 * duplicado de propósito (o caminho antigo ficou intocado enquanto o fechamento
 * está em teste). Depois de validado, unificar os dois nesta função.
 * Nunca somar itens brutos aqui: foi o bug de 01/09/2026 (R$10,5 mil de diferença).
 */
async function _orcResumoMes(uid, mes, ano, agora) {
  const itens = await _buscarItensOrcamento(uid, mes, ano);
  if (!itens.length) return { itens, orc: null };
  const [cartoesSnap, faturaEstadosSnap, recorrentesSnap] = await Promise.all([
    db.collection('mentoradas').doc(uid).collection('cartoes').get(),
    db.collection('mentoradas').doc(uid).collection('faturaEstados').get(),
    db.collection('mentoradas').doc(uid).collection('recorrentes').get(),
  ]);
  const cartoes = cartoesSnap.docs.map(d => ({ id: d.id, ...d.data() }));
  const faturaEstadosMap = {};
  faturaEstadosSnap.forEach(d => { faturaEstadosMap[d.id] = d.data(); });
  const recorrentes = recorrentesSnap.docs.map(d => ({ id: d.id, ...d.data() }));
  const agregados = calcularAgregadosOrcamento({
    data: {
      periodo: { mes, ano },
      saldoConta: 0, // igual ao caminho antigo: sem histórico de saldo em conta acessível aqui
      receitas: itens.filter(i => i.tipo === 'receita'),
      despesas: itens.filter(i => i.tipo === 'despesa'),
      aportes: itens.filter(i => i.tipo === 'aporte'),
      transferencias: itens.filter(i => i.tipo === 'transferencia'),
    },
    cartoes, faturaEstados: faturaEstadosMap, recorrentes,
    fixasPuladas: [], // "puladas" só existe no localStorage do navegador
    agora,
  });
  return {
    itens,
    orc: { receita: agregados.totalReceita, despesa: agregados.despesaCaixa, aporte: agregados.totalAp, sobra: agregados.sobra },
  };
}

/**
 * Monta o fechamento de um mês para uma pessoa. Retorna null se o mês não tem
 * lançamentos (quem chama mantém o comportamento antigo: só o lembrete).
 * Reservas são lidas direto do Firestore, sem o fallback do Sheets de
 * _buscarReservasInterno, porque notifDia1 não tem os secrets do Sheets.
 */
async function _montarFechamentoMensal(uid, mes, ano, agora) {
  const mesKey = `${ano}-${String(mes).padStart(2, '0')}`;
  const prevMes = mes === 1 ? 12 : mes - 1;
  const prevAno = mes === 1 ? ano - 1 : ano;
  const prevKey = `${prevAno}-${String(prevMes).padStart(2, '0')}`;
  const proxMes = mes === 12 ? 1 : mes + 1;
  const proxAno = mes === 12 ? ano + 1 : ano;

  const { itens, orc } = await _orcResumoMes(uid, mes, ano, agora);
  if (!orc || !(orc.receita > 0 || orc.despesa > 0)) return null;

  const base = db.collection('mentoradas').doc(uid);
  const [scoreSnap, scorePrevSnap, planSnap, reservasSnap, mentoradaSnap] = await Promise.all([
    base.collection('scores').doc(mesKey).get(),
    base.collection('scores').doc(prevKey).get(),
    base.collection('planejamento').doc(mesKey).get(),
    base.collection('reservas').get(),
    base.get(),
  ]);
  const reservas = reservasSnap.docs.map(d => ({ ...d.data(), id: d.id }));
  const cats = planSnap.exists ? (planSnap.data().categorias || []) : [];
  const md = mentoradaSnap.exists ? mentoradaSnap.data() : {};

  const nota = fechamentoLib.resumoNota(
    scoreSnap.exists ? scoreSnap.data() : null,
    scorePrevSnap.exists ? scorePrevSnap.data() : null,
    calcularScoreMes(itens, reservas, cats),
  );
  const proximoMesNome = nomeMesPt(proxMes, proxAno);
  const dados = fechamentoLib.montarDados({
    mesNome: nomeMesPt(mes, ano),
    mesAtualNome: proximoMesNome,
    proximoMesNome,
    orc,
    pl: md.pl || 0,
    totalReservas: md.totalReservas || 0,
    nota,
    categorias: fechamentoLib.categoriasEstouradas(itens, cats, _normCat),
    reserva: fechamentoLib.resumoReservas(reservas, { perfil: md.perfil, hojeISO: hoje() }),
  });
  const { texto, origem } = await fechamentoLib.gerarTextoLeitura(
    dados,
    (d) => fechamentoLib.chamarHaiku(d, { apiKey: sAnthropic.value(), fetchFn: fetch }),
    (msg) => console.warn(`[fechamento] ${msg}`),
  );
  return { dados, texto, origem };
}

/**
 * Pré-visualização do fechamento (só admin). Devolve os dados e o HTML. Com
 * enviar:true, manda a prévia SOMENTE para o e-mail do próprio admin que chamou,
 * nunca para a mentorada.
 * Espera: { uid, mes, ano, enviar? }
 */
exports.previewFechamentoMensal = onCall({ secrets: [...SECRETS_EMAIL, sAnthropic] }, async (request) => {
  requireAdmin(request);
  const { uid, mes, ano, enviar } = request.data || {};
  if (!uid || !mes || !ano) throw new HttpsError('invalid-argument', 'uid, mes e ano são obrigatórios.');
  const snap = await db.collection('mentoradas').doc(uid).get();
  if (!snap.exists) throw new HttpsError('not-found', 'Mentorada não encontrada.');
  const f = await _montarFechamentoMensal(uid, Number(mes), Number(ano), new Date());
  if (!f) return { ok: true, vazio: true };
  const html = emailFechamentoMensal(_nomeTratamento(snap.data()), f.dados, f.texto);
  if (enviar === true) {
    const destino = request.auth && request.auth.token && request.auth.token.email;
    if (!destino) throw new HttpsError('failed-precondition', 'Seu login não tem e-mail para receber a prévia.');
    await sendEmail({ to: destino, subject: `[PRÉVIA] Fechamento de ${f.dados.mesNome}`, html });
  }
  return { ok: true, origemTexto: f.origem, dados: f.dados, html };
});

// ─── TRILOGIA, ANALISTA DE NÚMEROS (fatia 1, 27/11/2026) ─────────────────────
//
// Cinco perguntas fixas sobre o mês da própria usuária PF. O código monta o
// pacote de fatos (lib/trilogia.js), o modelo só escreve a explicação e todo
// número precisa existir no pacote. Nada é gravado nos dados financeiros; só o
// registro de uso em mentoradas/{uid}/usoTrilogia, sem o texto da resposta.
// Liberação em config/trilogia: { modo: 'off'|'teste'|'on', emailsTeste: [] }.
// Desligar na hora, sem deploy: config/trilogia.modo = 'off'.

async function _lerCfgTrilogia() {
  try {
    const snap = await db.collection('config').doc('trilogia').get();
    return snap.exists ? (snap.data() || {}) : {};
  } catch (err) {
    console.warn('[trilogia] Falha ao ler config, seguindo no modo off:', err.message);
    return {};
  }
}

/** Valida quem chama e devolve { uid, md, isAdmin, liberado }. Só contas PF. */
async function _contextoTrilogia(request) {
  const auth = requireAuth(request);
  const uid = (request.data && request.data.uid) || auth.uid;
  requireSelfOrAdmin(request, uid);
  const isAdmin = auth.token.admin === true;
  const snap = await db.collection('mentoradas').doc(uid).get();
  if (!snap.exists) throw new HttpsError('permission-denied', 'A TrilogIA está disponível só no Dashboard pessoal.');
  const md = snap.data() || {};
  const cfg = await _lerCfgTrilogia();
  return { uid, md, isAdmin, cfg, liberado: trilogiaLib.liberado(cfg, md.email, isAdmin) };
}

/**
 * Reserva uma pergunta do limite diário da conta (contador em
 * mentoradas/{uid}.trilogiaUsoDia, dia no horário de Brasília). Transação para
 * duas perguntas simultâneas não passarem do limite. Sem índice novo.
 * Retorna { ok, usadas }.
 */
async function _reservarUsoTrilogia(uid, limite) {
  const ref = db.collection('mentoradas').doc(uid);
  const dia = hoje();
  return db.runTransaction(async (tx) => {
    const d = (await tx.get(ref)).data() || {};
    const u = d.trilogiaUsoDia && d.trilogiaUsoDia.data === dia ? (Number(d.trilogiaUsoDia.n) || 0) : 0;
    if (u >= limite) return { ok: false, usadas: u };
    tx.update(ref, { trilogiaUsoDia: { data: dia, n: u + 1 } });
    return { ok: true, usadas: u + 1 };
  });
}

function _mesAnoTrilogia(data) {
  const [hojeAno, hojeMes] = hoje().split('-').map(Number);
  let mes = Number(data && data.mes) || hojeMes;
  let ano = Number(data && data.ano) || hojeAno;
  if (mes < 1 || mes > 12 || ano < 2020 || ano > 2100) throw new HttpsError('invalid-argument', 'Mês ou ano inválido.');
  const prevMes = mes === 1 ? 12 : mes - 1;
  const prevAno = mes === 1 ? ano - 1 : ano;
  return { mes, ano, prevMes, prevAno };
}

const _nomeMesDeChave = (chave) => { const [a, m] = chave.split('-').map(Number); return nomeMesPt(m, a); };

/**
 * Se a Trilogia está liberada para a conta e o destaque do mês (só por regra,
 * sem modelo). Chamada quando a tela abre, para mostrar ou esconder o quadro.
 * Espera: { uid?, mes?, ano? }
 */
exports.statusTrilogia = onCall({}, async (request) => {
  const ctx = await _contextoTrilogia(request);
  if (!ctx.liberado) return { disponivel: false };
  const { mes, ano, prevMes, prevAno } = _mesAnoTrilogia(request.data);
  let destaque = null;
  try {
    const [itens, itensAnt] = await Promise.all([
      _buscarItensOrcamento(ctx.uid, mes, ano),
      _buscarItensOrcamento(ctx.uid, prevMes, prevAno),
    ]);
    destaque = trilogiaLib.destaqueDoMes({
      itens, itensAnt, normCat: _normCat, mesNome: nomeMesPt(mes, ano), mesAnteriorNome: nomeMesPt(prevMes, prevAno),
    });
  } catch (err) {
    console.warn('[trilogia] destaque indisponível:', err.message);
  }
  return { disponivel: true, perguntas: trilogiaLib.PERGUNTAS, aviso: trilogiaLib.AVISO_FIXO, destaque: destaque ? destaque.texto : null };
});

/**
 * Responde uma das perguntas fixas. Espera: { perguntaId, uid?, mes?, ano? }.
 * perguntaId também aceita 'investimento', 'impostos' e 'projecao' (recusa fixa).
 */
exports.perguntarTrilogia = onCall({ secrets: [sAnthropic], timeoutSeconds: 60 }, async (request) => {
  const ctx = await _contextoTrilogia(request);
  const perguntaId = String((request.data && request.data.perguntaId) || '');
  const ehPergunta = Object.prototype.hasOwnProperty.call(trilogiaLib.PERGUNTAS, perguntaId);
  const ehRecusa = Object.prototype.hasOwnProperty.call(trilogiaLib.RECUSAS, perguntaId);
  if (!ehPergunta && !ehRecusa) throw new HttpsError('invalid-argument', 'Pergunta desconhecida.');
  if (!ctx.liberado) return { estado: 'desligado', texto: trilogiaLib.TEXTOS_ESTADO.desligado };

  const { mes, ano, prevMes, prevAno } = _mesAnoTrilogia(request.data);
  const mesKey = `${ano}-${String(mes).padStart(2, '0')}`;
  const registrar = (r) => db.collection('mentoradas').doc(ctx.uid).collection('usoTrilogia').add({
    criadoEm: admin.firestore.FieldValue.serverTimestamp(),
    perguntaId, mesKey,
    estado: r.estado,
    origem: r.origem || 'regra',
    usouModelo: r.origem === 'ia' || (r.uso && (r.uso.entrada > 0 || r.uso.saida > 0)) || false,
    tokensEntrada: (r.uso && r.uso.entrada) || 0,
    tokensSaida: (r.uso && r.uso.saida) || 0,
    validacaoFalhou: !!r.validacaoFalhou,
    ctaConsultoria: !!r.ctaConsultoria,
    motivo: r.motivo || null,
    porAdmin: ctx.isAdmin && request.auth.uid !== ctx.uid,
  }).catch(err => console.warn('[trilogia] falha ao registrar uso:', err.message));

  const responderFixo = async (estado, texto) => {
    await registrar({ estado, origem: 'regra' });
    return { estado, perguntaId, texto };
  };

  if (ehRecusa) return responderFixo('recusa', trilogiaLib.RECUSAS[perguntaId]);

  try {
    let pacote = null;
    let indicador = null;
    const base = db.collection('mentoradas').doc(ctx.uid);

    if (perguntaId === 'sobra_mudou' || perguntaId === 'limite_estourado') {
      const agora = new Date();
      const { itens, orc } = await _orcResumoMes(ctx.uid, mes, ano, agora);
      if (!orc || !(orc.receita > 0 || orc.despesa > 0)) {
        return responderFixo('sem_dados', `Ainda não há lançamentos de ${nomeMesPt(mes, ano)}. Importe seu extrato ou lance os gastos no Orçamento para eu explicar o mês.`);
      }
      if (perguntaId === 'sobra_mudou') {
        const ant = await _orcResumoMes(ctx.uid, prevMes, prevAno, agora);
        const temAnt = ant.orc && (ant.orc.receita > 0 || ant.orc.despesa > 0);
        pacote = trilogiaLib.pacoteSobra({
          mesNome: nomeMesPt(mes, ano), mesAnteriorNome: nomeMesPt(prevMes, prevAno),
          orc, orcAnt: temAnt ? ant.orc : null, itens, itensAnt: temAnt ? ant.itens : [], normCat: _normCat,
        });
      } else {
        const planSnap = await base.collection('planejamento').doc(mesKey).get();
        const cats = planSnap.exists ? (planSnap.data().categorias || []) : [];
        pacote = trilogiaLib.pacoteLimite({ mesNome: nomeMesPt(mes, ano), estouradas: fechamentoLib.categoriasEstouradas(itens, cats, _normCat, 5) });
      }
    } else if (perguntaId === 'patrimonio_evolucao') {
      const snap = await base.collection('historico').orderBy('data', 'desc').limit(2).get();
      const hist = snap.docs.map(d => d.data());
      // Aporte do mês mais recente do histórico, pelo mesmo cálculo do Orçamento,
      // para separar aporte de oscilação de mercado (27/11/2026).
      let aporteMes = null;
      const chaveRecente = hist[0] && /^\d{4}-\d{2}$/.test(hist[0].data || '') ? hist[0].data : null;
      if (chaveRecente) {
        const [aH, mH] = chaveRecente.split('-').map(Number);
        const r = await _orcResumoMes(ctx.uid, mH, aH, new Date()).catch(() => ({ orc: null }));
        if (r && r.orc) aporteMes = r.orc.aporte;
      }
      pacote = trilogiaLib.pacotePatrimonio(hist, _nomeMesDeChave, aporteMes);
      if (!pacote) return responderFixo('sem_historico', trilogiaLib.TEXTOS_ESTADO.sem_historico);
    } else if (perguntaId === 'reservas_situacao') {
      const snap = await base.collection('reservas').get();
      // Prazo da tela de Reservas (dataMeta) e rendimento pelo perfil de
      // investidor, as mesmas taxas do Mapa da Liberdade (27/11/2026).
      const reservasDocs = snap.docs.map(d => d.data());
      pacote = trilogiaLib.pacoteReservas(reservasDocs, { perfil: ctx.md.perfil, hojeISO: hoje() });
      if (!pacote) return responderFixo('sem_reservas', trilogiaLib.TEXTOS_ESTADO.sem_reservas);
      // Medidor da tela, calculado pelo código (não passa pelo modelo).
      indicador = trilogiaLib.indicadorReservasTrilogia(reservasDocs, { perfil: ctx.md.perfil, hojeISO: hoje() });
    } else if (perguntaId === 'liberdade_meta') {
      // A meta é a reserva de longo prazo cadastrada; o Mapa da Liberdade entra
      // só como complemento (viver de renda), 27/11/2026.
      const [resSnap, snap] = await Promise.all([
        base.collection('reservas').get(),
        base.collection('materiaisJornada').doc('mapa-liberdade').get(),
      ]);
      const r = snap.exists ? (snap.data().respostas || null) : null;
      const pessoasOk = r && Array.isArray(r.pessoas) && r.pessoas.length >= 1 && r.pessoas.length <= 2
        && r.pessoas.every(p => p && p.idadeAtual != null && p.idadeAposentadoria != null && p.expectativaVida != null
          && p.idadeAposentadoria > p.idadeAtual && p.expectativaVida > p.idadeAposentadoria);
      let mapa = null;
      if (pessoasOk && r.rendaMensalDesejadaAposentadoria > 0 && !_erroLimitesLiberdade(r)) {
        try {
          mapa = { respostas: r, resultado: _simularLiberdade({
            pessoas: r.pessoas,
            patrimonioInicial: r.patrimonioInicial || 0,
            rendaMensalDesejadaAposentadoria: r.rendaMensalDesejadaAposentadoria,
            objetivosExtras: Array.isArray(r.objetivosExtras) ? r.objetivosExtras : [],
            rendasDespesas: Array.isArray(r.rendasDespesas) ? r.rendasDespesas : [],
            premissas: r.premissas || {},
          }) };
        } catch (e) { console.warn('[trilogia] Mapa não calculado:', e.message); }
      }
      pacote = trilogiaLib.pacoteLiberdade({ reservas: resSnap.docs.map(d => d.data()), perfil: ctx.md.perfil, hojeISO: hoje(), mapa });
      if (!pacote) return responderFixo('sem_mapa', trilogiaLib.TEXTOS_ESTADO.sem_mapa);
    }

    // Limite diário por conta, só para perguntas que chamam o modelo. Admin vendo
    // a conta de outra pessoa não consome a cota dela.
    if (!(ctx.isAdmin && request.auth.uid !== ctx.uid)) {
      const uso = await _reservarUsoTrilogia(ctx.uid, trilogiaLib.limiteDiario(ctx.cfg));
      if (!uso.ok) return responderFixo('limite_diario', trilogiaLib.TEXTOS_ESTADO.limite_diario);
    }

    const resp = await trilogiaLib.gerarResposta(
      perguntaId, pacote,
      (payload) => fechamentoLib.chamarHaiku(null, {
        apiKey: sAnthropic.value(), fetchFn: fetch, system: trilogiaLib.SYSTEM_TRILOGIA,
        payload, maxTokens: 400, comUso: true,
      }),
      (msg) => console.warn(`[trilogia] ${perguntaId}: ${msg}`),
    );
    const cta = trilogiaLib.ctaConsultoria(perguntaId, pacote);
    await registrar({ estado: 'ok', ...resp, ctaConsultoria: !!cta });
    return { estado: 'ok', perguntaId, texto: resp.texto, origem: resp.origem, cta, indicador };
  } catch (err) {
    console.error(`[trilogia] erro em ${perguntaId}:`, err);
    await registrar({ estado: 'erro', origem: 'regra', motivo: String(err && err.message || err).slice(0, 200) });
    return { estado: 'erro', perguntaId, texto: trilogiaLib.TEXTOS_ESTADO.erro };
  }
});

/**
 * Disparo avulso do fechamento de um mês para todas as ativas (só admin).
 * Usado quando o e-mail do dia 1 já saiu no modelo antigo (achado 02/11/2026:
 * o fechamento de outubro foi liberado no dia 2). Não reenvia para quem já
 * recebeu o fechamento desse mês (fechamentoMesRef), então pode ser repetido
 * com segurança se cair no meio.
 * Espera: { mes, ano }
 */
async function _enviarFechamentoMesTodas(mes, ano) {
  const chave = `${ano}-${String(mes).padStart(2, '0')}`;
  const nomeMes = nomeMesPt(mes, ano);
  const proxMes = mes === 12 ? 1 : mes + 1;
  const nomeMesAtual = nomeMesPt(proxMes, mes === 12 ? ano + 1 : ano);
  const agora = new Date();
  const resultado = { enviados: 0, convites: 0, jaRecebido: 0, erros: 0, semEmail: 0 };
  for (const m of await getAtivas()) {
    if (!m.email) { resultado.semEmail++; continue; }
    if (m.fechamentoMesRef === chave || m.conviteRetomarMesRef === chave) { resultado.jaRecebido++; continue; }
    try {
      const f = await _montarFechamentoMensal(m.id, mes, ano, agora);
      if (!f) {
        // Sem lançamentos no mês: convite para retomar no lugar do fechamento.
        await sendEmail({
          to:      m.email,
          subject: 'Que tal retomar o seu mês?',
          html:    emailConviteRetomar(_nomeTratamento(m), nomeMes, nomeMesAtual),
        });
        await db.collection('mentoradas').doc(m.id).update({
          conviteRetomarEnviadoEm: admin.firestore.FieldValue.serverTimestamp(),
          conviteRetomarMesRef:    chave,
        });
        resultado.convites++;
        continue;
      }
      await sendEmail({
        to:      m.email,
        subject: `Seu fechamento de ${nomeMes}`,
        html:    emailFechamentoMensal(_nomeTratamento(m), f.dados, f.texto),
      });
      await db.collection('mentoradas').doc(m.id).update({
        fechamentoEnviadoEm:   admin.firestore.FieldValue.serverTimestamp(),
        fechamentoMesRef:      chave,
        fechamentoTextoOrigem: f.origem,
      });
      resultado.enviados++;
    } catch (err) {
      console.warn(`[fechamentoAvulso] Falha para ${m.id}:`, err.message);
      resultado.erros++;
    }
  }
  console.log(`[fechamentoAvulso] ${chave}:`, JSON.stringify(resultado));
  await db.collection('config').doc('comunicados').set(
    { [`fechamentoAvulso_${chave}`]: { enviadoEm: admin.firestore.FieldValue.serverTimestamp(), ...resultado } },
    { merge: true }
  );
  return { ok: true, mes: chave, ...resultado };
}

exports.enviarFechamentoMensalAvulso = onCall({ secrets: [...SECRETS_EMAIL, sAnthropic], timeoutSeconds: 540, memory: '512MiB' }, async (request) => {
  requireAdmin(request);
  const mes = Number(request.data?.mes);
  const ano = Number(request.data?.ano);
  if (!Number.isInteger(mes) || mes < 1 || mes > 12 || !Number.isInteger(ano) || ano < 2020)
    throw new HttpsError('invalid-argument', 'mes e ano são obrigatórios.');
  return _enviarFechamentoMesTodas(mes, ano);
});


/**
 * Dia 1 de cada mês às 08h (Brasília):
 *   • Lembrete de orçamento (todas as ativas)
 *   • Renovação de perfil (perfil ausente ou > 180 dias)
 */
exports.notifDia1 = onSchedule(
  { schedule: '0 8 1 * *', timeZone: 'America/Sao_Paulo', secrets: [...SECRETS_EMAIL, ...SECRETS_PUSH, sAnthropic, ...SECRETS_WHATSAPP] },
  comMonitoramento('notifDia1', async () => {
    if (await jaExecutouHoje('notifDia1')) return;
    const agora   = new Date();
    const mes     = agora.getMonth() + 1;
    const ano     = agora.getFullYear();
    const nomesMes = nomeMesPt(mes, ano);

    // Mês anterior para o relatório
    const mesPrevNum = mes === 1 ? 12 : mes - 1;
    const anoPrev    = mes === 1 ? ano - 1 : ano;
    const mesKeyPrev = `${anoPrev}-${String(mesPrevNum).padStart(2, '0')}`;
    const nomeMesPrev = nomeMesPt(mesPrevNum, anoPrev);
    const cfgFechamento = await _lerCfgFechamento();
    const cfgWhatsapp = await _lerCfgWhatsapp();

    const mentoradas = await getAtivas();

    for (const m of mentoradas) {
      if (!m.email) continue;
      const tarefas = [];

      // Fechamento Mensal (projeto fechamento-mensal). Só entra se a config ligar
      // para esta pessoa. Qualquer falha cai no e-mail antigo logo abaixo.
      let fechamentoEnviado = false;
      let conviteRetomar = false;
      let dadosFechamento = null; // para o WhatsApp (nota e prioridade, sem valores)
      if (_usarNovoFechamento(cfgFechamento, m)) {
        try {
          const f = await _montarFechamentoMensal(m.id, mesPrevNum, anoPrev, agora);
          if (f) {
            tarefas.push(sendEmail({
              to:      m.email,
              subject: `Seu fechamento de ${nomeMesPrev}`,
              html:    emailFechamentoMensal(_nomeTratamento(m), f.dados, f.texto),
            }));
            fechamentoEnviado = true;
            dadosFechamento = f.dados;
            // Registro para as métricas (retorno depois do e-mail). registrarAcesso guarda só o
            // último acesso, então o instante do envio precisa ficar gravado aqui.
            db.collection('mentoradas').doc(m.id).update({
              fechamentoEnviadoEm:   admin.firestore.FieldValue.serverTimestamp(),
              fechamentoMesRef:      `${anoPrev}-${String(mesPrevNum).padStart(2, '0')}`,
              fechamentoTextoOrigem: f.origem,
            }).catch(e => console.warn(`[notifDia1] Falha ao registrar envio do fechamento para ${m.id}:`, e.message));
            console.log(`[notifDia1] fechamento montado para ${maskEmail(m.email)} (texto: ${f.origem}, prioridade: ${f.dados.prioridade.codigo})`);
          } else {
            // Mês sem lançamentos: convite para retomar no lugar do lembrete genérico.
            conviteRetomar = true;
          }
        } catch (err) {
          console.warn(`[notifDia1] Fechamento falhou para ${m.id}, usando o e-mail antigo:`, err.message);
        }
      }

      // Relatório do mês anterior — mesma reconciliação de itens (entre
      // meses, ciclo de fatura) e mesmo cálculo de despesa/sobra que
      // orcamento.html usa (getOrcamento + orcamento-calc-shared), pra não
      // divergir do que a mentorada vê no dashboard (achado 01/09/2026).
      try {
        const itens = fechamentoEnviado ? [] : await _buscarItensOrcamento(m.id, mesPrevNum, anoPrev);
        if (itens.length > 0) {
          const [cartoesSnap, faturaEstadosSnap, recorrentesSnap] = await Promise.all([
            db.collection('mentoradas').doc(m.id).collection('cartoes').get(),
            db.collection('mentoradas').doc(m.id).collection('faturaEstados').get(),
            db.collection('mentoradas').doc(m.id).collection('recorrentes').get(),
          ]);
          const cartoes = cartoesSnap.docs.map(d => ({ id: d.id, ...d.data() }));
          const faturaEstadosMap = {};
          faturaEstadosSnap.forEach(d => { faturaEstadosMap[d.id] = d.data(); });
          const recorrentes = recorrentesSnap.docs.map(d => ({ id: d.id, ...d.data() }));

          const agregados = calcularAgregadosOrcamento({
            data: {
              periodo: { mes: mesPrevNum, ano: anoPrev },
              saldoConta: 0, // achado 01/09/2026: sem histórico de saldo em conta acessível aqui — impacto tipicamente pequeno (poucos reais), documentado
              receitas: itens.filter(i => i.tipo === 'receita'),
              despesas: itens.filter(i => i.tipo === 'despesa'),
              aportes: itens.filter(i => i.tipo === 'aporte'),
              transferencias: itens.filter(i => i.tipo === 'transferencia'),
            },
            cartoes, faturaEstados: faturaEstadosMap, recorrentes,
            fixasPuladas: [], // "puladas" só existe no localStorage do navegador da mentorada
            agora,
          });
          const orc = {
            receita: agregados.totalReceita,
            despesa: agregados.despesaCaixa,
            aporte:  agregados.totalAp,
            sobra:   agregados.sobra,
          };
          // Só envia se tiver ao menos receita ou despesa registrada
          if (orc.receita > 0 || orc.despesa > 0) {
            tarefas.push(sendEmail({
              to:      m.email,
              subject: `Seu resumo financeiro de ${nomeMesPrev}`,
              html:    emailRelatorioMensal(
                _nomeTratamento(m),
                nomeMesPrev,
                orc,
                m.pl || 0,
                m.totalReservas || 0,
              ),
            }));
          }
        }
      } catch (err) {
        console.warn(`[notifDia1] Erro ao gerar relatório para ${m.id}:`, err.message);
      }

      if (conviteRetomar) {
        tarefas.push(sendEmail({
          to:      m.email,
          subject: 'Que tal retomar o seu mês?',
          html:    emailConviteRetomar(_nomeTratamento(m), nomeMesPrev, nomesMes),
        }));
        db.collection('mentoradas').doc(m.id).update({
          conviteRetomarEnviadoEm: admin.firestore.FieldValue.serverTimestamp(),
          conviteRetomarMesRef:    `${anoPrev}-${String(mesPrevNum).padStart(2, '0')}`,
        }).catch(e => console.warn(`[notifDia1] Falha ao registrar convite para ${m.id}:`, e.message));
      }

      // Lembrete de orçamento — todas as ativas
      if (!fechamentoEnviado && !conviteRetomar) tarefas.push(sendEmail({
        to:      m.email,
        subject: `Registre o orçamento de ${nomesMes}`,
        html:    emailLembreteOrcamento(_nomeTratamento(m), nomesMes),
      }));

      // Perfil ausente → convite para cadastrar
      // (savePerfil grava `perfil` como string simples e a data em `perfilData`,
      // não como objeto aninhado — ver exports.savePerfil)
      if (!m.perfil) {
        tarefas.push(sendEmail({
          to:      m.email,
          subject: 'Configure seu perfil de investidor',
          html:    emailSemPerfil(_nomeTratamento(m)),
        }));
      }
      // Perfil desatualizado (> 180 dias) → aviso de renovação
      else if (m.perfilData) {
        const [pA, pM, pD] = m.perfilData.split('-').map(Number);
        const dias = Math.floor((agora - new Date(pA, pM - 1, pD)) / 86400000);
        if (dias > 180) {
          tarefas.push(sendEmail({
            to:      m.email,
            subject: 'Seu perfil de investidor precisa de revisão',
            html:    emailRenovacaoPerfil(_nomeTratamento(m), Math.floor(dias / 30)),
          }));
        }
      }

      await Promise.allSettled(tarefas);

      // WhatsApp (depois do e-mail; nunca bloqueia nada). Fechamento se ele saiu,
      // senão o lembrete de orçamento do mês.
      if (cfgWhatsapp.modo !== 'off') {
        if (dadosFechamento) {
          await _waEnviarLembrete(m, 'fechamento_mensal', {
            mesNome: nomeMesPrev,
            nota: dadosFechamento.nota ? dadosFechamento.nota.valor : null,
            prioridade: dadosFechamento.prioridade,
            nomeCategoria: dadosFechamento.categorias?.estouradas?.[0]?.nome || '',
          }, cfgWhatsapp);
        } else {
          await _waEnviarLembrete(m, 'orcamento_mes_aberto', { mesNome: nomesMes }, cfgWhatsapp);
        }
      }
    }

    // Push para todas as ativas: lembrete de orçamento
    await sendPushToAtivas({
      titulo: `Orçamento de ${nomesMes}`,
      corpo:  'Que tal registrar o orçamento deste mês? Leva menos de 5 minutos.',
      url:    '/orcamento.html',
      tag:    'lembrete-orcamento',
    }).catch(e => console.warn('[notifDia1] Push falhou:', e.message));
    await marcarEnviado('notifDia1');
  }));

/**
 * Reemissão pontual e manual do e-mail de resumo mensal — SÓ pra corrigir o
 * mês afetado pelo bug de despesa/sobra achado em 01/09/2026 (ver
 * notifDia1 acima). NÃO é agendada, NÃO roda sozinha — só existe pra
 * Flávia chamar uma vez, via admin, pro mês específico já enviado errado.
 * O fluxo normal (todo dia 1, mês corrente) continua 100% em notifDia1,
 * sem nenhuma mudança de comportamento.
 *
 * @param {object} request.data — { mes, ano } do mês a reemitir (ex: mes:8, ano:2026)
 * @returns {{ enviados: number, pulados: number, erros: Array<{uid, email, erro}> }}
 */
exports.reemitirRelatorioMensal = onCall({ secrets: SECRETS_EMAIL }, async (request) => {
  requireAdmin(request);
  const { mes, ano } = request.data || {};
  if (!Number.isInteger(mes) || mes < 1 || mes > 12)
    throw new HttpsError('invalid-argument', 'mes deve ser inteiro entre 1 e 12.');
  if (!Number.isInteger(ano) || ano < 2020 || ano > 2100)
    throw new HttpsError('invalid-argument', 'ano deve ser inteiro entre 2020 e 2100.');

  const nomeMesAlvo = nomeMesPt(mes, ano);
  const notaCorrecao =
    `Este e-mail substitui o resumo de ${nomeMesAlvo} enviado anteriormente. ` +
    `Identificamos um erro pontual no cálculo de Despesas e Sobra do mês (Receita e Aporte já estavam corretos) ` +
    `e os valores abaixo já vêm corrigidos. Pedimos desculpas pelo transtorno.`;

  const mentoradas = await getAtivas();
  let enviados = 0, pulados = 0;
  const erros = [];

  for (const m of mentoradas) {
    if (!m.email) { pulados++; continue; }
    try {
      const itens = await _buscarItensOrcamento(m.id, mes, ano);
      if (itens.length === 0) { pulados++; continue; }

      const [cartoesSnap, faturaEstadosSnap, recorrentesSnap] = await Promise.all([
        db.collection('mentoradas').doc(m.id).collection('cartoes').get(),
        db.collection('mentoradas').doc(m.id).collection('faturaEstados').get(),
        db.collection('mentoradas').doc(m.id).collection('recorrentes').get(),
      ]);
      const cartoes = cartoesSnap.docs.map(d => ({ id: d.id, ...d.data() }));
      const faturaEstadosMap = {};
      faturaEstadosSnap.forEach(d => { faturaEstadosMap[d.id] = d.data(); });
      const recorrentes = recorrentesSnap.docs.map(d => ({ id: d.id, ...d.data() }));

      const agregados = calcularAgregadosOrcamento({
        data: {
          periodo: { mes, ano },
          saldoConta: 0,
          receitas: itens.filter(i => i.tipo === 'receita'),
          despesas: itens.filter(i => i.tipo === 'despesa'),
          aportes: itens.filter(i => i.tipo === 'aporte'),
          transferencias: itens.filter(i => i.tipo === 'transferencia'),
        },
        cartoes, faturaEstados: faturaEstadosMap, recorrentes,
        fixasPuladas: [],
        agora: new Date(),
      });
      const orc = {
        receita: agregados.totalReceita,
        despesa: agregados.despesaCaixa,
        aporte:  agregados.totalAp,
        sobra:   agregados.sobra,
      };
      if (orc.receita <= 0 && orc.despesa <= 0) { pulados++; continue; }

      await sendEmail({
        to:      m.email,
        subject: `Correção: seu resumo financeiro de ${nomeMesAlvo}`,
        html:    emailRelatorioMensal(
          _nomeTratamento(m),
          nomeMesAlvo,
          orc,
          m.pl || 0,
          m.totalReservas || 0,
          notaCorrecao,
        ),
      });
      enviados++;
    } catch (err) {
      erros.push({ uid: m.id, email: m.email, erro: err.message });
      console.warn(`[reemitirRelatorioMensal] Erro pra ${m.id}:`, err.message);
    }
  }

  await db.collection('config').doc('comunicados').set(
    { correcaoAgo2026: { enviadoEm: admin.firestore.FieldValue.serverTimestamp(), enviados, erros: erros.length } },
    { merge: true }
  );

  return { enviados, pulados, erros };
});

/**
 * Destinatária dos alertas e e-mails do Dashboard PJ (fatia 0 do Fechamento
 * PJ, 28/11/2026). Parte de contasPJ, não de mentoradas: conta só PJ (Kiwify
 * "dashboard_pj" ou "+ Nova conta PJ") não tem documento em mentoradas e
 * antes nunca recebia nada. Só a titular: o id do doc contasPJ é o uid dela
 * (usuárias secundárias ficam em contasPJ/{uid}/usuariosSecundarios).
 * E-mail e nome vêm do Firebase Auth. Retorna null para conta com
 * ativo:false, login inexistente, desabilitado ou sem e-mail.
 * Reaproveitada pela fatia 2 (e-mail de fechamento).
 */
async function _destinatariaTitularPJ(uid, conta) {
  if (!conta || conta.ativo === false) return null;
  let user;
  try { user = await admin.auth().getUser(uid); }
  catch (e) {
    if (e.code === 'auth/user-not-found') return null; // login inexistente
    throw e; // falha transitória: quem chama registra e segue para a próxima conta
  }
  if (user.disabled || !user.email) return null;
  const nomeAuth = (user.displayName || '').trim();
  return { uid, email: user.email, nome: nomeAuth || 'empresária', primeiroNome: nomeAuth.split(/\s+/)[0] || '' };
}

// ─── E-MAILS MENSAIS PJ: lembrete do dia 1 e fechamento do dia 5 ────────────
// Desenho aprovado em 30/11/2026 (dashboard-pj/EMAIL-fechamento-mensal-pj.md).
// Números das mesmas peças das telas (_calcularDRESimplificado,
// _contasPagarPendentesPJ, _recebimentosPendentesPJ, _fluxoCaixaPJ,
// _pontoEquilibrioPJ), regras em lib/fechamentoPJ.js, HTML em lib/mailer.js.
// Liberação em config/fechamentoPJ: { modo: 'off'|'teste'|'on', emailsTeste: [] }.
// Sem o documento, fica desligado. Desligar na hora: modo 'off'.
// Pedido de saída: contasPJ.emailsMensaisOff = true (botão no detalhe PJ do admin).

async function _lerCfgMensalPJ() {
  try {
    const snap = await db.collection('config').doc('fechamentoPJ').get();
    return snap.exists ? (snap.data() || {}) : {};
  } catch (err) {
    console.warn('[mensalPJ] Falha ao ler config, seguindo desligado:', err.message);
    return {};
  }
}

function _liberadoMensalPJ(cfg, email) {
  if (cfg.modo === 'on') return true;
  if (cfg.modo === 'teste') {
    const lista = Array.isArray(cfg.emailsTeste) ? cfg.emailsTeste.map(e => String(e).trim().toLowerCase()) : [];
    return lista.includes(String(email || '').trim().toLowerCase());
  }
  return false;
}

/** Dia e mês de hoje em São Paulo. */
function _hojeSPPJ(agora) {
  const [ano, mes, dia] = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(agora).split('-').map(Number);
  return { dia, mes, ano };
}

const _somaPJ = (lista, campo) => Math.round(lista.reduce((s, x) => s + (Number(x[campo]) || 0), 0) * 100) / 100;
const _contaPJ = (lista, campo) => ({ n: lista.length, total: _somaPJ(lista, campo) });

/**
 * Junta tudo que os dois e-mails mensais precisam, para o mês fechado
 * (mes, ano), olhando as pendências na data `agora`. Só leitura.
 */
async function _dadosMensaisPJ(uid, conta, mes, ano, agora) {
  const prefixo = `${ano}-${String(mes).padStart(2, '0')}`;
  const hoje = _hojeSPPJ(agora);
  const hojeISO = agora.toISOString().slice(0, 10);
  const prefixoAtual = `${hoje.ano}-${String(hoje.mes).padStart(2, '0')}`;
  const canceladas = _ocorrenciasCanceladasPJ(uid);

  const historicoMeses = [];
  for (let i = 1; i <= 6; i++) {
    const d = new Date(ano, mes - 1 - i, 1);
    historicoMeses.push({ mes: d.getMonth() + 1, ano: d.getFullYear() });
  }

  const [tribSnap, resultado, historicoDRE, fluxo, pagarFechado, pagarAtual, receber, impSnap, pe] = await Promise.all([
    db.collection('tributosConfig').where('uid', '==', uid).get(),
    _calcularDRESimplificado(uid, mes, ano, canceladas),
    Promise.all(historicoMeses.map(h => _calcularDRESimplificado(uid, h.mes, h.ano, canceladas))),
    _fluxoCaixaPJ(uid, mes, ano, agora),
    _contasPagarPendentesPJ(uid, mes, ano, agora),
    _contasPagarPendentesPJ(uid, hoje.mes, hoje.ano, agora),
    _recebimentosPendentesPJ(uid, mes, ano, agora),
    db.collection('impostosPrevistos').where('uid', '==', uid).get(),
    _pontoEquilibrioPJ(uid, mes, ano, agora),
  ]);

  const temTributo = tribSnap.docs.some(d => d.data().ativo !== false);
  const confirmados = fluxo.movimentos.filter(m => m.confirmado);
  const temMovimento = resultado.receitaBruta > 0 || resultado.despesasOperacionais > 0
    || fluxo.movimentos.some(m => m.tipo === 'entrada' && m.origem !== 'reserva');
  const movMesDRE = r => r.receitaBruta > 0 || r.despesasOperacionais > 0;
  const historico = historicoDRE.map(r => ({ temMovimento: movMesDRE(r), lucro: r.lucroLiquido }));

  const impostos = impSnap.docs.map(d => d.data()).filter(i => !i.referenciaTrimestral && !i.pago && i.vencimento);
  const contasVencidas = pagarAtual.pendentes.filter(p => p.vencido);
  const recebVencidos = receber.pendentes.filter(p => p.vencido);
  const aplicado = _somaPJ(confirmados.filter(m => m.origem === 'reserva' && m.tipo === 'saida'), 'valor');
  const resgatado = _somaPJ(confirmados.filter(m => m.origem === 'reserva' && m.tipo === 'entrada'), 'valor');
  const informadoEm = conta.saldoCaixaAtualizadoEm?.toDate ? conta.saldoCaixaAtualizadoEm.toDate() : null;

  return {
    mes, ano, agora, temTributo, temMovimento, resultado,
    anterior: historico[0],
    historico,
    caixa: {
      entrou: _somaPJ(confirmados.filter(m => m.tipo === 'entrada' && m.origem !== 'reserva'), 'valor'),
      saiu: _somaPJ(confirmados.filter(m => m.tipo === 'saida' && m.origem !== 'reserva'), 'valor'),
      guardado: Math.max(0, Math.round((aplicado - resgatado) * 100) / 100),
      saldo: typeof conta.saldoCaixaAtual === 'number' ? conta.saldoCaixaAtual : null,
      informadoEm: typeof conta.saldoCaixaAtual === 'number' ? informadoEm : null,
      minimo: typeof conta.reservaMinimaCaixa === 'number' ? conta.reservaMinimaCaixa : 0,
    },
    // Vencido = data anterior a hoje. Cartão entra pela fatura e ocorrência
    // cancelada já sai em _contasPagarPendentesPJ.
    pendencias: {
      impostos: _contaPJ(impostos.filter(i => i.vencimento < hojeISO), 'valor'),
      contas: _contaPJ(contasVencidas, 'valor'),
      recebimentos: _contaPJ(recebVencidos, 'valorLiquido'),
    },
    // Vence no mês atual, sem repetir o que já está vencido.
    venceNoMes: {
      pagar: _somaPJ(pagarAtual.pendentes.filter(p => !p.vencido && (p.dataVencimento || '').startsWith(prefixoAtual)), 'valor')
        + _somaPJ(impostos.filter(i => i.vencimento >= hojeISO && i.vencimento.startsWith(prefixoAtual)), 'valor'),
      receber: _somaPJ(receber.pendentes.filter(p => !p.vencido && (p.dataPrevista || '').startsWith(prefixoAtual)), 'valorLiquido'),
    },
    pontoEquilibrio: pe,
    // Itens "de {mês}" para o lembrete do dia 1.
    doMes: {
      recebimentos: _contaPJ(receber.pendentes.filter(p => (p.dataPrevista || '').startsWith(prefixo)), 'valorLiquido'),
      contas: _contaPJ(pagarFechado.pendentes.filter(p => p.mesAno === prefixo), 'valor'),
      impostos: _contaPJ(impostos.filter(i => i.vencimento.startsWith(prefixo)), 'valor'),
    },
  };
}

/** Monta assunto e HTML de um dos e-mails mensais. tipo: 'fechamento' | 'inicio'. */
async function _montarEmailMensalPJ(tipo, uid, conta, dest, mes, ano, agora) {
  const x = await _dadosMensaisPJ(uid, conta, mes, ano, agora);
  // Nome da empresa vai no assunto: sem quebra de linha nem caractere de controle.
  const empresa = String(conta.nomeEmpresa || 'sua empresa').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 150) || 'sua empresa';
  const mesNome = fechamentoPJ.nomeMes(mes);
  if (tipo === 'inicio') {
    const lista = fechamentoPJ.listaInicioMesPJ({
      mes, temMovimento: x.temMovimento, temTributo: x.temTributo,
      recebimentos: x.doMes.recebimentos, contas: x.doMes.contas, impostos: x.doMes.impostos,
      situacaoSaldo: fechamentoPJ.situacaoSaldo(x.caixa.informadoEm, agora),
    });
    return { assunto: `${empresa}: confira ${mesNome} até o dia 4`, html: emailInicioMesPJ({ primeiroNome: dest.primeiroNome, mesNome, lista }) };
  }
  if (!x.temMovimento) {
    return { assunto: `${empresa}: ${mesNome} ficou sem lançamentos`, html: emailMesVazioPJ({ empresa, primeiroNome: dest.primeiroNome, mesNome }) };
  }
  const d = fechamentoPJ.montarDadosFechamentoPJ({ ...x, empresa, primeiroNome: dest.primeiroNome });
  return { assunto: `Fechamento de ${mesNome}: ${empresa}`, html: emailFechamentoPJ(d), prioridade: d.prioridade.regra };
}

/** Envio para todas as titulares liberadas. Erro numa conta não para as outras. */
async function _enviarMensalPJ(tipo, nomeFuncao) {
  const cfg = await _lerCfgMensalPJ();
  if (cfg.modo !== 'on' && cfg.modo !== 'teste') { console.log(`[${nomeFuncao}] desligado (config/fechamentoPJ).`); return; }
  const agora = new Date();
  const hoje = _hojeSPPJ(agora);
  const ant = fechamentoPJ.mesAnterior(hoje.mes, hoje.ano);
  const contasSnap = await db.collection('contasPJ').get();
  let enviados = 0;
  for (const contaDoc of contasSnap.docs) {
    const uid = contaDoc.id;
    const conta = contaDoc.data();
    if (conta.emailsMensaisOff === true) continue;
    try {
      const dest = await _destinatariaTitularPJ(uid, conta);
      if (!dest || !_liberadoMensalPJ(cfg, dest.email)) continue;
      const { assunto, html } = await _montarEmailMensalPJ(tipo, uid, conta, dest, ant.mes, ant.ano, agora);
      await sendEmail({ to: dest.email, subject: assunto, html });
      enviados++;
    } catch (err) {
      console.error(`[${nomeFuncao}] erro na conta ${uid}:`, err.message);
    }
  }
  console.log(`[${nomeFuncao}] ${enviados} enviado(s), modo ${cfg.modo}.`);
}

// Lembrete do dia 1, às 8h. Em janeiro vai no dia 2 (Ano Novo, decisão de
// 30/11/2026): o agendamento roda nos dias 1 e 2 e ehDiaDoLembretePJ escolhe.
exports.notifInicioMesPJ = onSchedule(
  { schedule: '0 8 1,2 * *', timeZone: 'America/Sao_Paulo', secrets: SECRETS_EMAIL },
  comMonitoramento('notifInicioMesPJ', async () => {
    const h = _hojeSPPJ(new Date());
    if (!fechamentoPJ.ehDiaDoLembretePJ(h.dia, h.mes)) return;
    if (await jaExecutouHoje('notifInicioMesPJ')) return;
    await _enviarMensalPJ('inicio', 'notifInicioMesPJ');
    await marcarEnviado('notifInicioMesPJ');
  }));

// Fechamento do mês anterior, dia 5 às 8h.
exports.notifFechamentoPJ = onSchedule(
  { schedule: '0 8 5 * *', timeZone: 'America/Sao_Paulo', secrets: SECRETS_EMAIL },
  comMonitoramento('notifFechamentoPJ', async () => {
    if (await jaExecutouHoje('notifFechamentoPJ')) return;
    await _enviarMensalPJ('fechamento', 'notifFechamentoPJ');
    await marcarEnviado('notifFechamentoPJ');
  }));

/**
 * Prévia (só admin): monta o e-mail de qualquer conta e mês, sem olhar a
 * liberação nem o pedido de saída. Com enviar:true, manda só para o e-mail
 * do admin logado, com [PRÉVIA] no assunto.
 */
exports.previewMensalPJ = onCall({ secrets: SECRETS_EMAIL }, async (request) => {
  requireAdmin(request);
  const { uid, mes, ano, tipo, enviar } = request.data || {};
  if (!uid || typeof uid !== 'string') throw new HttpsError('invalid-argument', 'uid é obrigatório.');
  if (!Number.isInteger(mes) || mes < 1 || mes > 12) throw new HttpsError('invalid-argument', 'mes inválido.');
  if (!Number.isInteger(ano) || ano < 2020 || ano > 2100) throw new HttpsError('invalid-argument', 'ano inválido.');
  if (!['fechamento', 'inicio'].includes(tipo)) throw new HttpsError('invalid-argument', "tipo deve ser 'fechamento' ou 'inicio'.");
  const snap = await db.collection('contasPJ').doc(uid).get();
  if (!snap.exists) throw new HttpsError('not-found', 'Conta PJ não encontrada.');
  const conta = snap.data();
  let primeiroNome = '';
  try { primeiroNome = ((await admin.auth().getUser(uid)).displayName || '').trim().split(/\s+/)[0] || ''; } catch { /* sem nome */ }
  // A prévia simula o envio no dia certo: lembrete no dia 1 do mês seguinte,
  // fechamento no dia 5. Pendências e saldo são os de hoje.
  const agora = new Date();
  const { assunto, html } = await _montarEmailMensalPJ(tipo, uid, conta, { primeiroNome }, mes, ano, agora);
  if (enviar === true) {
    const destino = request.auth?.token?.email;
    if (!destino) throw new HttpsError('failed-precondition', 'Seu login não tem e-mail para receber a prévia.');
    await sendEmail({ to: destino, subject: `[PRÉVIA] ${assunto}`, html });
  }
  return { ok: true, assunto, html };
});

/** Pedido de saída dos e-mails mensais PJ (só admin). */
exports.definirEmailsMensaisPJ = onCall({}, async (request) => {
  requireAdmin(request);
  const { uid, receber } = request.data || {};
  if (!uid || typeof uid !== 'string') throw new HttpsError('invalid-argument', 'uid é obrigatório.');
  if (typeof receber !== 'boolean') throw new HttpsError('invalid-argument', 'receber deve ser true ou false.');
  const ref = db.collection('contasPJ').doc(uid);
  if (!(await ref.get()).exists) throw new HttpsError('not-found', 'Conta PJ não encontrada.');
  await ref.update({ emailsMensaisOff: !receber, emailsMensaisAlteradoEm: admin.firestore.FieldValue.serverTimestamp() });
  return { ok: true };
});

/**
 * Alerta semanal (toda segunda, 08h): saldo de caixa da empresa (PJ) abaixo
 * da reserva mínima que a própria mentorada configurou em Reservas PJ
 * (achado 27/08/2026). Semanal (não diário) para não virar spam.
 * Só considera contas com reservaMinimaCaixa configurada (> 0).
 * Fatia 0 do Fechamento PJ (28/11/2026): compara o saldo de caixa informado
 * no Fluxo de Caixa (saldoCaixaAtual), não mais a soma das reservas. Sem
 * saldo informado, não envia. Só envia com saldo abaixo do mínimo. Se esse
 * saldo tiver mais de 15 dias, o e-mail pede a atualização em vez de afirmar
 * que o caixa está baixo, uma única vez por saldoCaixaAtualizadoEm
 * (contasPJ.caixaAtualizacaoPedidaPara guarda a chave já avisada).
 */
const DIAS_SALDO_CAIXA_DESATUALIZADO_PJ = 15;

exports.notifCaixaBaixoPJ = onSchedule(
  { schedule: '0 8 * * 1', timeZone: 'America/Sao_Paulo', secrets: [...SECRETS_EMAIL, ...SECRETS_PUSH, ...SECRETS_WHATSAPP] },
  comMonitoramento('notifCaixaBaixoPJ', async () => {
    if (await jaExecutouHoje('notifCaixaBaixoPJ')) return;

    const contasSnap = await db.collection('contasPJ').get();
    const cfgWhatsapp = await _lerCfgWhatsapp();
    const brl = (v) => (v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

    for (const contaDoc of contasSnap.docs) {
      const uid    = contaDoc.id;
      const conta  = contaDoc.data();
      const minimo = typeof conta.reservaMinimaCaixa === 'number' ? conta.reservaMinimaCaixa : 0;
      if (minimo <= 0) continue;
      if (typeof conta.saldoCaixaAtual !== 'number') continue; // sem saldo informado, não há o que comparar

      try {
        const dest = await _destinatariaTitularPJ(uid, conta);
        if (!dest) continue;

        const saldo = conta.saldoCaixaAtual;
        if (saldo >= minimo) continue; // só envia com saldo abaixo do mínimo

        const informadoEm = conta.saldoCaixaAtualizadoEm?.toDate ? conta.saldoCaixaAtualizadoEm.toDate() : null;
        const diasDesde = informadoEm ? Math.floor((Date.now() - informadoEm.getTime()) / 86_400_000) : null;
        const desatualizado = diasDesde === null || diasDesde > DIAS_SALDO_CAIXA_DESATUALIZADO_PJ;

        // Saldo desatualizado: pede a atualização uma única vez por saldo
        // informado. A chave é o próprio saldoCaixaAtualizadoEm; quando ela
        // atualiza o saldo, a chave muda e o alerta volta a valer.
        const chaveSaldo = informadoEm ? String(informadoEm.getTime()) : 'sem-data';
        if (desatualizado && conta.caixaAtualizacaoPedidaPara === chaveSaldo) continue;

        try {
          await sendEmail({
            to:      dest.email,
            subject: desatualizado ? 'Atualize o saldo de caixa da sua empresa' : 'Seu caixa está abaixo da reserva mínima',
            html:    emailCaixaBaixoPJ(_primeiroNome(dest.nome, ''), saldo, minimo, informadoEm, desatualizado),
          });
          if (desatualizado) {
            await contaDoc.ref.set({ caixaAtualizacaoPedidaPara: chaveSaldo }, { merge: true });
          }
        } catch (e) {
          console.warn(`[notifCaixaBaixoPJ] e-mail falhou para ${uid}:`, e.message);
        }

        // WhatsApp depois do e-mail, sem valores (só aceite + config liberando).
        if (cfgWhatsapp.modo !== 'off') {
          const titular = await _waTitularPJ(uid).catch(() => null);
          if (titular) {
            await _waEnviarLembrete(titular, desatualizado ? 'saldo_caixa_pendente_pj' : 'caixa_baixo_pj',
              { empresa: conta.nomeEmpresa || '' }, cfgWhatsapp);
          }
        }

        // Push fora do escopo da fatia 0: mantido como era, só no alerta de
        // caixa baixo (chega a quem tem push cadastrado pelo PF).
        if (!desatualizado) {
          await sendPushToUid(uid, {
            titulo: 'Caixa abaixo do mínimo',
            corpo:  `Seu caixa está em ${brl(saldo)}, abaixo da reserva mínima de ${brl(minimo)}.`,
            url:    '/reservas-pj.html',
            tag:    'caixa-baixo-pj',
          }).catch(e => console.warn(`[notifCaixaBaixoPJ] push falhou para ${uid}:`, e.message));
        }
      } catch (err) {
        console.warn(`[notifCaixaBaixoPJ] erro ao processar ${uid}:`, err.message);
      }
    }

    await marcarEnviado('notifCaixaBaixoPJ');
  }));

/**
 * Alerta diário (08h): contas a pagar e a receber (PJ) vencendo HOJE
 * (achado 27/08/2026, Flávia: estender alertas pra incluir isso, por
 * e-mail e por banner no dashboard — este é o e-mail; o banner é servido
 * por getVencimentosHojePJ, chamado direto pelo frontend). Diário faz
 * sentido aqui — diferente do caixa baixo, que muda devagar, vencimento é
 * por natureza "hoje ou não hoje".
 */
exports.notifVencimentosDiaPJ = onSchedule(
  { schedule: '0 8 * * *', timeZone: 'America/Sao_Paulo', secrets: [...SECRETS_EMAIL, ...SECRETS_WHATSAPP] },
  comMonitoramento('notifVencimentosDiaPJ', async () => {
    if (await jaExecutouHoje('notifVencimentosDiaPJ')) return;

    const contasSnap = await db.collection('contasPJ').get();
    const cfgWhatsapp = await _lerCfgWhatsapp();
    for (const contaDoc of contasSnap.docs) {
      const uid = contaDoc.id;
      try {
        // Fatia 0 do Fechamento PJ (28/11/2026): destinatária pela conta PJ
        // e pelo Firebase Auth, não mais por mentoradas.
        const dest = await _destinatariaTitularPJ(uid, contaDoc.data());
        if (!dest) continue;

        const { contasAPagar, impostos, contasAReceber } = await _vencimentosHojePJ(uid);
        if (!contasAPagar.length && !impostos.length && !contasAReceber.length) continue;

        await sendEmail({
          to:      dest.email,
          subject: 'Vencimentos de hoje na sua empresa',
          html:    emailVencimentosHojePJ(_primeiroNome(dest.nome, ''), contasAPagar, impostos, contasAReceber),
        }).catch(e => console.warn(`[notifVencimentosDiaPJ] e-mail falhou para ${uid}:`, e.message));

        // WhatsApp depois do e-mail, só com as quantidades (sem valores).
        if (cfgWhatsapp.modo !== 'off') {
          const titular = await _waTitularPJ(uid).catch(() => null);
          if (titular) {
            await _waEnviarLembrete(titular, 'vencimentos_conta_pj', {
              empresa: contaDoc.data().nomeEmpresa || '',
              vencimentos: { contasAPagar: contasAPagar.length, impostos: impostos.length, contasAReceber: contasAReceber.length },
            }, cfgWhatsapp);
          }
        }
      } catch (err) {
        console.warn(`[notifVencimentosDiaPJ] erro ao processar ${uid}:`, err.message);
      }
    }

    await marcarEnviado('notifVencimentosDiaPJ');
  }));


/**
 * Dia do Cliente (15/09) — mensagem de agradecimento sem venda nenhuma.
 * Pedido Flávia 15/09/2026: pra ATIVAS E INATIVAS (diferente das outras
 * anunciar*, que só vão pra ativas) — quem já foi mentorada também merece
 * o carinho, não só quem paga hoje. Por isso usa a coleção direto, sem
 * getAtivas().
 */
exports.anunciarDiaDoCliente2026 = onCall({ secrets: SECRETS_EMAIL }, async (request) => {
  requireAdmin(request);
  const snap = await db.collection('mentoradas').get();
  const mentoradas = snap.docs.map(d => ({ uid: d.id, ...d.data() }));
  let enviados = 0, erros = 0;
  for (const m of mentoradas) {
    if (!m.email) continue;
    try {
      await sendEmail({
        to:      m.email,
        subject: 'Feliz Dia do Cliente! 🎉',
        html:    emailDiaDoCliente(_nomeTratamento(m)),
      });
      enviados++;
    } catch (err) {
      console.error(`[anunciarDiaDoCliente2026] Erro ao enviar para ${m.email}:`, err.message);
      erros++;
    }
  }
  await db.collection('config').doc('comunicados').set(
    { diaDoCliente2026: { enviadoEm: admin.firestore.FieldValue.serverTimestamp(), enviados, erros } },
    { merge: true }
  );
  return { ok: true, enviados, erros };
});

/**
 * Modo Casal (16/09/2026) — anuncia o vínculo de contas entre casais,
 * lançado em duas fatias: mecânica de vínculo (convite/aceite/recusa/
 * desvínculo) e leitura consolidada (dashboard/orçamento/patrimônio/
 * reservas somados). Só pra ativas, igual às outras anunciar*.
 */
exports.anunciarModoCasal2026 = onCall({ secrets: SECRETS_EMAIL }, async (request) => {
  requireAdmin(request);
  const mentoradas = await getAtivas();
  let enviados = 0, erros = 0;
  for (const m of mentoradas) {
    if (!m.email) continue;
    try {
      await sendEmail({
        to:      m.email,
        subject: 'Chegou o Modo Casal no Dashboard',
        html:    emailModoCasal2026(_nomeTratamento(m)),
      });
      enviados++;
    } catch (err) {
      console.error(`[anunciarModoCasal2026] Erro ao enviar para ${m.email}:`, err.message);
      erros++;
    }
  }
  await db.collection('config').doc('comunicados').set(
    { modoCasal2026: { enviadoEm: admin.firestore.FieldValue.serverTimestamp(), enviados, erros } },
    { merge: true }
  );
  return { ok: true, enviados, erros };
});

/**
 * Modo Casal: gestão conjunta antecipada (17/09/2026) — a leitura/lançamento
 * conjunto de orçamento, patrimônio e reservas, originalmente previsto pra
 * 01/10, saiu antes. Só pra ativas.
 */
exports.anunciarModoCasalGestaoConjunta2026 = onCall({ secrets: SECRETS_EMAIL }, async (request) => {
  requireAdmin(request);
  const mentoradas = await getAtivas();
  let enviados = 0, erros = 0;
  for (const m of mentoradas) {
    if (!m.email) continue;
    try {
      await sendEmail({
        to:      m.email,
        subject: 'Antecipamos a gestão conjunta do Modo Casal',
        html:    emailModoCasalGestaoConjunta2026(_nomeTratamento(m)),
      });
      enviados++;
    } catch (err) {
      console.error(`[anunciarModoCasalGestaoConjunta2026] Erro ao enviar para ${m.email}:`, err.message);
      erros++;
    }
  }
  await db.collection('config').doc('comunicados').set(
    { modoCasalGestaoConjunta2026: { enviadoEm: admin.firestore.FieldValue.serverTimestamp(), enviados, erros } },
    { merge: true }
  );
  return { ok: true, enviados, erros };
});

/**
 * Comunicado Out/2026 — tudo que melhorou de 17/09 a 21/10/2026 (PF, PJ e
 * o que vale pros dois). Só pra ativas.
 */
exports.anunciarNovidadesOut2026 = onCall({ secrets: SECRETS_EMAIL }, async (request) => {
  requireAdmin(request);
  const mentoradas = await getAtivas();
  let enviados = 0, erros = 0;
  for (const m of mentoradas) {
    if (!m.email) continue;
    try {
      await sendEmail({
        to:      m.email,
        subject: 'Tudo que melhoramos no seu Dashboard desde setembro',
        html:    emailNovidadesOut2026(_nomeTratamento(m)),
      });
      enviados++;
    } catch (err) {
      console.error(`[anunciarNovidadesOut2026] Erro ao enviar para ${m.email}:`, err.message);
      erros++;
    }
  }
  await db.collection('config').doc('comunicados').set(
    { novidadesOut2026: { enviadoEm: admin.firestore.FieldValue.serverTimestamp(), enviados, erros } },
    { merge: true }
  );
  return { ok: true, enviados, erros };
});

/**
 * Nova identidade visual (10/11/2026) + novidades de 05/11 a 10/11/2026.
 * Só pra ativas.
 */
exports.anunciarNovidadesVisualNov2026 = onCall({ secrets: SECRETS_EMAIL }, async (request) => {
  requireAdmin(request);
  const mentoradas = await getAtivas();
  let enviados = 0, erros = 0;
  for (const m of mentoradas) {
    if (!m.email) continue;
    try {
      await sendEmail({
        to:      m.email,
        subject: 'Seu Dashboard está de cara nova ✨',
        html:    emailNovidadesVisualNov2026(_nomeTratamento(m)),
      });
      enviados++;
    } catch (err) {
      console.error(`[anunciarNovidadesVisualNov2026] Erro ao enviar para ${m.email}:`, err.message);
      erros++;
    }
  }
  await db.collection('config').doc('comunicados').set(
    { novidadesVisualNov2026: { enviadoEm: admin.firestore.FieldValue.serverTimestamp(), enviados, erros } },
    { merge: true }
  );
  return { ok: true, enviados, erros };
});

/**
 * Novidades de 22/10 a 04/11/2026 (PF e nos dois). Só pra ativas.
 */
exports.anunciarNovidadesNov2026 =onCall({ secrets: SECRETS_EMAIL }, async (request) => {
  requireAdmin(request);
  const mentoradas = await getAtivas();
  let enviados = 0, erros = 0;
  for (const m of mentoradas) {
    if (!m.email) continue;
    try {
      await sendEmail({
        to:      m.email,
        subject: 'Novembro chegou com novidades no seu Dashboard',
        html:    emailNovidadesNov2026(_nomeTratamento(m)),
      });
      enviados++;
    } catch (err) {
      console.error(`[anunciarNovidadesNov2026] Erro ao enviar para ${m.email}:`, err.message);
      erros++;
    }
  }
  await db.collection('config').doc('comunicados').set(
    { novidadesNov2026: { enviadoEm: admin.firestore.FieldValue.serverTimestamp(), enviados, erros } },
    { merge: true }
  );
  return { ok: true, enviados, erros };
});

/**
 * Política de investimentos revisada depois das eleições (05/11/2026).
 * Só pra ativas.
 */
exports.anunciarPoliticaInvestimentosNov2026 = onCall({ secrets: SECRETS_EMAIL }, async (request) => {
  requireAdmin(request);
  const mentoradas = await getAtivas();
  let enviados = 0, erros = 0;
  for (const m of mentoradas) {
    if (!m.email) continue;
    try {
      await sendEmail({
        to:      m.email,
        subject: 'Revisamos a política de investimentos dos seus objetivos',
        html:    emailPoliticaInvestimentosNov2026(_nomeTratamento(m)),
      });
      enviados++;
    } catch (err) {
      console.error(`[anunciarPoliticaInvestimentosNov2026] Erro ao enviar para ${m.email}:`, err.message);
      erros++;
    }
  }
  await db.collection('config').doc('comunicados').set(
    { politicaInvestimentosNov2026: { enviadoEm: admin.firestore.FieldValue.serverTimestamp(), enviados, erros } },
    { merge: true }
  );
  return { ok: true, enviados, erros };
});

/**
 * Aviso de atualização da Política de Privacidade do site (29/10/2026).
 * Só pra ativas.
 */
exports.anunciarPoliticaPrivacidadeOut2026 = onCall({ secrets: SECRETS_EMAIL }, async (request) => {
  requireAdmin(request);
  const mentoradas = await getAtivas();
  let enviados = 0, erros = 0;
  for (const m of mentoradas) {
    if (!m.email) continue;
    try {
      await sendEmail({
        to:      m.email,
        subject: 'Atualizamos nossa Política de Privacidade',
        html:    emailPoliticaPrivacidadeOut2026(_nomeTratamento(m)),
      });
      enviados++;
    } catch (err) {
      console.error(`[anunciarPoliticaPrivacidadeOut2026] Erro ao enviar para ${m.email}:`, err.message);
      erros++;
    }
  }
  await db.collection('config').doc('comunicados').set(
    { politicaPrivacidadeOut2026: { enviadoEm: admin.firestore.FieldValue.serverTimestamp(), enviados, erros } },
    { merge: true }
  );
  return { ok: true, enviados, erros };
});

/**
 * Destinatárias do aviso da Política de Privacidade com IA (27/11/2026):
 * PF ativas + contas PJ ativas + parceiros de Modo Casal com vínculo ativo,
 * sem repetir e-mail. Contas inativas, Auth desabilitado e convites pendentes
 * ficam de fora.
 */
async function _destinatariasPoliticaPrivacidadeNov2026() {
  const porEmail = new Map();
  const add = (email, nome, grupo) => {
    const e = (email || '').trim().toLowerCase();
    if (!e || porEmail.has(e)) return;
    porEmail.set(e, { email: e, nome: nome || '', grupo });
  };

  for (const m of await getAtivas()) add(m.email, m.nome, 'pf');

  const pjSnap = await db.collection('contasPJ').get();
  for (const d of pjSnap.docs) {
    const c = d.data();
    if (c.ativo === false) continue;
    const u = await admin.auth().getUser(d.id).catch(() => null);
    if (!u || u.disabled) continue;
    add(c.email || u.email, u.displayName || '', 'pj');
  }

  const casaisSnap = await db.collection('casais').where('status', '==', 'ativo').get();
  for (const cs of casaisSnap.docs) {
    const { uidA, uidB } = cs.data();
    for (const uid of [uidA, uidB].filter(Boolean)) {
      const p = await db.collection('contasParceiro').doc(uid).get();
      if (!p.exists) continue;
      const u = await admin.auth().getUser(uid).catch(() => null);
      if (!u || u.disabled) continue;
      add(p.data().email || u.email, p.data().nome, 'parceiro');
    }
  }
  return [...porEmail.values()];
}

/**
 * Aviso da Política de Privacidade com a seção de IA (27/11/2026, vigência
 * 12/12/2026). Admin only. data.modo:
 *   'contar' → só devolve a contagem por grupo (usado na confirmação do botão)
 *   'teste'  → envia só para o e-mail da Flávia, não grava status
 *   'todas'  → envia para todas as destinatárias e grava config/comunicados
 */
/**
 * Comunicado de dezembro/2026 (cobre 11/11 a 02/12/2026): WhatsApp, Minha conta,
 * notificações, Orçamento, Fechamento e PJ. Texto aprovado pela Flávia em 01/12.
 * Só ativas. data.modo: 'contar' | 'teste' (só para a Flávia) | 'todas'.
 * Trava contra reenvio: depois de enviado, só com forcar: true.
 */
exports.anunciarNovidadesDez2026 = onCall({ secrets: SECRETS_EMAIL, timeoutSeconds: 540 }, async (request) => {
  requireAdmin(request);
  const modo = request.data?.modo;
  if (!['contar', 'teste', 'todas'].includes(modo)) {
    throw new HttpsError('invalid-argument', "modo deve ser 'contar', 'teste' ou 'todas'.");
  }
  const subject = 'Seu Dashboard agora fala com você também pelo WhatsApp';

  if (modo === 'teste') {
    const eu = (await db.collection('mentoradas').where('email', '==', ADMIN_EMAIL).limit(1).get()).docs[0]?.data() || { nome: 'Flávia' };
    await sendEmail({ to: ADMIN_EMAIL, subject, html: emailNovidadesDez2026(_nomeTratamento(eu)) });
    return { ok: true, modo, enviados: 1, erros: 0 };
  }

  const mentoradas = (await getAtivas()).filter(m => m.email);
  if (modo === 'contar') return { ok: true, modo, total: mentoradas.length };

  const jaEnviado = (await db.collection('config').doc('comunicados').get()).data()?.novidadesDez2026?.enviadoEm;
  if (jaEnviado && request.data?.forcar !== true) {
    throw new HttpsError('failed-precondition', 'Este comunicado já foi enviado. Para reenviar, confirme o reenvio.');
  }

  let enviados = 0, erros = 0;
  for (const m of mentoradas) {
    try {
      await sendEmail({ to: m.email, subject, html: emailNovidadesDez2026(_nomeTratamento(m)) });
      enviados++;
    } catch (err) {
      console.error(`[anunciarNovidadesDez2026] Erro ao enviar para ${maskEmail(m.email)}:`, err.message);
      erros++;
    }
  }
  await db.collection('config').doc('comunicados').set(
    { novidadesDez2026: { enviadoEm: admin.firestore.FieldValue.serverTimestamp(), enviados, erros } },
    { merge: true }
  );
  return { ok: true, modo, enviados, erros };
});

exports.anunciarPoliticaPrivacidadeNov2026 = onCall({ secrets: SECRETS_EMAIL, timeoutSeconds: 540 }, async (request) => {
  requireAdmin(request);
  const modo = request.data?.modo;
  if (!['contar', 'teste', 'todas'].includes(modo)) {
    throw new HttpsError('invalid-argument', "modo deve ser 'contar', 'teste' ou 'todas'.");
  }
  const subject = 'Atualizamos nossa Política de Privacidade';

  if (modo === 'teste') {
    await sendEmail({ to: ADMIN_EMAIL, subject, html: emailPoliticaPrivacidadeNov2026('Flávia') });
    return { ok: true, modo, enviados: 1, erros: 0 };
  }

  const lista = await _destinatariasPoliticaPrivacidadeNov2026();
  const porGrupo = { pf: 0, pj: 0, parceiro: 0 };
  for (const d of lista) porGrupo[d.grupo]++;
  if (modo === 'contar') return { ok: true, modo, total: lista.length, porGrupo };

  // Trava contra reenvio acidental: se já saiu, só reenvia com forcar: true.
  const jaEnviado = (await db.collection('config').doc('comunicados').get()).data()?.politicaPrivacidadeNov2026?.enviadoEm;
  if (jaEnviado && request.data?.forcar !== true) {
    throw new HttpsError('failed-precondition', 'Este aviso já foi enviado. Para reenviar, confirme o reenvio.');
  }

  let enviados = 0, erros = 0;
  for (const d of lista) {
    try {
      await sendEmail({ to: d.email, subject, html: emailPoliticaPrivacidadeNov2026(_nomeTratamento(d)) });
      enviados++;
    } catch (err) {
      console.error(`[anunciarPoliticaPrivacidadeNov2026] Erro ao enviar para ${maskEmail(d.email)}:`, err.message);
      erros++;
    }
  }
  await db.collection('config').doc('comunicados').set(
    { politicaPrivacidadeNov2026: { enviadoEm: admin.firestore.FieldValue.serverTimestamp(), enviados, erros, porGrupo } },
    { merge: true }
  );
  return { ok: true, modo, enviados, erros, porGrupo };
});

/**
 * Convite do grupo de teste da TrilogIA (27/11/2026). Destinatárias: os e-mails
 * de config/trilogia.emailsTeste que têm conta PF. Admin only. data.modo:
 *   'contar' → só a contagem; 'teste' → só para a Flávia; 'todas' → o grupo.
 */
exports.anunciarTrilogiaTesteNov2026 = onCall({ secrets: SECRETS_EMAIL, timeoutSeconds: 300 }, async (request) => {
  requireAdmin(request);
  const modo = request.data?.modo;
  if (!['contar', 'teste', 'todas', 'um'].includes(modo)) {
    throw new HttpsError('invalid-argument', "modo deve ser 'contar', 'teste', 'todas' ou 'um'.");
  }
  const subject = 'Você vai testar a TrilogIA antes de todo mundo';
  // 'um': convite para uma pessoa que entrou no teste depois do disparo do grupo
  // (28/11/2026, Rodrigo). Só aceita e-mail que já está em config/trilogia.emailsTeste.
  if (modo === 'um') {
    const alvo = String(request.data?.email || '').trim().toLowerCase();
    const cfgUm = await _lerCfgTrilogia();
    const listaUm = (Array.isArray(cfgUm.emailsTeste) ? cfgUm.emailsTeste : []).map(e => String(e).trim().toLowerCase());
    if (!alvo || !listaUm.includes(alvo)) throw new HttpsError('invalid-argument', 'Esse e-mail não está no grupo de teste da TrilogIA.');
    if (cfgUm.modo !== 'teste' && cfgUm.modo !== 'on') throw new HttpsError('failed-precondition', 'A TrilogIA está desligada.');
    const snapUm = await db.collection('mentoradas').where('email', '==', alvo).limit(1).get();
    if (snapUm.empty) throw new HttpsError('not-found', 'Não há conta do Dashboard pessoal com esse e-mail.');
    await sendEmail({ to: alvo, subject, html: emailTrilogiaTesteNov2026(snapUm.docs[0].data().nome || '') });
    return { ok: true, modo, enviados: 1, erros: 0 };
  }
  if (modo === 'teste') {
    await sendEmail({ to: ADMIN_EMAIL, subject, html: emailTrilogiaTesteNov2026('Flávia') });
    return { ok: true, modo, enviados: 1, erros: 0 };
  }
  const cfg = await _lerCfgTrilogia();
  const emails = [...new Set((Array.isArray(cfg.emailsTeste) ? cfg.emailsTeste : []).map(e => String(e).trim().toLowerCase()).filter(Boolean))];
  const lista = [];
  for (const email of emails) {
    const snap = await db.collection('mentoradas').where('email', '==', email).limit(1).get();
    if (snap.empty) continue;
    lista.push({ email, nome: snap.docs[0].data().nome || '' });
  }
  if (modo === 'contar') return { ok: true, modo, total: lista.length, modoTrilogia: cfg.modo || 'off' };
  if (cfg.modo !== 'teste' && cfg.modo !== 'on') {
    throw new HttpsError('failed-precondition', 'A TrilogIA está desligada. Ligue o modo teste antes de enviar o convite.');
  }
  const jaEnviado = (await db.collection('config').doc('comunicados').get()).data()?.trilogiaTesteNov2026?.enviadoEm;
  if (jaEnviado && request.data?.forcar !== true) {
    throw new HttpsError('failed-precondition', 'Este convite já foi enviado. Para reenviar, confirme o reenvio.');
  }
  let enviados = 0, erros = 0;
  for (const d of lista) {
    try {
      await sendEmail({ to: d.email, subject, html: emailTrilogiaTesteNov2026(_nomeTratamento(d)) });
      enviados++;
    } catch (err) {
      console.error(`[anunciarTrilogiaTesteNov2026] Erro ao enviar para ${maskEmail(d.email)}:`, err.message);
      erros++;
    }
  }
  await db.collection('config').doc('comunicados').set(
    { trilogiaTesteNov2026: { enviadoEm: admin.firestore.FieldValue.serverTimestamp(), enviados, erros } },
    { merge: true }
  );
  return { ok: true, modo, enviados, erros };
});

/**
 * Envia comunicado técnico para todas as mentoradas ativas.
 * Usado quando há instabilidade no app — orienta a reinstalar o PWA.
 */
exports.comunicadoTecnico = onCall({ secrets: SECRETS_EMAIL }, async (request) => {
  requireAdmin(request);
  const mentoradas = await getAtivas();
  let enviados = 0, erros = 0;
  for (const m of mentoradas) {
    if (!m.email) continue;
    try {
      await sendEmail({
        to:      m.email,
        subject: 'Aviso sobre o Dashboard Trilogia',
        html:    emailComunicadoTecnico(_nomeTratamento(m)),
      });
      enviados++;
    } catch (err) {
      console.error(`[comunicadoTecnico] Erro ao enviar para ${m.email}:`, err.message);
      erros++;
    }
  }
  await db.collection('config').doc('comunicados').set(
    { tecnico: { enviadoEm: admin.firestore.FieldValue.serverTimestamp(), enviados, erros } },
    { merge: true }
  );
  return { ok: true, enviados, erros };
});

/**
 * Retorna o histórico de envio dos comunicados.
 */
exports.getComunicadosStatus = onCall({}, async (request) => {
  requireAdmin(request);
  const snap = await db.collection('config').doc('comunicados').get();
  return snap.exists ? snap.data() : {};
});

/**
 * Define a missão do mês (exibida no dashboard das mentoradas após onboarding).
 * Somente admin. Espera: { titulo, descricao }
 */
exports.saveMissaoMes = onCall({}, async (request) => {
  requireAdmin(request);
  const { titulo, descricao } = request.data;
  if (!titulo) throw new HttpsError('invalid-argument', 'titulo é obrigatório.');
  const mes = new Date().toISOString().slice(0, 7); // YYYY-MM
  await db.collection('config').doc('missaoMes').set({ titulo, descricao: descricao || '', mes });
  return { ok: true, mes };
});

/**
 * Envia push manual para todas as mentoradas com subscription ativa.
 * Somente admin. Espera: { titulo, corpo, url? }
 */
exports.enviarPushManual = onCall({ secrets: SECRETS_PUSH }, async (request) => {
  requireAdmin(request);
  const { titulo, corpo, url } = request.data;
  if (!titulo || !corpo) throw new HttpsError('invalid-argument', 'titulo e corpo são obrigatórios.');
  const enviados = await sendPushToAtivas({
    titulo,
    corpo,
    url: url || '/index.html',
    tag: 'push-manual',
  });
  return { ok: true };
});

exports.notifDia28 = onSchedule(
  { schedule: '0 8 28 * *', timeZone: 'America/Sao_Paulo', secrets: [...SECRETS_EMAIL, ...SECRETS_PUSH, ...SECRETS_WHATSAPP] },
  comMonitoramento('notifDia28', async () => {
    if (await jaExecutouHoje('notifDia28')) return;
    const agora    = new Date();
    const mes      = agora.getMonth() + 1;
    const ano      = agora.getFullYear();
    const nomesMes = nomeMesPt(mes, ano);

    // Próximo mês para o lembrete de planejamento
    const proxMes     = mes === 12 ? 1 : mes + 1;
    const proxAno     = mes === 12 ? ano + 1 : ano;
    const nomeProxMes = nomeMesPt(proxMes, proxAno);

    const mentoradas = await getAtivas();
    const mesKey = `${ano}-${String(mes).padStart(2, '0')}`;
    let pulouAporte = 0;
    const cfgWhatsapp = await _lerCfgWhatsapp();

    for (const m of mentoradas) {
      if (!m.email) continue;

      // Lembrete de aporte — só pra quem ainda NÃO registrou aporte neste mês
      // (item 5.4: parar de mandar "efetive o aporte" pra quem já efetivou
      // constrói confiança; quem já fez recebe só o de planejamento).
      let jaAportou = false;
      try {
        const eng = await lerEngajamento(m.id, { mesKey });
        jaAportou = (eng.doMes.aporte_registrado || 0) > 0;
      } catch (e) {
        console.warn(`[notifDia28] engajamento ${m.id} falhou, envia por precaução:`, e.message);
      }
      if (jaAportou) {
        pulouAporte++;
      } else {
        await sendEmail({
          to:      m.email,
          subject: `Efetive o aporte de ${nomesMes}`,
          html:    emailLembreteAporte(_nomeTratamento(m), nomesMes),
        }).catch(err => console.error(`Erro ao enviar aporte para ${m.email}:`, err));
        // WhatsApp depois do e-mail (só com aceite e config liberando).
        if (cfgWhatsapp.modo !== 'off') await _waEnviarLembrete(m, 'lembrete_aporte', { mesNome: nomesMes }, cfgWhatsapp);
      }

      // Lembrete de planejamento do próximo mês (todas)
      await sendEmail({
        to:      m.email,
        subject: `Configure o planejamento de ${nomeProxMes}`,
        html:    emailLembretePlanejamento(_nomeTratamento(m), nomeProxMes),
      }).catch(err => console.error(`Erro ao enviar planejamento para ${m.email}:`, err));
    }
    console.log(`[notifDia28] aporte: ${mentoradas.length - pulouAporte} enviados, ${pulouAporte} pulados (já aportaram em ${mesKey})`);

    // Push: lembrete de aporte (broadcast — segmentar push exigiria refatorar
    // sendPushToAtivas; e-mail já é o canal principal do lembrete)
    await sendPushToAtivas({
      titulo: `Aporte de ${nomesMes}`,
      corpo:  'Faltam 3 dias para o fim do mês. Já transferiu para seus investimentos?',
      url:    '/orcamento.html',
      tag:    'lembrete-aporte',
    }).catch(e => console.warn('[notifDia28] Push falhou:', e.message));
    await marcarEnviado('notifDia28');
  }));

/**
 * notifRetencao — diariamente às 10h (Sao_Paulo)
 * Envia série de e-mails para mentoradas com status=alerta:
 *   Dia 1: lembrete suave
 *   Dia 3: urgência (o que está em risco)
 *   Dia 7: último aviso antes do bloqueio
 */
exports.notifRetencao = onSchedule(
  { schedule: '0 10 * * *', timeZone: 'America/Sao_Paulo', secrets: SECRETS_EMAIL },
  comMonitoramento('notifRetencao', async () => {
    const agora = new Date();
    const snap  = await db.collection('mentoradas')
      .where('status', '==', 'alerta').get();

    for (const doc of snap.docs) {
      const { email, nome, alertaSince, alertaEmailsEnviados = [] } = doc.data();
      if (!email || !alertaSince) continue;

      const diasEmAlerta = Math.floor(
        (agora - alertaSince.toDate()) / 86_400_000
      );

      const tarefas = [];

      if (diasEmAlerta >= 1 && !alertaEmailsEnviados.includes(1)) {
        tarefas.push(
          sendEmail({
            to:      email,
            subject: 'Identificamos um atraso no seu pagamento',
            html:    emailRetencaoDia1(_nomeTratamento(doc.data())),
          }).then(() =>
            doc.ref.update({ alertaEmailsEnviados: admin.firestore.FieldValue.arrayUnion(1) })
          )
        );
      }

      if (diasEmAlerta >= 3 && !alertaEmailsEnviados.includes(3)) {
        tarefas.push(
          sendEmail({
            to:      email,
            subject: 'Seu acesso ao Dashboard está em risco',
            html:    emailRetencaoDia3(_nomeTratamento(doc.data())),
          }).then(() =>
            doc.ref.update({ alertaEmailsEnviados: admin.firestore.FieldValue.arrayUnion(3) })
          )
        );
      }

      if (diasEmAlerta >= 7 && !alertaEmailsEnviados.includes(7)) {
        tarefas.push(
          sendEmail({
            to:      email,
            subject: 'Último aviso — acesso será suspenso em breve',
            html:    emailRetencaoDia7(_nomeTratamento(doc.data())),
          }).then(() =>
            doc.ref.update({ alertaEmailsEnviados: admin.firestore.FieldValue.arrayUnion(7) })
          )
        );
      }

      if (tarefas.length) {
        await Promise.allSettled(tarefas);
        console.log(`[retencao] ${tarefas.length} e-mail(s) enviados para ${maskEmail(email)} (dia ${diasEmAlerta} de alerta)`);
      }
    }
  }));

/**
 * notifOnboardingParado — diariamente às 09h (Sao_Paulo)
 * Item 5.4 (achado 09/09/2026): quem entra 1x no Dashboard e nunca mais
 * volta não é alcançado por nenhum lembrete existente (todos exigem já
 * estar usando o produto — orçamento do mês, aporte, etc). Dispara UM e-mail
 * pessoal, uma única vez por conta, 7 dias após a criação, oferecendo ajuda
 * direta da Flávia — pra quem ficou com totalAcessos <= 1 nesse intervalo.
 * Idempotente via campo onboardingParadoEmailEnviado (nunca reenvia).
 */
exports.notifOnboardingParado = onSchedule(
  { schedule: '0 9 * * *', timeZone: 'America/Sao_Paulo', secrets: SECRETS_EMAIL },
  comMonitoramento('notifOnboardingParado', async () => {
    if (await jaExecutouHoje('notifOnboardingParado')) return;

    const DIAS_GATILHO = 7;
    const agora = new Date();
    const mentoradas = await getAtivas();
    let enviados = 0, elegiveisSemCriadoEm = 0;

    for (const m of mentoradas) {
      if (!m.email) continue;
      if (m.onboardingParadoEmailEnviado) continue;
      if ((m.totalAcessos || 0) > 1) continue;
      if (!m.criadoEm) { elegiveisSemCriadoEm++; continue; } // conta legada, sem timestamp — não dá pra calcular com segurança, pula

      const diasDesdeCriacao = Math.floor((agora - m.criadoEm.toDate()) / 86_400_000);
      if (diasDesdeCriacao < DIAS_GATILHO) continue;

      try {
        await sendEmail({
          to:      m.email,
          subject: 'Posso te ajudar a configurar o Dashboard?',
          html:    emailOnboardingParado(_nomeTratamento(m)),
        });
        await db.collection('mentoradas').doc(m.id).update({ onboardingParadoEmailEnviado: true });
        enviados++;
      } catch (err) {
        console.error(`[notifOnboardingParado] Falha ao enviar para ${maskEmail(m.email)}:`, err.message);
      }
    }

    console.log(`[notifOnboardingParado] ${enviados} enviado(s)${elegiveisSemCriadoEm ? `, ${elegiveisSemCriadoEm} pulada(s) por falta de criadoEm` : ''}.`);
    await marcarEnviado('notifOnboardingParado');
  }));

/**
 * notifMaioIR — todo dia 5 de maio, 08h (Sao_Paulo)
 *   • Lembrete de importação da declaração de IR — só pra quem AINDA NÃO
 *     importou o IR neste ano (item 5.4: 0/8 alunas importaram IR; quem já
 *     fez a atualização do ano não precisa do lembrete).
 */
exports.notifMaioIR = onSchedule(
  { schedule: '0 8 5 5 *', timeZone: 'America/Sao_Paulo', secrets: SECRETS_EMAIL },
  async () => {
    if (await jaExecutouHoje('notifMaioIR')) return;
    const mentoradas = await getAtivas();
    const anoKey = String(new Date().getFullYear());
    let pulados = 0;

    for (const m of mentoradas) {
      if (!m.email) continue;
      let jaImportouIRnoAno = false;
      try {
        const eng = await lerEngajamento(m.id, { anoKey });
        jaImportouIRnoAno = (eng.doAno.ir_importado || 0) > 0;
      } catch (e) {
        console.warn(`[notifMaioIR] engajamento ${m.id} falhou, envia por precaução:`, e.message);
      }
      if (jaImportouIRnoAno) { pulados++; continue; }
      await sendEmail({
        to:      m.email,
        subject: 'Atualize seu patrimônio com a declaração de IR',
        html:    emailIR(_nomeTratamento(m)),
      }).catch(err => console.error(`Erro ao enviar IR para ${m.email}:`, err));
    }
    console.log(`[notifMaioIR] ${mentoradas.length - pulados} enviados, ${pulados} pulados (já importaram IR em ${anoKey})`);
    await marcarEnviado('notifMaioIR');
  },
);

/**
 * agendarLimpezaEncerradas — dia 1 de cada mês às 09h00 (Sao_Paulo)
 * LGPD retenção: mentoradas com mentoriaEncerrada=true E status=inativa há 12+ meses
 * são adicionadas à coleção mentoradas_deletadas para limpeza pelo limparDadosExpirados.
 * Não apaga dados imediatamente — agenda para o próximo ciclo.
 */
exports.agendarLimpezaEncerradas = onSchedule(
  { schedule: '0 9 1 * *', timeZone: 'America/Sao_Paulo' },
  async () => {
    const prazo = new Date();
    prazo.setMonth(prazo.getMonth() - 12);

    const snap = await db.collection('mentoradas')
      .where('mentoriaEncerrada', '==', true)
      .where('status', '==', 'inativa')
      .get();

    let agendadas = 0;
    for (const doc of snap.docs) {
      const { ultimoAcesso, sheetId, nome, email, produto, inicio } = doc.data();
      // Só agenda se o último acesso foi há mais de 12 meses (ou nunca acessou)
      const ts = ultimoAcesso?.toDate?.() || null;
      if (ts && ts > prazo) continue;

      // Verifica se já está em mentoradas_deletadas
      const existing = await db.collection('mentoradas_deletadas').doc(doc.id).get();
      if (existing.exists) continue;

      try {
        await db.collection('mentoradas_deletadas').doc(doc.id).set({
          nome:            nome            || null,
          email:           email           || null,
          produto:         produto         || null,
          inicio:          inicio          || null,
          sheetId:         sheetId         || null,
          planilhaApagada: false,
          deletadoEm:      admin.firestore.FieldValue.serverTimestamp(),
          deletadoPor:     'auto-lgpd-retencao',
          motivo:          'mentoriaEncerrada + inativa 12 meses sem acesso',
        });
        agendadas++;
        console.log(`[agendarLimpeza] Agendada: ${nome} (${doc.id})`);
      } catch (err) {
        console.error(`[agendarLimpeza] Erro em ${doc.id}:`, err.message);
      }
    }
    console.log(`[agendarLimpeza] ${agendadas} mentoradas agendadas para limpeza.`);
  }
);

/**
 * limparDadosExpirados — dia 1 de cada mês às 09h30 (Sao_Paulo)
 * Conformidade LGPD: 12 meses depois de agendarLimpezaEncerradas marcar uma
 * mentorada pra exclusão, essa rotina apaga a conta de verdade (conta Auth,
 * Firestore com subcoleções, planilha do Drive, Notion) via
 * _executarExclusaoCompleta — mesma exclusão completa do botão manual do
 * admin. Antes (até 01/10/2026) só apagava a planilha do Drive e deixava a
 * conta inteira viva no Firestore pra sempre, apesar do registro em
 * mentoradas_deletadas dizer "deletadoPor: auto-lgpd-retencao" (achado
 * Flávia: mentorada "deletada" em junho/2026 com todos os dados ainda lá
 * em outubro). O prazo de 12 meses entre marcar e apagar de verdade segue
 * existindo, pra dar tempo de reativar manualmente se for engano.
 *
 * Trava de segurança: antes de apagar, confirma que a mentorada AINDA está
 * inativa — se foi reativada nesse meio tempo (status: ativa), cancela a
 * exclusão e remove o registro da fila, em vez de apagar uma conta ativa.
 */
exports.limparDadosExpirados = onSchedule(
  { schedule: '30 9 1 * *', timeZone: 'America/Sao_Paulo', secrets: [sClientId, sClientSec, sRefresh, sNotion] },
  async () => {
    const prazo = new Date();
    prazo.setMonth(prazo.getMonth() - 12);

    const snap = await db.collection('mentoradas_deletadas')
      .where('deletadoEm', '<', prazo)
      .get();

    const pendentes = snap.docs.filter(doc => doc.data().contaApagada !== true);
    if (!pendentes.length) {
      console.log('[limparDadosExpirados] Nenhuma conta pendente de exclusão.');
      return;
    }

    const agora = new Date();
    const expireAt = new Date(agora);
    expireAt.setFullYear(expireAt.getFullYear() + 5); // TTL LGPD: 5 anos

    for (const doc of pendentes) {
      const { nome, email, deletadoEm, motivo } = doc.data();
      const uid = doc.id;

      try {
        const mentoradaSnap = await db.collection('mentoradas').doc(uid).get();
        if (!mentoradaSnap.exists) {
          // Já foi apagada por outro caminho (ex: botão manual) — só
          // atualiza o stub pra sair da fila nos próximos meses.
          await doc.ref.set({ contaApagada: true, planilhaApagada: true }, { merge: true });
          continue;
        }
        if (mentoradaSnap.data().status === 'ativa') {
          // Reativada nesse meio tempo — cancela a exclusão agendada.
          await doc.ref.delete();
          await db.collection('_lgpd_log').add({
            uid, nome: nome || null, email: email || null,
            acao: 'cancelado_reativada', deletadoEm: deletadoEm || null,
            canceladoEm: agora, expireAt,
          });
          console.log(`[limparDadosExpirados] Cancelado (reativada): ${nome} (${uid})`);
          continue;
        }

        await _executarExclusaoCompleta(uid, {
          deletadoPor: 'auto-lgpd-retencao',
          extraLog: { motivo: motivo || null, agendadoEm: deletadoEm || null },
        });
        await db.collection('_lgpd_log').add({
          uid, nome: nome || null, email: email || null,
          acao: 'conta_apagada', deletadoEm: deletadoEm || null,
          contaApagadaEm: agora, expireAt,
        });
        console.log(`[limparDadosExpirados] Conta apagada: ${nome} (${uid})`);
      } catch (err) {
        await db.collection('_lgpd_log').add({
          uid, nome: nome || null, email: email || null,
          acao: 'falha_apagar_conta', erro: err.message,
          deletadoEm: deletadoEm || null,
          tentativaEm: agora,
          expireAt,
        });
        console.error(`[limparDadosExpirados] Falha ao apagar conta (${nome}, ${uid}):`, err.message);
      }
    }
  },
);

/**
 * verificarExpiracoes — diariamente às 09h (Sao_Paulo)
 * Inativa contas cuja dataExpiracao já passou.
 * Roda APÓS notifExpiracaoProxima (07h) para garantir que o aviso chega antes do bloqueio.
 */
exports.verificarExpiracoes = onSchedule(
  { schedule: '0 9 * * *', timeZone: 'America/Sao_Paulo', secrets: [sGmail] },
  comMonitoramento('verificarExpiracoes', async () => {
    const hoje = new Date().toISOString().slice(0, 10); // YYYY-MM-DD
    // Query simples por status (sem compound index) + filtro em memória.
    // Cron diário com poucas dezenas de docs — não justifica índice composto.
    const snap = await db.collection('mentoradas')
      .where('status', '==', 'ativa')
      .get();

    for (const doc of snap.docs) {
      const { dataExpiracao, assinaturaDashboard, assinaturaClube } = doc.data();
      if (!dataExpiracao) continue;
      if (dataExpiracao > hoje) continue; // ainda não expirou

      // Mantém acesso se tem assinatura ativa de dashboard ou clube
      if (assinaturaDashboard === true) {
        console.log(`Mentoria expirada mas dashboard ativo — acesso mantido: ${doc.id}`);
        continue;
      }
      if (assinaturaClube === true) {
        console.log(`Mentoria expirada mas clube ativo — acesso mantido: ${doc.id}`);
        continue;
      }
      // Mantém acesso se tem conta PJ ativa — o Auth é compartilhado entre
      // PF e PJ (mesmo e-mail/senha), então desabilitar por mentoria PF
      // expirada derrubaria o acesso PJ dela também (achado 26/07/2026).
      if (await _temAcessoPJAtivo(doc.id)) {
        console.log(`Mentoria expirada mas PJ ativo — acesso mantido: ${doc.id}`);
        continue;
      }

      await Promise.allSettled([
        admin.auth().updateUser(doc.id, { disabled: true }),
        admin.auth().revokeRefreshTokens(doc.id),
      ]);
      await doc.ref.update({ status: 'inativa' });
      console.log(`Conta expirada e inativada: ${doc.id} (${dataExpiracao})`);
    }
  }));

/**
 * notifExpiracaoProxima — diariamente às 07h (Sao_Paulo)
 * Avisa alunas cuja dataExpiracao está próxima.
 * Roda ANTES de verificarExpiracoes (09h) para garantir que o aviso chega antes do bloqueio.
 *
 * Régua padrão (dashboard/clube pago): só D-7, aviso genérico de renovação — comportamento
 * inalterado desde antes de 10/07/2026.
 * Régua Raio-X (nivelAcesso: 'raio-x', plano de 30 dias): D-5 e D-1 (desde 04/12/2026), com copy de
 * upgrade para o Dashboard completo (emailUpgradeDashboard contexto 'raio-x').
 */
exports.notifExpiracaoProxima = onSchedule(
  { schedule: '0 7 * * *', timeZone: 'America/Sao_Paulo', secrets: SECRETS_EMAIL },
  async () => {
    if (await jaExecutouHoje('notifExpiracaoProxima')) return;

    const dataAlvo = (diasAFrente) => {
      const d = new Date();
      d.setDate(d.getDate() + diasAFrente);
      return d.toISOString().slice(0, 10);
    };
    // Raio-X: 5 dias antes e na véspera. O D-0 antigo chegava às 7h dizendo
    // "hoje é o último dia" e a conta era bloqueada às 9h do mesmo dia.
    const REGUA = [
      { dias: 7, alvo: dataAlvo(7) },
      { dias: 5, alvo: dataAlvo(5) },
      { dias: 1, alvo: dataAlvo(1) },
    ];

    const snap = await db.collection('mentoradas')
      .where('status', '==', 'ativa')
      .where('dataExpiracao', 'in', REGUA.map(r => r.alvo))
      .get();

    for (const doc of snap.docs) {
      const m = doc.data();
      if (!m.email) continue;
      // Não notifica quem tem assinatura ativa de dashboard ou clube (não vai expirar)
      if (m.assinaturaDashboard === true || m.assinaturaClube === true) continue;

      const matchRegua = REGUA.find(r => r.alvo === m.dataExpiracao);
      const diasRestantes = matchRegua ? matchRegua.dias : null;
      const ehRaioX = m.nivelAcesso === 'raio-x';

      // Raio-X recebe só D-5 e D-1; produtos fora dela mantêm só D-7.
      if (ehRaioX && diasRestantes === 7) continue;
      if (!ehRaioX && diasRestantes !== 7) continue;

      const subject = ehRaioX
        ? (diasRestantes === 1
            ? 'Seu Raio-X termina amanhã'
            : `Seu Raio-X termina em ${diasRestantes} dias`)
        : 'Seu acesso ao Dashboard expira em 7 dias';

      const html = ehRaioX
        ? emailUpgradeDashboard(_nomeTratamento(m), 'raio-x', diasRestantes)
        : emailExpiracaoProxima(_nomeTratamento(m));

      await sendEmail({ to: m.email, subject, html })
        .catch(err => console.error(`Erro ao enviar expiração para ${m.email}:`, err));
    }
    await marcarEnviado('notifExpiracaoProxima');
  },
);

// ─── WHATSAPP AGENDADO (esteira pós-venda) ────────────────────────────────────

/**
 * processaWhatsAppAgendado — roda todo dia às 10h (Sao_Paulo).
 * Lê `whatsapp_agendado` com dataEnvio = hoje e enviado = false,
 * envia cada mensagem via Z-API e marca como enviado.
 *
 * Estrutura do documento:
 *   whatsapp_agendado/{id}
 *     email, nome, telefone, produto, mensagem,
 *     dataEnvio: "YYYY-MM-DD", enviado: false
 */
exports.processaWhatsAppAgendado = onSchedule(
  {
    schedule: '0 10 * * *',
    timeZone: 'America/Sao_Paulo',
    secrets:  [sZapiId, sZapiToken, sZapiClient, sGmail], // sGmail: alertarErro precisa (auditoria 01/10/2026)
  },
  comMonitoramento('processaWhatsAppAgendado', async () => {
    // Desligada em 07/12/2026 a pedido da Flávia: o WhatsApp agora é pela API
    // oficial (whatsappCloud). A Z-API nunca foi conectada e esta função
    // mandava um e-mail de erro todo dia às 10h.
    if (!ESTEIRA_ZAPI_ATIVA) {
      console.log('[whatsappAgendado] Esteira pela Z-API desligada (WhatsApp pela API oficial).');
      return;
    }
    if (await jaExecutouHoje('processaWhatsAppAgendado')) return;

    const zapiId     = sZapiId.value();
    const zapiToken  = sZapiToken.value();
    const zapiClient = sZapiClient.value();

    if (!zapiId || !zapiToken) {
      console.warn('[whatsappAgendado] Secrets Z-API não configurados — abortando.');
      return;
    }

    const zapi = new ZApiClient(zapiId, zapiToken, zapiClient);

    // Verifica conexão antes de tentar enviar
    const conectado = await zapi.verificarConexao().catch(() => false);
    if (!conectado) {
      console.error('[whatsappAgendado] Z-API desconectada (WhatsApp não logado). Escanear QR code em app.z-api.io.');
      await alertarErro('processaWhatsAppAgendado', new Error('Z-API desconectada — WhatsApp offline'));
      return;
    }

    const hoje = new Date().toISOString().slice(0, 10);
    const snap = await db.collection('whatsapp_agendado')
      .where('dataEnvio', '==', hoje)
      .where('enviado', '==', false)
      .get();

    if (snap.empty) {
      console.log(`[whatsappAgendado] Nenhuma mensagem agendada para hoje (${hoje}).`);
      await marcarEnviado('processaWhatsAppAgendado');
      return;
    }

    console.log(`[whatsappAgendado] ${snap.size} mensagem(ns) para enviar em ${hoje}.`);

    for (const doc of snap.docs) {
      const { telefone, mensagem, email, nome, produto } = doc.data();

      if (!telefone) {
        console.warn(`[whatsappAgendado] Telefone ausente para ${email} — pulando.`);
        await doc.ref.update({ enviado: true, erroEnvio: 'telefone_ausente', enviadoEm: admin.firestore.FieldValue.serverTimestamp() });
        continue;
      }

      try {
        await zapi.enviarTexto(telefone, mensagem);
        await doc.ref.update({
          enviado:   true,
          enviadoEm: admin.firestore.FieldValue.serverTimestamp(),
        });
        console.log(`[whatsappAgendado] ✅ ${maskEmail(email)} (${produto}) — mensagem enviada.`);
      } catch (err) {
        console.error(`[whatsappAgendado] Falha ao enviar para ${maskEmail(email)}:`, err.message);
        await doc.ref.update({
          erroEnvio:    err.message,
          tentativas:   admin.firestore.FieldValue.increment(1),
          ultimaTentativa: admin.firestore.FieldValue.serverTimestamp(),
        });
      }

      // Pausa entre envios para não disparar rate limit do Z-API
      await new Promise(r => setTimeout(r, 1500));
    }

    await marcarEnviado('processaWhatsAppAgendado');
  }),
);

// ─── FATURAMENTO (admin.html) ─────────────────────────────────────────────────

/**
 * getFaturamento — agrega cobranças pagas por produto para o painel admin.
 * Retorna faturamento do mês solicitado + mês anterior (para comparativo).
 *
 * Parâmetros: { mes: number, ano: number }
 * Resposta:
 *   {
 *     mesAtual:    { total, porProduto: { mentoria, private, dashboard, clube, combo, curso, ebook } },
 *     mesAnterior: { total, porProduto: { ... } },
 *     ticketMedio: number,
 *   }
 */
exports.getFaturamento = onCall({}, async (request) => {
  requireAdmin(request);
  const { mes, ano } = request.data;

  if (!Number.isInteger(mes) || mes < 1 || mes > 12)
    throw new HttpsError('invalid-argument', 'mes deve ser inteiro entre 1 e 12.');
  if (!Number.isInteger(ano) || ano < 2020 || ano > 2100)
    throw new HttpsError('invalid-argument', 'ano deve ser inteiro entre 2020 e 2100.');

  // Calcula mês anterior
  const mesAnt = mes === 1 ? 12 : mes - 1;
  const anoAnt = mes === 1 ? ano - 1 : ano;

  const PRODUTOS = ['mentoria', 'private', 'dashboard', 'clube', 'combo', 'curso', 'ebook'];

  function prefixoMes(m, a) {
    return `${a}-${String(m).padStart(2, '0')}`;
  }

  async function agregarMes(m, a) {
    const prefixo = prefixoMes(m, a);

    // Busca todas as cobranças pagas no mês pelo vencimento
    const snap = await db.collection('cobrancas')
      .where('pago', '==', true)
      .where('vencimento', '>=', `${prefixo}-01`)
      .where('vencimento', '<=', `${prefixo}-31`)
      .get();

    const porProduto = Object.fromEntries(PRODUTOS.map(p => [p, 0]));
    let total = 0;

    for (const doc of snap.docs) {
      const { produto, valorRecebido, valor } = doc.data();
      const v = valorRecebido || valor || 0;
      total += v;
      const key = PRODUTOS.includes(produto) ? produto : 'outros';
      porProduto[key] = (porProduto[key] || 0) + v;
    }

    return { total: Math.round(total * 100) / 100, porProduto, qtd: snap.size };
  }

  const [mesAtual, mesAnterior] = await Promise.all([
    agregarMes(mes, ano),
    agregarMes(mesAnt, anoAnt),
  ]);

  const ticketMedio = mesAtual.qtd > 0
    ? Math.round((mesAtual.total / mesAtual.qtd) * 100) / 100
    : 0;

  const variacao = mesAnterior.total > 0
    ? Math.round(((mesAtual.total - mesAnterior.total) / mesAnterior.total) * 10000) / 100
    : null;

  return { mesAtual, mesAnterior, ticketMedio, variacao };
});

// ─── BACKUP AUTOMÁTICO ───────────────────────────────────────────────────────

/**
 * backupDiario — todo dia às 03h (Sao_Paulo)
 * Cria snapshot de todos os docs de mentoradas em backups/{YYYY-MM-DD}.
 * Mantém os últimos 30 dias. Backups mais antigos são removidos automaticamente.
 *
 * Estrutura: backups/{data}/mentoradas/{uid}           → campos principais
 *            backups/{data}/contratos/{uid}_{contratoId} → cópia integral de cada contrato
 *            backups/{data}/cobrancas/{cobrancaId}        → cópia integral de cada cobrança
 *
 * Contratos e cobranças entraram em 21/07/2026 (decisão: são o registro de
 * receita — se corromper, reconciliar na mão olhando a Kiwify é o tipo de
 * trabalho que vale evitar. Patrimônio ficou de fora porque já espelha no
 * Sheets, que tem histórico de revisão próprio do Drive; reservas ficou de
 * fora por ser baixo custo de recadastrar).
 */
/**
 * Grava um array de { ref, data } em lotes de até 450 (margem do limite de
 * 500 operações por batch do Firestore) — cobrancas cresce ao longo do tempo
 * e pode passar de 500 antes de mentoradas passar de 100.
 */
async function commitEmLotes(writes) {
  const TAMANHO_LOTE = 450;
  for (let i = 0; i < writes.length; i += TAMANHO_LOTE) {
    const lote  = writes.slice(i, i + TAMANHO_LOTE);
    const batch = db.batch();
    lote.forEach(({ ref, data }) => batch.set(ref, data));
    await batch.commit();
  }
}
/**
 * Retorna metadata do backup mais recente.
 */
exports.getBackupStatus = onCall({}, async (request) => {
  requireAdmin(request);
  const snap = await db.collection('backups').orderBy('data', 'desc').limit(1).get();
  if (snap.empty) return null;
  const d = snap.docs[0].data();
  return {
    data:            d.data,
    totalMentoradas: d.totalMentoradas,
    totalContratos:  d.totalContratos ?? null,
    totalCobrancas:  d.totalCobrancas ?? null,
    criadoEm:        d.criadoEm?.toDate?.()?.toISOString() || null,
  };
});

exports.backupDiario = onSchedule(
  { schedule: '0 3 * * *', timeZone: 'America/Sao_Paulo', secrets: [sGmail] },
  comMonitoramento('backupDiario', async () => {
    const dataHoje = new Date().toISOString().slice(0, 10); // YYYY-MM-DD

    // ── 1. Snapshot das mentoradas ────────────────────────────────────────
    const mentSnap = await db.collection('mentoradas').get();
    const backupRef = db.collection('backups').doc(dataHoje);

    const batch = db.batch();
    for (const doc of mentSnap.docs) {
      const d = doc.data();
      // Salva campos críticos (sem subcoleções volumosas)
      batch.set(
        backupRef.collection('mentoradas').doc(doc.id),
        {
          nome:            d.nome            || null,
          email:           d.email           || null,
          status:          d.status          || null,
          produto:         d.produto         || null,
          sheetId:         d.sheetId         || null,
          dataExpiracao:   d.dataExpiracao   || null,
          assinaturaDashboard: d.assinaturaDashboard || false,
          assinaturaClube: d.assinaturaClube || false,
          mentoriaEncerrada: d.mentoriaEncerrada || false,
          pl:              d.pl              || 0,
          totalReservas:   d.totalReservas   || 0,
          lgpdAceite:      d.lgpdAceite      || false,
          backedUpAt:      admin.firestore.FieldValue.serverTimestamp(),
        }
      );
    }
    await batch.commit();

    // ── 2. Snapshot de contratos (collection group — todas as mentoradas de uma vez) ──
    const contratosSnap = await db.collectionGroup('contratos').get();
    const writesContratos = contratosSnap.docs.map(doc => {
      const uidMentorada = doc.ref.parent.parent?.id || null;
      return {
        ref:  backupRef.collection('contratos').doc(`${uidMentorada}_${doc.id}`),
        data: { ...doc.data(), uidMentorada, contratoId: doc.id, backedUpAt: admin.firestore.FieldValue.serverTimestamp() },
      };
    });
    await commitEmLotes(writesContratos);

    // ── 3. Snapshot de cobranças (coleção raiz) ───────────────────────────
    const cobrancasSnap = await db.collection('cobrancas').get();
    const writesCobrancas = cobrancasSnap.docs.map(doc => ({
      ref:  backupRef.collection('cobrancas').doc(doc.id),
      data: { ...doc.data(), backedUpAt: admin.firestore.FieldValue.serverTimestamp() },
    }));
    await commitEmLotes(writesCobrancas);

    // ── 4. Metadata do backup ──────────────────────────────────────────────
    await backupRef.set({
      data:            dataHoje,
      totalMentoradas: mentSnap.size,
      totalContratos:  contratosSnap.size,
      totalCobrancas:  cobrancasSnap.size,
      criadoEm:        admin.firestore.FieldValue.serverTimestamp(),
    });

    // ── 5. Remove backups com mais de 30 dias ─────────────────────────────
    const limite = new Date();
    limite.setDate(limite.getDate() - 30);
    const limitStr = limite.toISOString().slice(0, 10);

    const velhos = await db.collection('backups')
      .where('data', '<', limitStr).get();

    for (const velho of velhos.docs) {
      // Remove as 3 subcoleções do backup antigo (mentoradas, contratos, cobrancas)
      for (const nomeSub of ['mentoradas', 'contratos', 'cobrancas']) {
        const subSnap = await velho.ref.collection(nomeSub).get();
        if (!subSnap.empty) {
          const refsParaDeletar = subSnap.docs.map(d => ({ ref: d.ref, data: null }));
          // Reaproveita commitEmLotes só pra chunking — batch.delete em vez de set
          for (let i = 0; i < refsParaDeletar.length; i += 450) {
            const lote  = refsParaDeletar.slice(i, i + 450);
            const delBatch = db.batch();
            lote.forEach(({ ref }) => delBatch.delete(ref));
            await delBatch.commit();
          }
        }
      }
      await velho.ref.delete();
    }

    console.log(`[backup] ${dataHoje}: ${mentSnap.size} mentoradas, ${contratosSnap.size} contratos, ${cobrancasSnap.size} cobranças. ${velhos.size} backup(s) antigo(s) removidos.`);
  }));

// ─── NOTION CRM ───────────────────────────────────────────────────────────────

// ID da página-mãe "🌙 Mentoradas" — usada como fallback quando a busca global não retorna nada
const MENTORADAS_PAGE_ID = '361dc774-3897-80bf-9362-d7575f493a3e';

/** Extrai texto puro de um array de rich_text do Notion. */
function getRichText(richText) {
  if (!Array.isArray(richText)) return '';
  return richText.map(r => r.plain_text || '').join('');
}

function getFirstHref(richText) {
  for (const rt of richText || []) {
    if (rt.href) return rt.href;
  }
  return null;
}

/**
 * Normaliza uma string para comparação de nomes:
 * minúsculas, sem acentos, split por espaço.
 */
function normWords(str) {
  return str.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').split(/\s+/).filter(Boolean);
}

/**
 * Verifica se dois conjuntos de palavras representam o mesmo nome.
 * Lida com: nome do meio ausente no título, preposições, abreviações.
 */
function nomeCorresponde(nomeWords, titleWords) {
  const preposicoes = new Set(['da', 'de', 'do', 'das', 'dos', 'e', 'del', 'di']);
  const nomeKeyWords = nomeWords.filter(w => !preposicoes.has(w));
  // Abreviação: primeiro + último nome
  const nomeAbrevWords = nomeKeyWords.length >= 3
    ? [nomeKeyWords[0], nomeKeyWords[nomeKeyWords.length - 1]]
    : [];

  return titleWords.every(w => nomeWords.includes(w)) ||
         nomeWords.every(w => titleWords.includes(w)) ||
         (nomeKeyWords.length && nomeKeyWords.every(w => titleWords.includes(w))) ||
         (nomeAbrevWords.length >= 2 && nomeAbrevWords.every(w => titleWords.includes(w)));
}

/**
 * Busca a página Notion da mentorada pelo nome.
 * Estratégia 1: busca global via /search (rápida, mas depende de permissão de pesquisa)
 * Estratégia 2: lê filhos da página-mãe Mentoradas (sempre acessível se a parent foi compartilhada)
 * Retorna { id, url } ou null.
 */
async function buscarPaginaNotionPorNome(nome, headers) {
  const nomePartes = nome.trim().split(/\s+/);
  const nomeAbrev  = nomePartes.length >= 3
    ? `${nomePartes[0]} ${nomePartes[nomePartes.length - 1]}`
    : null;
  const queries = [
    `Mentoria Trilogia ${nome}`,
    nome,
    ...(nomeAbrev ? [`Mentoria Trilogia ${nomeAbrev}`, nomeAbrev] : []),
  ];

  const nomeWords = normWords(nome);

  // ── Estratégia 1: busca global ──────────────────────────────────────────────
  for (const query of queries) {
    const res = await fetch('https://api.notion.com/v1/search', {
      method: 'POST',
      headers,
      body: JSON.stringify({ query, filter: { value: 'page', property: 'object' }, page_size: 100 }),
    });
    if (!res.ok) break; // se a busca falhar, vai para estratégia 2
    const data = await res.json();
    const page = (data.results || []).find(p => {
      const raw = getRichText(p.properties?.title?.title) || getRichText(p.properties?.Name?.title) || '';
      return raw && nomeCorresponde(nomeWords, normWords(raw));
    });
    if (page) {
      console.log(`[buscarNotion] match via search: "${page.properties?.title?.title?.[0]?.plain_text || page.id}"`);
      return { id: page.id, url: page.url };
    }
  }

  // ── Estratégia 2: filhos da página-mãe ─────────────────────────────────────
  console.log(`[buscarNotion] search falhou para "${nome}", tentando filhos da página-mãe`);
  let cursor;
  do {
    const url = `https://api.notion.com/v1/blocks/${MENTORADAS_PAGE_ID}/children?page_size=100`
      + (cursor ? `&start_cursor=${cursor}` : '');
    const res = await fetch(url, { headers });
    if (!res.ok) {
      console.warn(`[buscarNotion] falha ao ler filhos da página-mãe: ${res.status}`);
      break;
    }
    const data = await res.json();
    for (const block of (data.results || [])) {
      if (block.type !== 'child_page') continue;
      const titulo = block.child_page?.title || '';
      if (titulo && nomeCorresponde(nomeWords, normWords(titulo))) {
        console.log(`[buscarNotion] match via filhos: "${titulo}" → ${block.id}`);
        return { id: block.id, url: `https://notion.so/${block.id.replace(/-/g, '')}` };
      }
    }
    cursor = data.has_more ? data.next_cursor : undefined;
  } while (cursor);

  console.warn(`[buscarNotion] página NÃO encontrada para "${nome}"`);
  return null;
}

/**
 * Lê a página Notion da mentorada e retorna:
 *   - ultimoEncontro: { numero, tema, data }
 *   - licoesPendentes: string[]   (checkboxes desmarcadas do último encontro)
 *   - notionPageUrl: string
 *
 * Cacheia notionPageId + contagem de lições em Firestore para exibir badge na lista.
 */
exports.getNotionCRM = onCall({ secrets: [sNotion] }, async (request) => {
  requireAdmin(request);
  const { uid } = request.data;
  if (!uid) throw new HttpsError('invalid-argument', 'uid é obrigatório.');

  const docSnap = await db.collection('mentoradas').doc(uid).get();
  if (!docSnap.exists) throw new HttpsError('not-found', 'Mentorada não encontrada.');

  const { nome, notionPageId: cachedPageId } = docSnap.data();
  if (!nome) throw new HttpsError('not-found', 'Nome da mentorada não encontrado no Firestore.');

  const NOTION_TOKEN = process.env.NOTION_TOKEN;
  const headers = {
    'Authorization': `Bearer ${NOTION_TOKEN}`,
    'Notion-Version': '2022-06-28',
    'Content-Type': 'application/json',
  };

  // ── 1. Encontrar a página Notion ────────────────────────────────────────────
  let pageId  = cachedPageId || null;
  let pageUrl = pageId ? `https://notion.so/${pageId.replace(/-/g, '')}` : null;

  if (!pageId) {
    const found = await buscarPaginaNotionPorNome(nome, headers);
    if (!found) {
      console.warn(`[getNotionCRM] Página não encontrada para: "${nome}" (uid=${uid})`);
      return { notionPageUrl: null, ultimoEncontro: null, licoesPendentes: [] };
    }
    pageId  = found.id;
    pageUrl = found.url;
  }

  // ── 2. Ler os blocos da página (com paginação) ───────────────────────────
  const blocks = [];
  let cursor   = undefined;

  do {
    const url = `https://api.notion.com/v1/blocks/${pageId}/children?page_size=100`
      + (cursor ? `&start_cursor=${cursor}` : '');

    const blocksRes = await fetch(url, { headers });

    if (!blocksRes.ok) {
      const err = await blocksRes.json();
      // pageId pode estar stale — limpa o cache e tenta nova busca na próxima vez
      await db.collection('mentoradas').doc(uid).update({ notionPageId: null }).catch(() => {});
      throw new HttpsError('internal', `Notion blocks falhou: ${err.message || blocksRes.status}`);
    }

    const page = await blocksRes.json();
    blocks.push(...(page.results || []));
    cursor = page.has_more ? page.next_cursor : undefined;
  } while (cursor);

  // ── 3. Parsear encontros e lições ─────────────────────────────────────────
  // Varre todos os blocos e coleta todos os encontros.
  // Ao final, fica com o de maior número (mais recente).
  let encontros       = [];      // { numero, tema, data, licoes[] }
  let encontroAtual   = null;
  let licoesAtuais    = [];
  let emLicao      = false;
  const parseWarnings = [];

  for (const block of blocks) {
    const type = block.type;

    // Heading 2 → marcador de encontro: "Encontro N | Tema | Data"
    if (type === 'heading_2') {
      const text = getRichText(block.heading_2?.rich_text);
      const match = text.match(/Encontro\s+(\d+)\s*[|\\]\s*(.+?)\s*[|\\]\s*(.+)/i);
      if (match) {
        // Salva o encontro anterior antes de começar um novo
        if (encontroAtual) {
          encontros.push({ ...encontroAtual, licoes: licoesAtuais });
        }
        encontroAtual = {
          numero: parseInt(match[1], 10),
          tema:   match[2].trim(),
          data:   match[3].trim(),
        };
        licoesAtuais = [];
        emLicao = false;
        continue;
      }
      // heading_2 fora do padrão esperado — registra para diagnóstico
      if (text.trim()) {
        console.warn(`[getNotionCRM] heading_2 fora do padrão: "${text}" (uid=${uid})`);
        parseWarnings.push(text.trim());
      }
    }

    if (!encontroAtual) continue;

    // Heading 3 → sub-seções do encontro ("Lição de Casa", "Alinhamentos", etc.)
    if (type === 'heading_3') {
      const text = getRichText(block.heading_3?.rich_text);
      emLicao = /li[çc][õaã]o?[eE]?[sS]?\s+de\s+casa|compromissos/i.test(text);
      continue;
    }

    // Divider → separa encontros
    if (type === 'divider') {
      emLicao = false;
      continue;
    }

    // To-do (checkbox) → lição de casa pendente
    if (type === 'to_do' && emLicao && !block.to_do?.checked) {
      const texto = getRichText(block.to_do?.rich_text).trim();
      if (texto) licoesAtuais.push(texto);
    }
  }

  // Salva o último encontro do loop
  if (encontroAtual) {
    encontros.push({ ...encontroAtual, licoes: licoesAtuais });
  }

  // Pega o encontro com maior número (mais recente)
  const melhor = encontros.sort((a, b) => b.numero - a.numero)[0] || null;
  const ultimoEncontro  = melhor ? { numero: melhor.numero, tema: melhor.tema, data: melhor.data } : null;
  const licoesPendentes = melhor ? melhor.licoes : [];

  // ── 4. Cachear no Firestore para o badge na lista ─────────────────────────
  await db.collection('mentoradas').doc(uid).update({
    notionPageId:          pageId,
    notionUltimoEncontro:  ultimoEncontro,
    notionLicoesPendentes: licoesPendentes.length,
    notionSyncedAt:        admin.firestore.FieldValue.serverTimestamp(),
  }).catch(e => console.warn('[getNotionCRM] Falha ao cachear:', e.message));

  return {
    notionPageUrl: pageUrl,
    ultimoEncontro,
    licoesPendentes,
    ...(parseWarnings.length > 0 && { parseWarnings }),
  };
});

// ─── BOOTSTRAP NOTION PAGE IDs (admin — uma vez) ─────────────────────────────

/**
 * Percorre todas as mentoradas sem notionPageId e tenta descobrir a página Notion.
 * Admin only. Retorna { ok, atualizadas, falhas }.
 */
exports.bootstrapNotionPageIds = onCall({ secrets: [sNotion] }, async (request) => {
  requireAdmin(request);

  const NOTION_TOKEN = process.env.NOTION_TOKEN;
  const headers = {
    'Authorization': `Bearer ${NOTION_TOKEN}`,
    'Notion-Version': '2022-06-28',
    'Content-Type': 'application/json',
  };

  const snap = await db.collection('mentoradas').get();
  let atualizadas = 0, falhas = 0;

  for (const doc of snap.docs) {
    const { nome, notionPageId } = doc.data();
    if (notionPageId || !nome) continue;

    const found = await buscarPaginaNotionPorNome(nome, headers);
    if (found) {
      await doc.ref.update({ notionPageId: found.id }).catch(() => {});
      atualizadas++;
      console.log(`[bootstrapNotionPageIds] ✓ ${nome} → ${found.id}`);
    } else {
      falhas++;
      console.warn(`[bootstrapNotionPageIds] ✗ ${nome} — não encontrada`);
    }
  }

  return { ok: true, atualizadas, falhas };
});

// ─── MINHA JORNADA (mentorada — jornada.html) ─────────────────────────────────

/**
 * getMinhaJornada — retorna todos os encontros da mentorada com lições pendentes e concluídas.
 * Acessível pela própria mentorada (ou admin visualizando como ela).
 *
 * Usa notionPageId cacheado no Firestore — a Flávia precisa ter chamado getNotionCRM
 * pelo menos uma vez para o cache existir. Se não houver cache, retorna erro amigável.
 *
 * Retorno:
 *   {
 *     encontros: [{ numero, tema, data, licoesPendentes: string[], licoesFeitas: string[] }],
 *     notionPageUrl: string | null,
 *     syncedAt: string | null,
 *   }
 */
exports.getMinhaJornada = onCall({ secrets: [sNotion] }, async (request) => {
  const auth = requireAuth(request);
  const uid  = request.data?.uid || auth.uid;
  requireSelfOrAdmin(request, uid);

  const docSnap = await db.collection('mentoradas').doc(uid).get();
  if (!docSnap.exists) throw new HttpsError('not-found', 'Mentorada não encontrada.');
  await _exigeAcessoMentoria(uid, request.auth?.token?.admin === true);

  const { nome, notionPageId: cachedPageId, notionSyncedAt } = docSnap.data();

  const NOTION_TOKEN = process.env.NOTION_TOKEN;
  const headers = {
    'Authorization': `Bearer ${NOTION_TOKEN}`,
    'Notion-Version': '2022-06-28',
    'Content-Type': 'application/json',
  };

  let notionPageId = cachedPageId || null;
  console.log(`[getMinhaJornada] uid=${uid} nome="${nome}" cachedPageId=${cachedPageId || 'null'}`);

  // Sem cache: busca pelo nome no Notion (mesma lógica do getNotionCRM)
  if (!notionPageId && nome) {
    console.log(`[getMinhaJornada] buscando página para "${nome}" (uid=${uid})`);
    const found = await buscarPaginaNotionPorNome(nome, headers);
    if (found) {
      notionPageId = found.id;
      console.log(`[getMinhaJornada] pageId descoberto e cacheado: ${notionPageId}`);
      await db.collection('mentoradas').doc(uid).update({ notionPageId }).catch(() => {});
    }
  }

  if (!notionPageId) {
    return { encontros: [], notionPageUrl: null, syncedAt: null, semDados: true };
  }
  console.log(`[getMinhaJornada] lendo blocos do pageId: ${notionPageId}`);

  // Lê blocos da página (com paginação)
  const blocks = [];
  let cursor   = undefined;
  do {
    const url = `https://api.notion.com/v1/blocks/${notionPageId}/children?page_size=100`
      + (cursor ? `&start_cursor=${cursor}` : '');
    const res = await fetch(url, { headers });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      // pageId stale — limpa cache
      await db.collection('mentoradas').doc(uid).update({ notionPageId: null }).catch(() => {});
      throw new HttpsError('internal', `Notion falhou: ${err.message || res.status}. Peça à Flávia para sincronizar.`);
    }
    const page = await res.json();
    blocks.push(...(page.results || []));
    cursor = page.has_more ? page.next_cursor : undefined;
  } while (cursor);

  // Expande heading/toggle recursivamente: os encontros podem ser heading_2 toggleáveis,
  // e as seções internas (materiais, lições) podem ser heading_3 toggleáveis dentro deles.
  // Processa em profundidade para garantir que todos os níveis sejam expandidos.
  const expandedBlocks = [];
  const queue = [...blocks];
  while (queue.length) {
    const block = queue.shift();
    expandedBlocks.push(block);
    if (block.has_children &&
        (block.type === 'heading_1' || block.type === 'heading_2' || block.type === 'heading_3' ||
         block.type === 'toggle' || block.type === 'callout')) {
      const childRes = await fetch(
        `https://api.notion.com/v1/blocks/${block.id}/children?page_size=100`, { headers });
      if (childRes.ok) {
        const childPage = await childRes.json();
        const children = childPage.results || [];
        queue.unshift(...children);
      }
    }
  }

  // Parseia encontros — retorna TODOS com alinhamentos, lições e materiais
  const encontros     = [];
  let encontroAtual   = null;
  let emSecao         = null; // 'alinhamentos' | 'licao' | 'materiais' | null
  let mapaUrl         = null;
  let gravacaoUrl     = null;
  let alinhamentos    = [];
  let licoesPendentes = [];
  let licoesFeitas    = [];
  let materiais       = [];

  const pushEncontro = () => {
    if (encontroAtual) {
      encontros.push({ ...encontroAtual, mapaUrl, gravacaoUrl, alinhamentos, licoesPendentes, licoesFeitas, materiais });
    }
  };

  for (const block of expandedBlocks) {
    const type = block.type;

    if (type === 'heading_2') {
      const text  = getRichText(block.heading_2?.rich_text);
      const match = text.match(/Encontro\s+(\d+)\s*[|\\]\s*(.+?)\s*[|\\]\s*(.+)/i);
      if (match) {
        pushEncontro();
        encontroAtual   = { numero: parseInt(match[1], 10), tema: match[2].trim(), data: match[3].trim() };
        emSecao         = null;
        mapaUrl         = null; gravacaoUrl = null;
        alinhamentos    = []; licoesPendentes = []; licoesFeitas = []; materiais = [];
      }
      continue;
    }

    if (!encontroAtual) continue;

    if (type === 'heading_3' || type === 'toggle') {
      const text = getRichText(block[type]?.rich_text);
      if      (/alinhamento/i.test(text))                                                   emSecao = 'alinhamentos';
      else if (/li[çc][õaã]o?.*casa|compromisso/i.test(text))                              emSecao = 'licao';
      else if (/materi[ao]|recurso|entregáv|entregav|link|documento|arquivo/i.test(text))     emSecao = 'materiais';
      else                                                                                   emSecao = null;
      continue;
    }

    if (type === 'divider') { emSecao = null; continue; }

    // Paragraphs sem seção definida (logo após o heading do encontro) → links de mapa/gravação
    if (type === 'paragraph' && emSecao === null) {
      const rt   = block.paragraph?.rich_text || [];
      const text = getRichText(rt);
      const url  = getFirstHref(rt);
      if (url) {
        if (/mapa mental/i.test(text)) mapaUrl = url;
        else if (/grava[çc][aã]o/i.test(text)) gravacaoUrl = url;
      }
      continue;
    }

    if (type === 'bulleted_list_item' && emSecao === 'alinhamentos') {
      const text = getRichText(block.bulleted_list_item?.rich_text).trim();
      if (text) alinhamentos.push(text);
      continue;
    }

    if (type === 'to_do' && emSecao === 'licao') {
      const texto   = getRichText(block.to_do?.rich_text).trim();
      const checked = block.to_do?.checked === true;
      if (texto) {
        if (checked) licoesFeitas.push({ id: block.id, texto });
        else         licoesPendentes.push({ id: block.id, texto });
      }
      continue;
    }

    if (emSecao === 'materiais') {
      if (type === 'bulleted_list_item' || type === 'numbered_list_item') {
        const rt   = block[type]?.rich_text || [];
        const text = getRichText(rt).trim();
        const url  = getFirstHref(rt);
        if (text) materiais.push({ texto: text, url: url || null });
      } else if (type === 'paragraph') {
        const rt   = block.paragraph?.rich_text || [];
        const text = getRichText(rt).trim();
        const url  = getFirstHref(rt);
        if (text || url) materiais.push({ texto: text || url, url: url || null });
      } else if (type === 'bookmark') {
        const b    = block.bookmark;
        const text = getRichText(b?.caption).trim() || b?.url || 'Link';
        if (b?.url) materiais.push({ texto: text, url: b.url });
      } else if (type === 'link_preview' || type === 'embed') {
        const url = block[type]?.url;
        if (url) materiais.push({ texto: url, url });
      } else if (type === 'file') {
        const f    = block.file;
        const text = getRichText(f?.caption).trim() || 'Arquivo';
        const url  = f?.type === 'external' ? f.external?.url : f?.file?.url;
        if (url) materiais.push({ texto: text, url, arquivo: true });
      } else if (type === 'pdf') {
        const p    = block.pdf;
        const text = getRichText(p?.caption).trim() || 'PDF';
        const url  = p?.type === 'external' ? p.external?.url : p?.file?.url;
        if (url) materiais.push({ texto: text, url, arquivo: true });
      }
      continue;
    }
  }

  pushEncontro();

  console.log(`[getMinhaJornada] total de blocos: ${blocks.length}, encontros parseados: ${encontros.length}`);

  // Ordena do mais recente para o mais antigo
  encontros.sort((a, b) => b.numero - a.numero);

  const pageUrl = `https://notion.so/${notionPageId.replace(/-/g, '')}`;
  const syncedAt = notionSyncedAt?.toDate?.()?.toISOString?.() || null;

  return { encontros, notionPageUrl: pageUrl, syncedAt };
});

/**
 * Marca ou desmarca uma lição de casa no Notion (PATCH to_do block).
 */
exports.marcarLicaoCasa = onCall({ secrets: [sNotion] }, async (request) => {
  const auth = requireAuth(request);
  const uid  = request.data?.uid || auth.uid;
  requireSelfOrAdmin(request, uid);

  const { blockId, checked } = request.data;
  if (!blockId || typeof checked !== 'boolean') {
    throw new HttpsError('invalid-argument', 'blockId e checked são obrigatórios.');
  }

  const NOTION_TOKEN = process.env.NOTION_TOKEN;
  const res = await fetch(`https://api.notion.com/v1/blocks/${blockId}`, {
    method: 'PATCH',
    headers: {
      'Authorization': `Bearer ${NOTION_TOKEN}`,
      'Notion-Version': '2022-06-28',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ to_do: { checked } }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new HttpsError('internal', `Notion falhou: ${err.message || res.status}`);
  }

  return { ok: true };
});

// ─── CLUBE TRILOGIA ───────────────────────────────────────────────────────────

/**
 * Retorna todos os itens publicados no Clube, ordenados por ordem asc, data desc.
 * Qualquer usuária logada com assinaturaClube: true pode chamar.
 */
// Dispara banner (via getDashboardHome/clubeUltimoAviso) + e-mail pras
// mentoradas com Clube ativo, toda vez que um item novo entra em
// clubeContent. Roda em background (fire-and-forget) a partir de
// saveClubeItem — não bloqueia a resposta do admin. Só dispara em criação,
// nunca em edição de item existente (achado 04/09/2026, Flávia: "disparar
// banner e e-mail toda vez que eu colocar conteúdo novo no clube e somente
// para as ativas nele").
async function notificarNovoConteudoClube(item) {
  const mentoradas = await getAtivasClube();
  let enviados = 0, erros = 0;
  for (const m of mentoradas) {
    if (!m.email) continue;
    try {
      await sendEmail({
        to:      m.email,
        subject: `Novidade no Clube: ${item.titulo}`,
        html:    emailNovoConteudoClube(_nomeTratamento(m), item),
      });
      enviados++;
    } catch (err) {
      console.error(`[notificarNovoConteudoClube] Erro ao enviar para ${m.email}:`, err.message);
      erros++;
    }
  }
  console.log(`[notificarNovoConteudoClube] item=${item.id} enviados=${enviados} erros=${erros}`);
}

exports.getClubeContent = onCall({}, async (request) => {
  const auth = requireAuth(request);

  const docSnap = await db.collection('mentoradas').doc(auth.uid).get();
  if (!docSnap.exists || !docSnap.data().assinaturaClube) {
    throw new HttpsError('permission-denied', 'Acesso ao Clube não autorizado.');
  }

  // Busca sem orderBy composto (evita exigência de índice) e ordena em memória
  const snap = await db.collection('clubeContent').get();
  const itens = snap.docs.map(d => ({ id: d.id, ...d.data() }));
  itens.sort((a, b) => {
    const ordemDiff = (a.ordem ?? 0) - (b.ordem ?? 0);
    if (ordemDiff !== 0) return ordemDiff;
    // data desc como desempate
    return (b.data || '').localeCompare(a.data || '');
  });
  return itens;
});

/**
 * Cria ou atualiza um item em clubeContent. Somente admin.
 * Campos obrigatórios: tipo, titulo, url, data.
 */
exports.saveClubeItem = onCall({ secrets: SECRETS_EMAIL }, async (request) => {
  requireAdmin(request);
  const { id, tipo, titulo, url, data, descricao, ordem } = request.data;

  if (!tipo || !titulo || !url || !data) {
    throw new HttpsError('invalid-argument', 'tipo, titulo, url e data são obrigatórios.');
  }
  if (!['gravacao', 'documento', 'agenda'].includes(tipo)) {
    throw new HttpsError('invalid-argument', 'tipo deve ser gravacao, documento ou agenda.');
  }

  const payload = {
    tipo,
    titulo,
    url,
    data,
    descricao: descricao || '',
    ordem:     typeof ordem === 'number' ? ordem : 0,
  };

  if (id) {
    await db.collection('clubeContent').doc(id).set(payload, { merge: true });
    return { ok: true, id };
  } else {
    payload.criadoEm = admin.firestore.FieldValue.serverTimestamp();
    const ref = await db.collection('clubeContent').add(payload);

    // Aviso automático de conteúdo novo — grava o "último aviso" pra
    // getDashboardHome expor como banner (dispensável, mesmo padrão dos
    // outros notif-cards da home) e dispara os e-mails em background.
    db.collection('config').doc('clubeUltimoAviso').set({
      itemId: ref.id, tipo, titulo, descricao: descricao || '', url,
      criadoEm: admin.firestore.FieldValue.serverTimestamp(),
    }).catch(e => console.warn(`[saveClubeItem] Falha ao salvar clubeUltimoAviso: ${e.message}`));
    notificarNovoConteudoClube({ id: ref.id, tipo, titulo, descricao: descricao || '', url })
      .catch(e => console.error(`[saveClubeItem] Falha ao notificar novo conteúdo do Clube: ${e.message}`));

    return { ok: true, id: ref.id };
  }
});

/**
 * Deleta um item de clubeContent. Somente admin.
 */
exports.deleteClubeItem = onCall({}, async (request) => {
  requireAdmin(request);
  const { id } = request.data;
  if (!id) throw new HttpsError('invalid-argument', 'id é obrigatório.');
  await db.collection('clubeContent').doc(id).delete();
  return { ok: true };
});

// ─── CRM Pipeline ─────────────────────────────────────────────────────────────

/**
 * Retorna todos os leads da coleção `leads`, ordenados por atualizadoEm desc.
 * Filtros opcionais: segmento, estagio, origem.
 * Inclui campo calculado `diasSemContato`.
 */

// ─── ANALYTICS DE ENGAJAMENTO ─────────────────────────────────────────────────

/**
 * Retorna os dados de engajamento de uma mentorada (acumulado + últimos 3 meses).
 * Exclusivo para admin.
 */
// Junta o formato antigo (campo achatado "eventos.<nome>") com o novo (mapa
// aninhado eventos:{}) num único mapa eventos. Ver registrarEvento.
function _normalizarAnalytics(data) {
  if (!data) return data;
  const eventos = { ...(data.eventos && typeof data.eventos === 'object' ? data.eventos : {}) };
  const out = {};
  for (const [k, v] of Object.entries(data)) {
    if (k === 'eventos') continue;
    if (k.startsWith('eventos.') && typeof v === 'number') {
      const nome = k.slice(8);
      eventos[nome] = (eventos[nome] || 0) + v;
    } else {
      out[k] = v;
    }
  }
  out.eventos = eventos;
  return out;
}

exports.getAnalytics = onCall({}, async (request) => {
  requireAdmin(request);
  const { uid } = request.data;
  if (!uid) throw new HttpsError('invalid-argument', 'uid obrigatório.');

  const base = db.collection('mentoradas').doc(uid).collection('analytics');
  const [geralSnap, mesesSnap] = await Promise.all([
    base.doc('geral').get(),
    base.orderBy('mes', 'desc').limit(3).get(),
  ]);

  return {
    geral:  geralSnap.exists ? _normalizarAnalytics(geralSnap.data()) : null,
    meses:  mesesSnap.docs
      .filter(d => d.id !== 'geral')
      .map(d => _normalizarAnalytics({ mes: d.id, ...d.data() })),
  };
});

exports.getLeads = onCall({}, async (request) => {
  requireAdmin(request);
  const { segmento, estagio, origem } = request.data || {};

  const snap = await db.collection('leads').orderBy('atualizadoEm', 'desc').get();
  const hoje = new Date();
  hoje.setHours(0, 0, 0, 0);

  let leads = snap.docs.map(doc => {
    const d = doc.data();
    let diasSemContato = null;
    if (d.ultimoContato) {
      const uc = new Date(d.ultimoContato + 'T00:00:00');
      diasSemContato = Math.floor((hoje - uc) / (1000 * 60 * 60 * 24));
    }
    return {
      id: doc.id,
      ...d,
      criadoEm:     d.criadoEm?.toDate?.()?.toISOString()     || null,
      atualizadoEm: d.atualizadoEm?.toDate?.()?.toISOString() || null,
      diasSemContato,
    };
  });

  if (segmento) leads = leads.filter(l => l.segmento === segmento);
  if (estagio)  leads = leads.filter(l => l.estagio  === estagio);
  if (origem)   leads = leads.filter(l => l.origem   === origem);

  return leads;
});

/**
 * Cria um novo lead. Campos obrigatórios: nome, estagio, segmento.
 */
exports.saveLead = onCall({}, async (request) => {
  requireAdmin(request);
  const { nome, estagio, segmento, ...resto } = request.data || {};
  if (!nome)     throw new HttpsError('invalid-argument', 'nome é obrigatório.');
  if (!estagio)  throw new HttpsError('invalid-argument', 'estagio é obrigatório.');
  if (!segmento) throw new HttpsError('invalid-argument', 'segmento é obrigatório.');

  const agora = admin.firestore.FieldValue.serverTimestamp();
  const ref = await db.collection('leads').add({
    nome, estagio, segmento, ...resto,
    criadoEm:     agora,
    atualizadoEm: agora,
  });
  return { ok: true, id: ref.id };
});

/**
 * Atualiza campos de um lead existente. Sempre atualiza atualizadoEm.
 */
exports.updateLead = onCall({}, async (request) => {
  requireAdmin(request);
  const { id, ...campos } = request.data || {};
  if (!id) throw new HttpsError('invalid-argument', 'id é obrigatório.');

  await db.collection('leads').doc(id).update({
    ...campos,
    atualizadoEm: admin.firestore.FieldValue.serverTimestamp(),
  });
  return { ok: true };
});

/**
 * Deleta um lead pelo id.
 */
exports.deleteLead = onCall({}, async (request) => {
  requireAdmin(request);
  const { id } = request.data || {};
  if (!id) throw new HttpsError('invalid-argument', 'id é obrigatório.');
  await db.collection('leads').doc(id).delete();
  return { ok: true };
});

exports.bulkImportLeads = onCall({}, async (request) => {
  requireAdmin(request);
  const { leads } = request.data || {};
  if (!Array.isArray(leads) || !leads.length) throw new HttpsError('invalid-argument', 'leads deve ser array não-vazio.');
  if (leads.length > 500) throw new HttpsError('invalid-argument', 'Máximo de 500 leads por importação.');
  const agora = admin.firestore.FieldValue.serverTimestamp();
  const batch = db.batch();
  for (const lead of leads) {
    const ref = db.collection('leads').doc();
    batch.set(ref, { ...lead, criadoEm: agora, atualizadoEm: agora });
  }
  await batch.commit();
  return { ok: true, count: leads.length };
});

// ─── Sync Diagnóstico ─────────────────────────────────────────────────────────
// Lê a planilha do diagnóstico, deduplica por WhatsApp e importa leads novos.
// 15/10/2026: a planilha antiga (12Bl-tas…, pública por link) foi excluída e
// o botão passou a dar "Erro ao ler planilha: 410". A nova não tem link
// público (tem nome/e-mail/WhatsApp de leads, LGPD): só a Flávia e a conta
// de serviço do dashboard (leitura) acessam, e a leitura vai pela Sheets API.
const DIAGNOSTICO_SHEET_ID = '18S_2Ue6ml9tU4PKi4HZ5g-xnc3ZhrsPWQn33eQEdMS0';

function parseCSVLine(line) {
  const result = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') { inQuotes = !inQuotes; }
    else if (c === ',' && !inQuotes) { result.push(field.trim()); field = ''; }
    else { field += c; }
  }
  result.push(field.trim());
  return result;
}

function normalizarTelefone(tel) {
  return (tel || '').replace(/\D/g, '');
}

function mapProdutoDiagnostico(produtoIndicado) {
  const p = (produtoIndicado || '').toLowerCase();
  if (p.includes('mentoria') || p.includes('sessão') || p.includes('sessao') || p.includes('diagnóstico') || p.includes('diagnostico')) return 'Mentoria Trilogia R$4.700';
  if (p.includes('jornada'))  return 'Jornada Domine R$197';
  if (p.includes('combo'))    return 'Combo Dashboard + Clube R$97/mês';
  if (p.includes('clube'))    return 'Clube Trilogia (Fundadoras R$67/mês)';
  if (p.includes('dashboard') && !p.includes('combo')) return 'Dashboard Trilogia R$67/mês';
  if (p.includes('mapa'))     return 'Mapa da Reserva R$67';
  if (p.includes('reserva'))  return 'Reserva que Rende R$247';
  if (p.includes('raio'))     return 'Raio-X Financeiro R$67';
  return '';
}

// Chave secreta para o webhook de diagnóstico — armazenada no Secret Manager.

// Lógica compartilhada de sync — usada tanto pelo onCall quanto pelo webhook HTTP.
async function runSyncDiagnostico() {
  // Primeira aba, da linha 2 em diante (linha 1 é o cabeçalho).
  const rows = (await new SheetsClient(DIAGNOSTICO_SHEET_ID).read('A2:Q'))
    .map(r => r.map(c => String(c ?? '').trim()));
  if (!rows.length) return { ok: true, count: 0, msg: 'Planilha vazia.' };
  // Colunas: [0]Data [1]Nome [2]Email [3]WhatsApp [4]Perfil [5]Renda [6]Investimento [7]Produto [8]Origem

  const existingSnap = await db.collection('leads').get();
  const existingPhones = new Set(
    existingSnap.docs
      .map(d => normalizarTelefone(d.data().whatsapp))
      .filter(p => p.length >= 8)
  );

  const agora = admin.firestore.FieldValue.serverTimestamp();
  const batch = db.batch();
  let count = 0;

  for (const row of rows) {
    const tel = normalizarTelefone(row[3]);
    if (!row[1] || !tel) continue;
    if (tel.length >= 8 && existingPhones.has(tel)) continue;

    const notas = [
      row[4] ? `Perfil: ${row[4]}` : '',
      row[5] ? `Renda: ${row[5]}` : '',
      row[6] ? `Investimento: ${row[6]}` : '',
      row[2] ? `Email: ${row[2]}` : '',
    ].filter(Boolean).join(' | ');

    const ref = db.collection('leads').doc();
    batch.set(ref, {
      nome:         row[1],
      whatsapp:     row[3],
      origem:       'Diagnóstico',
      produtoAlvo:  mapProdutoDiagnostico(row[7]),
      estagio:      'Novo',
      segmento:     'pipeline',
      probabilidade: 10,
      notas,
      criadoEm:     agora,
      atualizadoEm: agora,
    });
    existingPhones.add(tel);
    count++;
  }

  if (count > 0) await batch.commit();
  return { ok: true, count };
}

// Chamado pelo admin.html (requer autenticação Firebase admin)
exports.syncDiagnostico = onCall({ secrets: [sSA] }, async (request) => {
  requireAdmin(request);
  try {
    return await runSyncDiagnostico();
  } catch (err) {
    throw new HttpsError('internal', err.message);
  }
});

// Chamado pelo Apps Script (autenticação via chave secreta)
exports.syncDiagnosticoWebhook = onRequest({ secrets: [sDiagSecret, sSA] }, async (req, res) => {
  res.set('Access-Control-Allow-Origin', '*');
  if (req.method === 'OPTIONS') {
    res.set('Access-Control-Allow-Methods', 'POST');
    res.set('Access-Control-Allow-Headers', 'Content-Type');
    res.status(204).send('');
    return;
  }
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  // Comparação timing-safe (mesmo padrão do kiwifyWebhook) — evita vazar,
  // por tempo de resposta, quantos caracteres do secret o chamador acertou.
  // Hash os dois lados antes de comparar: assim os buffers têm sempre o
  // mesmo tamanho (32 bytes), sem precisar ramificar por tamanho do input.
  const crypto = require('crypto');
  const secret = String(req.body?.secret || '');
  const secretEsperado = sDiagSecret.value();
  const hashRecebido  = crypto.createHash('sha256').update(secret).digest();
  const hashEsperado  = crypto.createHash('sha256').update(secretEsperado).digest();
  if (!crypto.timingSafeEqual(hashRecebido, hashEsperado)) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }
  try {
    const result = await runSyncDiagnostico();
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * backupFirestore: exporta o Firestore inteiro para o Cloud Storage, todo
 * domingo às 02h (Sao_Paulo).
 *
 * Corrigido na auditoria de segurança de 01/10/2026: desde junho a função
 * apontava para gs://trilogia-dashboard.appspot.com, bucket que não existe
 * neste projeto (o padrão daqui é .firebasestorage.app), e não tinha o
 * secret do Gmail, então a falha nunca chegava por e-mail. Agora: bucket
 * próprio de backup (com regra de retenção de 90 dias, configurada no
 * Console), acompanha a operação de export até o fim e alerta por e-mail
 * se der erro.
 *
 * Pré-requisitos (1x, via gcloud; ver auditoria-seguranca-2026-10.md):
 *   - bucket gs://trilogia-dashboard-backups (já existia, criado em
 *     10/07/2026 pra um snapshot manual avulso) com regra de retenção de
 *     90 dias aplicada em 01/10/2026. Tentei um bucket novo em
 *     southamerica-east1 primeiro, mas o Firestore recusou: o banco deste
 *     projeto é multi-região "nam5" (EUA), e exportDocuments só aceita
 *     bucket em "us" ou "us-centralN" — por isso o bucket de julho já
 *     estava em US, não foi escolha arbitrária de quem criou.
 *   - roles/datastore.importExportAdmin para a service account da função
 *   - roles/storage.admin no bucket para o agente de serviço do Firestore
 */
const BACKUP_BUCKET = 'gs://trilogia-dashboard-backups';

exports.backupFirestore = onSchedule(
  { schedule: '0 2 * * 0', timeZone: 'America/Sao_Paulo', timeoutSeconds: 540, secrets: [sGmail] },
  comMonitoramento('backupFirestore', async () => {
    const { GoogleAuth } = require('google-auth-library');
    const auth   = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/cloud-platform'] });
    const client = await auth.getClient();
    const token  = await client.getAccessToken();
    const headers = { 'Authorization': `Bearer ${token.token}`, 'Content-Type': 'application/json' };

    const date   = new Date().toISOString().slice(0, 10);
    const prefix = `${BACKUP_BUCKET}/firestore-backups/${date}`;

    const res = await fetch(
      'https://firestore.googleapis.com/v1/projects/trilogia-dashboard/databases/(default):exportDocuments',
      { method: 'POST', headers, body: JSON.stringify({ outputUriPrefix: prefix }) }
    );
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(`Firestore export falhou ao iniciar: ${JSON.stringify(err)}`);
    }
    const op = await res.json();
    console.log(`[backupFirestore] Export iniciado para ${prefix}:`, op.name);

    // Acompanha a operação: o export é assíncrono e um erro de permissão ou
    // bucket só aparece aqui, não na resposta acima.
    const limite = Date.now() + 8 * 60 * 1000;
    while (Date.now() < limite) {
      await new Promise(r => setTimeout(r, 20000));
      const st = await fetch(`https://firestore.googleapis.com/v1/${op.name}`, { headers });
      const dados = await st.json().catch(() => ({}));
      if (dados.done) {
        if (dados.error) throw new Error(`Firestore export falhou: ${JSON.stringify(dados.error)}`);
        console.log(`[backupFirestore] ✅ Export concluído em ${prefix}`);
        return;
      }
    }
    throw new Error(`Firestore export não terminou em 8 minutos (operação ${op.name}). Conferir no Console.`);
  })
);

// ─── WHATSAPP CRM (zapiWebhookCRM) ─────────────────────────────────────────────
// Ver dashboard/WHATSAPP_SPEC.md. Instância A (mesma da esteira pós-venda, já
// conectada) recebe mensagem de lead/desconhecido. Fluxo B (lead conhecido,
// bate por telefone em leads.whatsapp): grava em leads/{id}/mensagens,
// promove Novo → Conexão automaticamente (única promoção automática do
// pipeline). Fluxo C (desconhecido): não vira lead sozinho — cai em
// mensagens_nao_triadas, fila de triagem manual no Pipeline. Retomado em
// 16/09/2026 (pedido Flávia) — só a parte de CRM; o Fluxo A (mentorada
// lançar orçamento por WhatsApp) depende do número/instância B, ainda não
// provisionados (seção 0 da spec). getMensagensLead/enviarMensagemLead/
// marcarMensagensLidas/getMensagensNaoTriadas/converterParaLead/
// descartarMensagemNaoTriada + UI no admin.html seguem como próximo passo,
// depois de confirmar que as mensagens estão chegando (ordem sugerida na spec).
exports.zapiWebhookCRM = onRequest(
  { cors: false, secrets: [sZapiWebhookTokenCRM, 'GMAIL_APP_PASSWORD'] },
  async (req, res) => {
    if (req.method !== 'POST') { res.status(405).send('Method Not Allowed'); return; }

    // Comparação timing-safe via hash, mesmo padrão do syncDiagnosticoWebhook
    // (auditoria de segurança 01/10/2026, item 8). O token segue na query
    // string porque a Z-API não assina webhook nem envia header próprio.
    const tokenEsperado = sZapiWebhookTokenCRM.value();
    const _hashTok = (s) => require('crypto').createHash('sha256').update(String(s || '')).digest();
    if (!tokenEsperado || !require('crypto').timingSafeEqual(_hashTok(req.query.token), _hashTok(tokenEsperado))) {
      console.warn('[zapiWebhookCRM] Token inválido ou ausente.');
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    try {
      const body = req.body || {};
      if (body.fromMe === true)  { res.status(200).send('ignored: fromMe');  return; }
      if (body.isGroup === true) { res.status(200).send('ignored: group');   return; }
      const texto = body.text?.message;
      if (!texto) { res.status(200).send('ignored: no text'); return; }

      // Idempotência — mesmo princípio do kiwifyWebhook, mas por messageId em
      // vez de HMAC (Z-API não assina os webhooks recebidos).
      const messageId = body.messageId || body.id || null;
      if (messageId) {
        const eventoRef = db.collection('zapiEventosProcessados').doc(String(messageId));
        const eventoSnap = await eventoRef.get();
        if (eventoSnap.exists) { res.status(200).send('ok: duplicate'); return; }
        await eventoRef.set({
          processadoEm: admin.firestore.FieldValue.serverTimestamp(),
          origem: 'crm',
        });
      }

      const telefoneRemetente = normalizarTelefone(body.phone || body.from || '');
      if (!telefoneRemetente) { res.status(200).send('ignored: no phone'); return; }

      try {
        await checkRateLimit(telefoneRemetente, 'zapiWebhookCRM', 20, 60 * 1000);
      } catch (e) {
        console.warn(`[zapiWebhookCRM] Rate limit atingido para ${telefoneRemetente}.`);
        res.status(200).send('ok: rate-limited');
        return;
      }

      // Fluxo B — bate com um lead existente por telefone
      const leadsSnap = await db.collection('leads')
        .where('whatsapp', '==', telefoneRemetente)
        .limit(1)
        .get();

      if (!leadsSnap.empty) {
        const leadDoc = leadsSnap.docs[0];
        await leadDoc.ref.collection('mensagens').add({
          direcao: 'recebida',
          texto,
          timestamp: admin.firestore.FieldValue.serverTimestamp(),
          lida: false,
          zapiMessageId: messageId || null,
        });

        const atualizacao = {
          ultimoContato: admin.firestore.FieldValue.serverTimestamp(),
          ultimaMensagemEm: admin.firestore.FieldValue.serverTimestamp(),
          mensagensNaoLidas: admin.firestore.FieldValue.increment(1),
        };
        if (leadDoc.data().estagio === 'Novo') atualizacao.estagio = 'Conexão';
        await leadDoc.ref.update(atualizacao);

        res.status(200).send('ok: fluxo-b');
        return;
      }

      // Fluxo C — número desconhecido: não vira lead sozinho, cai na fila de
      // triagem. Atualiza o pendente existente (mesmo telefone) em vez de
      // duplicar, se a pessoa mandar mais de uma mensagem antes de ser triada.
      const pendenteSnap = await db.collection('mensagens_nao_triadas')
        .where('telefone', '==', telefoneRemetente)
        .where('status', '==', 'pendente')
        .limit(1)
        .get();

      if (!pendenteSnap.empty) {
        await pendenteSnap.docs[0].ref.update({ texto, zapiMessageId: messageId || null });
      } else {
        const expireAt = new Date();
        expireAt.setDate(expireAt.getDate() + 30);
        await db.collection('mensagens_nao_triadas').add({
          telefone: telefoneRemetente,
          texto,
          zapiMessageId: messageId || null,
          status: 'pendente',
          criadoEm: admin.firestore.FieldValue.serverTimestamp(),
          resolvidoEm: null,
          leadIdGerado: null,
          expireAt,
        });
      }

      res.status(200).send('ok: fluxo-c');
    } catch (err) {
      console.error('[zapiWebhookCRM] Erro:', err.message);
      await alertarErro('zapiWebhookCRM', err).catch(() => {});
      // 200 de propósito — evita que a Z-API reenvie em loop por um bug
      // nosso; o alerta por e-mail já avisa a Flávia.
      res.status(200).send('error-logged');
    }
  }
);

// ─── MODO CASAL (vínculo de contas) ────────────────────────────────────────────
// Ver dashboard/MODO_CASAL_SPEC.md. Fatia 1 (16/09/2026): mecânica de vínculo
// — convite, aceite, recusa, desvínculo. Sem consolidação de dado ainda
// (getDashboardCasal e afins ficam pra Fatia 2). Reaproveita o mesmo padrão
// de createMentorada pra criar a conta do parceiro (Auth + Sheet), numa
// coleção própria sem billing (contasParceiro), mesmo princípio de contasPJ.

/**
 * Retorna o estado do vínculo de casal do uid autenticado, seja ele
 * mentorada (uidA) ou parceiro (uidB/contasParceiro). Usado por index.html
 * (card de vínculo, do lado da mentorada) e vinculo.html (tela do parceiro).
 */
exports.getStatusVinculo = onCall({}, async (request) => {
  const auth = requireAuth(request);
  const uid = auth.uid;

  const [mentoradaSnap, parceiroSnap] = await Promise.all([
    db.collection('mentoradas').doc(uid).get(),
    db.collection('contasParceiro').doc(uid).get(),
  ]);

  let papel = null;
  let casalId = null;
  let lgpdAceite = null;
  let lgpdVersao = null;
  if (mentoradaSnap.exists) {
    papel = 'mentorada';
    casalId = mentoradaSnap.data().casalId || null;
  } else if (parceiroSnap.exists) {
    papel = 'parceiro';
    casalId = parceiroSnap.data().casalId || null;
    lgpdAceite = parceiroSnap.data().lgpdAceite || false;
    lgpdVersao = parceiroSnap.data().lgpdVersao || null;
  }

  if (!casalId) return { papel, casalId: null, casalStatus: null, outroNome: null, souQuemConvidou: false, lgpdAceite, lgpdVersao };

  const casalSnap = await db.collection('casais').doc(casalId).get();
  if (!casalSnap.exists) return { papel, casalId: null, casalStatus: null, outroNome: null, souQuemConvidou: false, lgpdAceite, lgpdVersao };

  const { uidA, uidB, status } = casalSnap.data();
  const uidOutro = uid === uidA ? uidB : uidA;
  const [snapOutroMentorada, snapOutroParceiro] = await Promise.all([
    db.collection('mentoradas').doc(uidOutro).get(),
    db.collection('contasParceiro').doc(uidOutro).get(),
  ]);
  const outroNome = snapOutroMentorada.exists
    ? snapOutroMentorada.data().nome
    : (snapOutroParceiro.exists ? snapOutroParceiro.data().nome : null);

  return { papel, casalId, casalStatus: status, outroNome, souQuemConvidou: uid === uidA, lgpdAceite, lgpdVersao };
});

/**
 * Mentorada convida o parceiro a vincular as contas. Cria a conta do
 * parceiro (Auth + contasParceiro + planilha própria) se o e-mail ainda não
 * existir, e abre o vínculo em `casais/{casalId}` como 'pendente' — nenhum
 * dado é consolidado até o parceiro aceitar (aceitarVinculo).
 */
exports.convidarParceiro = onCall({ secrets: SECRETS_ALL }, async (request) => {
  _limparCamposTexto(request.data, ['nomeParceiro']); // XSS no e-mail, auditoria 01/10/2026
  const auth = requireAuth(request);
  const uid = auth.uid;
  await _bloqueiaRaioX(request, uid); // plano Raio-X: Modo Casal fica de fora

  const { nomeParceiro: nomeParceiroBruto, emailParceiro } = request.data || {};
  if (!nomeParceiroBruto || !emailParceiro) {
    throw new HttpsError('invalid-argument', 'nomeParceiro e emailParceiro são obrigatórios.');
  }
  const emailNorm = String(emailParceiro).trim().toLowerCase();
  if (!emailNorm.includes('@')) throw new HttpsError('invalid-argument', 'E-mail do parceiro inválido.');
  // Nome vai no e-mail enviado pelo Gmail da Flávia para um endereço
  // qualquer: só letras, espaços, apóstrofo e hífen (sem ponto, pra não
  // virar link tipo 'site.com'), até 80
  // caracteres (auditoria de segurança 01/10/2026, item 3).
  const nomeParceiro = String(nomeParceiroBruto).trim().replace(/\s+/g, ' ');
  if (nomeParceiro.length < 2 || nomeParceiro.length > 80 || !/^[\p{L}\p{M}' -]+$/u.test(nomeParceiro)) {
    throw new HttpsError('invalid-argument', 'Use só letras e espaços no nome do parceiro (até 80 caracteres).');
  }

  const mentoradaSnap = await db.collection('mentoradas').doc(uid).get();
  if (!mentoradaSnap.exists) throw new HttpsError('permission-denied', 'Só mentoradas podem convidar um parceiro.');
  const mentoradaData = mentoradaSnap.data();
  if (mentoradaData.casalId) {
    throw new HttpsError('already-exists', 'Você já tem um vínculo de casal em curso ou ativo.');
  }
  if (emailNorm === String(mentoradaData.email || '').toLowerCase()) {
    throw new HttpsError('invalid-argument', 'O e-mail do parceiro não pode ser o mesmo da sua conta.');
  }

  // Cada convite cria conta, planilha no Drive e manda e-mail pelo Gmail da
  // Flávia. Sem limite, convidar/desvincular em loop virava canal de spam
  // (auditoria de segurança 01/10/2026, item 3).
  try {
    await checkRateLimit(uid, 'convidarParceiro', 3, 24 * 60 * 60 * 1000);
  } catch (err) {
    if (err.code === 'resource-exhausted') {
      throw new HttpsError('resource-exhausted', 'Você atingiu o limite de 3 convites em 24 horas. Tente de novo amanhã.');
    }
    throw err;
  }

  let userRecord = null;
  try {
    userRecord = await admin.auth().getUserByEmail(emailNorm);
  } catch (err) {
    if (err.code !== 'auth/user-not-found') {
      throw new HttpsError('internal', `Erro ao verificar e-mail: ${err.message}`);
    }
  }

  let uidParceiro;
  let contaNova = false;
  let linkSenha = null;

  if (userRecord) {
    uidParceiro = userRecord.uid;
    const parceiroSnap = await db.collection('contasParceiro').doc(uidParceiro).get();
    if (!parceiroSnap.exists) {
      throw new HttpsError('failed-precondition', 'Esse e-mail já tem uma conta no Dashboard que não é de parceiro. Fale com o suporte.');
    }
    if (parceiroSnap.data().casalId) {
      throw new HttpsError('already-exists', 'Esse e-mail já está vinculado a outro casal.');
    }
  } else {
    try {
      userRecord = await admin.auth().createUser({
        email: emailNorm,
        displayName: nomeParceiro,
        password: gerarSenhaTemporaria(),
        emailVerified: false,
      });
    } catch (err) {
      if (err.code === 'auth/email-already-exists') {
        throw new HttpsError('already-exists', 'Já existe uma conta com esse e-mail.');
      }
      throw new HttpsError('internal', `Erro ao criar conta do parceiro: ${err.message}`);
    }
    uidParceiro = userRecord.uid;
    contaNova = true;

    let sheetId = null;
    try {
      sheetId = await provisionar(nomeParceiro, DRIVE_FOLDER_ID);
    } catch (err) {
      console.error(`[convidarParceiro] Falha ao criar planilha para ${emailNorm}:`, err.message);
      alertarErro('convidarParceiro (Drive OAuth2)', new Error(
        `Falha ao criar planilha do parceiro para ${emailNorm}: ${err.message}`
      )).catch(() => {});
    }

    await db.collection('contasParceiro').doc(uidParceiro).set({
      nome: nomeParceiro,
      email: emailNorm,
      casalId: null,
      criadoPor: uid,
      status: 'convidado',
      sheetId: sheetId || null,
      lgpdAceite: false,
      lgpdAceiteEm: null,
      criadoEm: admin.firestore.FieldValue.serverTimestamp(),
    });

    try {
      linkSenha = await admin.auth().generatePasswordResetLink(emailNorm, {
        url: 'https://dashboard.flaviaschusciman.com/login.html',
      });
    } catch (err) {
      console.error(`[convidarParceiro] Falha ao gerar link de senha para ${emailNorm}:`, err.message);
    }
  }

  const casalRef = db.collection('casais').doc();
  await casalRef.set({
    uidA: uid,
    uidB: uidParceiro,
    status: 'pendente',
    criadoEm: admin.firestore.FieldValue.serverTimestamp(),
    aceitoEm: null,
  });

  await db.collection('mentoradas').doc(uid).update({ casalId: casalRef.id });
  await db.collection('contasParceiro').doc(uidParceiro).update({ casalId: casalRef.id });

  try {
    await sendEmail({
      to: emailNorm,
      subject: contaNova
        ? `${mentoradaData.nome} te convidou pro Dashboard Trilogia Financeira`
        : `${mentoradaData.nome} quer vincular as contas no Dashboard Trilogia Financeira`,
      html: emailConviteParceiro(nomeParceiro, mentoradaData.nome, contaNova, linkSenha),
    });
  } catch (err) {
    console.error(`[convidarParceiro] Falha ao enviar e-mail de convite para ${emailNorm}:`, err.message);
  }

  return { casalId: casalRef.id, uidParceiro, contaNova };
});

/**
 * Parceiro aceita o vínculo. Só o próprio uidB do casal pode chamar.
 */
exports.aceitarVinculo = onCall({ secrets: [sGmail] }, async (request) => {
  const auth = requireAuth(request);
  const { casalId } = request.data || {};
  if (!casalId) throw new HttpsError('invalid-argument', 'casalId é obrigatório.');

  const casalRef = db.collection('casais').doc(casalId);
  const casalSnap = await casalRef.get();
  if (!casalSnap.exists) throw new HttpsError('not-found', 'Vínculo não encontrado.');
  const { uidA, uidB, status } = casalSnap.data();
  if (auth.uid !== uidB) throw new HttpsError('permission-denied', 'Só quem foi convidado pode aceitar este vínculo.');
  if (status !== 'pendente') throw new HttpsError('failed-precondition', 'Este vínculo já foi respondido.');

  const agora = admin.firestore.FieldValue.serverTimestamp();
  await Promise.all([
    casalRef.update({ status: 'ativo', aceitoEm: agora }),
    db.collection('contasParceiro').doc(uidB).update({ status: 'ativo' }),
  ]);

  const [mentoradaSnap, parceiroSnap] = await Promise.all([
    db.collection('mentoradas').doc(uidA).get(),
    db.collection('contasParceiro').doc(uidB).get(),
  ]);
  const nomeMentorada  = mentoradaSnap.exists ? mentoradaSnap.data().nome  : 'mentorada';
  const emailMentorada = mentoradaSnap.exists ? mentoradaSnap.data().email : null;
  const nomeParceiro   = parceiroSnap.exists  ? parceiroSnap.data().nome  : 'seu parceiro';

  if (emailMentorada) {
    sendEmail({
      to: emailMentorada,
      subject: `${nomeParceiro} aceitou o vínculo`,
      html: emailVinculoAceito(nomeMentorada, nomeParceiro),
    }).catch(err => console.error('[aceitarVinculo] Falha ao enviar e-mail:', err.message));
  }

  return { ok: true };
});

/**
 * Parceiro recusa o vínculo. Só o próprio uidB do casal pode chamar. Não
 * apaga a conta do parceiro — ela fica sem casalId, pronta pra um convite
 * futuro (dele mesmo ou de outra mentorada).
 */
exports.recusarVinculo = onCall({ secrets: [sGmail, sClientId, sClientSec, sRefresh] }, async (request) => {
  const auth = requireAuth(request);
  const { casalId } = request.data || {};
  if (!casalId) throw new HttpsError('invalid-argument', 'casalId é obrigatório.');

  const casalRef = db.collection('casais').doc(casalId);
  const casalSnap = await casalRef.get();
  if (!casalSnap.exists) throw new HttpsError('not-found', 'Vínculo não encontrado.');
  const { uidA, uidB, status } = casalSnap.data();
  if (auth.uid !== uidB) throw new HttpsError('permission-denied', 'Só quem foi convidado pode recusar este vínculo.');
  if (status !== 'pendente') throw new HttpsError('failed-precondition', 'Este vínculo já foi respondido.');

  await Promise.all([
    casalRef.update({ status: 'recusado' }),
    db.collection('mentoradas').doc(uidA).update({ casalId: admin.firestore.FieldValue.delete() }),
    db.collection('contasParceiro').doc(uidB).update({ casalId: admin.firestore.FieldValue.delete() }),
  ]);

  const [mentoradaSnap, parceiroSnap] = await Promise.all([
    db.collection('mentoradas').doc(uidA).get(),
    db.collection('contasParceiro').doc(uidB).get(),
  ]);
  const nomeMentorada  = mentoradaSnap.exists ? mentoradaSnap.data().nome  : 'mentorada';
  const emailMentorada = mentoradaSnap.exists ? mentoradaSnap.data().email : null;
  const nomeParceiro   = parceiroSnap.exists  ? parceiroSnap.data().nome  : 'seu parceiro';

  if (emailMentorada) {
    sendEmail({
      to: emailMentorada,
      subject: `${nomeParceiro} recusou o convite de vínculo`,
      html: emailVinculoRecusado(nomeMentorada, nomeParceiro),
    }).catch(err => console.error('[recusarVinculo] Falha ao enviar e-mail:', err.message));
  }

  // Conta criada só por causa do convite e nunca usada: apaga (LGPD).
  const contaApagada = await _apagarParceiroSeNuncaUsou(uidB, 'recusou_convite')
    .catch(err => { console.warn('[recusarVinculo] Falha ao apagar conta do parceiro:', err.message); return false; });

  return { ok: true, contaApagada };
});

/**
 * Desfaz um vínculo de casal, pendente ou ativo. Qualquer um dos dois lados
 * pode chamar, a qualquer momento, sem aprovação do outro — ou admin, a
 * pedido de suporte (MODO_CASAL_SPEC.md, seção 10.1), com botão dedicado em
 * admin.html. Não apaga dado de ninguém, só para de consolidar. Exceção:
 * convite ainda pendente cancelado pela mentorada, em que a conta do
 * parceiro nunca foi usada (sem aceite LGPD) e é apagada.
 */
exports.desvincular = onCall({ secrets: [sClientId, sClientSec, sRefresh] }, async (request) => {
  const auth = requireAuth(request);
  const { casalId } = request.data || {};
  if (!casalId) throw new HttpsError('invalid-argument', 'casalId é obrigatório.');

  const casalRef = db.collection('casais').doc(casalId);
  const casalSnap = await casalRef.get();
  if (!casalSnap.exists) throw new HttpsError('not-found', 'Vínculo não encontrado.');
  const { uidA, uidB, status } = casalSnap.data();

  const isAdmin = auth.token.admin === true;
  if (!isAdmin && auth.uid !== uidA && auth.uid !== uidB) {
    throw new HttpsError('permission-denied', 'Acesso negado.');
  }
  if (status === 'desvinculado') return { ok: true };

  await Promise.all([
    casalRef.update({ status: 'desvinculado' }),
    db.collection('mentoradas').doc(uidA).update({ casalId: admin.firestore.FieldValue.delete() }).catch(() => {}),
    db.collection('contasParceiro').doc(uidB).update({ casalId: admin.firestore.FieldValue.delete() }).catch(() => {}),
  ]);

  if (status === 'pendente') {
    await _apagarParceiroSeNuncaUsou(uidB, 'convite_cancelado')
      .catch(err => console.warn('[desvincular] Falha ao apagar conta do parceiro:', err.message));
  }

  return { ok: true };
});

/**
 * Apaga a conta de parceiro (Auth, contasParceiro com subcoleções e
 * planilha no Drive) quando ela nunca foi usada: sem aceite LGPD. A conta
 * é criada por convidarParceiro antes de o parceiro concordar com nada, e
 * antes desta mudança ficava guardada para sempre se o convite fosse
 * recusado, cancelado ou ignorado (auditoria de segurança 01/10/2026,
 * item 3). Parceiro que já aceitou os termos é titular de verdade e nunca
 * é apagado aqui.
 *
 * @returns {Promise<boolean>} true se apagou
 */
async function _apagarParceiroSeNuncaUsou(uidB, motivo) {
  if (!uidB) return false;
  const ref = db.collection('contasParceiro').doc(uidB);
  const snap = await ref.get();
  if (!snap.exists) return false;
  const dados = snap.data();
  if (dados.lgpdAceite === true || dados.casalId) return false;

  try {
    await admin.auth().deleteUser(uidB);
  } catch (err) {
    if (err.code !== 'auth/user-not-found') throw err;
  }
  if (dados.sheetId) {
    try { await deletePlanilha(dados.sheetId); } catch (err) {
      console.warn(`[_apagarParceiroSeNuncaUsou] Falha ao apagar planilha de ${uidB}:`, err.message);
    }
  }
  await db.recursiveDelete(ref);

  const expireAt = new Date();
  expireAt.setFullYear(expireAt.getFullYear() + 5);
  await db.collection('_lgpd_log').add({
    uid: uidB,
    acao: 'conta_parceiro_nao_usada_apagada',
    motivo,
    planilhaApagada: !!dados.sheetId,
    apagadoEm: admin.firestore.FieldValue.serverTimestamp(),
    expireAt,
  }).catch(() => {});
  return true;
}

/**
 * Expira convites de casal pendentes há mais de 30 dias: marca o vínculo
 * como 'expirado', libera a mentorada para convidar de novo e apaga a
 * conta do parceiro se nunca foi usada (auditoria de segurança
 * 01/10/2026, item 3). Filtra a data em memória pra não exigir índice
 * composto (status + criadoEm); o volume de convites pendentes é pequeno.
 */
exports.expirarConvitesParceiro = onSchedule(
  { schedule: '0 4 * * *', timeZone: 'America/Sao_Paulo', secrets: [sGmail, sClientId, sClientSec, sRefresh] },
  comMonitoramento('expirarConvitesParceiro', async () => {
    const limite = Date.now() - 30 * 24 * 60 * 60 * 1000;
    const snap = await db.collection('casais').where('status', '==', 'pendente').get();
    let expirados = 0;
    let contasApagadas = 0;
    for (const doc of snap.docs) {
      const { uidA, uidB, criadoEm } = doc.data();
      const criadoMs = criadoEm?.toMillis ? criadoEm.toMillis() : 0;
      if (!criadoMs || criadoMs > limite) continue;
      await doc.ref.update({ status: 'expirado', expiradoEm: admin.firestore.FieldValue.serverTimestamp() });
      await db.collection('mentoradas').doc(uidA).update({ casalId: admin.firestore.FieldValue.delete() }).catch(() => {});
      await db.collection('contasParceiro').doc(uidB).update({ casalId: admin.firestore.FieldValue.delete() }).catch(() => {});
      expirados++;
      if (await _apagarParceiroSeNuncaUsou(uidB, 'convite_expirado_30d')) contasApagadas++;
    }
    console.log(`[expirarConvitesParceiro] pendentes=${snap.size} expirados=${expirados} contasApagadas=${contasApagadas}`);
  })
);

/**
 * Admin (Fatia 5): lista todos os vínculos de casal (Modo Casal), com
 * nome/e-mail dos dois lados, pra dar visão geral no admin.html sem
 * precisar abrir mentorada por mentorada procurando quem tem casalId.
 * O desfazer de ofício já existe (desvincular aceita chamada de admin) —
 * isso só cobre a metade que faltava, "ver o vínculo". Ver
 * dashboard/MODO_CASAL_SPEC.md, seção 10.
 */
exports.listarCasais = onCall({}, async (request) => {
  requireAdmin(request);
  const snap = await db.collection('casais').orderBy('criadoEm', 'desc').limit(500).get();
  const casais = await Promise.all(snap.docs.map(async (doc) => {
    const { uidA, uidB, status, criadoEm, aceitoEm } = doc.data();
    const [snapA, snapB] = await Promise.all([
      db.collection('mentoradas').doc(uidA).get(),
      db.collection('contasParceiro').doc(uidB).get(),
    ]);
    return {
      casalId: doc.id,
      status,
      criadoEm: criadoEm || null,
      aceitoEm: aceitoEm || null,
      mentorada: { uid: uidA, nome: snapA.exists ? (snapA.data().nome || null) : null, email: snapA.exists ? (snapA.data().email || null) : null },
      parceiro:  { uid: uidB, nome: snapB.exists ? (snapB.data().nome || null) : null, email: snapB.exists ? (snapB.data().email || null) : null },
    };
  }));
  return casais;
});

// ─── MODO CASAL — Fatia 2 (leitura consolidada) ────────────────────────────
// Wrappers finos por cima da lógica interna de getDashboard/getOrcamento/
// getPatrimonio/getReservas — chama pros dois uids do casal em paralelo e
// soma. Nenhuma function existente muda de comportamento no caminho normal
// (self). Se um dos lados ainda não tem dado (ex: parceiro que ainda não
// usa as telas — Fatia 4), esse lado entra como zero/vazio em vez de
// derrubar a consolidação inteira.

/**
 * Fatia 3 (reforço): detecta pares de itens muito parecidos entre os dois
 * lados do casal (mesma classe/nome, valor igual ou próximo) que NÃO estão
 * marcados como `compartilhado` — sinal de que o mesmo bem/dívida pode ter
 * sido lançado duas vezes, uma vez por cada um. Não bloqueia nada, só avisa.
 */
function _detectarDuplicidadesProvaveis(itensA, itensB, campoChave, campoValor) {
  const normalizar = (s) => String(s || '').trim().toLowerCase();
  const avisos = [];
  for (const a of itensA) {
    if (a.compartilhado) continue;
    const chaveA = normalizar(a[campoChave]);
    const valorA = a[campoValor] || 0;
    if (!chaveA || valorA <= 0) continue;
    for (const b of itensB) {
      if (b.compartilhado) continue;
      const chaveB = normalizar(b[campoChave]);
      const valorB = b[campoValor] || 0;
      if (chaveA !== chaveB || valorB <= 0) continue;
      const diferenca = Math.abs(valorA - valorB);
      const maior = Math.max(valorA, valorB);
      if (diferenca === 0 || diferenca / maior <= 0.05) {
        avisos.push({ chave: a[campoChave], valorA, valorB });
      }
    }
  }
  return avisos;
}

async function _resolverCasalAtivo(request, casalId) {
  const auth = await requireSelfOrPartner(db, request, casalId);
  const casalSnap = await db.collection('casais').doc(casalId).get();
  if (!casalSnap.exists) throw new HttpsError('not-found', 'Vínculo não encontrado.');
  const { uidA, uidB, status } = casalSnap.data();
  if (status !== 'ativo') throw new HttpsError('failed-precondition', 'Vínculo não está ativo.');
  return { auth, uidA, uidB };
}

exports.getDashboardCasal = onCall({ secrets: SECRETS_SHEETS }, async (request) => {
  const { casalId } = request.data || {};
  if (!casalId) throw new HttpsError('invalid-argument', 'casalId é obrigatório.');
  const { auth, uidA, uidB } = await _resolverCasalAtivo(request, casalId);

  const opts = { callerUid: auth.uid, isAdmin: auth.token.admin === true };
  const [ladoA, ladoB] = await Promise.all([
    _buscarDashboard(uidA, opts).catch(() => null),
    _buscarDashboard(uidB, opts).catch(() => null),
  ]);

  const receita = (ladoA?.orcamento.receita || 0) + (ladoB?.orcamento.receita || 0);
  const despesa = (ladoA?.orcamento.despesa || 0) + (ladoB?.orcamento.despesa || 0);
  const ativos  = (ladoA?.patrimonio.ativos || 0) + (ladoB?.patrimonio.ativos || 0);
  const dividas = (ladoA?.patrimonio.dividas || 0) + (ladoB?.patrimonio.dividas || 0);
  const totalReservas =
    (ladoA?.reservas || []).reduce((s, r) => s + (r.acumulado || 0), 0) +
    (ladoB?.reservas || []).reduce((s, r) => s + (r.acumulado || 0), 0);

  return {
    orcamento:  { receita, despesa, sobra: receita - despesa },
    patrimonio: { ativos, dividas, pl: ativos - dividas },
    totalReservas,
    parceiroSemDados: !ladoB,
  };
});

exports.getOrcamentoCasal = onCall({ secrets: SECRETS_SHEETS }, async (request) => {
  const { casalId, mes, ano } = request.data || {};
  if (!casalId) throw new HttpsError('invalid-argument', 'casalId é obrigatório.');
  const { auth, uidA, uidB } = await _resolverCasalAtivo(request, casalId);

  const [itensA, itensB] = await Promise.all([
    _buscarItensOrcamento(uidA, mes, ano).catch(() => []),
    _buscarItensOrcamento(uidB, mes, ano).catch(() => []),
  ]);
  const marcar = (uid) => (item) => ({ ...item, _deQuem: uid === auth.uid ? 'eu' : 'parceiro' });
  return [...itensA.map(marcar(uidA)), ...itensB.map(marcar(uidB))];
});

exports.getPatrimonioCasal = onCall({ secrets: SECRETS_SHEETS }, async (request) => {
  const { casalId } = request.data || {};
  if (!casalId) throw new HttpsError('invalid-argument', 'casalId é obrigatório.');
  const { auth, uidA, uidB } = await _resolverCasalAtivo(request, casalId);

  const vazio = { ativos: [], dividas: [], corretoraPosicoes: [] };
  const [ladoA, ladoB] = await Promise.all([
    _buscarPatrimonioInterno(uidA).catch(() => vazio),
    _buscarPatrimonioInterno(uidB).catch(() => vazio),
  ]);
  // Fatia 3: item marcado como `compartilhado` (bem/dívida do casal, lançado
  // só de um lado) aparece como "casal" em vez de "voce"/"parceiro" — ver
  // dashboard/MODO_CASAL_SPEC.md.
  const marcar = (uid) => (item) => ({
    ...item,
    _deQuem: item.compartilhado ? 'compartilhado' : (uid === auth.uid ? 'eu' : 'parceiro'),
  });
  const duplicidades = {
    ativos:  _detectarDuplicidadesProvaveis(ladoA.ativos,  ladoB.ativos,  'classe', 'valor'),
    dividas: _detectarDuplicidadesProvaveis(ladoA.dividas, ladoB.dividas, 'nome',   'saldo'),
  };
  return {
    ativos:  [...ladoA.ativos.map(marcar(uidA)),  ...ladoB.ativos.map(marcar(uidB))],
    dividas: [...ladoA.dividas.map(marcar(uidA)), ...ladoB.dividas.map(marcar(uidB))],
    duplicidades,
  };
});

exports.getReservasCasal = onCall({ secrets: SECRETS_SHEETS }, async (request) => {
  const { casalId } = request.data || {};
  if (!casalId) throw new HttpsError('invalid-argument', 'casalId é obrigatório.');
  const { auth, uidA, uidB } = await _resolverCasalAtivo(request, casalId);

  const [resA, resB] = await Promise.all([
    _buscarReservasInterno(uidA).catch(() => []),
    _buscarReservasInterno(uidB).catch(() => []),
  ]);
  const marcar = (uid) => (r) => ({ ...r, _deQuem: uid === auth.uid ? 'eu' : 'parceiro' });
  return [...resA.map(marcar(uidA)), ...resB.map(marcar(uidB))];
});

// ─── WHATSAPP CLOUD API (WHATSAPP_CLOUD_SPEC.md, fases 2 e 3) ─────────────────
//
// Chave liga/desliga em config/whatsapp, no mesmo padrão do fechamento:
//   { modo: 'off' }                                    → nenhum envio
//   { modo: 'teste', telefonesTeste: ['11987654321'] } → só para esses números
//   { modo: 'on' }                                     → para quem tem whatsappOptIn
// Sem o documento, fica desligado. Nesta fatia só existe a leitura: nada envia.

async function _lerCfgWhatsapp() {
  try {
    const snap = await db.collection('config').doc('whatsapp').get();
    const c = snap.exists ? (snap.data() || {}) : {};
    const modo = ['off', 'teste', 'on'].includes(c.modo) ? c.modo : 'off';
    const telefonesTeste = (Array.isArray(c.telefonesTeste) ? c.telefonesTeste : [])
      .map(t => whatsappCloud.normalizarTelefone(t)).filter(Boolean);
    return { modo, telefonesTeste };
  } catch (err) {
    console.warn('[whatsapp] Falha ao ler config, seguindo desligado:', err.message);
    return { modo: 'off', telefonesTeste: [] };
  }
}

/** Se a config permite enviar para este telefone. O opt-in da pessoa é checado à parte. */
function _whatsappPermitido(cfg, telefone) {
  const tel = whatsappCloud.normalizarTelefone(telefone);
  if (!cfg || !tel) return false;
  if (cfg.modo === 'on') return true;
  if (cfg.modo === 'teste') return (cfg.telefonesTeste || []).includes(tel);
  return false;
}

// Ordem dos status de entrega: um "delivered" atrasado não rebaixa um "read".
const _WA_ORDEM_STATUS = { sent: 1, delivered: 2, read: 3, played: 3, failed: 9 };

const _waHash = (s) => require('crypto').createHash('sha256').update(String(s)).digest('hex').slice(0, 40);
const _waDocId = (id) => String(id).replace(/[\/.#\[\]]/g, '_').slice(0, 1400);

async function _waGravarStatus(st) {
  const ref = db.collection('whatsapp_envios').doc(_waDocId(st.id));
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const atual = snap.exists ? snap.data() : null;
    const ordemAtual = atual ? (_WA_ORDEM_STATUS[atual.status] || 0) : 0;
    const ordemNova = _WA_ORDEM_STATUS[st.status] || 0;
    const quando = st.timestamp ? admin.firestore.Timestamp.fromMillis(st.timestamp) : admin.firestore.FieldValue.serverTimestamp();
    const agoraTs = admin.firestore.FieldValue.serverTimestamp();
    if (!atual) {
      // uid e template são gravados por quem envia (fase 4). Status de um envio
      // que o Dashboard não registrou fica com uid/template nulos.
      tx.set(ref, {
        uid: null, template: null, idMensagem: st.id, status: st.status,
        erro: st.erro || null, statusEm: { [st.status]: quando },
        criadoEm: agoraTs, atualizadoEm: agoraTs,
      });
      return;
    }
    const upd = { idMensagem: st.id, [`statusEm.${st.status}`]: quando, atualizadoEm: agoraTs };
    if (ordemNova >= ordemAtual) upd.status = st.status;
    if (st.erro) upd.erro = st.erro;
    tx.update(ref, upd);
  });
  if (st.status === 'failed') {
    console.warn(`[whatsappWebhook] Falha de entrega para ${whatsappCloud.mascararTelefone(st.destinatario)}: código ${st.erro && st.erro.codigo}`);
  }
}

async function _waTratarMensagem(msg) {
  const telMask = whatsappCloud.mascararTelefone(msg.de);
  if (!msg.de) {
    console.log(`[whatsappWebhook] Mensagem de número fora do padrão BR (tipo ${msg.tipo}), ignorada.`);
    return;
  }
  try {
    await checkRateLimit(_waHash(msg.de), 'whatsappWebhook', 20, 60_000);
  } catch (e) {
    console.warn(`[whatsappWebhook] Rate limit atingido para ${telMask}.`);
    return;
  }

  if (!whatsappCloud.ehOptOut(msg.texto)) {
    // v1: só registra e ignora (registro de despesas por mensagem é a fase 5).
    console.log(`[whatsappWebhook] Mensagem recebida de ${telMask} (tipo ${msg.tipo}), ignorada.`);
    return;
  }

  // Localiza a mentorada pelo telefone normalizado. Poucas contas: varre só o
  // campo telefone (o número é gravado em formatos variados pelo admin).
  const snap = await db.collection('mentoradas').select('telefone', 'whatsappTelefone').get();
  const alvos = snap.docs.filter(d => {
    const x = d.data() || {};
    return [x.whatsappTelefone, x.telefone].some(t => t && whatsappCloud.normalizarTelefone(t) === msg.de);
  });
  if (!alvos.length) {
    console.log(`[whatsappWebhook] Opt-out de ${telMask} sem mentorada correspondente, ignorado.`);
    return;
  }
  const batch = db.batch();
  for (const d of alvos) {
    batch.update(d.ref, {
      whatsappOptIn: false,
      whatsappOptInEm: admin.firestore.FieldValue.serverTimestamp(),
      whatsappOptInOrigem: 'whatsapp_opt_out',
    });
    batch.set(d.ref.collection('whatsappConsentimentos').doc(), {
      optIn: false,
      em: admin.firestore.FieldValue.serverTimestamp(),
      origem: 'whatsapp_opt_out',
      versao: null,
      telefone: msg.de,
      texto: null,
    });
  }
  await batch.commit();
  console.log(`[whatsappWebhook] Opt-out registrado para ${telMask} (${alvos.length} conta(s)).`);
}

/**
 * Webhook da Cloud API da Meta.
 * URL: https://southamerica-east1-trilogia-dashboard.cloudfunctions.net/whatsappWebhook
 *  GET  → verificação (hub.mode, hub.verify_token, hub.challenge).
 *  POST → assinatura X-Hub-Signature-256 sobre o corpo bruto ANTES de tudo;
 *         idempotência por evento (whatsappEventosProcessados); status de entrega
 *         em whatsapp_envios/{id}; mensagens recebidas só tratam opt-out.
 * Erro de processamento devolve 500 para a Meta reenviar (o marcador do evento
 * que falhou é apagado; os que deram certo não se repetem).
 */
exports.whatsappWebhook = onRequest({ cors: false, secrets: [sWhatsappAppSecret, sWhatsappVerifyTok] }, async (req, res) => {
  if (req.method === 'GET') {
    const modo = req.query['hub.mode'];
    const token = String(req.query['hub.verify_token'] || '');
    const challenge = String(req.query['hub.challenge'] || '');
    const esperado = sWhatsappVerifyTok.value() || '';
    const a = Buffer.from(token), b = Buffer.from(esperado);
    const tokenOk = esperado.length > 0 && a.length === b.length && require('crypto').timingSafeEqual(a, b);
    if (modo === 'subscribe' && tokenOk && /^[A-Za-z0-9_-]{1,200}$/.test(challenge)) {
      res.status(200).type('text/plain').send(challenge);
    } else {
      console.warn('[whatsappWebhook] Verificação recusada.');
      res.status(403).send('Forbidden');
    }
    return;
  }
  if (req.method !== 'POST') { res.status(405).send('Method Not Allowed'); return; }

  const appSecret = sWhatsappAppSecret.value();
  if (!appSecret) {
    console.error('[whatsappWebhook] WHATSAPP_APP_SECRET não configurado.');
    res.status(500).send('Server misconfigured'); return;
  }
  if (!whatsappCloud.verificarAssinatura(req.rawBody, req.get('x-hub-signature-256'), appSecret)) {
    console.warn('[whatsappWebhook] Requisição rejeitada: assinatura inválida.');
    res.status(401).send('Unauthorized'); return;
  }

  const { mensagens, status } = whatsappCloud.lerWebhook(req.body);
  const eventos = [
    ...status.map(s => ({ chave: `st_${s.id}_${s.status}`, rodar: () => _waGravarStatus(s), tipo: 'status' })),
    ...mensagens.map(m => ({ chave: `msg_${m.id}`, rodar: () => _waTratarMensagem(m), tipo: 'mensagem' })),
  ];

  let falhou = false;
  for (const ev of eventos) {
    const marcador = db.collection('whatsappEventosProcessados').doc(_waHash(ev.chave));
    try {
      await marcador.create({ tipo: ev.tipo, processadoEm: admin.firestore.FieldValue.serverTimestamp() });
    } catch (err) {
      if (err && (err.code === 6 || /already exists/i.test(err.message || ''))) continue; // duplicado
      console.error(`[whatsappWebhook] Falha ao marcar evento (${ev.tipo}):`, err.message);
      falhou = true; continue;
    }
    try {
      await ev.rodar();
    } catch (err) {
      falhou = true;
      console.error(`[whatsappWebhook] Falha ao processar evento (${ev.tipo}):`, err.message);
      errors.report(new Error(`[whatsappWebhook] ${ev.tipo}: ${err.message}`));
      await marcador.delete().catch(() => {});
    }
  }
  res.status(falhou ? 500 : 200).send(falhou ? 'retry' : 'ok');
});

// ─── WhatsApp fase 4, parte 1: aceite no perfil ──────────────────────────────
//
// Telefone = campo `telefone` do cadastro (decisão da Flávia, 29/11/2026). O card
// só aparece se config/whatsapp permitir esse telefone (sem documento: escondido).
// O texto do aceite informa que a Meta processa o envio; a versão vai gravada.

exports.getWhatsappStatus = onCall({}, async (request) => {
  requireAuth(request);
  const uid = request.data?.uid;
  if (!uid) throw new HttpsError('invalid-argument', 'uid é obrigatório.');
  requireSelfOrAdmin(request, uid);
  const [snap, cfg] = await Promise.all([db.collection('mentoradas').doc(uid).get(), _lerCfgWhatsapp()]);
  if (!snap.exists) return { disponivel: false };
  const m = snap.data() || {};
  if (!_whatsappPermitido(cfg, m.telefone)) {
    // Fora do grupo de teste (ou sem telefone válido em modo teste): card escondido.
    // Em modo 'on' sem telefone, mostra o card pedindo o cadastro do número.
    if (cfg.modo === 'on') {
      return { disponivel: true, temTelefone: false, optIn: false, texto: null, versao: whatsappCloud.OPT_IN_VERSAO,
        mostrarConvite: _waMostrarConvite(m), textoModelo: whatsappCloud.textoOptIn('{telefone}') };
    }
    return { disponivel: false };
  }
  const telefone = whatsappCloud.formatarTelefone(m.telefone);
  return {
    disponivel: true,
    temTelefone: true,
    telefone,
    optIn: m.whatsappOptIn === true,
    optInEm: m.whatsappOptInEm?.toDate ? m.whatsappOptInEm.toDate().toISOString() : null,
    optInOrigem: m.whatsappOptInOrigem || null,
    texto: whatsappCloud.textoOptIn(telefone),
    textoModelo: whatsappCloud.textoOptIn('{telefone}'),
    versao: whatsappCloud.OPT_IN_VERSAO,
    mostrarConvite: _waMostrarConvite(m),
  };
});

/**
 * Convite do WhatsApp na home (30/11/2026): aparece uma vez, depois do aceite da
 * LGPD, para quem ainda não aceitou e nunca respondeu. Quem saiu por SAIR ou
 * já decidiu no perfil / Minha conta não é convidada de novo.
 */
function _waMostrarConvite(m) {
  if (m.whatsappOptIn === true) return false;
  if (m.whatsappConviteRespondidoEm) return false;
  if (m.whatsappOptInOrigem) return false; // já decidiu em algum lugar (perfil, conta, SAIR, troca de número)
  return true;
}

exports.salvarWhatsappOptIn = onCall({}, async (request) => {
  const auth = requireAuth(request);
  const uid = request.data?.uid;
  const optIn = request.data?.optIn;
  const origem = ['perfil', 'conta', 'convite'].includes(request.data?.origem) ? request.data.origem : 'perfil';
  const telefoneInformado = request.data?.telefone;
  if (!uid || typeof optIn !== 'boolean') throw new HttpsError('invalid-argument', 'uid e optIn (true/false) são obrigatórios.');
  // Consentimento é da titular: admin no "ver como" não marca nem desmarca.
  if (auth.uid !== uid) throw new HttpsError('permission-denied', 'Só a titular da conta pode alterar o aceite do WhatsApp.');
  await checkRateLimit(uid, 'salvarWhatsappOptIn', 10, 60_000);

  const ref = db.collection('mentoradas').doc(uid);
  const [snap, cfg] = await Promise.all([ref.get(), _lerCfgWhatsapp()]);
  if (!snap.exists) throw new HttpsError('not-found', 'Conta não encontrada.');
  const m = snap.data() || {};
  let telefone = whatsappCloud.normalizarTelefone(m.telefone);
  // No convite a pessoa pode digitar o celular (quem não tem no cadastro ou quer outro).
  let telefoneAlterado = false;
  if (optIn && telefoneInformado != null && String(telefoneInformado).trim() !== '') {
    const n = whatsappCloud.normalizarTelefone(telefoneInformado);
    if (!n) throw new HttpsError('invalid-argument', 'Celular inválido. Use DDD + celular com 9 dígitos, por exemplo (11) 91234-5678.');
    if (n !== telefone) { telefone = n; telefoneAlterado = true; }
  }
  if (optIn) {
    if (!telefone) throw new HttpsError('failed-precondition', 'Não há telefone celular válido no seu cadastro.');
    if (!_whatsappPermitido(cfg, telefone)) throw new HttpsError('failed-precondition', 'Os lembretes por WhatsApp ainda não estão disponíveis para a sua conta.');
  }

  const agora = admin.firestore.FieldValue.serverTimestamp();
  const batch = db.batch();
  const updOptIn = {
    whatsappOptIn: optIn,
    whatsappOptInEm: agora,
    whatsappOptInOrigem: origem,
    whatsappConviteRespondidoEm: agora,
    whatsappOptInVersao: optIn ? whatsappCloud.OPT_IN_VERSAO : (m.whatsappOptInVersao || null),
    whatsappOptInTelefone: optIn ? telefone : (m.whatsappOptInTelefone || null),
  };
  if (telefoneAlterado) updOptIn.telefone = telefone.slice(2); // 11 dígitos, mesmo formato do admin
  batch.update(ref, updOptIn);
  // Histórico do consentimento (prova do aceite e da saída). Apagado junto com a
  // conta pelo recursiveDelete do deletarMentorada.
  batch.set(ref.collection('whatsappConsentimentos').doc(), {
    optIn,
    em: agora,
    origem,
    versao: whatsappCloud.OPT_IN_VERSAO,
    telefone: telefone || null,
    texto: optIn ? whatsappCloud.textoOptIn(whatsappCloud.formatarTelefone(telefone)) : null,
  });
  await batch.commit();
  console.log(`[whatsappOptIn] ${optIn ? 'aceite' : 'saída'} (${origem}) ${whatsappCloud.mascararTelefone(telefone)}${telefoneAlterado ? ', celular atualizado' : ''}.`);
  return { ok: true, optIn };
});

// ─── WhatsApp fase 4, parte 2: envio dos lembretes (30/11/2026) ──────────────
//
// Complementa o e-mail, nunca o substitui: roda depois do e-mail e qualquer
// falha só vai para o log e para whatsapp_envios. Só envia com aceite
// (whatsappOptIn) E com config/whatsapp liberando o telefone (modo teste: só
// os telefonesTeste). Sem valores em reais (ver parametrosTemplate).

async function _waEnviarLembrete(m, template, dados, cfg) {
  try {
    if (!m || m.whatsappOptIn !== true) return { enviado: false, motivo: 'sem_aceite' };
    if (!_whatsappPermitido(cfg, m.telefone)) return { enviado: false, motivo: 'config' };
    const token = sWhatsappToken.value();
    const phoneNumberId = sWhatsappPhoneId.value();
    const parametros = whatsappCloud.parametrosTemplate(template, { nome: m.nome, apelido: m.apelido, ...dados });
    const r = await whatsappCloud.enviarTemplate({
      token, phoneNumberId, telefone: m.telefone, template,
      idioma: whatsappCloud.IDIOMA_TEMPLATES, parametros,
    });
    const telMask = whatsappCloud.mascararTelefone(whatsappCloud.normalizarTelefone(m.telefone));
    const agora = admin.firestore.FieldValue.serverTimestamp();
    if (r.ok) {
      // O webhook de status atualiza este mesmo documento (sent, delivered, read, failed).
      await db.collection('whatsapp_envios').doc(_waDocId(r.id)).set({
        uid: m.id || null, template, idMensagem: r.id, status: r.messageStatus || 'aceita',
        erro: null, criadoEm: agora, atualizadoEm: agora,
      }, { merge: true });
      console.log(`[whatsappEnvio] ${template} aceito pela Meta para ${telMask}.`);
      return { enviado: true, id: r.id };
    }
    await db.collection('whatsapp_envios').add({
      uid: m.id || null, template, idMensagem: null, status: 'falha_envio',
      erro: r.erro || null, criadoEm: agora, atualizadoEm: agora,
    });
    console.warn(`[whatsappEnvio] ${template} recusado para ${telMask}: ${r.erro && r.erro.codigo}`);
    return { enviado: false, motivo: 'meta', erro: r.erro };
  } catch (err) {
    console.warn(`[whatsappEnvio] ${template} falhou:`, err.message);
    return { enviado: false, motivo: 'excecao' };
  }
}

/**
 * WhatsApp da PJ: um aceite vale para PF e PJ (decisão da Flávia, 30/11/2026).
 * A titular PJ usa o aceite, o celular e o apelido do doc mentoradas do mesmo
 * uid. Conta só PJ (sem mentoradas) ainda não recebe: o convite no Dashboard PJ
 * fica para quando entrar a primeira cliente só PJ.
 */
async function _waTitularPJ(uid) {
  const snap = await db.collection('mentoradas').doc(uid).get();
  return snap.exists ? { id: uid, ...snap.data() } : null;
}

// ─── Minha conta (conta.html, 30/11/2026) ────────────────────────────────────
//
// A titular atualiza apelido, telefone e data de nascimento. E-mail só leitura
// (é o login e o match da Kiwify): troca por pedido à Flávia. Trocar o telefone
// desliga o aceite do WhatsApp (o aceite vale para um número).
// Gate inicial: só as contas de teste abaixo (feedback_deploy_gate_teste).
const _MINHA_CONTA_ALLOWLIST = ['flaviasch@gmail.com', 'flavia.schusciman@biginvest.com.br'];

// Liberada para todas em 02/12/2026 (ok da Flávia). Para voltar ao teste,
// troque o retorno por _MINHA_CONTA_ALLOWLIST.includes(...).
const _MINHA_CONTA_PARA_TODAS = true;
function _minhaContaLiberada(email) {
  if (_MINHA_CONTA_PARA_TODAS) return true;
  return _MINHA_CONTA_ALLOWLIST.includes(String(email || '').trim().toLowerCase());
}

/** Valida 'YYYY-MM-DD' de nascimento (idade entre 14 e 110 anos). Vazio → null. */
function _validarNascimento(s) {
  if (s == null || s === '') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s));
  if (!m) throw new HttpsError('invalid-argument', 'Data de nascimento inválida.');
  const [a, mes, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(a, mes - 1, d));
  if (dt.getUTCFullYear() !== a || dt.getUTCMonth() !== mes - 1 || dt.getUTCDate() !== d) {
    throw new HttpsError('invalid-argument', 'Data de nascimento inválida.');
  }
  const anoAtual = new Date().getFullYear();
  if (anoAtual - a < 14 || anoAtual - a > 110) throw new HttpsError('invalid-argument', 'Confira o ano da data de nascimento.');
  return `${m[1]}-${m[2]}-${m[3]}`;
}

exports.getMinhaConta = onCall({}, async (request) => {
  const auth = requireAuth(request);
  const uid = request.data?.uid;
  if (!uid) throw new HttpsError('invalid-argument', 'uid é obrigatório.');
  requireSelfOrAdmin(request, uid);
  const snap = await db.collection('mentoradas').doc(uid).get();
  if (!snap.exists) throw new HttpsError('not-found', 'Conta não encontrada.');
  const m = snap.data() || {};
  // Gate pelo e-mail da CONTA (vale também no "ver como" do admin).
  if (!_minhaContaLiberada(m.email) && !_minhaContaLiberada(auth.token?.email)) {
    return { liberada: false };
  }
  return {
    liberada: true,
    titular: auth.uid === uid,
    nome: m.nome || '',
    apelido: m.apelido || '',
    email: m.email || '',
    telefone: whatsappCloud.formatarTelefone(m.telefone) || (m.telefone ? String(m.telefone) : ''),
    dataNascimento: m.dataNascimento ? String(m.dataNascimento).slice(0, 10) : '',
  };
});

exports.salvarMinhaConta = onCall({}, async (request) => {
  const auth = requireAuth(request);
  const { uid, apelido, telefone, dataNascimento } = request.data || {};
  if (!uid) throw new HttpsError('invalid-argument', 'uid é obrigatório.');
  if (auth.uid !== uid) throw new HttpsError('permission-denied', 'Só a titular da conta pode alterar os próprios dados.');
  await checkRateLimit(uid, 'salvarMinhaConta', 10, 60_000);

  const ref = db.collection('mentoradas').doc(uid);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'Conta não encontrada.');
  const m = snap.data() || {};
  if (!_minhaContaLiberada(m.email)) throw new HttpsError('permission-denied', 'Recurso ainda não disponível para a sua conta.');

  const apelidoLimpo = String(apelido ?? '').replace(/[\r\n\t<>]+/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, 30);

  // Campo ausente (undefined) = manter como está. A tela só manda o que mudou,
  // para um telefone antigo fora do padrão não travar a gravação do apelido.
  const upd = {
    apelido: apelidoLimpo || admin.firestore.FieldValue.delete(),
    minhaContaAtualizadaEm: admin.firestore.FieldValue.serverTimestamp(),
  };

  const telAntigoNorm = whatsappCloud.normalizarTelefone(m.telefone);
  let trocouTelefone = false;
  let telNovo = null;
  if (telefone !== undefined) {
    telNovo = '';
    if (telefone != null && String(telefone).trim() !== '') {
      const n = whatsappCloud.normalizarTelefone(telefone);
      if (!n) throw new HttpsError('invalid-argument', 'Telefone inválido. Use DDD + celular com 9 dígitos, por exemplo (11) 91234-5678.');
      telNovo = n.slice(2); // 11 dígitos (DDD + número), mesmo formato do admin
    }
    trocouTelefone = telAntigoNorm !== (telNovo ? '55' + telNovo : null);
    if (trocouTelefone) upd.telefone = telNovo || admin.firestore.FieldValue.delete();
  }
  if (dataNascimento !== undefined) {
    const nascimento = _validarNascimento(dataNascimento);
    upd.dataNascimento = nascimento || admin.firestore.FieldValue.delete();
  }
  const batch = db.batch();
  let aceiteDesligado = false;
  if (trocouTelefone && m.whatsappOptIn === true) {
    aceiteDesligado = true;
    upd.whatsappOptIn = false;
    upd.whatsappOptInEm = admin.firestore.FieldValue.serverTimestamp();
    upd.whatsappOptInOrigem = 'troca_telefone';
    batch.set(ref.collection('whatsappConsentimentos').doc(), {
      optIn: false,
      em: admin.firestore.FieldValue.serverTimestamp(),
      origem: 'troca_telefone',
      versao: null,
      telefone: telAntigoNorm || null,
      texto: null,
    });
  }
  batch.update(ref, upd);
  await batch.commit();
  console.log(`[minhaConta] dados atualizados (telefone trocado: ${trocouTelefone}, aceite desligado: ${aceiteDesligado}).`);
  return { ok: true, aceiteDesligado, trocouTelefone };
});

/**
 * healthCheck — endpoint público para smoke tests pós-deploy.
 * Chamado pelo GitHub Actions após cada push na main.
 * Retorna ok:true enquanto a Cloud Function estiver rodando.
 */
exports.healthCheck = onRequest({ cors: false }, (req, res) => {
  res.json({ ok: true, ts: new Date().toISOString() });
});

// Expõe helpers internos puros só para teste (node:test) — não muda
// comportamento de produção, nenhum desses precisa de secrets ou Firestore.
exports._test = { _normCat, _resolverCategoria, _sugerirFatura, _mesPagamento, calcularScoreMes };
