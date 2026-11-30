'use strict';

/**
 * E-mails mensais do Dashboard PJ (desenho aprovado em 30/11/2026, em
 * dashboard-pj/EMAIL-fechamento-mensal-pj.md): fechamento do dia 5 e lembrete
 * do dia 1. Lógica PURA, sem Firestore e sem rede, para ser testável. Quem lê
 * o banco é o index.js (_dadosMensaisPJ). Texto por regra, sem IA.
 */

const URL_BASE = 'https://dashboard.flaviaschusciman.com';
const DIAS_SALDO_VALIDO = 15;
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho',
  'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const brl = (v) => r2(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const nomeMes = (m) => MESES[(Number(m) - 1 + 12) % 12];
const maiuscula = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
/** "1 conta" / "3 contas": singular só para exatamente 1. */
const qtd = (n, singular, plural) => `${n} ${n === 1 ? singular : plural}`;

/** Mês anterior a (mes, ano). */
function mesAnterior(mes, ano) {
  return mes === 1 ? { mes: 12, ano: ano - 1 } : { mes: mes - 1, ano };
}

/** Situação do saldo informado: 'ok' (até 15 dias), 'velho' ou 'nunca'. */
function situacaoSaldo(informadoEm, agora) {
  if (!informadoEm) return 'nunca';
  const dias = (agora.getTime() - informadoEm.getTime()) / 86400000;
  return dias > DIAS_SALDO_VALIDO ? 'velho' : 'ok';
}

/**
 * Média do lucro dos meses com movimento, no máximo 6, só a partir de 3.
 * @param {Array<{temMovimento:boolean, lucro:number}>} meses  meses ANTERIORES ao fechado, do mais recente ao mais antigo
 * @returns {{n:number, media:number}|null}
 */
function mediaMesesComMovimento(meses) {
  const com = (meses || []).filter(m => m && m.temMovimento).slice(0, 6);
  if (com.length < 3) return null;
  return { n: com.length, media: r2(com.reduce((s, m) => s + (Number(m.lucro) || 0), 0) / com.length) };
}

const TELAS = {
  impostos:  'impostos-pj.html',
  pagar:     'contas-a-pagar-pj.html',
  receber:   'recebimentos-pj.html',
  dre:       'dre-pj.html',
  caixa:     'fluxo-caixa-pj.html',
  notas:     'notas-pj.html',
  importar:  'contas-a-pagar-pj.html?importar=1',
};
const url = (tela) => `${URL_BASE}/${TELAS[tela]}`;

/**
 * Prioridade do fechamento (seção 3.3): uma só, a primeira regra que se aplica.
 * @param {object} d  saída de montarDadosFechamentoPJ
 */
function calcularPrioridadePJ(d) {
  const p = d.pendencias;
  if (!d.temTributo) {
    return { regra: 1, texto: 'Configure os tributos da empresa para o lucro ser calculado.', botao: 'Configurar tributos', url: url('impostos') };
  }
  if (p.impostos.n > 0) {
    return { regra: 2, texto: `Confira ${qtd(p.impostos.n, 'imposto vencido', 'impostos vencidos')} sem pagamento registrado: ${brl(p.impostos.total)}.`, botao: 'Ver impostos', url: url('impostos') };
  }
  if (p.contas.n > 0) {
    return { regra: 3, texto: `Confirme ${qtd(p.contas.n, 'conta vencida', 'contas vencidas')}: ${brl(p.contas.total)}.`, botao: 'Ver contas a pagar', url: url('pagar') };
  }
  if (p.recebimentos.n > 0) {
    return { regra: 4, texto: `Confira ${qtd(p.recebimentos.n, 'recebimento previsto e ainda sem confirmação', 'recebimentos previstos e ainda sem confirmação')}: ${brl(p.recebimentos.total)}.`, botao: 'Ver contas a receber', url: url('receber') };
  }
  if (d.resultado && d.resultado.lucroLiquido < 0) {
    return { regra: 5, texto: `O mês fechou com prejuízo de ${brl(-d.resultado.lucroLiquido)}. Revise as despesas na DRE.`, botao: 'Abrir a DRE', url: url('dre') };
  }
  if (d.pontoEquilibrio && d.resultado && d.resultado.receitaBruta < d.pontoEquilibrio.faturamentoMinimo) {
    return { regra: 6, texto: `O faturamento ficou ${brl(d.pontoEquilibrio.faturamentoMinimo - d.resultado.receitaBruta)} abaixo do ponto de equilíbrio.`, botao: 'Ver o ponto de equilíbrio', url: url('dre') };
  }
  const c = d.caixa;
  if (c.situacaoSaldo === 'ok' && c.minimo > 0 && c.saldo < c.minimo) {
    return { regra: 7, texto: `O saldo informado está ${brl(c.minimo - c.saldo)} abaixo do mínimo que você definiu.`, botao: 'Ver o caixa', url: url('caixa') };
  }
  return { regra: 8, texto: `O mês fechou sem pendências. Mantenha os lançamentos de ${d.mesAtualNome} em dia.`, botao: 'Lançar o mês', url: url('notas') };
}

/** Leitura do mês (seção 3.2). */
function textoLeituraPJ(d) {
  const r = d.resultado;
  if (!d.temTributo) {
    return `Em ${d.mesNome}, a empresa faturou ${brl(r.receitaBruta)}. Sem os tributos configurados, o lucro ainda não pode ser calculado.`;
  }
  if (r.lucroLiquido < 0) {
    return `Em ${d.mesNome}, a empresa faturou ${brl(r.receitaBruta)} e fechou com prejuízo de ${brl(-r.lucroLiquido)}. A prioridade para ${d.mesAtualNome} está logo abaixo.`;
  }
  return `Em ${d.mesNome}, a empresa faturou ${brl(r.receitaBruta)} e teve lucro de ${brl(r.lucroLiquido)}. A prioridade para ${d.mesAtualNome} está logo abaixo.`;
}

/**
 * Junta os números já calculados (index.js) num objeto só, com as decisões
 * de exibição prontas. Nenhuma leitura de banco aqui.
 */
function montarDadosFechamentoPJ(x) {
  const d = {
    empresa: x.empresa,
    primeiroNome: x.primeiroNome || '',
    mes: x.mes, ano: x.ano,
    mesNome: nomeMes(x.mes),
    mesAtualNome: nomeMes(x.mes + 1),
    temMovimento: !!x.temMovimento,
    temTributo: !!x.temTributo,
    resultado: x.resultado,
    anterior: x.anterior && x.anterior.temMovimento && x.temTributo ? { lucro: r2(x.anterior.lucro) } : null,
    media: x.temTributo ? mediaMesesComMovimento(x.historico) : null,
    caixa: {
      entrou: r2(x.caixa.entrou), saiu: r2(x.caixa.saiu), guardado: r2(x.caixa.guardado),
      saldo: x.caixa.saldo, informadoEm: x.caixa.informadoEm || null,
      minimo: Number(x.caixa.minimo) || 0,
      situacaoSaldo: situacaoSaldo(x.caixa.informadoEm || null, x.agora),
    },
    pendencias: x.pendencias,
    venceNoMes: { pagar: r2(x.venceNoMes.pagar), receber: r2(x.venceNoMes.receber) },
    pontoEquilibrio: (x.temTributo && x.pontoEquilibrio && x.pontoEquilibrio.retiradaMinima > 0
      && x.pontoEquilibrio.faturamentoMinimo != null && !x.pontoEquilibrio.erro)
      ? { faturamentoMinimo: r2(x.pontoEquilibrio.faturamentoMinimo) } : null,
  };
  d.leitura = textoLeituraPJ(d);
  d.prioridade = calcularPrioridadePJ(d);
  const p = d.pendencias;
  d.mostrarEmAberto = p.impostos.n + p.contas.n + p.recebimentos.n > 0 || d.venceNoMes.pagar > 0 || d.venceNoMes.receber > 0;
  return d;
}

/**
 * Lembrete do dia 1 (seção 7): até 3 itens, só os que se aplicam, na ordem.
 * @returns {{itens: string[], botao: string, url: string, emDia: boolean}}
 */
function listaInicioMesPJ(x) {
  const mes = nomeMes(x.mes);
  const it = [];
  if (!x.temMovimento) it.push({ t: `Importe o extrato de ${mes}. Aceitamos PDF, imagem ou OFX.`, b: 'Importar extrato', u: url('importar') });
  if (!x.temTributo) it.push({ t: 'Configure os tributos, para o lucro ser calculado.', b: 'Configurar tributos', u: url('impostos') });
  if (x.recebimentos.n > 0) it.push({ t: `Confirme ${qtd(x.recebimentos.n, 'recebimento', 'recebimentos')} de ${mes}: ${brl(x.recebimentos.total)}.`, b: 'Ver contas a receber', u: url('receber') });
  if (x.contas.n > 0) it.push({ t: `Confirme ${qtd(x.contas.n, 'conta', 'contas')} de ${mes}: ${brl(x.contas.total)}.`, b: 'Ver contas a pagar', u: url('pagar') });
  if (x.impostos.n > 0) it.push({ t: `Registre o pagamento de ${qtd(x.impostos.n, 'imposto', 'impostos')}: ${brl(x.impostos.total)}.`, b: 'Ver impostos', u: url('impostos') });
  if (x.situacaoSaldo !== 'ok') it.push({ t: 'Atualize o saldo de caixa.', b: 'Ver o caixa', u: url('caixa') });
  if (!it.length) {
    return { itens: [`${maiuscula(mes)} já está em dia. Se faltou algum lançamento, ainda dá tempo até o dia 4.`], botao: 'Abrir o Dashboard PJ', url: url('notas'), emDia: true };
  }
  const tres = it.slice(0, 3);
  return { itens: tres.map(i => i.t), botao: tres[0].b, url: tres[0].u, emDia: false };
}

/**
 * Dia do lembrete: dia 1, exceto em janeiro, que vai no dia 2 (Ano Novo,
 * decisão da Flávia em 30/11/2026). O agendamento roda nos dias 1 e 2.
 * @param {number} dia  dia do mês em São Paulo
 * @param {number} mes  mês em São Paulo
 */
function ehDiaDoLembretePJ(dia, mes) {
  return mes === 1 ? dia === 2 : dia === 1;
}

module.exports = {
  URL_BASE, MESES, brl, nomeMes, maiuscula, qtd, mesAnterior, situacaoSaldo,
  mediaMesesComMovimento, calcularPrioridadePJ, textoLeituraPJ,
  montarDadosFechamentoPJ, listaInicioMesPJ, ehDiaDoLembretePJ,
};
