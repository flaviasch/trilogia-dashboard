'use strict';

/** Data AAAA-MM-DD no fuso de São Paulo. */
function diaSaoPaulo(data) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(data);
}

/**
 * Campos de acesso da titular no Dashboard PJ. Os contadores contam dias com
 * acesso (no máximo 1 por dia), o último acesso é sempre atualizado.
 */
function calcularAcessoPJ(conta, agora) {
  const hoje = diaSaoPaulo(agora);
  const mes  = hoje.slice(0, 7);
  const diaNovo = conta.ultimoAcessoDiaPJ !== hoje;
  const noMes = conta.ultimoAcessoMesPJ === mes ? (conta.acessosMesPJ || 0) : 0;
  return {
    totalAcessosPJ:    (conta.totalAcessosPJ || 0) + (diaNovo ? 1 : 0),
    acessosMesPJ:      noMes + (diaNovo ? 1 : 0),
    ultimoAcessoMesPJ: mes,
    ultimoAcessoDiaPJ: hoje,
  };
}

module.exports = { diaSaoPaulo, calcularAcessoPJ };
