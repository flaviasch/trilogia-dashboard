// Comprovante de aceite LGPD (PF e PJ), usado pelo admin.html (28/11/2026).
// O texto muda conforme a versão aceita e o histórico mostra todos os aceites.
const VERSAO_IA = '2026-11-27';

const TEXTOS = {
  pf: `<p>Para funcionar, o Dashboard Trilogia armazena seus dados financeiros (patrimônio, reservas, orçamento e perfil de investidor) de forma segura na nuvem, acessíveis apenas por você e pela sua mentora.</p>
<p>Os dados são processados em servidores nos <strong>Estados Unidos</strong> (Google Firebase / Google Cloud), em conformidade com as salvaguardas previstas na <strong>LGPD (Lei 13.709/2018)</strong> para transferência internacional de dados.</p>
<p>Suas informações são usadas exclusivamente para fins de acompanhamento financeiro dentro da metodologia Trilogia e são mantidas pelo prazo da mentoria ativa. Após o encerramento, os dados são retidos por até <strong>12 meses</strong> e então excluídos automaticamente.</p>
<p>A titular declarou: <em>"Li e concordo com o uso dos meus dados conforme descrito acima, incluindo o armazenamento em servidores nos EUA e a retenção por até 12 meses após o encerramento da mentoria."</em></p>`,
  pj: `<p>Os dados da empresa (notas fiscais emitidas, recebimentos, impostos previstos, despesas e seus pagamentos, outras entradas de caixa e reservas) ficam armazenados de forma segura na nuvem, acessíveis apenas pela titular e pela Flávia.</p>
<p>Os dados são processados em servidores nos <strong>Estados Unidos</strong> (Google Firebase / Google Cloud), em conformidade com as salvaguardas previstas na <strong>LGPD (Lei 13.709/2018)</strong> para transferência internacional de dados.</p>
<p>As informações são usadas exclusivamente para o funcionamento do Dashboard PJ e são mantidas enquanto a assinatura estiver ativa. Após o encerramento, os dados são retidos por até <strong>12 meses</strong> e então excluídos automaticamente, salvo pedido de exclusão antecipada pela titular.</p>
<p>A titular declarou: <em>"Li e estou ciente de como os dados da minha empresa são tratados conforme descrito acima, incluindo o armazenamento em servidores nos EUA e a retenção por até 12 meses após o encerramento da assinatura."</em></p>`,
  ia: `<p>Aceite da <strong>Política de Privacidade, versão de 27/11/2026</strong>, publicada em dashboard.flaviaschusciman.com/privacidade.html.</p>
<p>Essa versão informa que alguns recursos usam inteligência artificial, o que é enviado, para qual provedor (Anthropic, nos Estados Unidos) e por quanto tempo. Trata também do armazenamento nos Estados Unidos (Google Firebase / Google Cloud) e da retenção por até 12 meses após o encerramento.</p>`,
};

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function paraData(raw) {
  if (!raw) return null;
  const seg = raw._seconds ?? raw.seconds;
  const d = raw.toDate ? raw.toDate() : seg !== undefined ? new Date(seg * 1000) : new Date(raw);
  return isNaN(d) ? null : d;
}

const dataHora = (raw) => {
  const d = paraData(raw);
  if (!d) return 'Não registrada';
  const op = { timeZone: 'America/Sao_Paulo' };
  return `${d.toLocaleDateString('pt-BR', op)} às ${d.toLocaleTimeString('pt-BR', { ...op, hour: '2-digit', minute: '2-digit' })}`;
};

const rotuloVersao = (v) => v ? v.split('-').reverse().join('/') : 'anterior ao registro de versão';

/** tipo: 'pf' ou 'pj'. data e versao são os campos atuais, usados sem histórico. */
export function montarComprovanteLGPD({ tipo, nome, email, data, versao, historico }) {
  const aceites = Array.isArray(historico) && historico.length ? historico : [{ versao: versao || null, data }];
  const produto = tipo === 'pj' ? 'Dashboard Trilogia PJ' : 'Dashboard Trilogia';
  const linhas = aceites.map(a => `<tr><td>${esc(rotuloVersao(a.versao))}</td><td>${esc(dataHora(a.data))}</td></tr>`).join('');
  // Um bloco de texto por versão aceita, do mais recente para o mais antigo.
  const textos = [...aceites].reverse().map(a => `<div class="politica"><strong>Texto aceito, versão ${esc(rotuloVersao(a.versao))}:</strong>
${a.versao === VERSAO_IA ? TEXTOS.ia : !a.versao ? TEXTOS[tipo] : '<p>Texto desta versão não cadastrado no comprovante.</p>'}</div>`).join('');
  const agora = dataHora(new Date());
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8">
<title>Comprovante de Aceite LGPD: ${esc(nome)}</title>
<style>
  body { font-family: Georgia, serif; max-width: 680px; margin: 60px auto; color: #1a1a1a; line-height: 1.7; }
  h1 { font-size: 20px; border-bottom: 2px solid #0D2B45; padding-bottom: 10px; color: #0D2B45; }
  .campo { margin: 18px 0; }
  .label { font-size: 12px; text-transform: uppercase; letter-spacing: .05em; color: #666; }
  .valor { font-size: 15px; font-weight: bold; margin-top: 2px; }
  table { width: 100%; border-collapse: collapse; font-size: 14px; }
  th, td { text-align: left; padding: 6px 0; border-bottom: 1px solid #ddd; }
  .politica { background: #f5f5f5; padding: 18px 22px; font-size: 13px; border-left: 3px solid #CFAE65; margin-top: 24px; line-height: 1.6; }
  .politica p { margin: 10px 0 0; }
  .rodape { margin-top: 40px; font-size: 12px; color: #888; border-top: 1px solid #ddd; padding-top: 16px; }
  @media print { button { display: none; } }
</style></head><body>
<h1>Comprovante de Aceite: LGPD (${produto})</h1>
<div class="campo"><div class="label">${tipo === 'pj' ? 'Titular dos dados (empresa)' : 'Titular dos dados'}</div><div class="valor">${esc(nome)}</div></div>
<div class="campo"><div class="label">E-mail</div><div class="valor">${esc(email)}</div></div>
<div class="campo"><div class="label">Mecanismo de aceite</div><div class="valor">Checkbox explícito no ${produto} (dashboard.flaviaschusciman.com)</div></div>
<div class="campo"><div class="label">Aceites registrados</div><table><tr><th>Versão</th><th>Data e hora (Brasília)</th></tr>${linhas}</table></div>
${textos}
<div class="rodape">Documento gerado em ${esc(agora)} pelo painel administrativo da Flávia Schusciman CFP®, Trilogia Financeira.</div>
<br><button onclick="window.print()" style="padding:10px 24px;background:#0D2B45;color:#fff;border:none;border-radius:6px;cursor:pointer;font-size:14px;">🖨️ Imprimir / Salvar PDF</button>
</body></html>`;
}
