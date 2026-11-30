'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const F = require('../lib/fechamentoPJ');

const agora = new Date('2027-01-05T11:00:00Z');
const zero = { n: 0, total: 0 };
function base(extra = {}) {
  return {
    empresa: 'Empresa Exemplo', primeiroNome: 'Ana', mes: 12, ano: 2026, agora,
    temMovimento: true, temTributo: true,
    resultado: { receitaBruta: 20000, impostos: 1200, despesasOperacionais: 9500, despesasFinanceiras: 300, lucroLiquido: 9000 },
    anterior: { temMovimento: true, lucro: 7500 },
    historico: [],
    caixa: { entrou: 17400, saiu: 10100, guardado: 0, saldo: 12300, informadoEm: new Date('2027-01-02T12:00:00Z'), minimo: 0 },
    pendencias: { impostos: zero, contas: zero, recebimentos: zero },
    venceNoMes: { pagar: 0, receber: 0 },
    pontoEquilibrio: null,
    ...extra,
  };
}

test('mês seguinte a dezembro é janeiro', () => {
  const d = F.montarDadosFechamentoPJ(base());
  assert.equal(d.mesNome, 'dezembro');
  assert.equal(d.mesAtualNome, 'janeiro');
});

test('prioridade: sem tributo vem antes de tudo, e a leitura não fala de lucro', () => {
  const d = F.montarDadosFechamentoPJ(base({ temTributo: false, pendencias: { impostos: { n: 2, total: 100 }, contas: zero, recebimentos: zero } }));
  assert.equal(d.prioridade.regra, 1);
  assert.match(d.leitura, /lucro ainda não pode ser calculado/);
  assert.equal(d.anterior, null);
  assert.equal(d.media, null);
});

test('prioridade: ordem imposto, conta, recebimento, com singular e plural', () => {
  const p = (i, c, r) => F.montarDadosFechamentoPJ(base({ pendencias: { impostos: i, contas: c, recebimentos: r } })).prioridade;
  assert.equal(p({ n: 1, total: 50 }, { n: 3, total: 10 }, zero).regra, 2);
  assert.match(p({ n: 1, total: 50 }, zero, zero).texto, /1 imposto vencido sem/);
  assert.match(p({ n: 2, total: 50 }, zero, zero).texto, /2 impostos vencidos sem/);
  assert.equal(p(zero, { n: 3, total: 10 }, { n: 1, total: 5 }).regra, 3);
  const r = p(zero, zero, { n: 1, total: 2600 });
  assert.equal(r.regra, 4);
  assert.match(r.texto, /1 recebimento previsto e ainda sem confirmação/);
  assert.doesNotMatch(r.texto, /\(s\)/);
});

test('prioridade: prejuízo, depois ponto de equilíbrio, depois caixa, depois sem pendências', () => {
  const prej = F.montarDadosFechamentoPJ(base({ resultado: { receitaBruta: 1000, impostos: 0, despesasOperacionais: 1500, despesasFinanceiras: 0, lucroLiquido: -500 } }));
  assert.equal(prej.prioridade.regra, 5);
  assert.match(prej.leitura, /prejuízo de R\$\s?500,00/);

  const pe = F.montarDadosFechamentoPJ(base({ pontoEquilibrio: { retiradaMinima: 5000, faturamentoMinimo: 25000, erro: null } }));
  assert.equal(pe.prioridade.regra, 6);
  assert.match(pe.prioridade.texto, /R\$\s?5\.000,00 abaixo/);

  const cx = F.montarDadosFechamentoPJ(base({ caixa: { entrou: 0, saiu: 0, guardado: 0, saldo: 800, informadoEm: new Date('2027-01-01T12:00:00Z'), minimo: 1000 } }));
  assert.equal(cx.prioridade.regra, 7);

  assert.equal(F.montarDadosFechamentoPJ(base()).prioridade.regra, 8);
});

test('regra 7 só vale com saldo de até 15 dias e mínimo maior que zero', () => {
  const velho = F.montarDadosFechamentoPJ(base({ caixa: { entrou: 0, saiu: 0, guardado: 0, saldo: 800, informadoEm: new Date('2026-12-01T12:00:00Z'), minimo: 1000 } }));
  assert.equal(velho.caixa.situacaoSaldo, 'velho');
  assert.equal(velho.prioridade.regra, 8);
  const semMin = F.montarDadosFechamentoPJ(base({ caixa: { entrou: 0, saiu: 0, guardado: 0, saldo: 800, informadoEm: new Date('2027-01-04T12:00:00Z'), minimo: 0 } }));
  assert.equal(semMin.prioridade.regra, 8);
  assert.equal(F.situacaoSaldo(null, agora), 'nunca');
});

test('ponto de equilíbrio só aparece com retirada mínima, cálculo válido e tributo', () => {
  assert.equal(F.montarDadosFechamentoPJ(base({ pontoEquilibrio: { retiradaMinima: 0, faturamentoMinimo: 9000, erro: null } })).pontoEquilibrio, null);
  assert.equal(F.montarDadosFechamentoPJ(base({ pontoEquilibrio: { retiradaMinima: 100, faturamentoMinimo: null, erro: 'x' } })).pontoEquilibrio, null);
  assert.equal(F.montarDadosFechamentoPJ(base({ temTributo: false, pontoEquilibrio: { retiradaMinima: 100, faturamentoMinimo: 9000, erro: null } })).pontoEquilibrio, null);
});

test('média: só meses com movimento, no máximo 6, exibida a partir de 3', () => {
  const m = (lucro, temMovimento = true) => ({ lucro, temMovimento });
  assert.equal(F.mediaMesesComMovimento([m(1), m(2)]), null);
  assert.deepEqual(F.mediaMesesComMovimento([m(100), m(0, false), m(200), m(300)]), { n: 3, media: 200 });
  assert.equal(F.mediaMesesComMovimento([m(1), m(1), m(1), m(1), m(1), m(1), m(99)]).n, 6);
});

test('mês anterior só aparece se teve movimento', () => {
  assert.equal(F.montarDadosFechamentoPJ(base({ anterior: { temMovimento: false, lucro: 0 } })).anterior, null);
  assert.deepEqual(F.montarDadosFechamentoPJ(base()).anterior, { lucro: 7500 });
});

test('Em aberto aparece com pendência ou vencimento no mês atual', () => {
  assert.equal(F.montarDadosFechamentoPJ(base()).mostrarEmAberto, false);
  assert.equal(F.montarDadosFechamentoPJ(base({ venceNoMes: { pagar: 10, receber: 0 } })).mostrarEmAberto, true);
});

test('dia 1: lista de até 3 itens na ordem, botão do primeiro', () => {
  const l = F.listaInicioMesPJ({ mes: 12, temMovimento: true, temTributo: false,
    recebimentos: { n: 2, total: 4100 }, contas: { n: 1, total: 10 }, impostos: { n: 1, total: 5 }, situacaoSaldo: 'velho' });
  assert.equal(l.itens.length, 3);
  assert.match(l.itens[0], /tributos/);
  assert.match(l.itens[1], /2 recebimentos de dezembro/);
  assert.match(l.itens[2], /1 conta de dezembro/);
  assert.equal(l.botao, 'Configurar tributos');
});

test('dia 1: mês sem lançamento pede o extrato; tudo em dia mostra a frase final', () => {
  const vazio = F.listaInicioMesPJ({ mes: 12, temMovimento: false, temTributo: true, recebimentos: { n: 0 }, contas: { n: 0 }, impostos: { n: 0 }, situacaoSaldo: 'ok' });
  assert.equal(vazio.botao, 'Importar extrato');
  assert.match(vazio.url, /contas-a-pagar-pj\.html\?importar=1$/);
  const ok = F.listaInicioMesPJ({ mes: 12, temMovimento: true, temTributo: true, recebimentos: { n: 0 }, contas: { n: 0 }, impostos: { n: 0 }, situacaoSaldo: 'ok' });
  assert.equal(ok.emDia, true);
  assert.match(ok.itens[0], /^Dezembro já está em dia/);
});

test('lembrete: dia 1, exceto janeiro, que vai no dia 2', () => {
  assert.equal(F.ehDiaDoLembretePJ(1, 2), true);
  assert.equal(F.ehDiaDoLembretePJ(2, 2), false);
  assert.equal(F.ehDiaDoLembretePJ(1, 1), false);
  assert.equal(F.ehDiaDoLembretePJ(2, 1), true);
});

test('nenhum texto tem travessão nem "(s)"', () => {
  const d = F.montarDadosFechamentoPJ(base({ pendencias: { impostos: { n: 1, total: 1 }, contas: zero, recebimentos: zero } }));
  for (const t of [d.leitura, d.prioridade.texto]) {
    assert.doesNotMatch(t, /—|–/);
    assert.doesNotMatch(t, /\(s\)/);
  }
});
