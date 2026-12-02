// Paridade entre o cálculo do servidor (functions/lib/reserva-calc.js, usado pela
// TrilogIA) e o da tela de Reservas (js/reserva-indicador.js). Roda com
// `node --test js/test/*.test.mjs`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { calcularIndicadorReservas, taxaMensalDoPerfil } from '../reserva-indicador.js';

const require = createRequire(import.meta.url);
const RC = require('../../functions/lib/reserva-calc.js');
const hojeISO = '2026-12-02';

const cenarios = {
  'sem reservas': [],
  'só sem data-meta': [{ nome: 'A', meta: 10000, acumulado: 1000, aporte: 100 }],
  'completa': [{ nome: 'Emergência', meta: 30000, acumulado: 30000, aporte: 0, dataMeta: '2027-06' }],
  'suficiente': [{ nome: 'Viagem', meta: 12000, acumulado: 2000, aporte: 900, dataMeta: '2027-12' }],
  'insuficiente': [{ nome: 'Casa', meta: 200000, acumulado: 20000, aporte: 800, dataMeta: '2030-01' }],
  'prazo vencido': [{ nome: 'Carro', meta: 50000, acumulado: 20000, aporte: 500, dataMeta: '2026-06' }],
  'início do aporte no futuro': [{ nome: 'Estudo', meta: 20000, acumulado: 0, aporte: 1000, dataMeta: '2028-12', dataInicioAporte: '2027-06' }],
  'mistura': [
    { nome: 'Emergência', meta: 30000, acumulado: 30000, aporte: 0, dataMeta: '2027-06' },
    { nome: 'Casa', meta: 200000, acumulado: 20000, aporte: 800, dataMeta: '2030-01' },
    { nome: 'Sem prazo', meta: 5000, acumulado: 100, aporte: 50 },
    { nome: 'Carro', meta: 50000, acumulado: 20000, aporte: 500, dataMeta: '2026-06' },
  ],
};

for (const perfil of ['conservador', 'moderado', 'arrojado', null]) {
  for (const [nome, lista] of Object.entries(cenarios)) {
    test(`paridade servidor x tela: ${nome} (${perfil || 'sem perfil'})`, () => {
      const i = RC.taxaDoPerfil(perfil).i;
      assert.equal(taxaMensalDoPerfil(perfil), i);
      assert.deepEqual(calcularIndicadorReservas(lista, { i, hojeISO }), RC.indicadorReservas(lista, { i, hojeISO }));
    });
  }
}

test('regras: 99,6% não conta como atingido e completa vale 100', () => {
  const i = 0;
  const r = RC.indicadorReservas([{ nome: 'X', meta: 1000, acumulado: 996, aporte: 0, dataMeta: '2027-12' }], { i, hojeISO });
  assert.equal(r.itens[0].pct, 99);
  assert.equal(r.atingem, 0);
  assert.equal(r.pct, 99);
  const c = RC.indicadorReservas([{ nome: 'Y', meta: 1000, acumulado: 1000 }], { i, hojeISO });
  assert.equal(c.pct, 100);
  assert.equal(c.atingem, 1);
});

test('regras: reserva sem data-meta fica fora do percentual e do "atinge X de Y"', () => {
  const r = RC.indicadorReservas([
    { nome: 'A', meta: 1000, acumulado: 1000 },
    { nome: 'B', meta: 1000, acumulado: 10 },
  ], { i: 0, hojeISO });
  assert.equal(r.total, 1);
  assert.equal(r.semDataMeta, 1);
  assert.equal(r.pct, 100);
  assert.equal(r.itens[1].pct, null);
});
