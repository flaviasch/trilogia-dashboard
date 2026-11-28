'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { montarHistoricoLGPD } = require('../lib/lgpd');
const { calcularAcessoPJ } = require('../lib/acesso-pj');

test('preserva o aceite anterior ao aceitar versão nova', () => {
  const { historico, novo } = montarHistoricoLGPD({ lgpdAceiteDataPJ: 'd1' }, ['lgpdAceiteDataPJ'], 'v2', 'd2');
  assert.deepStrictEqual(historico, [{ versao: null, data: 'd1' }, { versao: 'v2', data: 'd2' }]);
  assert.strictEqual(novo, true);
});
test('mesma versão não duplica', () => {
  const dados = { lgpdVersao: 'v2', lgpdAceiteData: 'd1' };
  const r = montarHistoricoLGPD(dados, ['lgpdAceiteData'], 'v2', 'd2');
  assert.deepStrictEqual(r, { historico: [{ versao: 'v2', data: 'd1' }], novo: false });
});
test('primeiro aceite', () => {
  assert.strictEqual(montarHistoricoLGPD({}, ['lgpdAceiteData'], 'v2', 'd2').historico.length, 1);
});
test('conta um acesso por dia, no fuso de São Paulo', () => {
  const a = calcularAcessoPJ({}, new Date('2026-12-01T12:00:00Z'));
  assert.strictEqual(a.acessosMesPJ, 1);
  const b = calcularAcessoPJ(a, new Date('2026-12-02T01:00:00Z')); // ainda 01/12 em SP
  assert.strictEqual(b.totalAcessosPJ, 1);
  const c = calcularAcessoPJ(b, new Date('2026-12-02T12:00:00Z'));
  assert.strictEqual(c.acessosMesPJ, 2);
  const d = calcularAcessoPJ(c, new Date('2027-01-01T12:00:00Z'));
  assert.deepStrictEqual([d.acessosMesPJ, d.totalAcessosPJ], [1, 3]);
});
