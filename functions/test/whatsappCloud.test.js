'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const W = require('../lib/whatsappCloud');

const SEGREDO = 'segredo-de-teste';
const assinar = (corpo, segredo = SEGREDO) =>
  'sha256=' + crypto.createHmac('sha256', segredo).update(corpo).digest('hex');

// fetch falso: guarda a chamada e devolve a resposta configurada
function fetchFalso(status, json) {
  const chamadas = [];
  const fn = async (url, opts) => {
    chamadas.push({ url, opts, body: JSON.parse(opts.body) });
    return { ok: status >= 200 && status < 300, status, json: async () => json };
  };
  fn.chamadas = chamadas;
  return fn;
}

// ── Assinatura ───────────────────────────────────────────────────────────────

test('assinatura válida sobre o corpo bruto (Buffer e string)', () => {
  const corpo = '{"object":"whatsapp_business_account","entry":[]}';
  assert.equal(W.verificarAssinatura(Buffer.from(corpo), assinar(corpo), SEGREDO), true);
  assert.equal(W.verificarAssinatura(corpo, assinar(corpo), SEGREDO), true);
  assert.equal(W.verificarAssinatura(corpo, assinar(corpo).toUpperCase().replace('SHA256=', 'sha256='), SEGREDO), true);
});

test('assinatura inválida: corpo alterado, segredo errado, formato ruim, ausente', () => {
  const corpo = '{"a":1}';
  assert.equal(W.verificarAssinatura('{"a":2}', assinar(corpo), SEGREDO), false);
  assert.equal(W.verificarAssinatura(corpo, assinar(corpo, 'outro'), SEGREDO), false);
  assert.equal(W.verificarAssinatura(corpo, assinar(corpo).replace('sha256=', ''), SEGREDO), false);
  assert.equal(W.verificarAssinatura(corpo, 'sha256=abc', SEGREDO), false);
  assert.equal(W.verificarAssinatura(corpo, undefined, SEGREDO), false);
  assert.equal(W.verificarAssinatura(corpo, assinar(corpo), ''), false);
  assert.equal(W.verificarAssinatura(null, assinar(corpo), SEGREDO), false);
});

test('corpo reserializado não passa (precisa ser o bruto)', () => {
  const bruto = '{ "a": 1 }';
  assert.equal(W.verificarAssinatura(JSON.stringify(JSON.parse(bruto)), assinar(bruto), SEGREDO), false);
});

// ── Telefone ─────────────────────────────────────────────────────────────────

test('normalizarTelefone: formatos brasileiros viram 55 + DDD + 9 dígitos', () => {
  assert.equal(W.normalizarTelefone('(11) 98765-4321'), '5511987654321');
  assert.equal(W.normalizarTelefone('+55 11 98765-4321'), '5511987654321');
  assert.equal(W.normalizarTelefone('005511987654321'), '5511987654321');
  assert.equal(W.normalizarTelefone('5511987654321'), '5511987654321');
  assert.equal(W.normalizarTelefone('011987654321'), '5511987654321');
  // wa_id brasileiro sem o 9 (formato que a Meta às vezes devolve)
  assert.equal(W.normalizarTelefone('551187654321'), '5511987654321');
  assert.equal(W.normalizarTelefone('1187654321'), '5511987654321');
});

test('normalizarTelefone: fixo, curto, DDD inválido e vazio viram null', () => {
  assert.equal(W.normalizarTelefone('1133334444'), null);   // fixo
  assert.equal(W.normalizarTelefone('98765-4321'), null);   // sem DDD
  assert.equal(W.normalizarTelefone('10987654321'), null);  // DDD 10 não existe
  assert.equal(W.normalizarTelefone('16505551234'), null);  // EUA
  assert.equal(W.normalizarTelefone(''), null);
  assert.equal(W.normalizarTelefone(null), null);
});

test('mascararTelefone nunca mostra o número inteiro', () => {
  const m = W.mascararTelefone('5511987654321');
  assert.equal(m, '5511*******21');
  assert.ok(!m.includes('98765'));
  assert.equal(W.mascararTelefone('12'), '***');
});

// ── Envio de template ────────────────────────────────────────────────────────

test('enviarTemplate: payload no formato da Meta e versão da const', async () => {
  const f = fetchFalso(200, { messaging_product: 'whatsapp', contacts: [{ input: '+5511987654321', wa_id: '5511987654321' }], messages: [{ id: 'wamid.ABC', message_status: 'accepted' }] });
  const r = await W.enviarTemplate({
    token: 'tok', phoneNumberId: '123', telefone: '(11) 98765-4321',
    template: 'lembrete_orcamento', parametros: ['Ana', 'dezembro', 'https://dashboard.flaviaschusciman.com'], fetch: f,
  });
  assert.deepEqual(r, { ok: true, id: 'wamid.ABC', messageStatus: 'accepted', erro: null });
  assert.equal(f.chamadas.length, 1);
  const c = f.chamadas[0];
  assert.equal(c.url, `https://graph.facebook.com/${W.GRAPH_API_VERSION}/123/messages`);
  assert.equal(c.opts.method, 'POST');
  assert.equal(c.opts.headers.Authorization, 'Bearer tok');
  assert.deepEqual(c.body, {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: '+5511987654321',
    type: 'template',
    template: {
      name: 'lembrete_orcamento',
      language: { code: 'pt_BR' },
      components: [{ type: 'body', parameters: [
        { type: 'text', text: 'Ana' },
        { type: 'text', text: 'dezembro' },
        { type: 'text', text: 'https://dashboard.flaviaschusciman.com' },
      ] }],
    },
  });
});

test('enviarTemplate: variável com quebra de linha ou 5 espaços não chega a chamar a Meta', async () => {
  const f = fetchFalso(200, {});
  for (const p of ['linha1\nlinha2', 'a\tb', 'a     b', '  ']) {
    const r = await W.enviarTemplate({ token: 't', phoneNumberId: '1', telefone: '11987654321', template: 'x', parametros: [p], fetch: f });
    assert.equal(r.ok, false);
    assert.equal(r.erro.codigo, 'parametro_invalido');
  }
  assert.equal(f.chamadas.length, 0);
});

test('enviarTemplate: telefone inválido e falta de credenciais não chamam a Meta', async () => {
  const f = fetchFalso(200, {});
  assert.equal((await W.enviarTemplate({ token: 't', phoneNumberId: '1', telefone: '1133334444', template: 'x', fetch: f })).erro.codigo, 'telefone_invalido');
  assert.equal((await W.enviarTemplate({ token: '', phoneNumberId: '1', telefone: '11987654321', template: 'x', fetch: f })).erro.codigo, 'sem_credenciais');
  assert.equal(f.chamadas.length, 0);
});

test('enviarTemplate: erro da Meta e erro de rede viram { ok:false } sem lançar', async () => {
  const f = fetchFalso(400, { error: { message: 'Template name does not exist', code: 132001 } });
  const r = await W.enviarTemplate({ token: 't', phoneNumberId: '1', telefone: '11987654321', template: 'nao_existe', fetch: f });
  assert.equal(r.ok, false);
  assert.equal(r.erro.codigo, 132001);

  const quebra = async () => { throw new Error('ECONNRESET'); };
  const r2 = await W.enviarTemplate({ token: 't', phoneNumberId: '1', telefone: '11987654321', template: 'x', fetch: quebra });
  assert.equal(r2.ok, false);
  assert.equal(r2.erro.codigo, 'rede');
});

// ── Texto livre só na janela de 24h ─────────────────────────────────────────

test('enviarTexto: dentro da janela envia; fora, sem data ou no futuro, recusa', async () => {
  const agora = Date.UTC(2026, 10, 29, 12);
  const f = fetchFalso(200, { messages: [{ id: 'wamid.T' }] });
  const ok = await W.enviarTexto({ token: 't', phoneNumberId: '1', telefone: '11987654321', texto: 'Oi', ultimaRecebidaEm: agora - 23 * 3600e3, agora, fetch: f });
  assert.equal(ok.ok, true);
  assert.deepEqual(f.chamadas[0].body, { messaging_product: 'whatsapp', recipient_type: 'individual', to: '+5511987654321', type: 'text', text: { preview_url: false, body: 'Oi' } });

  for (const ultima of [agora - 25 * 3600e3, undefined, null, agora + 60e3]) {
    const r = await W.enviarTexto({ token: 't', phoneNumberId: '1', telefone: '11987654321', texto: 'Oi', ultimaRecebidaEm: ultima, agora, fetch: f });
    assert.equal(r.erro.codigo, 'fora_da_janela');
  }
  assert.equal(f.chamadas.length, 1);
});

// ── Leitura do webhook ───────────────────────────────────────────────────────

const envelope = (value) => ({
  object: 'whatsapp_business_account',
  entry: [{ id: '102290129340398', changes: [{ field: 'messages', value: {
    messaging_product: 'whatsapp',
    metadata: { display_phone_number: '5511900000000', phone_number_id: '106540352242922' },
    ...value,
  } }] }],
});

test('lerWebhook: mensagem de texto recebida, sem nome do perfil', () => {
  const body = envelope({
    contacts: [{ profile: { name: 'Fulana' }, wa_id: '551187654321' }],
    messages: [{ from: '551187654321', id: 'wamid.IN1', timestamp: '1764417600', type: 'text', text: { body: 'Sair' } }],
  });
  const r = W.lerWebhook(body);
  assert.deepEqual(r.status, []);
  assert.deepEqual(r.mensagens, [{ id: 'wamid.IN1', de: '5511987654321', timestamp: 1764417600000, tipo: 'text', texto: 'Sair' }]);
  assert.ok(!JSON.stringify(r).includes('Fulana'));
});

test('lerWebhook: mensagem não textual vem sem texto', () => {
  const r = W.lerWebhook(envelope({ messages: [{ from: '5511987654321', id: 'wamid.IMG', timestamp: '1', type: 'image', image: { id: 'x' } }] }));
  assert.equal(r.mensagens[0].tipo, 'image');
  assert.equal(r.mensagens[0].texto, null);
});

test('lerWebhook: status entregue e falha com erro', () => {
  const r = W.lerWebhook(envelope({ statuses: [
    { id: 'wamid.OUT1', status: 'delivered', timestamp: '1764417700', recipient_id: '5511987654321', pricing: { billable: true, category: 'utility' } },
    { id: 'wamid.OUT2', status: 'failed', timestamp: '1764417800', recipient_id: '5511987654321',
      errors: [{ code: 131049, title: 'This message was not delivered', message: 'This message was not delivered', error_data: { details: 'ecosystem' } }] },
  ] }));
  assert.deepEqual(r.status[0], { id: 'wamid.OUT1', status: 'delivered', timestamp: 1764417700000, destinatario: '5511987654321', erro: null });
  assert.deepEqual(r.status[1].erro, { codigo: 131049, titulo: 'This message was not delivered', mensagem: 'This message was not delivered', detalhes: 'ecosystem' });
});

test('lerWebhook: corpo de outro objeto, outro field ou vazio não gera nada', () => {
  const vazio = { mensagens: [], status: [] };
  assert.deepEqual(W.lerWebhook(null), vazio);
  assert.deepEqual(W.lerWebhook({ object: 'page', entry: [] }), vazio);
  const outroField = envelope({ messages: [{ from: '5511987654321', id: 'x', type: 'text', text: { body: 'oi' } }] });
  outroField.entry[0].changes[0].field = 'account_update';
  assert.deepEqual(W.lerWebhook(outroField), vazio);
});

// ── Opt-out ──────────────────────────────────────────────────────────────────

test('ehOptOut: SAIR e PARAR em qualquer caixa, com espaço ou pontuação', () => {
  for (const t of ['SAIR', 'sair', ' Sair ', 'parar.', 'PARAR!', 'Párar']) assert.equal(W.ehOptOut(t), true, t);
  for (const t of ['quero sair', 'sair agora', 'oi', '', null, 'SAIRR']) assert.equal(W.ehOptOut(t), false, String(t));
});

// ── Fase 4: templates e aceite ───────────────────────────────────────────────

test('formatarTelefone mostra o número do cadastro no padrão brasileiro', () => {
  assert.equal(W.formatarTelefone('5511927975413'), '(11) 92797-5413');
  assert.equal(W.formatarTelefone('(11) 92797-5413'), '(11) 92797-5413');
  assert.equal(W.formatarTelefone('1133334444'), null);
});

test('primeiroNome: primeira palavra, sem quebra; vazio vira "mentorada"', () => {
  assert.equal(W.primeiroNome('Ana Maria Souza'), 'Ana');
  assert.equal(W.primeiroNome('  Lica\nCukier '), 'Lica');
  assert.equal(W.primeiroNome(''), 'mentorada');
  assert.equal(W.primeiroNome(null), 'mentorada');
});

test('prioridadeCurta nunca leva valor em reais', () => {
  const codigos = ['fechar-conta', 'completar-aporte', 'cadastrar-reserva', 'proximo-objetivo', 'definir-aporte', 'manter-ritmo', 'outro'];
  for (const codigo of codigos) {
    const t = W.prioridadeCurta({ codigo, texto: 'Completar: o planejado é R$ 1.500,00' });
    assert.ok(t && !/R\$|\d/.test(t), `${codigo}: ${t}`);
  }
  assert.equal(W.prioridadeCurta({ codigo: 'ajustar-categoria' }, 'Restaurante'), 'ajustar a categoria Restaurante');
  assert.equal(W.prioridadeCurta({ codigo: 'ajustar-categoria' }, 'Casa\n  e   jardim'), 'ajustar a categoria Casa e jardim');
  assert.equal(W.prioridadeCurta({ codigo: 'ajustar-categoria' }, ''), 'ajustar a categoria que passou do limite');
});

test('parametrosTemplate: ordem e quantidade de cada template, todos válidos para a Meta', () => {
  assert.deepEqual(W.parametrosTemplate('lembrete_orcamento', { nome: 'Ana Souza', mesNome: 'dezembro de 2026' }), ['Ana', 'dezembro de 2026']);
  assert.deepEqual(W.parametrosTemplate('lembrete_aporte', { nome: 'Ana', mesNome: 'dezembro de 2026' }), ['Ana', 'dezembro de 2026']);
  const f = W.parametrosTemplate('fechamento_mensal', { nome: 'Ana', mesNome: 'novembro de 2026', nota: 71.6, prioridade: { codigo: 'completar-aporte' } });
  assert.deepEqual(f, ['Ana', 'novembro de 2026', '72', 'completar o aporte da reserva']);
  assert.equal(W.parametrosTemplate('fechamento_mensal', { nome: 'Ana', mesNome: 'x', nota: null, prioridade: null })[2], 'sem nota');
  for (const [nome, campos] of Object.entries(W.TEMPLATES)) {
    const p = W.parametrosTemplate(nome, { nome: 'Ana', mesNome: 'dezembro de 2026', nota: 50, prioridade: { codigo: 'fechar-conta' }, empresa: 'Studio Ana', vencimentos: { contasAPagar: 1 } });
    assert.equal(p.length, campos.length);
    assert.ok(p.every(W.validarParametroTemplate), nome);
  }
  assert.throws(() => W.parametrosTemplate('nao_existe', {}));
});

test('texto do aceite cita a Meta, o número e o SAIR', () => {
  const t = W.textoOptIn('(11) 92797-5413');
  assert.match(t, /\(11\) 92797-5413/);
  assert.match(t, /Meta/);
  assert.match(t, /SAIR/);
  assert.ok(!t.includes('—'));
});

test('parametrosTemplate usa o apelido (Minha conta) no lugar do primeiro nome', () => {
  assert.deepEqual(W.parametrosTemplate('lembrete_orcamento', { nome: 'Luciana Kawahara', apelido: 'Lu', mesNome: 'dezembro de 2026' }), ['Lu', 'dezembro de 2026']);
  assert.equal(W.parametrosTemplate('lembrete_aporte', { nome: 'Ana', apelido: '  Aninha\n ', mesNome: 'x' })[0], 'Aninha');
  assert.equal(W.parametrosTemplate('lembrete_aporte', { nome: 'Ana Souza', apelido: '', mesNome: 'x' })[0], 'Ana');
});

// ── PJ (30/11/2026) ──────────────────────────────────────────────────────────

test('resumoVencimentos: só quantidades, singular e plural, "e" no fim', () => {
  assert.equal(W.resumoVencimentos({ contasAPagar: 2, impostos: 1, contasAReceber: 1 }), '2 contas a pagar, 1 imposto e 1 recebimento');
  assert.equal(W.resumoVencimentos({ contasAPagar: 1 }), '1 conta a pagar');
  assert.equal(W.resumoVencimentos({ impostos: 3, contasAReceber: 2 }), '3 impostos e 2 recebimentos');
  assert.equal(W.resumoVencimentos({}), '');
});

test('parametrosTemplate PJ: empresa, apelido e vencimentos na ordem certa', () => {
  assert.deepEqual(W.parametrosTemplate('caixa_baixo_pj', { nome: 'Ana Souza', empresa: 'Studio\nAna' }), ['Ana', 'Studio Ana']);
  assert.deepEqual(W.parametrosTemplate('caixa_desatualizado_pj', { nome: 'Ana', apelido: 'Aninha', empresa: '' }), ['Aninha', 'sua empresa']);
  assert.deepEqual(W.parametrosTemplate('vencimentos_hoje_pj', { nome: 'Ana', empresa: 'Studio Ana', vencimentos: { contasAPagar: 2, impostos: 1 } }), ['Ana', 'Studio Ana', '2 contas a pagar e 1 imposto']);
  assert.deepEqual(W.parametrosTemplate('fechamento_mensal_pj', { nome: 'Ana', mesNome: 'novembro de 2026', empresa: 'Studio Ana' }), ['Ana', 'novembro de 2026', 'Studio Ana']);
});

test('orcamento_mes_aberto (substitui o lembrete_orcamento reclassificado como Marketing)', () => {
  assert.deepEqual(W.parametrosTemplate('orcamento_mes_aberto', { nome: 'Ana Souza', apelido: 'Aninha', mesNome: 'dezembro de 2026' }), ['Aninha', 'dezembro de 2026']);
});

test('templates PJ reescritos (saldo_caixa_pendente_pj, vencimentos_conta_pj) com as mesmas variáveis', () => {
  assert.deepEqual(W.parametrosTemplate('saldo_caixa_pendente_pj', { nome: 'Ana Souza', empresa: 'Studio Ana' }), ['Ana', 'Studio Ana']);
  assert.deepEqual(W.parametrosTemplate('vencimentos_conta_pj', { nome: 'Ana', empresa: 'Studio Ana', vencimentos: { contasAReceber: 2 } }), ['Ana', 'Studio Ana', '2 recebimentos']);
});
