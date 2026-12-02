// Indicador das reservas (02/12/2026): medidor semicircular no mesmo desenho do
// "Diagnóstico do Planejamento" do Mapa da Liberdade (liberdade.html).
// Usado na tela de Reservas e na resposta da TrilogIA (js/trilogia-ui.js).
//
// calcularIndicadorReservas espelha indicadorReservas de functions/lib/reserva-calc.js
// (a TrilogIA recebe o número pronto do servidor; a tela de Reservas calcula aqui).
// A paridade entre os dois é verificada em js/test/reserva-indicador.test.mjs.
// Se mudar uma regra, mude nos dois.

const TAXA_ANUAL_POR_PERFIL = { conservador: 4, moderado: 5, arrojado: 6 };

export function taxaMensalDoPerfil(perfil) {
  const chave = String(perfil || '').toLowerCase();
  const anual = TAXA_ANUAL_POR_PERFIL[chave] || TAXA_ANUAL_POR_PERFIL.moderado;
  return Math.pow(1 + anual / 100, 1 / 12) - 1;
}

function mesesEntre(deISO, ateISO) {
  const m = (x) => { const r = /^(\d{4})-(\d{2})/.exec(String(x || '')); return r ? { a: Number(r[1]), m: Number(r[2]) } : null; };
  const d = m(deISO), t = m(ateISO);
  if (!d || !t) return null;
  return (t.a - d.a) * 12 + (t.m - d.m);
}

function valorNaData(pv, pmt, i, n, k = 0) {
  const nAp = Math.max(0, n - Math.max(0, k));
  if (i === 0) return pv + pmt * nAp;
  return pv * Math.pow(1 + i, n) + pmt * (Math.pow(1 + i, nAp) - 1) / i;
}

export function calcularIndicadorReservas(reservas, { i, hojeISO }) {
  const itens = [];
  let somaBase = 0, somaMeta = 0;
  (reservas || []).filter(r => r && Number(r.meta) > 0).forEach(r => {
    const meta = Number(r.meta), acum = Math.max(0, Number(r.acumulado) || 0);
    const nome = String(r.nome || 'Reserva');
    if (acum >= meta - 0.5) {
      itens.push({ nome, pct: 100, atinge: true });
      somaBase += meta; somaMeta += meta;
      return;
    }
    const n = mesesEntre(hojeISO, r.dataMeta);
    if (n == null) { itens.push({ nome, pct: null, atinge: false, semDataMeta: true }); return; }
    const vencido = n <= 0;
    let previsto = acum;
    if (!vencido) {
      const k = r.dataInicioAporte ? Math.max(0, mesesEntre(hojeISO, r.dataInicioAporte) || 0) : 0;
      previsto = valorNaData(acum, Number(r.aporte) || 0, i, n, k);
    }
    const atinge = !vencido && previsto >= meta - 0.5;
    const pct = atinge ? 100 : Math.min(99, Math.floor(Math.max(0, previsto) / meta * 100));
    itens.push({ nome, pct, atinge, ...(vencido ? { prazoVencido: true } : {}) });
    somaBase += Math.min(Math.max(0, previsto), meta); somaMeta += meta;
  });
  const projetaveis = itens.filter(x => x.pct != null);
  if (!projetaveis.length) return null;
  const geral = somaMeta > 0 ? Math.floor(somaBase / somaMeta * 100) : 100;
  const atingem = projetaveis.filter(x => x.atinge).length;
  return {
    pct: atingem === projetaveis.length ? 100 : Math.min(99, geral),
    atingem,
    total: projetaveis.length,
    semDataMeta: itens.length - projetaveis.length,
    itens,
  };
}

// ─── Desenho ────────────────────────────────────────────────────────────────

const _CSS = `
.ri-bloco{display:flex;align-items:center;gap:28px;background:var(--navy,#0D2B45);border:1px solid var(--border,rgba(255,255,255,.12));border-radius:16px;padding:20px 24px;margin-bottom:20px}
.ri-bloco.ri-compacto{padding:14px 0 6px;margin:0 0 10px;border:0;background:none;gap:18px}
.ri-gauge{flex:0 0 220px;text-align:center}
.ri-compacto .ri-gauge{flex-basis:180px}
.ri-gauge svg{width:100%;height:auto;display:block}
.ri-trilho{fill:none;stroke:var(--border,rgba(255,255,255,.15));stroke-width:16;stroke-linecap:round}
.ri-arco{fill:none;stroke-width:16;stroke-linecap:round;stroke:var(--gold,#CFAE65);transition:stroke-dashoffset .6s ease}
.ri-arco.ri-ok{stroke:var(--positive,#4ade80)}
.ri-rotulo{font-size:11px;fill:var(--text-muted,#8a97a6);text-anchor:middle;font-family:'Inter',sans-serif}
.ri-valor{font-size:30px;font-weight:700;fill:var(--white,#fff);text-anchor:middle;font-family:'Inter',sans-serif}
.ri-itens{margin-top:6px;font-size:12px;text-align:left}
.ri-item{display:flex;justify-content:space-between;gap:10px;padding:3px 0;color:var(--text-secondary,#b8c2cc)}
.ri-item span:first-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ri-item strong{color:var(--white,#fff);flex:none}
.ri-chip{display:inline-block;margin-top:8px;padding:6px 14px;border-radius:999px;border:1px solid var(--border,rgba(255,255,255,.15));font-size:12px;color:var(--text-secondary,#b8c2cc)}
.ri-chip strong{color:var(--white,#fff)}
.ri-texto{flex:1;min-width:0}
.ri-titulo{font-family:'Playfair Display',serif;font-size:18px;font-weight:600;color:var(--gold,#CFAE65);margin-bottom:4px}
.ri-titulo.ri-ok{color:var(--positive,#4ade80)}
.ri-desc{font-size:13px;color:var(--text-secondary,#b8c2cc);line-height:1.6}
.ri-nota{font-size:11px;color:var(--text-muted,#8a97a6);margin-top:8px;line-height:1.5}
@media (max-width:640px){.ri-bloco{flex-direction:column;align-items:stretch;gap:14px}.ri-gauge,.ri-compacto .ri-gauge{flex:none;max-width:260px;width:100%;margin:0 auto}}
`;

function _css() {
  if (document.getElementById('ri-css')) return;
  const st = document.createElement('style');
  st.id = 'ri-css';
  st.textContent = _CSS;
  document.head.appendChild(st);
}

function _el(tag, cls, txt) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (txt != null) e.textContent = txt;
  return e;
}

const _NS = 'http://www.w3.org/2000/svg';
function _svg(tag, attrs) {
  const e = document.createElementNS(_NS, tag);
  Object.entries(attrs || {}).forEach(([k, v]) => e.setAttribute(k, String(v)));
  return e;
}

/**
 * Devolve o elemento do indicador (ou null se `ind` vier vazio).
 * opts.compacto: sem texto ao lado (usado dentro da resposta da TrilogIA).
 * opts.maxItens: quantas reservas listar (padrão 6).
 */
export function montarIndicadorReservas(ind, opts = {}) {
  if (!ind || !Array.isArray(ind.itens) || !ind.total) return null;
  _css();
  const ok = ind.pct >= 100;
  const bloco = _el('div', 'ri-bloco' + (opts.compacto ? ' ri-compacto' : ''));

  const g = _el('div', 'ri-gauge');
  const svg = _svg('svg', { viewBox: '0 0 200 118', role: 'img', 'aria-label': `Reservas projetadas: ${ind.pct}% do necessário` });
  const d = 'M 12 104 A 88 88 0 0 1 188 104';
  svg.appendChild(_svg('path', { class: 'ri-trilho', d, pathLength: 100 }));
  const arco = _svg('path', { class: 'ri-arco' + (ok ? ' ri-ok' : ''), d, pathLength: 100, 'stroke-dasharray': 100, 'stroke-dashoffset': 100 });
  svg.appendChild(arco);
  const rot = _svg('text', { class: 'ri-rotulo', x: 100, y: 68 }); rot.textContent = 'Reservas projetadas';
  const val = _svg('text', { class: 'ri-valor', x: 100, y: 98 }); val.textContent = ind.pct + '%';
  svg.append(rot, val);
  g.appendChild(svg);
  requestAnimationFrame(() => arco.setAttribute('stroke-dashoffset', String(100 - ind.pct)));

  const lista = _el('div', 'ri-itens');
  const max = opts.maxItens || 6;
  ind.itens.slice(0, max).forEach((it, idx) => {
    const l = _el('div', 'ri-item');
    l.append(_el('span', null, `${idx + 1}  ${it.nome}`), _el('strong', null, it.pct == null ? 'sem data-meta' : it.pct + '%'));
    lista.appendChild(l);
  });
  if (ind.itens.length > max) lista.appendChild(_el('div', 'ri-item', `e mais ${ind.itens.length - max}`));
  g.appendChild(lista);

  const chip = _el('div', 'ri-chip');
  chip.append(document.createTextNode('Atinge '), _el('strong', null, String(ind.atingem)), document.createTextNode(' de '), _el('strong', null, String(ind.total)),
    document.createTextNode(ind.total === 1 ? ' reserva na data-meta' : ' reservas na data-meta'));
  g.appendChild(chip);
  bloco.appendChild(g);

  if (!opts.compacto) {
    const t = _el('div', 'ri-texto');
    t.appendChild(_el('div', 'ri-titulo' + (ok ? ' ri-ok' : ''), 'Diagnóstico das reservas'));
    t.appendChild(_el('div', 'ri-desc', ok
      ? 'Com os aportes atuais e o rendimento do seu perfil, todas as reservas com data-meta chegariam a 100% do valor planejado.'
      : `Com os aportes atuais e o rendimento do seu perfil, suas reservas com data-meta chegariam a ${ind.pct}% do valor planejado.`));
    const notas = [];
    if (ind.semDataMeta > 0) notas.push(`${ind.semDataMeta === 1 ? '1 reserva está' : ind.semDataMeta + ' reservas estão'} sem data-meta e ficou fora do cálculo.`);
    if (ind.itens.some(x => x.prazoVencido)) notas.push('Reserva com data-meta vencida conta só o que já foi acumulado. Atualize o prazo.');
    if (notas.length) t.appendChild(_el('div', 'ri-nota', notas.join(' ')));
    bloco.appendChild(t);
  }
  return bloco;
}
