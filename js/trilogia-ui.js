// TrilogIA, sua analista de números (fatia 1, 27/11/2026).
// Quadro compacto (cabeçalho, destaque do mês e botão) que abre um modal com as
// cinco perguntas fixas; a resposta aparece no próprio modal. Usado na tela
// inicial (computador) e no fim do Orçamento simplificado (celular).
// Só aparece se statusTrilogia disser que está liberada para a conta. Em
// qualquer erro (conta PJ, parceiro, recurso desligado) o quadro fica escondido.
import { statusTrilogia, perguntarTrilogia } from './api.js?v=91';
import { montarIndicadorReservas } from './reserva-indicador.js?v=1';

const CSS = `
.tri-card{background:linear-gradient(135deg,rgba(207,174,101,0.10),rgba(207,174,101,0.03));border:1px solid var(--border-gold);border-radius:14px;padding:18px 20px;margin:0 0 24px}
.tri-rot{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:var(--gold);margin-bottom:6px}
.tri-sub{font-size:13px;color:var(--text-secondary);line-height:1.5;margin-bottom:12px}
.tri-destaque{font-size:14px;line-height:1.5;margin-bottom:14px}
.tri-btn{background:var(--gold);color:#0D2B45;border:none;border-radius:10px;padding:11px 18px;font-size:14px;font-weight:700;font-family:'Inter',sans-serif;cursor:pointer;width:100%}
.tri-carregando{display:flex;align-items:center;gap:10px;margin:4px 0 0}
.tri-spinner{width:16px;height:16px;border:2px solid var(--border-gold);border-top-color:var(--gold);border-radius:50%;animation:tri-gira .8s linear infinite;flex-shrink:0}
@keyframes tri-gira{to{transform:rotate(360deg)}}
.tri-aviso{font-size:11px;color:var(--text-secondary);line-height:1.5;margin-top:12px;opacity:.85}
.tri-overlay{position:fixed;inset:0;background:rgba(0,0,0,0.8);display:flex;align-items:flex-end;justify-content:center;z-index:10050}
.tri-overlay[hidden]{display:none}
.tri-modal{background:var(--navy);border-top:1px solid var(--border-gold);border-radius:16px 16px 0 0;padding:24px 20px 28px;width:100%;max-width:560px;max-height:88vh;overflow-y:auto;-webkit-overflow-scrolling:touch}
@media (min-width:768px){.tri-overlay{align-items:center}.tri-modal{border-radius:16px;border:1px solid var(--border-gold)}.tri-btn{width:auto}}
.tri-topo{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;margin-bottom:4px}
.tri-titulo{font-family:'Playfair Display',serif;font-size:19px;font-weight:600}
.tri-fechar{background:none;border:none;color:var(--text-secondary);font-size:22px;line-height:1;cursor:pointer;padding:0 4px}
.tri-perguntas{display:flex;flex-direction:column;gap:8px;margin:14px 0}
.tri-perg{text-align:left;background:rgba(var(--rgb-fg,255,255,255),0.05);border:1px solid var(--border-gold);color:inherit;border-radius:10px;padding:11px 14px;font-size:14px;font-family:'Inter',sans-serif;cursor:pointer}
.tri-perg.ativa{border-color:var(--gold);background:rgba(207,174,101,0.14)}
.tri-perg:disabled{opacity:.6;cursor:wait}
.tri-resp{font-size:14px;line-height:1.65;padding:14px;border-radius:10px;background:rgba(var(--rgb-fg,255,255,255),0.04);border-left:3px solid var(--gold)}
.tri-resp[hidden]{display:none}
.tri-cta{margin-top:12px;padding:14px;border-radius:10px;border:1px solid var(--border-gold);font-size:14px;line-height:1.5}
.tri-cta[hidden]{display:none}
.tri-cta a{display:inline-block;margin-top:10px;background:var(--gold);color:#0D2B45;text-decoration:none;font-weight:700;border-radius:8px;padding:9px 14px;font-size:13px}
`;

let _cssOk = false;
function _css() {
  if (_cssOk) return;
  const s = document.createElement('style');
  s.textContent = CSS;
  document.head.appendChild(s);
  _cssOk = true;
}

function _el(tag, cls, txt) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (txt != null) e.textContent = txt;
  return e;
}

let _modal = null;
function _montarModal(perguntas, aviso, periodo) {
  if (_modal) _modal.remove();
  const ov = _el('div', 'tri-overlay');
  ov.hidden = true;
  ov.setAttribute('role', 'dialog');
  ov.setAttribute('aria-modal', 'true');
  const m = _el('div', 'tri-modal');
  const topo = _el('div', 'tri-topo');
  const tt = _el('div');
  tt.appendChild(_el('div', 'tri-titulo', 'TrilogIA, sua analista de números'));
  tt.appendChild(_el('div', 'tri-sub', 'Escolha uma pergunta sobre o seu mês.'));
  const fechar = _el('button', 'tri-fechar', '×');
  fechar.type = 'button';
  fechar.setAttribute('aria-label', 'Fechar');
  topo.append(tt, fechar);
  const lista = _el('div', 'tri-perguntas');
  const resp = _el('div', 'tri-resp');
  resp.hidden = true;
  resp.setAttribute('aria-live', 'polite');
  const cta = _el('div', 'tri-cta');
  cta.hidden = true;
  const mostrarCta = (c) => {
    cta.textContent = '';
    if (!c || !c.texto || !/^https:\/\/wa\.me\//.test(c.link || '')) { cta.hidden = true; return; }
    cta.appendChild(_el('div', null, c.texto));
    const a = _el('a', null, c.botao || 'Falar com a Flávia');
    a.href = c.link; a.target = '_blank'; a.rel = 'noopener';
    cta.appendChild(a);
    cta.hidden = false;
  };
  const botoes = Object.entries(perguntas).map(([id, texto]) => {
    const b = _el('button', 'tri-perg', texto);
    b.type = 'button';
    b.addEventListener('click', async () => {
      botoes.forEach(x => { x.disabled = true; x.classList.toggle('ativa', x === b); });
      resp.hidden = false;
      resp.textContent = 'Analisando os seus números…';
      mostrarCta(null);
      try {
        const p = periodo() || {};
        const r = await perguntarTrilogia(id, p.mes, p.ano);
        resp.textContent = '';
        // Medidor das reservas acima do texto (número calculado pelo servidor).
        if (r && r.indicador) {
          try { const ind = montarIndicadorReservas(r.indicador, { compacto: true }); if (ind) resp.appendChild(ind); } catch (_) {}
        }
        resp.appendChild(document.createTextNode((r && r.texto) || 'Não consegui montar essa resposta agora. Tente novamente mais tarde.'));
        mostrarCta(r && r.cta);
      } catch (_) {
        resp.textContent = 'Não consegui montar essa resposta agora. Tente novamente mais tarde.';
      } finally {
        botoes.forEach(x => { x.disabled = false; });
      }
    });
    lista.appendChild(b);
    return b;
  });
  m.append(topo, lista, resp, cta, _el('div', 'tri-aviso', aviso));
  ov.appendChild(m);
  const fecharModal = () => { ov.hidden = true; document.body.style.overflow = ''; };
  fechar.addEventListener('click', fecharModal);
  ov.addEventListener('click', (e) => { if (e.target === ov) fecharModal(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !ov.hidden) fecharModal(); });
  document.body.appendChild(ov);
  _modal = ov;
  return () => {
    resp.hidden = true; resp.textContent = ''; mostrarCta(null);
    botoes.forEach(x => x.classList.remove('ativa'));
    ov.hidden = false; document.body.style.overflow = 'hidden';
  };
}

/**
 * Monta o quadro dentro de `container` (fica escondido até a resposta do servidor).
 * opts.periodo: () => ({ mes, ano }) do mês em tela (opcional; padrão: mês atual).
 */
// Cabeçalho do quadro. O rótulo fica em maiúsculas pelo estilo, mas o nome é sempre TrilogIA.
function _rotulo() {
  const rot = _el('div', 'tri-rot', '✦ ');
  const nomeTri = _el('span', null, 'TrilogIA');
  nomeTri.style.textTransform = 'none';
  rot.append(nomeTri, document.createTextNode(', sua analista de números'));
  return rot;
}

// Spinner enquanto o servidor responde (28/11/2026): na primeira abertura do
// dia a função "acorda" e leva uns segundos. Só aparece para quem já teve a
// TrilogIA liberada neste navegador, para não piscar para quem não tem.
const _CHAVE_OK = 'trilogiaDisponivel';
function _jaTeveTrilogia() { try { return localStorage.getItem(_CHAVE_OK) === '1'; } catch (_) { return false; } }
function _lembrarTrilogia(ok) { try { ok ? localStorage.setItem(_CHAVE_OK, '1') : localStorage.removeItem(_CHAVE_OK); } catch (_) {} }

function _mostrarCarregando(container) {
  _css();
  container.textContent = '';
  const card = _el('div', 'tri-card');
  card.appendChild(_rotulo());
  const linha = _el('div', 'tri-sub tri-carregando');
  linha.append(_el('span', 'tri-spinner'), document.createTextNode('Carregando o destaque do mês…'));
  card.appendChild(linha);
  container.appendChild(card);
  container.hidden = false;
}

export async function montarTrilogia(container, opts = {}) {
  if (!container) return;
  container.hidden = true;
  if (_jaTeveTrilogia()) _mostrarCarregando(container);
  const periodo = typeof opts.periodo === 'function' ? opts.periodo : () => null;
  let st;
  try {
    const p = periodo() || {};
    st = await statusTrilogia(p.mes, p.ano);
  } catch (_) { container.hidden = true; return; }
  if (!st || !st.disponivel) { _lembrarTrilogia(false); container.hidden = true; return; }
  _lembrarTrilogia(true);
  _css();
  const abrir = _montarModal(st.perguntas || {}, st.aviso || '', periodo);
  container.textContent = '';
  const card = _el('div', 'tri-card');
  card.appendChild(_rotulo());
  if (st.destaque) card.appendChild(_el('div', 'tri-destaque', st.destaque));
  else card.appendChild(_el('div', 'tri-sub', 'Pergunte sobre a sua sobra, os limites, o patrimônio, as reservas e a sua meta.'));
  const b = _el('button', 'tri-btn', 'Perguntar à TrilogIA');
  b.type = 'button';
  b.addEventListener('click', abrir);
  card.append(b, _el('div', 'tri-aviso', st.aviso || ''));
  container.appendChild(card);
  container.hidden = false;
}
