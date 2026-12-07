'use strict';

/**
 * Envio de e-mail via SMTP do Gmail com App Password.
 *
 * Usa nodemailer com autenticação simples (SMTP + App Password),
 * que nunca expira enquanto a senha de app não for revogada manualmente.
 *
 * Secret no Firebase: GMAIL_APP_PASSWORD
 */

const nodemailer = require('nodemailer');

const REMETENTE_NOME  = 'Dashboard Trilogia';

// Escapa texto que veio de usuária antes de entrar no HTML do e-mail
// (auditoria de segurança 01/10/2026, item 3: nome do parceiro digitado
// pela mentorada ia cru para um e-mail enviado a endereço qualquer).
function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
const REMETENTE_EMAIL = 'flaviasch@gmail.com';

/**
 * Cria o transporter SMTP do Gmail usando App Password.
 */
function buildTransporter() {
  return nodemailer.createTransport({
    service: 'gmail',
    auth: {
      user: REMETENTE_EMAIL,
      pass: process.env.GMAIL_APP_PASSWORD,
    },
  });
}

/**
 * Envia um e-mail via SMTP do Gmail.
 * @param {{ to: string, subject: string, html: string }} opts
 */
async function sendEmail({ to, subject, html }) {
  const transporter = buildTransporter();
  await transporter.sendMail({
    from: `"${REMETENTE_NOME}" <${REMETENTE_EMAIL}>`,
    to,
    subject,
    html,
  });
}

// ─── Templates ────────────────────────────────────────────────────────────────

// Rodapés: o padrão é o da mentoria PF. 'pj' para os e-mails do Dashboard PJ e
// 'pjMensal' para o fechamento e o lembrete mensais PJ, que têm pedido de saída.
const RODAPES = {
  pf:       'Você recebeu este e-mail porque é mentorada da Trilogia Financeira.<br>Para dúvidas, responda diretamente a este e-mail.',
  pj:       'Você recebeu este e-mail porque tem acesso ao Dashboard PJ.<br>Para dúvidas, responda diretamente a este e-mail.',
  pjMensal: 'Você recebeu este e-mail porque tem acesso ao Dashboard PJ.<br>Para deixar de receber o fechamento e o lembrete do mês, responda este e-mail.',
};

/**
 * @param {string} conteudo
 * @param {{ rodape?: 'pf'|'pj'|'pjMensal', previa?: string }} [opts]
 *   previa: texto curto que aparece ao lado do assunto na caixa de entrada.
 */
function layout(conteudo, opts = {}) {
  const rodape = RODAPES[opts.rodape] || RODAPES.pf;
  const previa = opts.previa
    ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${esc(opts.previa)}</div>`
    : '';
  // Template com inline styles para máxima compatibilidade entre clientes de e-mail.
  // Fundo claro + texto escuro garante legibilidade no Gmail mobile, Outlook, Apple Mail, etc.
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="light">
</head>
<body style="margin:0;padding:0;background:#f4f4f5;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">
  ${previa}
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f5;padding:32px 16px;">
    <tr><td align="center">
      <table width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:12px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,0.08);">

        <!-- Header navy -->
        <tr>
          <td style="background:#0D2B45;padding:28px 32px;">
            <span style="font-size:20px;font-weight:700;color:#ffffff;letter-spacing:-.3px;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">
              Dashboard <span style="color:#CFAE65;">Trilogia</span>
            </span>
          </td>
        </tr>

        <!-- Conteúdo -->
        <tr>
          <td style="padding:36px 32px 28px;">
            ${conteudo}
          </td>
        </tr>

        <!-- Footer -->
        <tr>
          <td style="padding:20px 32px 28px;border-top:1px solid #e5e7eb;">
            <p style="margin:0;font-size:11px;color:#9ca3af;line-height:1.6;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">
              ${rodape}
            </p>
          </td>
        </tr>

      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

// Helpers de estilo inline reutilizáveis
const S = {
  h2:     'margin:0 0 12px;font-size:22px;font-weight:700;color:#0D2B45;line-height:1.3;font-family:\'Helvetica Neue\',Helvetica,Arial,sans-serif;',
  p:      'margin:0 0 16px;font-size:14px;color:#4b5563;line-height:1.7;font-family:\'Helvetica Neue\',Helvetica,Arial,sans-serif;',
  pSmall: 'margin:16px 0 0;font-size:12px;color:#9ca3af;line-height:1.6;font-family:\'Helvetica Neue\',Helvetica,Arial,sans-serif;',
  btn:    'display:inline-block;background:#CFAE65;color:#0D2B45;text-decoration:none;font-size:14px;font-weight:700;padding:13px 28px;border-radius:8px;font-family:\'Helvetica Neue\',Helvetica,Arial,sans-serif;',
};

/**
 * E-mail: renovação de perfil de investidor.
 * @param {string} nome  — nome da mentorada
 * @param {number} meses — meses desde a última atualização
 */
function emailRenovacaoPerfil(nome, meses) {
  return layout(`
    <h2 style="${S.h2}">Hora de revisar seu perfil de investidor</h2>
    <p style="${S.p}">Olá, ${nome}!</p>
    <p style="${S.p}">
      Seu perfil de investidor foi atualizado há <strong>${meses} meses</strong>.
      Recomendamos revisá-lo pelo menos a cada 6 meses para garantir que
      suas reservas continuem alinhadas ao seu momento de vida e objetivos.
    </p>
    <a href="https://dashboard.flaviaschusciman.com/perfil.html" style="${S.btn}">
      Atualizar perfil
    </a>
  `);
}

/**
 * E-mail: perfil ainda não cadastrado.
 */
function emailSemPerfil(nome) {
  return layout(`
    <h2 style="${S.h2}">Configure seu perfil de investidor</h2>
    <p style="${S.p}">Olá, ${nome}!</p>
    <p style="${S.p}">
      Você ainda não cadastrou seu perfil de investidor no Dashboard.
      Ele é a base para definir a estratégia de alocação das suas reservas
      e personalizar suas orientações financeiras.
    </p>
    <a href="https://dashboard.flaviaschusciman.com/perfil.html" style="${S.btn}">
      Configurar agora
    </a>
  `);
}

/**
 * E-mail: lembrete mensal de lançamento de orçamento.
 * @param {string} nome    — nome da mentorada
 * @param {string} nomeMes — ex. "maio de 2026"
 */
function emailLembreteOrcamento(nome, nomeMes) {
  return layout(`
    <h2 style="${S.h2}">Registre o orçamento de ${nomeMes}</h2>
    <p style="${S.p}">Olá, ${nome}!</p>
    <p style="${S.p}">
      Começou um novo mês. Mantenha seu controle financeiro em dia
      lançando receitas e despesas de <strong>${nomeMes}</strong> no Dashboard.
    </p>
    <a href="https://dashboard.flaviaschusciman.com/orcamento.html" style="${S.btn}">
      Lançar orçamento
    </a>
  `);
}

/**
 * E-mail: convite para retomar, para quem ficou um mês sem lançamentos e por
 * isso não tem fechamento (achado 02/11/2026, Flávia: "oportunidade de convite
 * para retomar"). Tom acolhedor, sem culpa. Substitui o lembrete genérico de
 * orçamento para essas pessoas quando o fechamento está ligado.
 */
function emailConviteRetomar(nome, nomeMesPrev, nomeMesAtual) {
  const primeiroNome = String(nome || '').trim().split(/ +/)[0] || 'mentorada';
  return layout(`
    <h2 style="${S.h2}">Que tal retomar o seu mês?</h2>
    <p style="${S.p}">Olá, ${primeiroNome}!</p>
    <p style="${S.p}">
      ${nomeMesPrev.charAt(0).toUpperCase() + nomeMesPrev.slice(1)} passou sem lançamentos no seu Dashboard,
      então não tenho o seu fechamento para te mandar desta vez. Acontece, e não precisa
      recomeçar do zero.
    </p>
    <p style="${S.p}">Em uns 10 minutos dá para colocar <strong>${nomeMesAtual}</strong> de pé:</p>
    <p style="${S.p}">
      1. Abra o Orçamento e confira o saldo inicial da sua conta.<br>
      2. Lance a sua renda e as despesas fixas, ou importe o extrato pelo Raio-X.<br>
      3. Pronto. No dia 1º você recebe o seu fechamento, com a prioridade do mês.
    </p>
    <a href="https://dashboard.flaviaschusciman.com/orcamento.html" style="${S.btn}">Retomar meu orçamento</a>
    <p style="${S.p}">Se quiser ajuda para retomar, é só responder este e-mail.</p>
    <p style="${S.pSmall}">Com carinho,<br><strong style="color:#0D2B45;">Flávia Schusciman, CFP®</strong></p>
  `);
}

/**
 * E-mail: lembrete de aporte mensal.
 * @param {string} nome    — nome da mentorada
 * @param {string} nomeMes — ex. "maio de 2026"
 */
function emailLembreteAporte(nome, nomeMes) {
  return layout(`
    <h2 style="${S.h2}">Efetive o aporte de ${nomeMes}</h2>
    <p style="${S.p}">Olá, ${nome}!</p>
    <p style="${S.p}">
      O mês está chegando ao fim. Não esqueça de confirmar o aporte
      nas suas reservas referente a <strong>${nomeMes}</strong> e registrá-lo
      no Dashboard para manter o histórico atualizado.
    </p>
    <a href="https://dashboard.flaviaschusciman.com/reservas.html" style="${S.btn}">
      Ver reservas
    </a>
  `);
}

/**
 * E-mail: onboarding parado — entrou 1x no Dashboard e nunca mais voltou.
 * Disparado uma única vez, 7 dias após a criação da conta, pra quem tem
 * totalAcessos <= 1 (achado 09/09/2026, item 5.4: Giovanni e Elivânia
 * entraram 1x e sumiram — checklist dentro do app não ajuda quem não abre
 * o app de novo). Tom pessoal — oferece ajuda direta da Flávia, não só um
 * link genérico (decisão da Flávia 09/09/2026).
 * @param {string} nome — nome da mentorada
 */
function emailOnboardingParado(nome) {
  const primeiroNome = (nome || 'mentorada').split(' ')[0];
  return layout(`
    <h2 style="${S.h2}">Posso te ajudar a configurar o Dashboard?</h2>
    <p style="${S.p}">Olá, ${primeiroNome}!</p>
    <p style="${S.p}">
      Vi que você acessou o Dashboard Trilogia, mas ainda não terminou de configurar
      as informações iniciais (perfil de investidor, patrimônio, reservas ou orçamento).
      Isso é normal — às vezes só falta alguém explicar rapidinho por onde começar.
    </p>
    <p style="${S.p}">
      Se travou em algum passo, me chama que eu te ajudo pessoalmente — é rapidinho.
    </p>
    <a href="https://wa.me/5511995658658?text=${encodeURIComponent(`Oi, Flávia! Travei um pouco na configuração inicial do Dashboard, pode me ajudar?`)}" style="${S.btn}">
      Falar com a Flávia no WhatsApp
    </a>
    <p style="${S.pSmall}">
      Prefere continuar sozinha? Você pode responder este e-mail também, ou entrar
      direto no <a href="https://dashboard.flaviaschusciman.com/index.html" style="color:#CFAE65;">Dashboard</a>
      quando quiser retomar de onde parou.
    </p>
  `);
}

/**
 * E-mail: aniversariantes do dia (ativas e inativas — pedido Flávia 09/09/2026,
 * mesmo tratamento do emailCobrancasDia, mas sem filtro de status).
 * @param {Array} aniversariantes — [{ nome, status, telefone }]
 */
/**
 * E-mail de aniversário para a própria mentorada — ativa (ou em alerta,
 * ainda acompanhada). Sem CTA: é um contato afetivo, não comercial.
 * @param {string} nome
 */
function emailAniversarioAtiva(nome) {
  return layout(`
    <h2 style="${S.h2}">Feliz aniversário, ${nome}! 🎂</h2>
    <p style="${S.p}">${nome}, hoje é seu dia, e eu queria parar pra desejar um feliz aniversário de verdade.</p>
    <p style="${S.p}">
      Acompanhar sua trajetória financeira esse ano tem sido bom de ver. Que o ano que
      começa hoje venha com mais clareza, mais decisões alinhadas com o que você quer
      construir, e menos peso no que já não serve mais.
    </p>
    <p style="${S.p}">Um abraço grande,<br><strong style="color:#0D2B45;">Flávia Schuscimann, CFP®</strong></p>
  `);
}

/**
 * E-mail de aniversário para quem não está mais em acompanhamento ativo.
 * Gancho de reativação é sobre o método (evoluir os pilares do plano), não
 * sobre a relação ("voltar") — decisão de 16/09/2026.
 * @param {string} nome
 */
function emailAniversarioInativa(nome) {
  return layout(`
    <h2 style="${S.h2}">Feliz aniversário, ${nome}</h2>
    <p style="${S.p}">${nome}, feliz aniversário. Mesmo com um tempo sem falar, queria marcar essa data com você.</p>
    <p style="${S.p}">
      Espero que esse ano traga boas decisões e mais tranquilidade financeira. E se um
      dia fizer sentido continuar evoluindo os pilares do seu plano, Domínio, Crescimento
      Patrimonial, Liberdade Financeira, a porta está aberta, sem pressa nenhuma.
    </p>
    <p style="${S.p}">Um abraço,<br><strong style="color:#0D2B45;">Flávia Schuscimann, CFP®</strong></p>
  `);
}

function emailAniversarioDia(aniversariantes) {
  const linha = (m) => `
    <tr>
      <td style="padding:10px 12px;border-bottom:1px solid #e5e7eb;color:#111827;font-size:13px;">
        ${m.nome}${m.status === 'inativa' ? ' <span style="color:#9ca3af;font-size:11px">(inativa)</span>' : ''}
      </td>
      <td style="padding:10px 12px;border-bottom:1px solid #e5e7eb;color:#4b5563;font-size:13px;">
        ${m.telefone ? `<a href="https://wa.me/55${m.telefone}" style="color:#0D2B45;font-weight:600;">Chamar no WhatsApp</a>` : '—'}
      </td>
    </tr>`;

  return layout(`
    <h2 style="${S.h2}">🎂 Aniversário hoje</h2>
    <p style="${S.p}">
      ${aniversariantes.length === 1 ? '1 mentorada faz' : `${aniversariantes.length} mentoradas fazem`}
      aniversário hoje.
    </p>
    <table style="width:100%;border-collapse:collapse;background:#f9fafb;border-radius:8px;overflow:hidden;border:1px solid #e5e7eb;">
      <thead>
        <tr style="background:#f3f4f6;">
          <th style="padding:10px 12px;text-align:left;font-size:11px;color:#6b7280;font-weight:600;text-transform:uppercase;letter-spacing:.05em;">Nome</th>
          <th style="padding:10px 12px;text-align:left;font-size:11px;color:#6b7280;font-weight:600;text-transform:uppercase;letter-spacing:.05em;">Contato</th>
        </tr>
      </thead>
      <tbody>${aniversariantes.map(linha).join('')}</tbody>
    </table>
  `);
}

/**
 * E-mail: saldo de caixa da empresa (PJ) abaixo da reserva mínima, ou
 * pedido de atualização quando o saldo informado está desatualizado
 * (fatia 0 do Fechamento PJ, 28/11/2026).
 * @param {string}  nome          — nome da titular (Firebase Auth)
 * @param {number}  saldo         — saldoCaixaAtual informado no Fluxo de Caixa
 * @param {number}  minimo        — reservaMinimaCaixa configurada em contasPJ
 * @param {Date|null} informadoEm — saldoCaixaAtualizadoEm
 * @param {boolean} desatualizado — saldo com mais de 15 dias (ou sem data)
 */
function emailCaixaBaixoPJ(nome, saldo, minimo, informadoEm, desatualizado) {
  const brl = (v) => (v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const data = informadoEm
    ? informadoEm.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })
    : null;
  const quando = data ? `em ${data}` : 'sem data registrada';
  const botao = `
    <a href="https://dashboard.flaviaschusciman.com/fluxo-caixa-pj.html" style="${S.btn}">
      Atualizar saldo no Fluxo de Caixa
    </a>`;

  if (desatualizado) {
    return layout(`
      <h2 style="${S.h2}">Atualize o saldo de caixa da sua empresa</h2>
      <p style="${S.p}">Olá, ${esc(nome)}!</p>
      <p style="${S.p}">
        O último saldo de caixa informado foi <strong>${brl(saldo)}</strong>, ${quando},
        abaixo da reserva mínima de <strong>${brl(minimo)}</strong> que você definiu.
        Esse valor tem mais de 15 dias e pode não mostrar o caixa de hoje.
      </p>
      <p style="${S.p}">
        Informe o saldo de hoje no Fluxo de Caixa. Leva menos de um minuto.
      </p>
      ${botao}
    `, { rodape: 'pj' });
  }

  return layout(`
    <h2 style="${S.h2}">Seu caixa está abaixo da reserva mínima</h2>
    <p style="${S.p}">Olá, ${esc(nome)}!</p>
    <p style="${S.p}">
      O saldo de caixa que você informou ${quando} é <strong>${brl(saldo)}</strong>,
      abaixo da reserva mínima de <strong>${brl(minimo)}</strong> que você definiu.
    </p>
    <p style="${S.p}">
      Revise antes de fazer novas retiradas ou distribuições. Se o saldo já mudou,
      atualize o valor no Fluxo de Caixa.
    </p>
    ${botao}
  `, { rodape: 'pj' });
}

/**
 * E-mail: contas a pagar e a receber (PJ) que vencem HOJE.
 * @param {string} nome           — nome da mentorada
 * @param {Array}  contasAPagar   — [{ nome, valor }]
 * @param {Array}  impostos       — [{ tributoNome, valor }]
 * @param {Array}  contasAReceber — [{ valorLiquido, valorBruto }]
 */
function emailVencimentosHojePJ(nome, contasAPagar, impostos, contasAReceber) {
  const brl = (v) => (v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const totalPagar   = contasAPagar.reduce((s, c) => s + (c.valor || 0), 0) + impostos.reduce((s, i) => s + (i.valor || 0), 0);
  const totalReceber = contasAReceber.reduce((s, c) => s + (c.valorLiquido ?? c.valorBruto ?? 0), 0);

  const linhaPagar = (label, valor) => `
    <tr>
      <td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;color:#111827;font-size:13px;">${label}</td>
      <td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;color:#0D2B45;font-weight:700;text-align:right;font-size:13px;">${brl(valor)}</td>
    </tr>`;

  const linhasPagar = [
    ...contasAPagar.map(c => linhaPagar(c.nome, c.valor)),
    ...impostos.map(i => linhaPagar(`Imposto: ${i.tributoNome}`, i.valor)),
  ].join('');

  const linhasReceber = contasAReceber.map((c, idx) =>
    linhaPagar(`Recebimento previsto ${idx + 1}`, c.valorLiquido ?? c.valorBruto)).join('');

  return layout(`
    <h2 style="${S.h2}">Vencimentos de hoje na sua empresa</h2>
    <p style="${S.p}">Olá, ${esc(nome)}!</p>
    ${linhasPagar ? `
      <p style="${S.p}"><strong>A pagar hoje — total ${brl(totalPagar)}</strong></p>
      <table width="100%" style="border-collapse:collapse;margin-bottom:16px;">${linhasPagar}</table>
    ` : ''}
    ${linhasReceber ? `
      <p style="${S.p}"><strong>A receber hoje — total ${brl(totalReceber)}</strong></p>
      <table width="100%" style="border-collapse:collapse;margin-bottom:16px;">${linhasReceber}</table>
    ` : ''}
    <a href="https://dashboard.flaviaschusciman.com/contas-a-pagar-pj.html" style="${S.btn}">
      Ver Contas a Pagar
    </a>
  `, { rodape: 'pj' });
}

/**
 * E-mail: lembrete de importação da declaração de IR (todo maio).
 * @param {string} nome — nome da mentorada
 */
function emailIR(nome) {
  return layout(`
    <h2 style="${S.h2}">Atualize seu patrimônio com a declaração de IR</h2>
    <p style="${S.p}">Olá, ${nome}!</p>
    <p style="${S.p}">
      É maio — época de declaração de Imposto de Renda. Aproveite para importar
      sua declaração no Dashboard e manter imóveis, participações societárias e
      outros ativos fora da corretora devidamente atualizados no seu patrimônio.
    </p>
    <p style="${S.p}">
      Com o patrimônio completo, a visão de alocação e as conciliações com suas
      reservas ficam muito mais precisas.
    </p>
    <a href="https://dashboard.flaviaschusciman.com/patrimonio.html" style="${S.btn}">
      Importar declaração IR
    </a>
  `);
}

/**
 * E-mail: reenvio de link de acesso.
 * @param {string} nome      — nome da mentorada
 * @param {string} linkSenha — link gerado pelo Firebase para definir senha
 */
/**
 * E-mail: convite para vincular contas (Modo Casal).
 * @param {string} nomeParceiro
 * @param {string} nomeMentorada
 * @param {boolean} contaNova — true se a conta do parceiro acabou de ser criada
 * @param {string|null} linkSenha — link de definicao de senha, so quando contaNova
 */
function emailConviteParceiro(nomeParceiroBruto, nomeMentoradaBruto, contaNova, linkSenha) {
  const nomeParceiro = esc(nomeParceiroBruto);
  const nomeMentorada = esc(nomeMentoradaBruto);
  return layout(`
    <h2 style="${S.h2}">${nomeMentorada} te convidou pro Dashboard Trilogia Financeira</h2>
    <p style="${S.p}">Olá, ${nomeParceiro}!</p>
    <p style="${S.p}">
      ${nomeMentorada} quer vincular as contas de vocês no Dashboard Trilogia
      Financeira, para acompanharem juntos o orçamento, patrimônio e reservas
      do casal. Cada um mantém a própria conta, a própria planilha e o
      próprio histórico. Só a visão consolidada passa a ser compartilhada,
      e só depois que você aceitar o vínculo.
    </p>
    ${contaNova ? `
    <p style="${S.p}">Sua conta já foi criada. Clique no botão abaixo para definir sua senha e acessar:</p>
    <a href="${linkSenha}" style="${S.btn}">Definir minha senha</a>
    ` : `
    <p style="${S.p}">Você já tem conta no Dashboard. Entre normalmente para ver o convite e aceitar ou recusar o vínculo.</p>
    <a href="https://dashboard.flaviaschusciman.com/login.html" style="${S.btn}">Entrar no Dashboard</a>
    `}
    <p style="${S.pSmall}">
      Nenhum dado é compartilhado até você aceitar o vínculo. Depois de
      aceito, qualquer um dos dois pode desfazer o vínculo a qualquer
      momento, sem precisar da aprovação do outro.
    </p>
  `);
}

/**
 * E-mail: parceiro aceitou o vínculo (enviado para quem convidou).
 */
function emailVinculoAceito(nomeBruto, nomeParceiroBruto) {
  const nome = esc(nomeBruto);
  const nomeParceiro = esc(nomeParceiroBruto);
  return layout(`
    <h2 style="${S.h2}">${nomeParceiro} aceitou o vínculo</h2>
    <p style="${S.p}">Olá, ${nome}!</p>
    <p style="${S.p}">
      ${nomeParceiro} aceitou vincular as contas de vocês no Dashboard
      Trilogia Financeira. O vínculo já está ativo.
    </p>
    <a href="https://dashboard.flaviaschusciman.com/index.html" style="${S.btn}">Ver dashboard</a>
  `);
}

/**
 * E-mail: parceiro recusou o vínculo (enviado para quem convidou).
 */
function emailVinculoRecusado(nomeBruto, nomeParceiroBruto) {
  const nome = esc(nomeBruto);
  const nomeParceiro = esc(nomeParceiroBruto);
  return layout(`
    <h2 style="${S.h2}">${nomeParceiro} recusou o vínculo</h2>
    <p style="${S.p}">Olá, ${nome}!</p>
    <p style="${S.p}">
      ${nomeParceiro} recusou o convite de vínculo de contas no Dashboard
      Trilogia Financeira. Nenhum dado foi compartilhado. Você pode enviar
      um novo convite quando quiser.
    </p>
  `);
}

function emailReenvioAcesso(nome, linkSenha) {
  return layout(`
    <h2 style="${S.h2}">Seu link de acesso ao Dashboard</h2>
    <p style="${S.p}">Olá, ${nome}!</p>
    <p style="${S.p}">
      Um novo link de acesso foi gerado para sua conta no Dashboard Trilogia.
      Clique no botão abaixo para definir (ou redefinir) sua senha e entrar na plataforma.
    </p>
    <a href="${linkSenha}" style="${S.btn}">
      Definir minha senha
    </a>
    <p style="${S.pSmall}">
      Se você não esperava este e-mail, pode ignorá-lo com segurança.
      O link expira em 24 horas.
    </p>
  `);
}

/**
 * E-mail: convite para usuário secundário do Dashboard PJ (02/09/2026,
 * acesso multiusuário — ex: a funcionária que cuida das contas a receber).
 * @param {string} nomeUsuario — nome da pessoa convidada
 * @param {string} nomeEmpresa — nome da empresa (conta PJ titular)
 * @param {string} linkSenha   — link gerado pelo Firebase para definir senha
 */
function emailConviteUsuarioSecundarioPJ(nomeUsuario, nomeEmpresa, linkSenha) {
  return layout(`
    <h2 style="${S.h2}">Você foi convidada para o Dashboard PJ</h2>
    <p style="${S.p}">Olá, ${nomeUsuario}!</p>
    <p style="${S.p}">
      Você recebeu acesso ao Dashboard PJ de <strong>${nomeEmpresa}</strong>.
      Clique no botão abaixo para definir sua senha e entrar na plataforma.
    </p>
    <a href="${linkSenha}" style="${S.btn}">
      Definir minha senha
    </a>
    <p style="${S.pSmall}">
      Seu acesso é restrito às áreas liberadas pela titular da conta.
      Se você não esperava este e-mail, pode ignorá-lo com segurança.
      O link expira em 24 horas.
    </p>
  `);
}

/**
 * E-mail: boas-vindas com link de criação de senha.
 * @param {string} nome      — nome da mentorada
 * @param {string} linkSenha — link gerado pelo Firebase para definir senha
 */
function emailBoasVindas(nome, contexto = 'mentoria') {
  // Já tem login (ex: mentorada PF que ganhou o PJ): entra com a mesma senha,
  // então não faz sentido mandar criar senha (06/11/2026).
  if (contexto === 'dashboard-pj-existente') {
    return layout(`
      <h2 style="${S.h2}">Bem-vinda ao Dashboard PJ</h2>
      <p style="${S.p}">Olá, ${nome}!</p>
      <p style="${S.p}">
        Seu acesso ao Dashboard PJ está liberado. Você entra com o
        <strong>mesmo e-mail e a mesma senha</strong> que já usa no Dashboard Trilogia.
      </p>
      <a href="https://dashboard.flaviaschusciman.com/login-pj.html" style="${S.btn}">
        Acessar o Dashboard PJ
      </a>
      <p style="${S.p}">
        No primeiro acesso, você vai preencher um cadastro rápido da sua empresa
        (nome, CNPJ opcional e regime tributário) antes de começar a usar.
      </p>
      <p style="${S.pSmall}">
        Se não lembrar a senha, clique em "Esqueci minha senha" na tela de login.
        Qualquer dúvida, fale diretamente com a Flávia pelo WhatsApp.
      </p>
    `);
  }
  const linkLogin = contexto === 'dashboard-pj'
    ? 'https://dashboard.flaviaschusciman.com/login-pj.html'
    : 'https://dashboard.flaviaschusciman.com/login.html';
  const intro = contexto === 'raio-x'
    ? {
        titulo: 'Bem-vinda ao seu Raio-X Financeiro',
        paragrafo: `
          Sua conta está criada e você já tem <strong>30 dias de acesso</strong> ao módulo de
          Orçamento do Dashboard Trilogia. É só entrar, colar ou anexar seu extrato e fatura,
          e a inteligência artificial classifica tudo automaticamente para você.
        `,
        botao: 'Acessar o Dashboard',
        extra: `
          <p style="${S.p}">
            Dentro do Orçamento, clique em <strong>"Importar extrato com IA"</strong> para começar.
            Você pode importar quantas vezes quiser durante os 30 dias.
          </p>
          <p style="${S.pSmall}">
            Se depois da degustação você quiser continuar, o upgrade para o Dashboard completo
            mantém a mesma conta e os mesmos dados — nada se perde.
          </p>
        `,
      }
    : contexto === 'dashboard-pj'
    ? {
        titulo: 'Bem-vinda ao Dashboard PJ',
        paragrafo: `
          Sua conta está criada e o Dashboard PJ da sua empresa já está pronto para você.
          Para definir sua senha e acessar pela primeira vez, clique no botão abaixo:
        `,
        botao: 'Acessar o Dashboard PJ',
        extra: `
          <p style="${S.pSmall}">
            No primeiro acesso, você vai preencher um cadastro rápido da sua empresa
            (nome, CNPJ opcional e regime tributário) antes de começar a usar.
          </p>
        `,
      }
    : {
        titulo: 'Bem-vinda ao Dashboard Trilogia',
        paragrafo: `
          Sua conta está criada e o Dashboard já está pronto para você.
          Para definir sua senha e acessar pela primeira vez, clique no botão abaixo:
        `,
        botao: 'Acessar o Dashboard',
        extra: '',
      };
  return layout(`
    <h2 style="${S.h2}">${intro.titulo}</h2>
    <p style="${S.p}">Olá, ${nome}!</p>
    <p style="${S.p}">${intro.paragrafo}</p>
    <a href="${linkLogin}" style="${S.btn}">
      ${intro.botao}
    </a>
    <p style="${S.p}" style="margin-top:20px">
      Na tela de login, clique em <strong>"Primeiro acesso — criar minha senha"</strong>
      (ou "Esqueci minha senha"), informe este e-mail e você receberá um link
      para criar sua senha na hora.
    </p>
    ${intro.extra}
    <p style="${S.pSmall}">
      Qualquer dúvida, fale diretamente com a Flávia pelo WhatsApp.
    </p>
  `);
}

/**
 * E-mail: aviso de expiração de acesso em 7 dias.
 * @param {string} nome — nome da mentorada
 */
function emailExpiracaoProxima(nome) {
  return layout(`
    <h2 style="${S.h2}">Seu acesso expira em 7 dias</h2>
    <p style="${S.p}">Olá, ${nome}!</p>
    <p style="${S.p}">
      Seu acesso ao Dashboard Trilogia expira em <strong>7 dias</strong>.
      Para continuar acompanhando seu patrimônio, reservas e orçamento,
      renove sua assinatura antes do vencimento.
    </p>
    <a href="https://dashboard.flaviaschusciman.com" style="${S.btn}">
      Acessar o Dashboard
    </a>
    <p style="${S.pSmall}">
      Em caso de dúvidas, entre em contato diretamente com a Flávia
      pelo WhatsApp ou e-mail.
    </p>
  `);
}

/**
 * E-mail: cobranças com vencimento hoje — enviado para a Flávia.
 * @param {Array} cobrancas — lista de objetos { nomeAluna, produto, numero, total, valor, vencimento, formaPagamento }
 */
function emailCobrancasDia(cobrancas) {
  const brl = (v) => (v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const fmt  = (iso) => {
    const [a, m, d] = iso.split('-');
    return `${d}/${m}/${a}`;
  };
  const PRODUTO_LABEL = {
    mentoria: 'Mentoria', private: 'Private',
    clube: 'Clube', dashboard: 'Dashboard', outro: 'Outro',
  };
  const PAGAMENTO_LABEL = {
    kiwify: 'Kiwify', pix: 'PIX', transferencia: 'Transferência', outro: 'Outro',
  };

  const linhas = cobrancas.map(c => `
    <tr>
      <td style="padding:10px 12px;border-bottom:1px solid #e5e7eb;color:#111827;font-size:13px;">
        ${c.nomeAluna}
      </td>
      <td style="padding:10px 12px;border-bottom:1px solid #e5e7eb;color:#4b5563;font-size:13px;">
        ${PRODUTO_LABEL[c.produto] || c.produto}
        ${c.total > 1 ? `<span style="font-size:11px;color:#9ca3af"> · ${c.numero}/${c.total}</span>` : ''}
      </td>
      <td style="padding:10px 12px;border-bottom:1px solid #e5e7eb;color:#4b5563;font-size:13px;">
        ${PAGAMENTO_LABEL[c.formaPagamento] || c.formaPagamento || '—'}
      </td>
      <td style="padding:10px 12px;border-bottom:1px solid #e5e7eb;color:#0D2B45;font-weight:700;text-align:right;font-size:13px;">
        ${brl(c.valor)}
      </td>
    </tr>`).join('');

  const total = cobrancas.reduce((s, c) => s + (c.valor || 0), 0);

  return layout(`
    <h2 style="${S.h2}">Cobranças do dia ${fmt(cobrancas[0]?.vencimento || new Date().toISOString().slice(0,10))}</h2>
    <p style="${S.p}">
      Você tem <strong>${cobrancas.length} cobrança${cobrancas.length !== 1 ? 's' : ''}</strong>
      com vencimento hoje. Total previsto: <strong style="color:#0D2B45">${brl(total)}</strong>.
    </p>
    <table style="width:100%;border-collapse:collapse;background:#f9fafb;border-radius:8px;overflow:hidden;border:1px solid #e5e7eb;">
      <thead>
        <tr style="background:#f3f4f6;">
          <th style="padding:10px 12px;text-align:left;font-size:11px;color:#6b7280;font-weight:600;text-transform:uppercase;letter-spacing:.05em;">Aluna</th>
          <th style="padding:10px 12px;text-align:left;font-size:11px;color:#6b7280;font-weight:600;text-transform:uppercase;letter-spacing:.05em;">Produto</th>
          <th style="padding:10px 12px;text-align:left;font-size:11px;color:#6b7280;font-weight:600;text-transform:uppercase;letter-spacing:.05em;">Forma</th>
          <th style="padding:10px 12px;text-align:right;font-size:11px;color:#6b7280;font-weight:600;text-transform:uppercase;letter-spacing:.05em;">Valor</th>
        </tr>
      </thead>
      <tbody>${linhas}</tbody>
    </table>
    <p style="margin:12px 0 20px;text-align:right;font-size:13px;color:#6b7280;">
      Total: <strong style="color:#0D2B45;">${brl(total)}</strong>
    </p>
    <a href="https://dashboard.flaviaschusciman.com/admin.html" style="${S.btn}">
      Abrir painel admin
    </a>
  `);
}

/**
 * E-mail: tributos PJ com vencimento hoje — enviado para a Flávia.
 * @param {Array} impostos — lista de objetos { tributoNome, mes, ano, trimestre, valor, vencimento }
 */
function emailImpostosDia(impostos) {
  const brl = (v) => (v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const fmt  = (iso) => {
    const [a, m, d] = iso.split('-');
    return `${d}/${m}/${a}`;
  };
  const MESES = ['jan','fev','mar','abr','mai','jun','jul','ago','set','out','nov','dez'];

  const linhas = impostos.map(i => `
    <tr>
      <td style="padding:10px 12px;border-bottom:1px solid #e5e7eb;color:#111827;font-size:13px;">
        ${i.tributoNome}
      </td>
      <td style="padding:10px 12px;border-bottom:1px solid #e5e7eb;color:#4b5563;font-size:13px;">
        ${i.trimestre ? `${i.trimestre}º tri/${i.ano}` : `${MESES[i.mes - 1]}/${i.ano}`}
      </td>
      <td style="padding:10px 12px;border-bottom:1px solid #e5e7eb;color:#0D2B45;font-weight:700;text-align:right;font-size:13px;">
        ${brl(i.valor)}
      </td>
    </tr>`).join('');

  const total = impostos.reduce((s, i) => s + (i.valor || 0), 0);

  return layout(`
    <h2 style="${S.h2}">Tributos PJ com vencimento ${fmt(impostos[0]?.vencimento || new Date().toISOString().slice(0,10))}</h2>
    <p style="${S.p}">
      Você tem <strong>${impostos.length} tributo${impostos.length !== 1 ? 's' : ''}</strong>
      com vencimento hoje. Total previsto: <strong style="color:#0D2B45">${brl(total)}</strong>.
    </p>
    <table style="width:100%;border-collapse:collapse;background:#f9fafb;border-radius:8px;overflow:hidden;border:1px solid #e5e7eb;">
      <thead>
        <tr style="background:#f3f4f6;">
          <th style="padding:10px 12px;text-align:left;font-size:11px;color:#6b7280;font-weight:600;text-transform:uppercase;letter-spacing:.05em;">Tributo</th>
          <th style="padding:10px 12px;text-align:left;font-size:11px;color:#6b7280;font-weight:600;text-transform:uppercase;letter-spacing:.05em;">Competência</th>
          <th style="padding:10px 12px;text-align:right;font-size:11px;color:#6b7280;font-weight:600;text-transform:uppercase;letter-spacing:.05em;">Valor</th>
        </tr>
      </thead>
      <tbody>${linhas}</tbody>
    </table>
    <p style="margin:12px 0 20px;text-align:right;font-size:13px;color:#6b7280;">
      Total: <strong style="color:#0D2B45;">${brl(total)}</strong>
    </p>
    <a href="https://dashboard.flaviaschusciman.com/admin.html" style="${S.btn}">
      Abrir painel admin
    </a>
  `);
}

/**
 * E-mail: lembrete para configurar o planejamento do próximo mês (enviado no dia 28).
 * @param {string} nome        — nome da mentorada
 * @param {string} proximoMes  — ex. "junho de 2026"
 */
function emailLembretePlanejamento(nome, proximoMes) {
  return layout(`
    <h2 style="${S.h2}">Configure o planejamento de ${proximoMes}</h2>
    <p style="${S.p}">Olá, ${nome}!</p>
    <p style="${S.p}">
      O mês está chegando ao fim. Que tal já definir quanto você planeja gastar
      em cada categoria em <strong>${proximoMes}</strong>?
    </p>
    <p style="${S.p}">
      Com o planejamento configurado, você recebe alertas automáticos quando
      estiver se aproximando do limite em qualquer categoria.
    </p>
    <a href="https://dashboard.flaviaschusciman.com/orcamento.html" style="${S.btn}">
      Configurar planejamento
    </a>
  `);
}

/**
 * E-mail: novidades de junho/2026 — cartões, faturas, fixas, Raio-X, FAB.
 * @param {string} nome — nome da mentorada
 */
function emailNovidades(nome) {
  const featureItem = (emoji, titulo, desc) =>
    `<tr><td style="padding:12px 0;border-bottom:1px solid #f3f4f6;vertical-align:top;">
      <table cellpadding="0" cellspacing="0" border="0" width="100%"><tr>
        <td style="width:32px;vertical-align:top;padding-top:2px;font-size:20px;">${emoji}</td>
        <td style="padding-left:12px;">
          <p style="margin:0 0 4px;font-size:14px;font-weight:700;color:#0D2B45;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">${titulo}</p>
          <p style="margin:0;font-size:13px;color:#6b7280;line-height:1.6;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">${desc}</p>
        </td>
      </tr></table>
    </td></tr>`;

  return layout(`
    <h2 style="${S.h2}">Novidades no seu Dashboard — Junho 2026</h2>
    <p style="${S.p}">Olá, ${nome}!</p>
    <p style="${S.p}">
      Algumas atualizações chegaram no seu dashboard essa semana. Vou te contar o que mudou e como usar.
    </p>
    <table cellpadding="0" cellspacing="0" border="0" width="100%" style="margin-bottom:24px;">
      ${featureItem('💳','Lançamento no cartão ficou mais inteligente','Agora existe um modal dedicado para despesas no cartão. O sistema calcula automaticamente em qual fatura a compra vai cair, com base no dia de corte cadastrado. Se o banco adiantou o corte por feriado, tem um botão para ajustar manualmente. Compras parceladas também entraram nesse modal: você informa o valor total e o número de parcelas, e o sistema lança o valor correto em cada fatura automaticamente.')}
      ${featureItem('📋','Nova aba: Faturas','As faturas dos seus cartões agora têm uma aba própria. Cada cartão aparece com as despesas do mês, total da fatura e barra de uso do limite — verde, amarelo ou vermelho conforme o percentual gasto.')}
      ${featureItem('📌','Registrar fixas ficou mais fácil','Ao lançar uma despesa manualmente, dois novos atalhos aparecem: Despesa fixa (lança no mês atual e já cadastra como recorrente para os próximos meses) e Recorrência com prazo (você define quantos meses e o sistema lança automaticamente nesse período).')}
      ${featureItem('🤖','Raio-X + despesas fixas automáticas','Quando o Raio-X identifica uma despesa fixa, o CSV sai com essa marcação. Ao importar no dashboard, o sistema detecta e abre uma tela de confirmação: você escolhe quais quer cadastrar como fixas e elas entram direto no gerenciador de recorrentes, sem precisar cadastrar manualmente.')}
      ${featureItem('✦','Atalho rápido para lançar','O botão + dourado na tela inicial agora expande com três opções: Receita, Despesa e Despesa no cartão. Menos cliques para registrar.')}
    </table>
    <a href="https://dashboard.flaviaschusciman.com" style="${S.btn}">
      Acessar agora →
    </a>
    <p style="${S.pSmall}">Com carinho,<br><strong style="color:#0D2B45;">Flávia Schuscimann, CFP®</strong></p>
  `);
}

// ─── Novidades Jun/2026 (v2) ─────────────────────────────────────────────────

/**
 * E-mail: novidades de junho/2026 v2 — cartões, faturas, fixas, Raio-X, FAB.
 * @param {string} nome — nome da mentorada
 */
function emailNovidadesJun2026(nome) {
  const featureItem = (emoji, titulo, desc) =>
    `<tr><td style="padding:12px 0;border-bottom:1px solid #f3f4f6;vertical-align:top;">
      <table cellpadding="0" cellspacing="0" border="0" width="100%"><tr>
        <td style="width:32px;vertical-align:top;padding-top:2px;font-size:20px;">${emoji}</td>
        <td style="padding-left:12px;">
          <p style="margin:0 0 4px;font-size:14px;font-weight:700;color:#0D2B45;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">${titulo}</p>
          <p style="margin:0;font-size:13px;color:#6b7280;line-height:1.6;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">${desc}</p>
        </td>
      </tr></table>
    </td></tr>`;

  return layout(`
    <h2 style="${S.h2}">Novidades no seu Dashboard — Junho 2026</h2>
    <p style="${S.p}">Olá, ${nome}!</p>
    <p style="${S.p}">
      Algumas atualizações chegaram no seu dashboard essa semana. Vou te contar o que mudou e como usar.
    </p>
    <table cellpadding="0" cellspacing="0" border="0" width="100%" style="margin-bottom:24px;">
      ${featureItem('💳','Lançamento no cartão ficou mais inteligente','Agora existe um modal dedicado para despesas no cartão. O sistema calcula automaticamente em qual fatura a compra vai cair, com base no dia de corte cadastrado. Se o banco adiantou o corte por feriado, tem um botão para ajustar manualmente. Compras parceladas também entraram nesse modal: você informa o valor total e o número de parcelas, e o sistema lança o valor correto em cada fatura automaticamente.')}
      ${featureItem('📋','Nova aba: Faturas','As faturas dos seus cartões agora têm uma aba própria. Cada cartão aparece com as despesas do mês, total da fatura e barra de uso do limite — verde, amarelo ou vermelho conforme o percentual gasto.')}
      ${featureItem('📌','Registrar fixas ficou mais fácil','Ao lançar uma despesa manualmente, dois novos atalhos aparecem: Despesa fixa (lança no mês atual e já cadastra como recorrente para os próximos meses) e Recorrência com prazo (você define quantos meses e o sistema lança automaticamente nesse período).')}
      ${featureItem('🤖','Raio-X + despesas fixas automáticas','Quando o Raio-X identifica uma despesa fixa, o CSV sai com essa marcação. Ao importar no dashboard, o sistema detecta e abre uma tela de confirmação: você escolhe quais quer cadastrar como fixas e elas entram direto no gerenciador de recorrentes, sem precisar cadastrar manualmente.')}
      ${featureItem('✦','Atalho rápido para lançar','O botão + dourado na tela inicial agora expande com três opções: Receita, Despesa e Despesa no cartão. Menos cliques para registrar.')}
    </table>
    <a href="https://dashboard.flaviaschusciman.com" style="${S.btn}">
      Acessar agora →
    </a>
    <p style="${S.pSmall}">Com carinho,<br><strong style="color:#0D2B45;">Flávia Schuscimann, CFP®</strong></p>
  `);
}

// ─── Novidades Jun/2026 v3 ───────────────────────────────────────────────────

function emailNovidadesJun2026v3(nome) {
  const featureItem = (emoji, titulo, desc) =>
    `<tr><td style="padding:12px 0;border-bottom:1px solid #f3f4f6;vertical-align:top;">
      <table cellpadding="0" cellspacing="0" border="0" width="100%"><tr>
        <td style="width:32px;vertical-align:top;padding-top:2px;font-size:20px;">${emoji}</td>
        <td style="padding-left:12px;">
          <p style="margin:0 0 4px;font-size:14px;font-weight:700;color:#0D2B45;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">${titulo}</p>
          <p style="margin:0;font-size:13px;color:#6b7280;line-height:1.6;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">${desc}</p>
        </td>
      </tr></table>
    </td></tr>`;

  return layout(`
    <h2 style="${S.h2}">Novidade no seu Dashboard — Junho 2026</h2>
    <p style="${S.p}">Olá, ${nome}!</p>
    <p style="${S.p}">
      Uma função nova está disponível no seu dashboard. Vai economizar tempo em registros do dia a dia.
    </p>
    <table cellpadding="0" cellspacing="0" border="0" width="100%" style="margin-bottom:24px;">
      ${featureItem('✨','Registre um gasto digitando uma frase','Toque em + na tela inicial, escolha Texto livre e digite algo como "gastei 45 no mercado" ou "recebi 3000 de salário". O dashboard identifica o valor, a categoria e o tipo automaticamente, mostra um preview para você confirmar e salva no orçamento do mês. Menos cliques, mesmo controle.')}
      ${featureItem('📅','CSV importa no mês certo automaticamente','Ao importar um extrato do Raio-X, o sistema agora lê as datas das transações e salva no período correto, sem precisar navegar até o mês antes de importar.')}
    </table>
    <a href="https://dashboard.flaviaschusciman.com" style="${S.btn}">
      Acessar agora →
    </a>
    <p style="${S.pSmall}">Com carinho,<br><strong style="color:#0D2B45;">Flávia Schuscimann, CFP®</strong></p>
  `);
}

// ─── Novidades Jul/2026 (v4) — Faturas + Jornada ─────────────────────────────

function emailNovidadesJul2026(nome) {
  const featureItem = (emoji, titulo, desc) =>
    `<tr><td style="padding:12px 0;border-bottom:1px solid #f3f4f6;vertical-align:top;">
      <table cellpadding="0" cellspacing="0" border="0" width="100%"><tr>
        <td style="width:32px;vertical-align:top;padding-top:2px;font-size:20px;">${emoji}</td>
        <td style="padding-left:12px;">
          <p style="margin:0 0 4px;font-size:14px;font-weight:700;color:#0D2B45;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">${titulo}</p>
          <p style="margin:0;font-size:13px;color:#6b7280;line-height:1.6;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">${desc}</p>
        </td>
      </tr></table>
    </td></tr>`;

  return layout(`
    <h2 style="${S.h2}">Atualizações no seu Dashboard — Julho 2026</h2>
    <p style="${S.p}">Olá, ${nome}!</p>
    <p style="${S.p}">
      Três melhorias chegaram ao seu dashboard esta semana — no controle de cartão de crédito e na aba Minha Jornada.
    </p>
    <table cellpadding="0" cellspacing="0" border="0" width="100%" style="margin-bottom:24px;">
      ${featureItem('💳','Faturas no mês certo — o do pagamento','A despesa de cartão agora aparece no mês em que o valor sai da conta. Uma compra feita após a data de corte vai automaticamente para o mês seguinte, sem precisar ajustar nada.')}
      ${featureItem('💸','Pagou parcial? O saldo vai para o próximo mês','Ao confirmar um pagamento parcial de fatura, o saldo restante é lançado como despesa automática no mês seguinte — para o seu planejamento não ficar descoberto.')}
      ${featureItem('🗺️','Materiais dos encontros na Jornada','Documentos, links e entregáveis compartilhados em cada encontro agora aparecem diretamente na aba Minha Jornada do app.')}
    </table>
    <a href="https://dashboard.flaviaschusciman.com" style="${S.btn}">
      Acessar o Dashboard →
    </a>
    <p style="${S.pSmall}">Com carinho,<br><strong style="color:#0D2B45;">Flávia Schuscimann, CFP®</strong></p>
  `);
}

// ─── Balanço de Julho/2026 — Detalhe, Planejamento e despesas fixas ─────────

function emailBalancoJul2026(nome) {
  const item = (emoji, titulo, desc) =>
    `<tr><td style="padding:11px 0;border-bottom:1px solid #f3f4f6;vertical-align:top;">
      <table cellpadding="0" cellspacing="0" border="0" width="100%"><tr>
        <td style="width:28px;vertical-align:top;padding-top:2px;font-size:18px;">${emoji}</td>
        <td style="padding-left:10px;">
          <p style="margin:0 0 3px;font-size:13px;font-weight:700;color:#0D2B45;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">${titulo}</p>
          <p style="margin:0;font-size:12px;color:#6b7280;line-height:1.55;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">${desc}</p>
        </td>
      </tr></table>
    </td></tr>`;

  const secao = (titulo) =>
    `<tr><td style="padding:18px 0 6px;">
      <p style="margin:0;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:#9ca3af;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">${titulo}</p>
    </td></tr>`;

  return layout(`
    <h2 style="${S.h2}">Detalhe, Planejamento e despesas fixas — mais precisos</h2>
    <p style="${S.p}">Olá, ${nome}!</p>
    <p style="${S.p}">
      Revisamos a aba Detalhe do orçamento a fundo esta semana. Agora ela mostra tudo o que compõe o seu mês — e bate certinho com o Planejamento e com a tela inicial:
    </p>

    <table cellpadding="0" cellspacing="0" border="0" width="100%" style="margin-bottom:8px;">

      ${secao('📊 Aba Detalhe — o quadro completo')}
      ${item('🧾','Todas as despesas num só lugar','Já lançadas, pendentes, faturas a vencer e até as despesas fixas que ainda não foram lançadas neste mês — tudo aparece na aba Detalhe agora.')}
      ${item('✅','Total bate com o Planejamento','O total da aba Detalhe agora é exatamente igual ao Realizado do Planejamento — sem mais diferenças entre as duas telas.')}
      ${item('🏠','Tela inicial consistente','O card de Despesa na tela inicial passou a usar o mesmo critério do Detalhe — o número que você vê ao abrir o app agora é o mesmo em qualquer lugar do dashboard.')}

      ${secao('🔄 Despesas fixas — mais previsíveis')}
      ${item('📅','Só valem a partir do mês certo','Uma despesa fixa nova passa a contar a partir do mês que você escolher — ela não aparece mais retroativamente em meses anteriores.')}
      ${item('⏭️','"Pular este mês" funciona em qualquer mês','Corrigimos um problema em que pular uma ocorrência de despesa fixa num mês futuro não tinha efeito.')}
      ${item('🗓️','Lançamento vai pro mês certo','Ao registrar algo com data de outro mês (ex: já pensando no próximo), o lançamento agora é salvo no mês da data escolhida, não no mês que você estava vendo na tela.')}

      ${secao('📈 Saldo Projetado')}
      ${item('🔮','Mais preciso','O Saldo Projetado Futuro agora também desconta as despesas fixas ainda não lançadas, refletindo melhor o que realmente vai sair da conta.')}

    </table>

    <table cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:20px 0;background:#FBF8F1;border:1px solid #E8D9B5;border-radius:10px;">
      <tr><td style="padding:16px 18px;">
        <p style="margin:0 0 6px;font-size:12px;font-weight:700;color:#CFAE65;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">🔜 O QUE VEM POR AÍ</p>
        <p style="margin:0;font-size:13px;color:#0D2B45;line-height:1.6;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">
          Estamos trabalhando para permitir <strong>múltiplas contas correntes</strong> dentro do orçamento — pra você acompanhar cada conta separadamente, tudo no mesmo lugar.
        </p>
      </td></tr>
    </table>

    <a href="https://dashboard.flaviaschusciman.com/orcamento.html" style="${S.btn}">
      Ver o orçamento →
    </a>
    <p style="${S.pSmall}">Com carinho,<br><strong style="color:#0D2B45;">Flávia Schuscimann, CFP®</strong></p>
  `);
}

// ─── Múltiplas contas correntes — Jul/2026 ───────────────────────────────────

function emailMultiplasContasJul2026(nome) {
  const item = (emoji, titulo, desc) =>
    `<tr><td style="padding:11px 0;border-bottom:1px solid #f3f4f6;vertical-align:top;">
      <table cellpadding="0" cellspacing="0" border="0" width="100%"><tr>
        <td style="width:28px;vertical-align:top;padding-top:2px;font-size:18px;">${emoji}</td>
        <td style="padding-left:10px;">
          <p style="margin:0 0 3px;font-size:13px;font-weight:700;color:#0D2B45;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">${titulo}</p>
          <p style="margin:0;font-size:12px;color:#6b7280;line-height:1.55;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">${desc}</p>
        </td>
      </tr></table>
    </td></tr>`;

  const secao = (titulo) =>
    `<tr><td style="padding:18px 0 6px;">
      <p style="margin:0;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:#9ca3af;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">${titulo}</p>
    </td></tr>`;

  return layout(`
    <h2 style="${S.h2}">Chegou: múltiplas contas correntes</h2>
    <p style="${S.p}">Olá, ${nome}!</p>
    <p style="${S.p}">
      A novidade que a gente vinha adiantando chegou: agora dá para cadastrar mais de uma conta corrente no seu orçamento e escolher, lançamento a lançamento, onde cada uma entra.
    </p>

    <table cellpadding="0" cellspacing="0" border="0" width="100%" style="margin-bottom:8px;">

      ${secao('🏦 Múltiplas contas')}
      ${item('➕','Cadastre quantas contas usar','Em Contas, no orçamento, adicione cada conta corrente que você movimenta e alterne entre elas ou veja tudo somado no modo Consolidado.')}
      ${item('🎯','Escolha a conta ao lançar','Toda despesa ou receita manual agora tem um campo de conta — só aparece pra quem já tem mais de uma cadastrada.')}
      ${item('💳','E na hora de pagar a fatura também','Ao confirmar o pagamento de uma fatura de cartão, você escolhe de qual conta o valor saiu — o cartão em si não fica preso a nenhuma conta.')}

      ${secao('🛠️ Também corrigimos')}
      ${item('✅','Lançamento de hoje pede confirmação','Receitas e despesas com data de hoje agora só entram no caixa depois de confirmadas — igual já acontecia com datas futuras.')}
      ${item('🧾','Fatura paga não some mais','Corrigimos um erro em que confirmar o pagamento de uma fatura sem itens detalhados (só ajuste) fazia ela desaparecer da aba Faturas e parar de contar no saldo.')}
      ${item('📊','Fatura paga aparece no Resumo por categoria','O valor de uma fatura já paga agora entra também na lista por categoria do Resumo, não só no total do topo.')}

    </table>

    <a href="https://dashboard.flaviaschusciman.com/orcamento.html" style="${S.btn}">
      Ver o orçamento →
    </a>
    <p style="${S.pSmall}">Com carinho,<br><strong style="color:#0D2B45;">Flávia Schuscimann, CFP®</strong></p>
  `);
}

// ─── Importar extrato com IA, direto no Orçamento — Jul/2026 ──────────────────

function emailRaioXJul2026(nome) {
  const item = (emoji, titulo, desc) =>
    `<tr><td style="padding:11px 0;border-bottom:1px solid #f3f4f6;vertical-align:top;">
      <table cellpadding="0" cellspacing="0" border="0" width="100%"><tr>
        <td style="width:28px;vertical-align:top;padding-top:2px;font-size:18px;">${emoji}</td>
        <td style="padding-left:10px;">
          <p style="margin:0 0 3px;font-size:13px;font-weight:700;color:#0D2B45;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">${titulo}</p>
          <p style="margin:0;font-size:12px;color:#6b7280;line-height:1.55;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">${desc}</p>
        </td>
      </tr></table>
    </td></tr>`;

  const secao = (titulo) =>
    `<tr><td style="padding:18px 0 6px;">
      <p style="margin:0;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:#9ca3af;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">${titulo}</p>
    </td></tr>`;

  return layout(`
    <h2 style="${S.h2}">Chegou: importar extrato com IA, direto no Dashboard</h2>
    <p style="${S.p}">Olá, ${nome}!</p>
    <p style="${S.p}">
      A classificação por inteligência artificial que você conhecia pelo Raio-X saiu do agente de chat e entrou direto na aba Orçamento do seu Dashboard. Não precisa mais abrir outra conversa nem colar entre duas telas — cai direto no seu orçamento.
    </p>

    <table cellpadding="0" cellspacing="0" border="0" width="100%" style="margin-bottom:8px;">

      ${secao('⚡ O que mudou')}
      ${item('📥','Botão "Importar extrato com IA" no Orçamento','Na aba Orçamento, cole o texto ou envie o PDF do extrato ou da fatura do cartão — a IA lê e classifica cada lançamento.')}
      ${item('✅','Você só revisa antes de confirmar','Quando um lançamento não é claro, o Dashboard pergunta antes de confirmar — igual o agente já fazia, só que sem sair da tela.')}
      ${item('🔁','Quantas vezes quiser','Importe extratos e faturas à vontade, direto no mês certo, sem depender de outra ferramenta.')}

    </table>

    <a href="https://dashboard.flaviaschusciman.com/orcamento.html" style="${S.btn}">
      Ver o orçamento →
    </a>
    <p style="${S.pSmall}">Com carinho,<br><strong style="color:#0D2B45;">Flávia Schuscimann, CFP®</strong></p>
  `);
}

// ─── Importar Patrimônio com IA — IR, corretora e dívidas — Jul/2026 ──────────

function emailPatrimonioIAJul2026(nome) {
  const item = (emoji, titulo, desc) =>
    `<tr><td style="padding:11px 0;border-bottom:1px solid #f3f4f6;vertical-align:top;">
      <table cellpadding="0" cellspacing="0" border="0" width="100%"><tr>
        <td style="width:28px;vertical-align:top;padding-top:2px;font-size:18px;">${emoji}</td>
        <td style="padding-left:10px;">
          <p style="margin:0 0 3px;font-size:13px;font-weight:700;color:#0D2B45;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">${titulo}</p>
          <p style="margin:0;font-size:12px;color:#6b7280;line-height:1.55;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">${desc}</p>
        </td>
      </tr></table>
    </td></tr>`;

  const secao = (titulo) =>
    `<tr><td style="padding:18px 0 6px;">
      <p style="margin:0;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:#9ca3af;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">${titulo}</p>
    </td></tr>`;

  return layout(`
    <h2 style="${S.h2}">Chegou: importe seu Patrimônio com IA</h2>
    <p style="${S.p}">Olá, ${nome}!</p>
    <p style="${S.p}">
      Declaração de IR, posição da corretora e dívidas agora entram no seu Dashboard do mesmo jeito que o extrato do Orçamento: cole o texto ou envie o PDF/foto, e a IA organiza tudo — sem planilha, sem CSV.
    </p>

    <table cellpadding="0" cellspacing="0" border="0" width="100%" style="margin-bottom:8px;">

      ${secao('🏦 O que mudou')}
      ${item('🏠','IR e corretora não se misturam mais','A declaração de IR só traz bens não financeiros (imóveis, veículos, bens móveis) — investimentos entram só pela posição da corretora, sempre atualizados.')}
      ${item('🏦','Mais de uma posição de corretora','Casal ou mais de uma corretora? Cada posição fica separada e nomeada — importar uma nova não apaga a outra, e o total soma todas.')}
      ${item('🚗','Automóveis e Bens Móveis, separados de Alternativos','Um carro não conta mais como cripto ou COE na tela de patrimônio nem na cobertura das suas Reservas.')}
      ${item('🔍','Classificação de fundos mais criteriosa','A IA olha a estratégia real do fundo, não só o rótulo do documento — quando não tem certeza, pede pra você confirmar antes de salvar.')}
      ${item('💳','Dívidas: mais seguro reimportar','Agora avisa antes de substituir a lista, e preserva o checklist de parcelas já pagas das dívidas que continuam existindo.')}

    </table>

    <a href="https://dashboard.flaviaschusciman.com/patrimonio.html" style="${S.btn}">
      Ver o Patrimônio →
    </a>
    <p style="${S.pSmall}">Com carinho,<br><strong style="color:#0D2B45;">Flávia Schuscimann, CFP®</strong></p>
  `);
}

// ─── Comunicado Técnico ───────────────────────────────────────────────────────

function emailComunicadoTecnico(nome) {
  return layout(`
    <h2 style="${S.h2}">Aviso sobre o Dashboard Trilogia</h2>
    <p style="${S.p}">Olá, ${nome}!</p>
    <p style="${S.p}">
      Identificamos uma instabilidade temporária no acesso ao Dashboard Trilogia pelo celular.
      O problema já foi corrigido — mas se o app estiver travando na tela de carregamento
      ou não abrindo corretamente, siga os passos abaixo para resolver em menos de 1 minuto.
    </p>
    <p style="margin:0 0 12px;font-size:14px;font-weight:700;color:#0D2B45;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">
      Como resolver no Android:
    </p>
    <p style="margin:0 0 20px;font-size:14px;color:#4b5563;line-height:1.8;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">
      1. Desinstale o app da tela inicial (segure o ícone → Desinstalar)<br>
      2. Abra o Chrome e acesse <strong style="color:#0D2B45;">dashboard.flaviaschusciman.com</strong><br>
      3. Faça login normalmente<br>
      4. Toque em <strong style="color:#0D2B45;">"Instalar"</strong> no banner que aparece na parte de baixo<br>
      5. Pronto — app reinstalado e funcionando
    </p>
    <p style="margin:0 0 12px;font-size:14px;font-weight:700;color:#0D2B45;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">
      Como resolver no iPhone:
    </p>
    <p style="margin:0 0 28px;font-size:14px;color:#4b5563;line-height:1.8;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">
      1. Exclua o app da tela inicial (segure o ícone → Excluir)<br>
      2. Abra o Safari e acesse <strong style="color:#0D2B45;">dashboard.flaviaschusciman.com</strong><br>
      3. Toque no ícone de compartilhar → <strong style="color:#0D2B45;">"Adicionar à Tela de Início"</strong>
    </p>
    <a href="https://dashboard.flaviaschusciman.com" style="${S.btn}">
      Acessar o dashboard →
    </a>
    <p style="${S.pSmall}">
      Qualquer dúvida, responda este e-mail.<br>
      <strong style="color:#0D2B45;">Flávia Schuscimann, CFP®</strong>
    </p>
  `);
}

// ─── Relatório Mensal ─────────────────────────────────────────────────────────

/**
 * E-mail: relatório do mês anterior enviado no dia 1.
 * @param {string} nome
 * @param {string} nomeMes  — ex: "Maio de 2026"
 * @param {object} orc      — { receita, despesa, sobra, aporte }
 * @param {number} pl       — patrimônio líquido atual
 * @param {number} totalReservas
 */
// achado 01/09/2026, Flávia: 6º parâmetro opcional pra reemitir um relatório
// já enviado com número errado, avisando a mentorada da correção pontual —
// notifDia1 (fluxo normal, todo dia 1) nunca passa esse parâmetro.
function emailRelatorioMensal(nome, nomeMes, orc, pl, totalReservas, notaCorrecao = null) {
  const brl = (v) => (v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const pct = (v, t) => t > 0 ? ((v / t) * 100).toFixed(1) + '%' : '—';

  const sobraPositiva = (orc.sobra || 0) >= 0;
  const sobraColor    = sobraPositiva ? '#16a34a' : '#dc2626';
  const aporteFeito   = (orc.aporte || 0) > 0;

  const card = (label, valor, cor = '#0D2B45', sub = '') => `
    <td style="width:50%;padding:4px;">
      <div style="background:#f8fafc;border-radius:10px;padding:16px 14px;border-left:3px solid ${cor};">
        <div style="font-size:11px;color:#6b7280;text-transform:uppercase;letter-spacing:.05em;margin-bottom:6px;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">${label}</div>
        <div style="font-size:18px;font-weight:700;color:${cor};font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">${valor}</div>
        ${sub ? `<div style="font-size:11px;color:#9ca3af;margin-top:3px;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">${sub}</div>` : ''}
      </div>
    </td>`;

  return layout(`
    <h2 style="${S.h2}">Seu resumo de ${nomeMes}</h2>
    <p style="${S.p}">Olá, ${nome}! Aqui está como foi o seu mês financeiro.</p>
    ${notaCorrecao ? `
    <div style="background:#fef3c7;border-left:3px solid #f59e0b;border-radius:8px;padding:12px 16px;margin-bottom:16px;">
      <p style="margin:0;font-size:13px;color:#92400e;line-height:1.5;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">${notaCorrecao}</p>
    </div>` : ''}

    <!-- Cards de orçamento -->
    <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:8px;">
      <tr>
        ${card('Receita', brl(orc.receita), '#0D2B45')}
        ${card('Despesas', brl(orc.despesa), '#dc2626', pct(orc.despesa, orc.receita) + ' da receita')}
      </tr>
    </table>
    <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:8px;">
      <tr>
        ${card('Sobra do mês', brl(orc.sobra), sobraColor, pct(Math.abs(orc.sobra), orc.receita) + ' da receita')}
        ${card('Aporte efetivado', aporteFeito ? brl(orc.aporte) : '—', aporteFeito ? '#16a34a' : '#9ca3af', aporteFeito ? pct(orc.aporte, orc.receita) + ' da receita' : 'Nenhum aporte registrado')}
      </tr>
    </table>

    <!-- Patrimônio -->
    ${pl > 0 ? `
    <div style="background:#0D2B45;border-radius:10px;padding:18px 20px;margin:16px 0;">
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <div>
          <div style="font-size:11px;color:rgba(255,255,255,0.6);text-transform:uppercase;letter-spacing:.05em;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">Patrimônio Líquido</div>
          <div style="font-size:22px;font-weight:700;color:#CFAE65;margin-top:4px;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">${brl(pl)}</div>
        </div>
        ${totalReservas > 0 ? `
        <div style="text-align:right;">
          <div style="font-size:11px;color:rgba(255,255,255,0.6);text-transform:uppercase;letter-spacing:.05em;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">Total em reservas</div>
          <div style="font-size:16px;font-weight:600;color:#fff;margin-top:4px;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">${brl(totalReservas)}</div>
        </div>` : ''}
      </div>
    </div>` : ''}

    <!-- Mensagem motivacional personalizada -->
    <p style="${S.p}">
      ${!aporteFeito
        ? 'Que tal registrar um aporte este mês? Pequenos investimentos consistentes fazem a maior diferença no longo prazo.'
        : sobraPositiva
          ? 'Ótimo trabalho! Você teve sobra positiva e ainda efetivou um aporte. Siga assim.'
          : 'Você efetivou um aporte — isso é o mais importante. Revise as categorias de despesa para aumentar a sobra no próximo mês.'}
    </p>

    <a href="https://dashboard.flaviaschusciman.com/orcamento.html" style="${S.btn}">
      Ver orçamento completo →
    </a>
  `);
}

// ─── Fechamento Mensal (projeto fechamento-mensal, fase 03) ───────────────────

/**
 * Fechamento Mensal: substitui o resumo do dia 1 quando o modo está ligado.
 * Recebe os dados já calculados por lib/fechamento.js (montarDados) e o texto de
 * leitura (IA validada ou texto-padrão). Nenhum cálculo acontece aqui.
 * NÃO altera emailRelatorioMensal, que a reemissão manual ainda usa.
 */
function emailFechamentoMensal(nome, d, textoLeitura) {
  const brl = (v) => (v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const FONT = "font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;";
  const rotulo = (t) => `<div style="font-size:11px;color:#6b7280;text-transform:uppercase;letter-spacing:.05em;margin-bottom:6px;${FONT}">${t}</div>`;
  const secao = (titulo, corpo) => `
    <div style="margin:22px 0 0;">
      <div style="font-size:13px;font-weight:700;color:#0D2B45;margin-bottom:8px;${FONT}">${titulo}</div>
      ${corpo}
    </div>`;
  const card = (label, valor, cor) => `
    <td style="width:50%;padding:4px;">
      <div style="background:#f8fafc;border-radius:10px;padding:14px;border-left:3px solid ${cor};">
        ${rotulo(label)}
        <div style="font-size:18px;font-weight:700;color:${cor};${FONT}">${valor}</div>
      </div>
    </td>`;
  const pEsc = (t) => `<p style="${S.p}margin:0 0 8px;">${esc(t)}</p>`;

  const sobraCor = d.orc.sobra >= 0 ? '#16a34a' : '#dc2626';

  // Nota do mês
  let blocoNota = '';
  if (d.nota) {
    const v = d.nota.variacao;
    const linhaVar = v == null ? '' : v === 0
      ? `<div style="font-size:13px;color:#6b7280;${FONT}">Igual à nota do mês anterior.</div>`
      : `<div style="font-size:13px;color:${v > 0 ? '#16a34a' : '#dc2626'};font-weight:600;${FONT}">${v > 0 ? '▲' : '▼'} ${Math.abs(v)} ${Math.abs(v) === 1 ? 'ponto' : 'pontos'} em relação ao mês anterior</div>`;
    const linhaDest = d.nota.destaque
      ? `<div style="font-size:12px;color:#6b7280;margin-top:4px;${FONT}">O que mais mexeu: ${esc(d.nota.destaque.nome)}, de ${d.nota.destaque.de} para ${d.nota.destaque.para}.</div>`
      : '';
    blocoNota = `
    <div style="background:#0D2B45;border-radius:10px;padding:18px 20px;margin:18px 0 0;">
      <div style="font-size:11px;color:rgba(255,255,255,0.6);text-transform:uppercase;letter-spacing:.05em;${FONT}">Nota do mês${d.nota.estimada ? ' (estimada)' : ''}</div>
      <div style="font-size:34px;font-weight:700;color:#CFAE65;margin:4px 0;${FONT}">${d.nota.valor}</div>
      ${linhaVar.replace('color:#16a34a', 'color:#86efac').replace('color:#dc2626', 'color:#fca5a5').replace('color:#6b7280', 'color:rgba(255,255,255,0.7)')}
      ${linhaDest.replace('color:#6b7280', 'color:rgba(255,255,255,0.6)')}
      ${d.nota.estimada ? `<div style="font-size:11px;color:rgba(255,255,255,0.55);margin-top:6px;${FONT}">Abra o Orçamento no Dashboard para confirmar a nota do mês.</div>` : ''}
    </div>`;
  }

  // Orçamento
  let blocoOrc;
  if (!d.categorias.temLimites) {
    blocoOrc = pEsc('Defina limites por categoria na aba Orçamento e o fechamento passa a mostrar aqui onde o mês pesou.');
  } else if (d.categorias.estouradas.length === 0) {
    blocoOrc = pEsc('Todas as categorias com limite ficaram dentro do planejado.');
  } else {
    blocoOrc = d.categorias.estouradas.map(c => `
      <div style="background:#f8fafc;border-radius:8px;padding:10px 14px;margin-bottom:6px;">
        <div style="font-size:14px;font-weight:600;color:#0D2B45;${FONT}">${esc(c.nome)}</div>
        <div style="font-size:12px;color:#6b7280;${FONT}">Gasto ${brl(c.gasto)} para um limite de ${brl(c.limite)}, ${brl(c.excesso)} acima.</div>
      </div>`).join('');
  }

  // Reserva
  const r = d.reserva;
  let blocoRes;
  // Indicador das reservas na data-meta (02/12/2026). Montado pelo código, fora do
  // texto da IA. Barra em tabela (não SVG, que Gmail e Outlook não renderizam).
  let blocoInd = '';
  const ind = r.indicador;
  if (r.existe && !r.completa && ind && ind.total > 0) {
    const pctInd = Math.max(0, Math.min(100, Math.floor(Number(ind.pct) || 0)));
    const cel = (cor, larg) => `<td${larg ? ` width="${larg}%"` : ''} style="background:${cor};height:8px;font-size:0;line-height:0;">&nbsp;</td>`;
    const barra = pctInd >= 100 ? cel('#16a34a') : pctInd <= 0 ? cel('#e5e7eb') : cel('#CFAE65', pctInd) + cel('#e5e7eb', 100 - pctInd);
    const md = r.maisDistante;
    // Se a reserva mais distante é a mesma do quadro de foco logo abaixo, a frase
    // repetiria o aporte necessário: fica só no quadro (pedido da Flávia, 02/12/2026).
    const mesmaDoFoco = !!(md && r.foco && String(md.nome || '') === String(r.foco.nome || ''));
    const linhaDistante = md && !mesmaDoFoco
      ? `${md.nome} chega a ${md.pct}% da meta em ${md.dataMeta}.${md.aporteNecessario ? ` Para chegar na data, o aporte precisaria ser de ${brl(md.aporteNecessario)} por mês.` : ''}`
      : '';
    const linhaSemData = ind.semDataMeta > 0
      ? `${ind.semDataMeta === 1 ? '1 reserva está sem data-meta e ficou fora' : `${ind.semDataMeta} reservas estão sem data-meta e ficaram fora`} deste cálculo. Cadastre a data-meta na aba Reservas.`
      : '';
    blocoInd = `
      <div style="background:#f8fafc;border-radius:8px;padding:14px;margin-bottom:10px;">
        <div style="font-size:14px;font-weight:600;color:#0D2B45;margin-bottom:6px;${FONT}">Reservas projetadas na data-meta: ${pctInd}%</div>
        <table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;"><tr>${barra}</tr></table>
        <div style="font-size:12px;color:#6b7280;margin-top:6px;${FONT}">Atinge ${ind.atingem} de ${ind.total} ${ind.total === 1 ? 'reserva' : 'reservas'} na data-meta, com os aportes atuais.</div>
        ${linhaDistante ? `<div style="font-size:13px;color:#4b5563;margin-top:8px;${FONT}">${esc(linhaDistante)}</div>` : ''}
        ${linhaSemData ? `<div style="font-size:12px;color:#6b7280;margin-top:6px;${FONT}">${esc(linhaSemData)}</div>` : ''}
      </div>`;
  }

  if (!r.existe) {
    blocoRes = pEsc('Cadastre sua reserva com meta e aporte mensal na aba Reservas e o fechamento passa a mostrar o prazo aqui.');
  } else if (r.completa) {
    blocoRes = pEsc(`Suas metas de reserva estão completas: ${brl(r.totalAcumulado)} de ${brl(r.totalMeta)}.`);
  } else {
    const f = r.foco;
    // Prazo com rendimento (27/11/2026): data-meta da tela de Reservas e taxa do perfil.
    const rend = r.rendimento ? ` e rendimento de ${r.rendimento.taxaAnual}% ao ano acima da inflação${r.rendimento.perfil ? ` (perfil ${r.rendimento.perfil})` : ''}` : '';
    const base = f.aporte > 0 ? `Com o aporte de ${brl(f.aporte)} por mês${rend}` : `Só com o saldo atual${rend}`;
    let prazo;
    if (r.naData && r.naData.previsto != null) {
      prazo = r.naData.suficiente
        ? `${base}, a reserva chega a ${brl(r.naData.previsto)} em ${r.naData.dataMeta}: é suficiente para a meta.`
        : `${base}, a reserva chega a ${brl(r.naData.previsto)} em ${r.naData.dataMeta}, abaixo da meta.${r.naData.aporteNecessario ? ` Para chegar na data, o aporte precisaria ser de ${brl(r.naData.aporteNecessario)} por mês.` : ''}`;
    } else if (r.naData && r.naData.passou) {
      prazo = `A data-meta de ${r.naData.dataMeta} já passou. Atualize o prazo na aba Reservas.`;
    } else if (r.prazoMeses != null) {
      prazo = `${base}, faltam cerca de ${r.prazoMeses} ${r.prazoMeses === 1 ? 'mês' : 'meses'}.`;
    } else {
      prazo = 'Defina um aporte mensal ou uma data-meta na aba Reservas para ver o prazo.';
    }
    const aporteLinha = d.aportePlanejado > 0
      ? `Aporte do mês: ${brl(d.aporteReal)} realizado para ${brl(d.aportePlanejado)} planejado.`
      : '';
    blocoRes = `${blocoInd}
      <div style="background:#f8fafc;border-radius:8px;padding:14px;">
        <div style="font-size:14px;font-weight:600;color:#0D2B45;margin-bottom:6px;${FONT}">${esc(f.nome)}: ${f.percentual}% da meta</div>
        <div style="background:#e5e7eb;border-radius:6px;height:8px;"><div style="width:${f.percentual}%;background:#CFAE65;height:8px;border-radius:6px;"></div></div>
        <div style="font-size:12px;color:#6b7280;margin-top:6px;${FONT}">${brl(f.acumulado)} de ${brl(f.meta)}</div>
        <div style="font-size:13px;color:#4b5563;margin-top:8px;${FONT}">${esc(prazo)}</div>
        ${aporteLinha ? `<div style="font-size:12px;color:#6b7280;margin-top:4px;${FONT}">${esc(aporteLinha)}</div>` : ''}
      </div>`;
  }

  return layout(`
    <h2 style="${S.h2}">Seu fechamento de ${esc(d.mesNome)}</h2>
    <p style="${S.p}">Olá, ${esc(String(nome || '').trim().split(/ +/)[0] || 'mentorada')}! Esta é a leitura do seu mês.</p>
    <p style="${S.p}">${esc(textoLeitura)}</p>

    ${blocoNota}

    ${secao('Os números do mês', `
    <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:4px;"><tr>
      ${card('Receita', brl(d.orc.receita), '#0D2B45')}
      ${card('Despesas', brl(d.orc.despesa), '#dc2626')}
    </tr></table>
    <table width="100%" cellpadding="0" cellspacing="0"><tr>
      ${card('Sobra do mês', brl(d.orc.sobra), sobraCor)}
      ${card('Aporte efetivado', d.orc.aporte > 0 ? brl(d.orc.aporte) : 'Nenhum', d.orc.aporte > 0 ? '#16a34a' : '#9ca3af')}
    </tr></table>
    ${d.pl > 0 ? `<p style="${S.pSmall}margin-top:10px;">Patrimônio líquido: ${brl(d.pl)}${d.totalReservas > 0 ? ` · Total em reservas: ${brl(d.totalReservas)}` : ''}</p>` : ''}`)}

    ${secao('Onde o orçamento pesou', blocoOrc)}

    ${secao('Sua reserva', blocoRes)}

    <div style="background:#fffbeb;border-left:3px solid #CFAE65;border-radius:8px;padding:14px 16px;margin:22px 0 0;">
      <div style="font-size:11px;color:#92400e;text-transform:uppercase;letter-spacing:.05em;margin-bottom:6px;${FONT}">Prioridade para ${esc(d.proximoMesNome)}</div>
      <div style="font-size:15px;font-weight:600;color:#0D2B45;line-height:1.5;${FONT}">${esc(d.prioridade.texto)}</div>
    </div>

    <div style="margin-top:26px;">
      <a href="https://dashboard.flaviaschusciman.com/orcamento.html" style="${S.btn}">Registrar o orçamento de ${esc(d.mesAtualNome)} →</a>
    </div>
    <p style="${S.pSmall}"><a href="https://dashboard.flaviaschusciman.com" style="color:#6b7280;">Abrir meu Dashboard</a></p>
  `);
}

// ─── Retenção (série de alerta de pagamento) ──────────────────────────────────

/**
 * Retenção dia 1 — tom suave, lembrete amigável.
 */
function emailRetencaoDia1(nome) {
  return layout(`
    <h2 style="${S.h2}">Identificamos um atraso no seu pagamento</h2>
    <p style="${S.p}">Olá, ${nome}!</p>
    <p style="${S.p}">
      Parece que houve um atraso na cobrança da sua assinatura do Dashboard Trilogia.
      Isso pode acontecer por vencimento do cartão, limite ou instabilidade temporária.
    </p>
    <p style="${S.p}">
      Regularize pelo link que você recebeu na compra ou entre em contato respondendo este e-mail
      para que a gente possa te ajudar rapidinho.
    </p>
    <p style="${S.p}">Seu acesso continua ativo enquanto isso é resolvido.</p>
    <a href="https://dashboard.flaviaschusciman.com" style="${S.btn}">
      Acessar o dashboard
    </a>
  `);
}

/**
 * Retenção dia 3 — tom mais urgente, mostra o que está em risco.
 */
function emailRetencaoDia3(nome) {
  return layout(`
    <h2 style="${S.h2}">Seu acesso ao Dashboard está em risco</h2>
    <p style="${S.p}">Olá, ${nome}!</p>
    <p style="${S.p}">
      O pagamento da sua assinatura ainda não foi identificado. Se não for regularizado
      em breve, seu acesso ao Dashboard Trilogia será suspenso.
    </p>
    <p style="${S.p}">Você perderia o acompanhamento de:</p>
    <ul style="color:#C8C8D0;font-size:15px;line-height:1.8;padding-left:20px;margin:12px 0 20px;">
      <li>Orçamento mensal e planejamento por categoria</li>
      <li>Evolução do patrimônio líquido e reservas</li>
      <li>Metas e progresso das suas reservas financeiras</li>
      <li>Histórico de 12 meses do seu patrimônio</li>
    </ul>
    <p style="${S.p}">
      Regularize agora para não perder o fio da meada — especialmente com tudo que
      você já construiu até aqui.
    </p>
    <a href="mailto:flaviasch@gmail.com?subject=Regularizar%20assinatura%20Dashboard" style="${S.btn}">
      Falar com a Flávia
    </a>
  `);
}

/**
 * Retenção dia 7 — último aviso antes do bloqueio.
 */
function emailRetencaoDia7(nome) {
  return layout(`
    <h2 style="${S.h2}">Último aviso — acesso será suspenso em breve</h2>
    <p style="${S.p}">Olá, ${nome}!</p>
    <p style="${S.p}">
      Este é o último aviso antes da suspensão do seu acesso ao Dashboard Trilogia.
      O pagamento está em atraso há 7 dias e, caso não seja regularizado, o acesso
      será bloqueado automaticamente.
    </p>
    <p style="${S.p}">
      Se quiser manter tudo que construiu — seu histórico financeiro, reservas
      e planejamento — regularize agora ou responda este e-mail para conversar.
    </p>
    <p style="${S.p}">
      Você pode reativar o acesso a qualquer momento após a regularização.
    </p>
    <a href="mailto:flaviasch@gmail.com?subject=Reativar%20acesso%20Dashboard" style="${S.btn}">
      Reativar meu acesso
    </a>
  `);
}

/**
 * E-mail de upgrade: oferece assinatura standalone do Dashboard (mensal ou anual).
 * @param {string} nome
 * @param {'mentoria'|'raio-x'} contexto — 'mentoria' (padrão, comportamento original):
 *   enviado quando a mentoria é encerrada. 'raio-x': enviado durante a régua de fim de
 *   fim do plano Raio-X (5 dias antes e véspera), ver notifExpiracaoProxima. No contexto
 *   'raio-x' o Combo com Clube não aparece (Clube é só para ex-mentoradas).
 * @param {number|null} diasRestantes — só usado no contexto 'raio-x' (5 ou 1).
 *
 * Preços atualizados em 10/07/2026 (R$147/1.470 → R$97/970, confirmado por Flávia).
 * Os links de checkout do Kiwify (pay.kiwify.com.br/...) não foram alterados —
 * confirmar antes do deploy se continuam apontando para os planos corretos com
 * o valor novo, já que o link em si não carrega o preço.
 */
function emailUpgradeDashboard(nome, contexto = 'mentoria', diasRestantes = null) {
  const intro = contexto === 'raio-x'
    ? {
        // Plano Raio-X com 30 dias de Dashboard: aviso 5 dias antes e na véspera
        // (o acesso encerra na manhã do dia de expiração; pedido 04/12/2026).
        titulo: diasRestantes === 1
          ? 'Seu Raio-X termina amanhã'
          : `Seu Raio-X termina em ${diasRestantes} dias`,
        paragrafo: `
          Os 30 dias do seu Raio-X no Dashboard Trilogia estão chegando ao fim, e o acesso
          não se renova sozinho. Se ele já te ajudou a enxergar para onde vai o seu dinheiro,
          o Dashboard completo vai além: Patrimônio, Reservas de longo prazo e Perfil de
          investidor, na mesma conta e com tudo o que você já lançou no Orçamento.
          Use o mesmo e-mail da compra do Raio-X.
        `,
      }
    : {
        titulo: 'Sua mentoria chegou ao fim — e sua jornada continua',
        paragrafo: `
          Sua Mentoria Trilogia Financeira foi encerrada. Foi uma trajetória de muito aprendizado
          e avanço na sua vida financeira — e tudo que você construiu fica guardado no seu Dashboard.
        `,
      };
  return layout(`
    <h2 style="${S.h2}">${intro.titulo}</h2>
    <p style="${S.p}">Olá, ${nome}!</p>
    <p style="${S.p}">${intro.paragrafo}</p>
    <p style="${S.p}">
      Para continuar acompanhando seu patrimônio, reservas, orçamento e score financeiro,
      você pode manter o acesso com a assinatura do Dashboard Trilogia:
    </p>
    <table width="100%" cellpadding="0" cellspacing="0" style="margin:24px 0;">
      <tr>
        <td align="center" style="padding:0 8px 12px;">
          <a href="https://pay.kiwify.com.br/PSL7Vy5" style="${S.btn}">
            Mensal: R$&nbsp;67/mês
          </a>
        </td>
      </tr>
      <tr>
        <td align="center" style="padding:0 8px;">
          <a href="https://pay.kiwify.com.br/hIoLfti" style="display:inline-block;background:#f3f4f6;color:#0D2B45;padding:14px 28px;border-radius:8px;font-size:15px;font-weight:600;text-decoration:none;">
            Anual: R$&nbsp;670/ano <span style="font-size:12px;font-weight:400;color:#6b7280;">(economize 2 meses)</span>
          </a>
        </td>
      </tr>
    </table>
    ${contexto === 'raio-x' ? '' : `<p style="${S.pSmall}">
      Prefere ter também acesso ao Clube Trilogia junto com o Dashboard? Existe o
      <a href="https://pay.kiwify.com.br/UzajRCK" style="color:#CFAE65;">Combo mensal — R$&nbsp;97/mês</a>
      ou o <a href="https://pay.kiwify.com.br/PcIs3z1" style="color:#CFAE65;">Combo anual — R$&nbsp;970/ano</a>.
    </p>`}
    <p style="${S.pSmall}">
      Em caso de dúvidas, fale diretamente com a Flávia pelo WhatsApp ou e-mail.
    </p>
  `);
}

// ─── Minha Jornada no Dashboard ──────────────────────────────────────────────

function emailJornadaDashboard(nome) {
  const featureItem = (emoji, titulo, desc) =>
    `<tr><td style="padding:12px 0;border-bottom:1px solid #f3f4f6;vertical-align:top;">
      <table cellpadding="0" cellspacing="0" border="0" width="100%"><tr>
        <td style="width:32px;vertical-align:top;padding-top:2px;font-size:20px;">${emoji}</td>
        <td style="padding-left:12px;">
          <p style="margin:0 0 4px;font-size:14px;font-weight:700;color:#0D2B45;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">${titulo}</p>
          <p style="margin:0;font-size:13px;color:#6b7280;line-height:1.6;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">${desc}</p>
        </td>
      </tr></table>
    </td></tr>`;

  return layout(`
    <h2 style="${S.h2}">Nova aba no seu Dashboard: Minha Jornada</h2>
    <p style="${S.p}">Olá, ${nome}!</p>
    <p style="${S.p}">
      A partir de agora, quem está em processo de mentoria pode acompanhar a jornada diretamente pelo Dashboard,
      na nova aba <strong style="color:#0D2B45;">Minha Jornada</strong>.
    </p>
    <table cellpadding="0" cellspacing="0" border="0" width="100%" style="margin-bottom:24px;">
      ${featureItem('📍','Onde você está na mentoria','Visualize em qual etapa do processo você está, quantos encontros já aconteceram e o que vem pela frente.')}
      ${featureItem('✅','Lições de casa do último encontro','As tarefas combinadas no seu encontro mais recente aparecem direto no dashboard, para você não perder nenhum compromisso assumido.')}
      ${featureItem('📅','Histórico de encontros','Todos os encontros realizados ficam registrados com tema, data e anotações — uma linha do tempo da sua jornada financeira.')}
      ${featureItem('🎯','Missão do mês','O foco definido para o mês fica destacado no topo da aba, para orientar suas ações no período.')}
    </table>
    <a href="https://dashboard.flaviaschusciman.com/jornada.html" style="${S.btn}">
      Ver Minha Jornada →
    </a>
    <p style="${S.pSmall}">Com carinho,<br><strong style="color:#0D2B45;">Flávia Schuscimann, CFP®</strong></p>
  `);
}

function emailNovidadesJun2026Completo(nome) {
  const item = (emoji, titulo, desc) =>
    `<tr><td style="padding:11px 0;border-bottom:1px solid #f3f4f6;vertical-align:top;">
      <table cellpadding="0" cellspacing="0" border="0" width="100%"><tr>
        <td style="width:28px;vertical-align:top;padding-top:2px;font-size:18px;">${emoji}</td>
        <td style="padding-left:10px;">
          <p style="margin:0 0 3px;font-size:13px;font-weight:700;color:#0D2B45;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">${titulo}</p>
          <p style="margin:0;font-size:12px;color:#6b7280;line-height:1.55;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">${desc}</p>
        </td>
      </tr></table>
    </td></tr>`;

  const secao = (titulo) =>
    `<tr><td style="padding:18px 0 6px;">
      <p style="margin:0;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:#9ca3af;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">${titulo}</p>
    </td></tr>`;

  return layout(`
    <h2 style="${S.h2}">Tudo que melhoramos em Junho para você</h2>
    <p style="${S.p}">Olá, ${nome}!</p>
    <p style="${S.p}">
      Junho foi um mês cheio de novidades no seu Dashboard. Veja o que ficou mais fácil, mais preciso e mais completo:
    </p>

    <table cellpadding="0" cellspacing="0" border="0" width="100%" style="margin-bottom:8px;">

      ${secao('💰 Orçamento — novo card Saldo em Conta')}
      ${item('🏦','Saldo em Conta','Informe quanto está na conta no início do mês. O Dashboard usa esse valor no cálculo da Sobra e do Saldo Final automaticamente.')}
      ${item('🏁','Saldo Final','Novo card que mostra: saldo + receita − despesas − aporte. O retrato real do que sobrou no caixa.')}

      ${secao('💳 Cartão — ciclo de vida completo da fatura')}
      ${item('📆','Despesa cai no mês do pagamento','Compra feita agora aparece no mês em que a fatura vence, não no mês do lançamento. Zero confusão no fluxo de caixa.')}
      ${item('✂️','Fatura aberta e fechada','Controle se a fatura já fechou ou ainda está aberta. O saldo pendente vira fatura do próximo mês automaticamente.')}
      ${item('📋','Despesas fixas em meses futuros','Os lançamentos fixos do mês atual são copiados para os meses seguintes quando você navega para frente.')}

      ${secao('🗺️ Minha Jornada')}
      ${item('✅','Lições de casa clicáveis','As tarefas da sua jornada agora têm checkbox. Marque como feito e o Notion é atualizado em tempo real.')}
      ${item('📚','Materiais do encontro','Links, gravações e materiais de cada sessão aparecem diretamente na aba Minha Jornada.')}

      ${secao('📱 App móvel — Android e iPhone')}
      ${item('🔧','Botões funcionando no Android PWA','Corrigimos travamentos em modais e botões que não respondiam no app instalado no Android.')}
      ${item('🔔','Notificações com dismiss que funciona','O X das notificações agora dispensa corretamente no Android e salva o estado entre sessões.')}
      ${item('🔑','Sessão que não expira do nada','Renovação automática do token de acesso — sem logout inesperado no meio do dia.')}

      ${secao('🔐 Segurança')}
      ${item('🧹','Exclusão completa de dados (LGPD)','Ao encerrar a mentoria, todos os dados pessoais são removidos do Drive e do Notion de forma automática.')}

    </table>

    <a href="https://dashboard.flaviaschusciman.com" style="${S.btn}">
      Explorar as novidades →
    </a>
    <p style="${S.pSmall}">Com carinho,<br><strong style="color:#0D2B45;">Flávia Schuscimann, CFP®</strong></p>
  `);
}

function emailNovidadesJul2026Completo(nome) {
  const item = (emoji, titulo, desc) =>
    `<tr><td style="padding:11px 0;border-bottom:1px solid #f3f4f6;vertical-align:top;">
      <table cellpadding="0" cellspacing="0" border="0" width="100%"><tr>
        <td style="width:28px;vertical-align:top;padding-top:2px;font-size:18px;">${emoji}</td>
        <td style="padding-left:10px;">
          <p style="margin:0 0 3px;font-size:13px;font-weight:700;color:#0D2B45;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">${titulo}</p>
          <p style="margin:0;font-size:12px;color:#6b7280;line-height:1.55;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">${desc}</p>
        </td>
      </tr></table>
    </td></tr>`;

  const secao = (titulo) =>
    `<tr><td style="padding:18px 0 6px;">
      <p style="margin:0;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:#9ca3af;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">${titulo}</p>
    </td></tr>`;

  return layout(`
    <h2 style="${S.h2}">Julho foi grande — veja tudo que melhoramos pra você</h2>
    <p style="${S.p}">Olá, ${nome}!</p>
    <p style="${S.p}">
      Julho trouxe seis grandes mudanças no seu Dashboard. Veja o que ficou mais fácil, mais preciso e mais completo:
    </p>

    <table cellpadding="0" cellspacing="0" border="0" width="100%" style="margin-bottom:8px;">

      ${secao('💳 Cartão, faturas e Minha Jornada')}
      ${item('📆','Despesa cai no mês do pagamento','Compra no cartão aparece no mês em que a fatura vence, não no mês do lançamento.')}
      ${item('✂️','Fatura paga parcial','O saldo pendente vira fatura do próximo mês automaticamente.')}
      ${item('📚','Materiais de cada encontro','Links e gravações da sua Jornada aparecem direto na aba Minha Jornada.')}

      ${secao('📊 Detalhe e Planejamento mais precisos')}
      ${item('🧾','Todas as despesas num só lugar','Já lançadas, pendentes, faturas a vencer e despesas fixas ainda não lançadas — tudo na aba Detalhe.')}
      ${item('✅','Total bate com o Planejamento','O total da aba Detalhe agora é igual ao Realizado do Planejamento e ao card de Despesa da tela inicial.')}
      ${item('🔮','Saldo Projetado mais preciso','Agora também desconta as despesas fixas ainda não lançadas.')}

      ${secao('⚡ Importação por IA')}
      ${item('📥','Importe extrato e fatura direto no Orçamento','Chega de planilha separada — a IA classifica cada lançamento automaticamente e aprende com suas correções.')}
      ${item('🏦','Importe seu Patrimônio com IA','Declaração de IR, posição da corretora (com suporte a mais de uma) e dívidas — cole o texto ou envie o PDF/foto.')}

      ${secao('🏦 Múltiplas contas correntes')}
      ${item('💼','Escolha a conta em cada lançamento','Ao registrar despesa/receita ou confirmar pagamento de fatura, escolha em qual conta isso aconteceu.')}
      ${item('📈','Saldo por conta','Cada conta tem seu próprio saldo, com carryover automático de mês pra mês.')}

      ${secao('🏢 Chegou o Dashboard PJ')}
      ${item('🏢','Finanças da sua empresa, com o mesmo cuidado','Impostos previstos, notas emitidas, contas a pagar/receber, reservas e DRE simplificado — mesmo login do Dashboard pessoal. Responda este e-mail se quiser ativar.')}

    </table>

    <a href="https://dashboard.flaviaschusciman.com" style="${S.btn}">
      Explorar as novidades →
    </a>
    <p style="${S.pSmall}">Com carinho,<br><strong style="color:#0D2B45;">Flávia Schuscimann, CFP®</strong></p>
  `);
}

function emailNovidadesAgo2026Completo(nome) {
  const item = (emoji, titulo, desc) =>
    `<tr><td style="padding:11px 0;border-bottom:1px solid #f3f4f6;vertical-align:top;">
      <table cellpadding="0" cellspacing="0" border="0" width="100%"><tr>
        <td style="width:28px;vertical-align:top;padding-top:2px;font-size:18px;">${emoji}</td>
        <td style="padding-left:10px;">
          <p style="margin:0 0 3px;font-size:13px;font-weight:700;color:#0D2B45;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">${titulo}</p>
          <p style="margin:0;font-size:12px;color:#6b7280;line-height:1.55;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">${desc}</p>
        </td>
      </tr></table>
    </td></tr>`;

  const secao = (titulo) =>
    `<tr><td style="padding:18px 0 6px;">
      <p style="margin:0;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:#9ca3af;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">${titulo}</p>
    </td></tr>`;

  return layout(`
    <h2 style="${S.h2}">Agosto foi grande — veja tudo que melhoramos pra você</h2>
    <p style="${S.p}">Olá, ${nome}!</p>
    <p style="${S.p}">
      Mais um mês de melhorias direto do uso real do Dashboard. Separamos os destaques:
    </p>

    <table cellpadding="0" cellspacing="0" border="0" width="100%" style="margin-bottom:8px;">

      ${secao('🏢 Dashboard PJ chegou completo')}
      ${item('📊','DRE e Ponto de Equilíbrio','Veja o resultado da empresa e a partir de quanto ela começa a dar lucro.')}
      ${item('📥','Contas a Receber consolidada','Controle do que ainda vai entrar, por cliente e vencimento.')}
      ${item('🏦','Reservas PJ','Aporte, resgate e retirada sugerida pras reservas da empresa.')}
      ${item('❓','FAQ do Dashboard PJ','Tutorial e perguntas frequentes direto na área da empresa.')}

      ${secao('🏢 E ficou ainda mais completo')}
      ${item('💳','Cartão de crédito completo','Lance e controle os cartões da empresa, com o mesmo cuidado do Dashboard pessoal.')}
      ${item('💰','Calculadora de Pró-labore com previsibilidade','Trave um salário fixo por trimestre e veja a sugestão recalculada sempre, mesmo depois de travado.')}
      ${item('✅','Checklist de primeiros passos','5 passos guiados pra quem está começando a organizar a empresa no Dashboard.')}
      ${item('📥','Conciliação por OFX, relatório anual e alertas','Importe o extrato do banco em OFX, gere o relatório anual em PDF e receba alertas de vencimento do dia.')}
      ${item('👥','Acesso pra sua equipe','Agora dá pra criar um login separado pra sua funcionária acompanhar Contas a Receber, sem precisar da Flávia pra isso.')}

      ${secao('📊 Orçamento e Planejamento')}
      ${item('⇄','Transferência entre contas','Registre transferências entre suas contas cadastradas — o saldo por conta se ajusta, o saldo consolidado não muda.')}
      ${item('💳','Pague a fatura adiantado','Botão "Pagar adiantado" no card da fatura aberta. Quando ela fechar, o valor já pago é descontado automaticamente.')}
      ${item('🗂️','Categorias por categoria-mãe','As categorias do Planejamento ficam agrupadas pelas 12 categorias-mãe (ou as suas próprias), com o vínculo salvo uma vez só — não precisa refazer todo mês.')}
      ${item('📅','Detalhe também por data','Além de ver por categoria, agora dá pra ver todos os lançamentos do mês organizados por data.')}
      ${item('🎯','Fatura mais precisa','Dezenas de ajustes finos pra fatura aberta, fechada e a vencer contarem certinho em cada situação.')}

      ${secao('🗺️ Sua Jornada')}
      ${item('🧭','Mapa da Liberdade Financeira no Dashboard','A calculadora que projeta sua liberdade financeira mês a mês agora está dentro da Jornada, sem precisar de arquivo separado.')}
      ${item('✅','Checklist antes de decidir','P.A.R.I.S. e Anti-Impulso viraram um checklist guiado direto na Jornada, pra usar antes de qualquer decisão de compra.')}
      ${item('🔥','Desafio dos 7 dias','O desafio da consciência financeira também já está disponível na Jornada.')}
      ${item('🩺','Índice de Saúde Financeira (ISF)','Acompanhe sua evolução com a métrica oficial da Febraban, direto na sua Jornada.')}

      ${secao('🏦 Patrimônio')}
      ${item('📈','Classificação de fundos mais precisa','Fundos conhecidos (como Kinea e Alaska) são reconhecidos automaticamente, com mais uma camada de checagem contra a base oficial CVM/Anbima.')}
      ${item('🏠','Venda de bem não financeiro','Registre a venda de um bem (imóvel, veículo etc.) e o patrimônio se ajusta sozinho.')}

      ${secao('🌗 E se você ainda não viu')}
      ${item('☀️','Modo claro em todo o dashboard','Escolha entre tema claro e escuro no ícone do menu superior — sua escolha fica salva.')}

    </table>

    <a href="https://dashboard.flaviaschusciman.com" style="${S.btn}">
      Explorar as novidades →
    </a>
    <p style="${S.pSmall}">Com carinho,<br><strong style="color:#0D2B45;">Flávia Schuscimann, CFP®</strong></p>
  `);
}
/**
 * E-mail: Dia do Cliente (15/09) — mensagem de agradecimento, sem venda ou
 * novidade nenhuma. Pedido Flávia 15/09/2026: pra ativas E inativas — quem
 * já foi mentorada também merece o carinho, não só quem paga hoje.
 */
function emailDiaDoCliente(nome) {
  const primeiroNome = (nome || 'você').split(' ')[0];
  return layout(`
    <h2 style="${S.h2}">Feliz Dia do Cliente, ${primeiroNome}! 🎉</h2>
    <p style="${S.p}">
      Hoje é dia de parar um minuto e agradecer: obrigada por confiar em mim com uma
      parte tão pessoal da sua vida, o seu dinheiro. Cada decisão que você tomou
      junto comigo, cada planilha revisada, cada aporte registrado, fez parte de
      alguma coisa maior do que números: foi você construindo mais liberdade pra
      sua própria vida.
    </p>
    <p style="${S.p}">
      Seja você que está comigo desde o começo ou que já seguiu seu caminho, minha
      gratidão é a mesma. Você faz parte da história da Trilogia Financeira.
    </p>
    <p style="${S.pSmall}">Com carinho,<br><strong style="color:#0D2B45;">Flávia Schusciman, CFP®</strong></p>
  `);
}

/**
 * E-mail: anúncio do Modo Casal (16/09/2026) — vínculo de contas entre
 * parceiros, com visão consolidada de leitura. Só pra ativas.
 */
function emailModoCasal2026(nome) {
  const primeiroNome = (nome || 'você').split(' ')[0];
  return layout(`
    <h2 style="${S.h2}">Chegou o Modo Casal no Dashboard</h2>
    <p style="${S.p}">Olá, ${primeiroNome}!</p>
    <p style="${S.p}">
      Se você organiza as finanças em dupla, agora dá pra vincular sua conta
      com a do seu parceiro ou parceira direto no Dashboard. Cada um mantém
      a própria conta, a própria planilha e o próprio histórico. Só a visão
      consolidada é compartilhada, e só depois que o convite for aceito.
    </p>
    <p style="${S.p}">
      Na sua tela inicial, procure o card "Vínculo de Casal": informe nome e
      e-mail da pessoa e envie o convite. Se ela ainda não tem conta no
      Dashboard, uma é criada na hora, sem custo.
    </p>
    <p style="${S.p}">
      Por enquanto essa visão consolidada é só de leitura. A partir de
      01/10, os dois vão poder lançar dados e fazer a gestão financeira
      juntos, direto pelo Dashboard.
    </p>
    <a href="https://dashboard.flaviaschusciman.com" style="${S.btn}">Ver dashboard</a>
    <p style="${S.pSmall}">Com carinho,<br><strong style="color:#0D2B45;">Flávia Schusciman, CFP®</strong></p>
  `);
}

/**
 * E-mail: gestão conjunta do Modo Casal antecipada (17/09/2026) — o
 * lançamento próprio de orçamento, patrimônio e reservas pelo parceiro,
 * previsto pra 01/10, saiu antes. Só pra ativas.
 */
function emailModoCasalGestaoConjunta2026(nome) {
  const primeiroNome = (nome || 'você').split(' ')[0];
  return layout(`
    <h2 style="${S.h2}">Antecipamos a gestão conjunta do Modo Casal</h2>
    <p style="${S.p}">Olá, ${primeiroNome}!</p>
    <p style="${S.p}">
      Quando lançamos o Modo Casal, a gestão conjunta (os dois lançando e
      acompanhando orçamento, patrimônio e reservas juntos) estava prevista
      pra 01/10. Adiantamos essa parte e ela já está disponível.
    </p>
    <p style="${S.p}">
      Se você já vinculou sua conta com a do seu parceiro ou parceira, é só
      ele ou ela entrar no Dashboard: depois de aceitar os termos de uso,
      já dá pra lançar orçamento, patrimônio e reservas próprios. Sua tela
      inicial também ganhou um botão para ver os números do casal
      consolidados.
    </p>
    <p style="${S.p}">
      Ainda não vinculou? Procure o card "Vínculo de Casal" na sua tela
      inicial para enviar o convite.
    </p>
    <a href="https://dashboard.flaviaschusciman.com" style="${S.btn}">Ver dashboard</a>
    <p style="${S.pSmall}">Com carinho,<br><strong style="color:#0D2B45;">Flávia Schusciman, CFP®</strong></p>
  `);
}

function emailModoClaroAporteAgo2026(nome) {
  const item = (emoji, titulo, desc) =>
    `<tr><td style="padding:11px 0;border-bottom:1px solid #f3f4f6;vertical-align:top;">
      <table cellpadding="0" cellspacing="0" border="0" width="100%"><tr>
        <td style="width:28px;vertical-align:top;padding-top:2px;font-size:18px;">${emoji}</td>
        <td style="padding-left:10px;">
          <p style="margin:0 0 3px;font-size:13px;font-weight:700;color:#0D2B45;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">${titulo}</p>
          <p style="margin:0;font-size:12px;color:#6b7280;line-height:1.55;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">${desc}</p>
        </td>
      </tr></table>
    </td></tr>`;

  return layout(`
    <h2 style="${S.h2}">Modo claro chegou ao Dashboard</h2>
    <p style="${S.p}">Olá, ${nome}!</p>
    <p style="${S.p}">
      Duas novidades direto do uso real do Dashboard:
    </p>

    <table cellpadding="0" cellspacing="0" border="0" width="100%" style="margin-bottom:8px;">
      ${item('☀️','Modo claro/escuro','Toque no ícone de sol/lua no menu, ao lado do seu e-mail, pra alternar entre tema claro e escuro. Sua escolha fica salva no navegador, não precisa escolher de novo toda vez.')}
      ${item('💰','Aporte mais simples','Se você pular a etapa de escolher a classe do aporte, o sistema já assume pós-fixado automaticamente e o valor entra direto no seu patrimônio, sem ficar parado só na reserva.')}
    </table>

    <a href="https://dashboard.flaviaschusciman.com" style="${S.btn}">
      Ver dashboard →
    </a>
    <p style="${S.pSmall}">Com carinho,<br><strong style="color:#0D2B45;">Flávia Schuscimann, CFP®</strong></p>
  `);
}

/**
 * E-mail: tudo que melhorou de 17/09 a 21/10/2026, separado em Dashboard
 * Pessoal (PF), Dashboard PJ e o que vale pros dois. Só pra ativas.
 */
function emailNovidadesOut2026(nome) {
  const primeiroNome = (nome || 'você').split(' ')[0];
  const item = (emoji, titulo, desc) =>
    `<tr><td style="padding:11px 0;border-bottom:1px solid #f3f4f6;vertical-align:top;">
      <table cellpadding="0" cellspacing="0" border="0" width="100%"><tr>
        <td style="width:28px;vertical-align:top;padding-top:2px;font-size:18px;">${emoji}</td>
        <td style="padding-left:10px;">
          <p style="margin:0 0 3px;font-size:13px;font-weight:700;color:#0D2B45;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">${titulo}</p>
          <p style="margin:0;font-size:12px;color:#6b7280;line-height:1.55;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">${desc}</p>
        </td>
      </tr></table>
    </td></tr>`;

  const secao = (titulo) =>
    `<tr><td style="padding:18px 0 6px;">
      <p style="margin:0;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:#9ca3af;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">${titulo}</p>
    </td></tr>`;

  return layout(`
    <h2 style="${S.h2}">Outubro chegou com o Dashboard mais preciso e mais rápido</h2>
    <p style="${S.p}">Olá, ${primeiroNome}!</p>
    <p style="${S.p}">
      Desde o último comunicado, seguimos ajustando o Dashboard a partir do uso real de vocês.
      Separei os destaques do Dashboard Pessoal e do Dashboard PJ:
    </p>

    <table cellpadding="0" cellspacing="0" border="0" width="100%" style="margin-bottom:8px;">

      ${secao('👤 Dashboard Pessoal (PF) · Orçamento e cartões')}
      ${item('🎯','Barra do Orçamento do mês','Logo no topo do Orçamento, uma barra mostra quanto do seu planejamento você já usou, quanto ainda pode gastar e um marcador do dia de hoje, pra você ver na hora se está no ritmo. Verde até 80%, amarela perto do limite e vermelha se passar. Um toque nela abre o Planejamento.')}
      ${item('💳','Despesa fixa direto na compra do cartão','Ao lançar uma compra no cartão, agora tem a opção "Despesa fixa". Ela já vira recorrente nos próximos meses, sem precisar cadastrar de novo em outro lugar.')}
      ${item('✏️','Editar fixas direto no Saldo Projetado','Receitas e despesas fixas previstas ganharam botão de editar ali mesmo, sem sair da tela.')}
      ${item('🧾','Ajuste de fatura que acompanha novas compras','O ajuste agora guarda só a diferença em relação ao valor calculado. Se você lançar uma compra depois de ajustar, ela continua somando na fatura.')}
      ${item('📌','Faturas ainda mais certinhas','A fatura aberta não conta mais despesa fixa só prevista, e o Planejamento passou a considerar a fatura aberta que debita no mês que você está vendo.')}
      ${item('💰','Aporte com resposta na hora','Ao registrar um aporte, a confirmação aparece imediatamente.')}
      ${item('📈','Gráfico de aportes mais confiável no celular','Se a conexão falhar no meio do carregamento, o app tenta de novo e atualiza o gráfico quando você volta pra ele.')}

      ${secao('👤 Dashboard Pessoal (PF) · Patrimônio')}
      ${item('⚖️','Conciliação de reservas com você no controle','Quando os ativos importados e a soma das reservas não batem por mais de R$ 10, você decide onde ajustar. O sistema não distribui mais a diferença sozinho.')}
      ${item('📉','Dívida nova já entra na evolução do patrimônio','Ao cadastrar uma dívida, o gráfico de evolução passa a mostrar o patrimônio líquido certo do mês.')}

      ${secao('👤 Dashboard Pessoal (PF) · Experiência')}
      ${item('⏳','Sem número piscando ao abrir','A tela inicial e o Orçamento só mostram os valores quando o cálculo completo termina, com um carregamento novo de três pontinhos dourados.')}
      ${item('☀️','Tema claro mais legível','Melhoramos o contraste dos botões no Patrimônio.')}

      ${secao('🏢 Dashboard PJ')}
      ${item('📝','Editar o formato de recebimento da nota de uma vez','No modal de Recebimentos, o botão "Editar formato de recebimento" troca forma, número de parcelas, taxa e data da primeira parcela de todos os recebimentos pendentes da nota num passo só. Os que você já confirmou ficam como estão.')}
      ${item('🧮','Parcelas com entrada','Ao gerar as parcelas de recebimento de uma nota, agora dá pra informar uma entrada com valor e data próprios, e o restante é dividido nas parcelas seguintes.')}
      ${item('✅','Contas a vencer no mês com botão Confirmar','Despesas fixas e parceladas que vencem mais pra frente no mês já aparecem como "A vencer", e dá pra confirmar o pagamento antecipado.')}
      ${item('🏦','Reservas PJ mais estáveis','Capital de giro e retirada sugerida passam a usar a média dos últimos 6 meses, então um mês fora da curva não distorce mais a sugestão.')}

      ${secao('🤝 Nos dois (PF e PJ)')}
      ${item('🔓','Reabrir fatura depois de ajustar','Um ajuste de fatura não trava mais a reabertura, no cartão pessoal e no da empresa.')}
      ${item('🛡️','Segurança reforçada','Fizemos uma auditoria completa de segurança: mais proteção contra páginas falsas, limite de tentativas no "esqueci minha senha", backups com alerta automático e exclusão definitiva dos dados quando você pede.')}

    </table>

    <a href="https://dashboard.flaviaschusciman.com" style="${S.btn}">
      Explorar as novidades →
    </a>
    <p style="${S.pSmall}">Com carinho,<br><strong style="color:#0D2B45;">Flávia Schusciman, CFP®</strong></p>
  `);
}

/**
 * E-mail: nova identidade visual (10/11/2026) e novidades de 05/11 a
 * 10/11/2026. Só pra ativas. Texto em comunicado-visual-nov2026-rascunho.md.
 */
/**
 * Comunicado de dezembro/2026 (cobre 11/11 a 02/12/2026). Texto aprovado pela
 * Flávia em 01/12; WhatsApp e Minha conta liberados em 02/12. O nome já vem
 * tratado (apelido ou primeiro nome) por _nomeTratamento no index.js.
 */
function emailNovidadesDez2026(nome) {
  const tratamento = esc(String(nome || '').trim() || 'você');
  const item = (emoji, titulo, desc) =>
    `<tr><td style="padding:11px 0;border-bottom:1px solid #f3f4f6;vertical-align:top;">
      <table cellpadding="0" cellspacing="0" border="0" width="100%"><tr>
        <td style="width:28px;vertical-align:top;padding-top:2px;font-size:18px;">${emoji}</td>
        <td style="padding-left:10px;">
          <p style="margin:0 0 3px;font-size:13px;font-weight:700;color:#0D2B45;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">${titulo}</p>
          <p style="margin:0;font-size:12px;color:#6b7280;line-height:1.55;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">${desc}</p>
        </td>
      </tr></table>
    </td></tr>`;
  const secao = (titulo) =>
    `<tr><td style="padding:18px 0 6px;">
      <p style="margin:0;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:#9ca3af;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">${titulo}</p>
    </td></tr>`;

  return layout(`
    <h2 style="${S.h2}">Novidades de dezembro no Dashboard Trilogia</h2>
    <p style="${S.p}">Olá, ${tratamento}!</p>
    <p style="${S.p}">
      Fechamos novembro com várias melhorias no Dashboard, algumas pedidas por vocês. A principal:
      <strong>agora você pode receber os lembretes do Dashboard também pelo WhatsApp.</strong>
    </p>

    <table cellpadding="0" cellspacing="0" border="0" width="100%" style="margin-bottom:8px;">
      ${secao('💬 Lembretes pelo WhatsApp')}
      ${item('📲','Os mesmos lembretes do e-mail, agora no WhatsApp','O aviso de que o orçamento do mês está aberto, o fechamento do mês com a sua nota e a prioridade, e o lembrete do aporte. Na PJ: caixa abaixo do mínimo e contas vencendo no dia.')}
      ${item('🔒','Sem valores na mensagem','Por segurança, o WhatsApp leva só o aviso, a nota e a prioridade. Os números ficam no e-mail e no Dashboard.')}
      ${item('✅','Só com o seu aceite','No seu próximo acesso, o Dashboard pergunta se você quer receber. Você pode sair quando quiser, respondendo SAIR ou desmarcando em Minha conta.')}
      ${item('📧','O e-mail continua chegando normalmente','O WhatsApp é um complemento: nada muda nos e-mails que você já recebe.')}

      ${secao('👤 Minha conta')}
      ${item('✍️','Como você quer ser chamada','Escolha o seu apelido. Ele aparece na saudação da página inicial, nos e-mails e nas mensagens de WhatsApp.')}
      ${item('📞','Seus dados em um lugar só','Celular, data de nascimento e o aceite do WhatsApp, para você mesma atualizar.')}
      ${item('📨','Troca de e-mail com segurança','O e-mail é o seu login, então a troca é feita pela Flávia: um botão já abre o pedido pronto.')}
      ${item('⬇️','Cópia dos seus dados','O botão de baixar todos os seus dados (LGPD) também fica aqui. Minha conta fica no topo da página inicial, no computador.')}

      ${secao('🔔 Notificações e e-mails')}
      ${item('📱','As notificações no celular agora chegam','Quem instalou o Dashboard no celular passa a receber os avisos do mês, com o ícone do Dashboard na barra de notificações.')}
      ${item('💌','E-mails mais pessoais','Os e-mails do Dashboard agora tratam você pelo primeiro nome ou pelo apelido que você escolher em Minha conta.')}
      ${item('🏷️','Um nome só: Dashboard Trilogia','Telas, e-mails e o ícone do aplicativo passaram a usar o mesmo nome.')}

      ${secao('📊 Orçamento')}
      ${item('💰','Saldo da conta certo logo ao abrir','O saldo inicial da conta aparece na hora, sem precisar recarregar a tela.')}
      ${item('🧾','Faturas do cartão em Contas a pagar','No celular, a fatura fechada que ainda não foi paga aparece em Contas a pagar, junto das outras contas do mês, para você confirmar o pagamento ali mesmo.')}
      ${item('🔁','Transferências com o nome certo','No celular, na aba Lançamentos, a transferência mostra o nome da outra conta corretamente.')}
      ${item('✕','Pular uma fixa ficou mais simples','Nas despesas fixas a confirmar, o botão de pular este mês virou um ✕.')}

      ${secao('🎯 Fechamento do mês')}
      ${item('📈','Prazo das reservas mais realista','O fechamento agora calcula o prazo das suas reservas considerando o rendimento, com a data-meta que você cadastrou e a taxa do seu perfil de investidor. Assim ele diz com mais precisão se o aporte de hoje é suficiente.')}

      ${secao('🏢 Dashboard PJ')}
      ${item('📅','Alerta de vencimentos do dia','O e-mail das contas a pagar, impostos e recebimentos que vencem no dia voltou a chegar.')}
      ${item('💼','Alerta de caixa baixo mais certeiro','Ele compara a reserva mínima com o saldo que você informa no Fluxo de Caixa. Se o saldo estiver há mais de 15 dias sem atualizar, o alerta pede a atualização em vez de afirmar que o caixa está baixo.')}
      ${item('🧾','DRE sem despesas canceladas','Despesa cancelada não entra mais no resultado do mês.')}
    </table>

    <a href="https://dashboard.flaviaschusciman.com/" style="${S.btn}">Abrir o Dashboard</a>

    <p style="${S.p}">Qualquer dúvida, é só responder este e-mail ou me chamar no WhatsApp.</p>
    <p style="${S.p}">Um abraço,<br>Flávia</p>
  `);
}

function emailNovidadesVisualNov2026(nome) {
  const primeiroNome = (nome || 'você').split(' ')[0];
  const item = (emoji, titulo, desc) =>
    `<tr><td style="padding:11px 0;border-bottom:1px solid #f3f4f6;vertical-align:top;">
      <table cellpadding="0" cellspacing="0" border="0" width="100%"><tr>
        <td style="width:28px;vertical-align:top;padding-top:2px;font-size:18px;">${emoji}</td>
        <td style="padding-left:10px;">
          <p style="margin:0 0 3px;font-size:13px;font-weight:700;color:#0D2B45;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">${titulo}</p>
          <p style="margin:0;font-size:12px;color:#6b7280;line-height:1.55;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">${desc}</p>
        </td>
      </tr></table>
    </td></tr>`;

  const secao = (titulo) =>
    `<tr><td style="padding:18px 0 6px;">
      <p style="margin:0;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:#9ca3af;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">${titulo}</p>
    </td></tr>`;

  return layout(`
    <h2 style="${S.h2}">Um Dashboard mais leve, mais bonito e mais fácil de usar</h2>
    <p style="${S.p}">Olá, ${primeiroNome}!</p>
    <p style="${S.p}">
      Hoje tenho uma novidade que dá para ver logo de cara: <strong>o Dashboard ganhou uma nova identidade visual.</strong>
      Todas as telas, do Orçamento aos investimentos, no pessoal e no PJ, ficaram mais leves, mais arejadas
      e mais gostosas de usar, no computador e no celular.
    </p>
    <p style="${S.p}">
      A ideia veio do uso de vocês: menos informação brigando por atenção, mais clareza para enxergar
      o que importa no seu dinheiro.
    </p>

    <table cellpadding="0" cellspacing="0" border="0" width="100%" style="margin-bottom:8px;">

      ${secao('✨ A nova cara do Dashboard')}
      ${item('🪟','Cartões mais leves','Saíram as bordas e entraram cartões com fundo suave e cantos arredondados. A tela respira e os números ganham destaque.')}
      ${item('🔢','Números grandes, fáceis de ler','Os valores principais (sobra do mês, patrimônio, receitas e despesas) aparecem maiores, e os títulos ficaram mais discretos.')}
      ${item('💛','Abas e menus em pílula dourada','A aba em que você está fica destacada em dourado, no Orçamento, no Mapa da Liberdade e no menu do Dashboard PJ. Você sempre sabe onde está.')}
      ${item('👆','Botões maiores','Botões e campos ficaram mais altos, mais fáceis de tocar no celular e de clicar no computador.')}
      ${item('🚦','Os alertas continuam lá','O que precisa da sua atenção segue sinalizado: meta concluída em verde, ponto de atenção em âmbar, destaques em dourado.')}
    </table>

    <div style="background:#FBF6EA;border-radius:12px;padding:14px 16px;margin:4px 0 8px;">
      <p style="margin:0;font-size:13px;color:#0D2B45;line-height:1.55;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">
        <strong>Importante: nada mudou de lugar e nenhum número mudou.</strong> É o mesmo Dashboard que você já
        conhece, com tudo onde sempre esteve, só que mais bonito. O PDF do orçamento continua igual.
      </p>
    </div>

    <table cellpadding="0" cellspacing="0" border="0" width="100%" style="margin-bottom:8px;">

      ${secao('📱 No celular: o Orçamento ficou simples')}
      ${item('🚀','Abre direto no Orçamento','No celular, o Dashboard já abre na tela que você mais usa no dia a dia.')}
      ${item('🧭','Três abas só: Resumo, Lançamentos e Planejado','O essencial do mês, sem rolar a tela inteira para achar o que precisa.')}
      ${item('➕','Botões "+ Despesa" e "+ Receita"','Lançar um gasto no meio do dia virou um toque. Compra no cartão entra pelo mesmo botão.')}
      ${item('✅','"A confirmar" no topo','As despesas e receitas fixas do mês aparecem para você confirmar, editar ou pular ali mesmo.')}
      ${item('🔻','Barra de baixo nova: Início, Orçamento, Metas e Mais','O resto do Dashboard está no "Mais", e a versão completa do Orçamento continua a um toque, em "Ver completo".')}

      ${secao('📊 Orçamento (PC e celular)')}
      ${item('📝','A aba "Detalhe" agora se chama "Lançamentos"','Mesmo conteúdo, nome mais claro.')}
      ${item('💳','Despesas fixas no cartão todo mês','As fixas do cartão (assinaturas, mensalidades) entram em todas as faturas, sem pular mês e sem aparecer dobradas.')}
      ${item('🔁','Importar extrato não apaga mais transferências e aportes','Ao importar o extrato de novo, as transferências entre contas e os aportes que você já tinha registrado no mês ficam onde estavam.')}
      ${item('📅','Despesa fixa anual','IPVA, IPTU, anuidade, seguro: agora dá para cadastrar uma despesa fixa que acontece uma vez por ano, escolhendo o dia e o mês. Ela aparece sozinha no mês certo, todo ano.')}

      ${secao('🧭 Minha Jornada')}
      ${item('🖼️','Mural de desejos','Nova ferramenta na Minha Jornada para montar o seu mural de desejos, ou atualizar o que você já tem, com a ajuda do ChatGPT. Você copia o prompt pronto, responde as perguntas com calma e recebe um mural lindo, com a vida que você quer construir. E ele é funcional: ao lado de cada desejo, você anota quanto custa e em quanto tempo quer realizar. Assim o mural vira plano.')}

      ${secao('🎯 Reservas e investimentos')}
      ${item('📈','A oscilação do mercado vai para a reserva de longo prazo','Quando você atualiza a posição da corretora e o valor sobe ou cai por causa do mercado, essa diferença vai direto para a sua reserva de longo prazo (a de prazo acima de 10 anos). Assim, as suas reservas acompanham o patrimônio real, sem aquele aviso de diferença a cada atualização.')}

    </table>

    <a href="https://dashboard.flaviaschusciman.com" style="${S.btn}">
      Ver o novo Dashboard →
    </a>
    <p style="${S.pSmall}">Com carinho,<br><strong style="color:#0D2B45;">Flávia Schusciman, CFP®</strong></p>
  `);
}

/**
 * E-mail: novidades de 22/10 a 04/11/2026 (Dashboard Pessoal e o que vale
 * pros dois). Só pra ativas. Texto em comunicado-nov2026-rascunho.md.
 */
function emailNovidadesNov2026(nome) {
  const primeiroNome = (nome || 'você').split(' ')[0];
  const item = (emoji, titulo, desc) =>
    `<tr><td style="padding:11px 0;border-bottom:1px solid #f3f4f6;vertical-align:top;">
      <table cellpadding="0" cellspacing="0" border="0" width="100%"><tr>
        <td style="width:28px;vertical-align:top;padding-top:2px;font-size:18px;">${emoji}</td>
        <td style="padding-left:10px;">
          <p style="margin:0 0 3px;font-size:13px;font-weight:700;color:#0D2B45;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">${titulo}</p>
          <p style="margin:0;font-size:12px;color:#6b7280;line-height:1.55;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">${desc}</p>
        </td>
      </tr></table>
    </td></tr>`;

  const secao = (titulo) =>
    `<tr><td style="padding:18px 0 6px;">
      <p style="margin:0;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:#9ca3af;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">${titulo}</p>
    </td></tr>`;

  return layout(`
    <h2 style="${S.h2}">Seu Dashboard ficou mais claro, do orçamento aos investimentos</h2>
    <p style="${S.p}">Olá, ${primeiroNome}!</p>
    <p style="${S.p}">
      Nas últimas semanas fizemos uma série de melhorias a partir do uso de vocês.
      Separei os destaques:
    </p>

    <table cellpadding="0" cellspacing="0" border="0" width="100%" style="margin-bottom:8px;">

      ${secao('👤 Dashboard Pessoal (PF) · Orçamento')}
      ${item('💰','Receitas agrupadas por categoria','No Resumo, cada categoria de receita aparece numa linha só, com o total e o quanto representa da sua renda. Um toque abre os lançamentos daquela categoria, com editar e excluir ali mesmo.')}
      ${item('🥧','Gráficos por categoria-mãe','A pizza e a tendência dos Gráficos agora somam as subcategorias dentro da categoria-mãe, do mesmo jeito que o Planejamento. A leitura fica bem mais limpa.')}
      ${item('🗓️','Fixa com prazo para sozinha','Uma despesa ou receita fixa por tempo determinado (um parcelamento, um curso, um contrato) deixa de aparecer depois do último mês, sem você precisar desligar.')}
      ${item('✍️','Seu saldo inicial é respeitado','Quando você digita o saldo inicial de uma conta, o ajuste automático não troca mais esse valor.')}
      ${item('💳','Fatura de outro mês com os itens certos','Ao olhar uma fatura fechada de outro mês, ela mostra as compras dela, e não só o ajuste.')}

      ${secao('👤 Dashboard Pessoal (PF) · Tela inicial')}
      ${item('🟰','Números iguais aos do Orçamento','Receita, despesa e sobra da tela inicial usam o mesmo cálculo do Resumo do Orçamento, incluindo o saldo inicial das contas.')}
      ${item('📈','Score mais justo no começo do mês','Até o dia 28, ou até você registrar o primeiro aporte do mês, o aporte não pesa contra a sua nota.')}

      ${secao('👤 Dashboard Pessoal (PF) · Reservas e investimentos')}
      ${item('🛟','Reserva de emergência sempre com liquidez','Reserva de emergência ou de liquidez agora recebe sempre a carteira de curto prazo (100% renda fixa pós com liquidez diária), mesmo que leve anos para ser formada.')}
      ${item('🧭','Objetivos de 4 a 10 anos conforme o seu perfil','A carteira sugerida para esse prazo passou a acompanhar o seu perfil de investidor. Se você ainda não preencheu o perfil, o Dashboard pede o preenchimento antes de sugerir.')}
      ${item('🌱','Carteiras de longo prazo revisadas','As carteiras sugeridas para objetivos acima de 10 anos foram atualizadas nos perfis moderado e arrojado.')}

      ${secao('👤 Dashboard Pessoal (PF) · Patrimônio')}
      ${item('💑','Várias declarações de IR, sem sobrepor','Dá para importar mais de uma declaração (a sua e a do seu par, por exemplo), cada uma no seu card, e o patrimônio soma tudo.')}
      ${item('💵','Investimento em dólar ou euro pela cotação oficial','Posições em moeda estrangeira são convertidas pela PTAX do Banco Central, e a tela mostra a cotação usada.')}
      ${item('📉','Bem cadastrado à mão entra na evolução','Ao cadastrar um ativo novo, o gráfico de evolução do patrimônio passa a incluir esse bem no mês.')}

      ${secao('🤝 Nos dois (PF e PJ)')}
      ${item('🤖','Importação com IA mais paciente','Extratos e relatórios grandes podem levar alguns minutos para a IA ler. Agora o Dashboard espera até o fim, em vez de mostrar erro no meio do caminho, no pessoal e no PJ.')}

    </table>

    <a href="https://dashboard.flaviaschusciman.com" style="${S.btn}">
      Explorar as novidades →
    </a>
    <p style="${S.pSmall}">Com carinho,<br><strong style="color:#0D2B45;">Flávia Schusciman, CFP®</strong></p>
  `);
}

/**
 * E-mail: política de investimentos revisada depois das eleições
 * (05/11/2026). Mesmos números de js/investidor-calc.js. Só pra ativas.
 * Texto em comunicado-politica-nov2026-rascunho.md.
 */
function emailPoliticaInvestimentosNov2026(nome) {
  const primeiroNome = (nome || 'você').split(' ')[0];
  const F = "font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;";
  const bloco = (emoji, titulo, corpo) =>
    `<tr><td style="padding:12px 0;border-bottom:1px solid #f3f4f6;vertical-align:top;">
      <table cellpadding="0" cellspacing="0" border="0" width="100%"><tr>
        <td style="width:28px;vertical-align:top;padding-top:2px;font-size:18px;">${emoji}</td>
        <td style="padding-left:10px;">
          <p style="margin:0 0 4px;font-size:13px;font-weight:700;color:#0D2B45;${F}">${titulo}</p>
          ${corpo}
        </td>
      </tr></table>
    </td></tr>`;
  const txt = (t) => `<p style="margin:0;font-size:12px;color:#6b7280;line-height:1.55;${F}">${t}</p>`;
  const linha = (perfil, carteira) =>
    `<p style="margin:3px 0 0;font-size:12px;color:#374151;line-height:1.5;${F}"><strong>${perfil}:</strong> ${carteira}</p>`;
  const passo = (n, t) =>
    `<p style="margin:0 0 6px;font-size:13px;color:#374151;line-height:1.55;${F}"><strong style="color:#0D2B45;">${n}.</strong> ${t}</p>`;

  return layout(`
    <h2 style="${S.h2}">Depois das eleições, revisamos a carteira sugerida dos seus objetivos</h2>
    <p style="${S.p}">Olá, ${primeiroNome}!</p>
    <p style="${S.p}">
      Passado o período eleitoral, fiz uma revisão completa da política de investimentos que o
      Dashboard usa para sugerir a carteira de cada objetivo. A revisão já está valendo, e a tela de
      Reservas mostra a nova sugestão para cada um dos seus objetivos.
    </p>
    <p style="${S.p}">
      O motivo: um cenário novo pede uma carteira mais protegida contra a inflação e menos dependente
      de um único ciclo político e econômico. Por isso reforçamos a renda fixa ligada à inflação e a
      prefixada, ampliamos a diversificação internacional nos perfis que aceitam mais risco e retiramos
      o Multimercado das carteiras sugeridas.
    </p>

    <table cellpadding="0" cellspacing="0" border="0" width="100%" style="margin-bottom:8px;">
      <tr><td style="padding:14px 0 4px;">
        <p style="margin:0;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:#9ca3af;${F}">O que mudou</p>
      </td></tr>
      ${bloco('🛟','Reserva de emergência sempre com liquidez', txt('Reserva de emergência ou de liquidez recebe sempre 100% em renda fixa pós-fixada com liquidez diária, mesmo que leve anos para ser formada. Esse dinheiro precisa estar disponível no dia em que você precisar.'))}
      ${bloco('🧭','Objetivos de 4 a 10 anos: só renda fixa, conforme o seu perfil',
        linha('Conservador','70% pós-fixado · 25% inflação · 5% prefixado') +
        linha('Moderado e arrojado','60% pós-fixado · 35% inflação · 5% prefixado') +
        `<p style="margin:6px 0 0;font-size:12px;color:#6b7280;line-height:1.55;${F}">Antes, essa faixa tinha a mesma carteira para todos os perfis, com uma parte em Multimercado.</p>`)}
      ${bloco('🌱','Objetivos acima de 10 anos',
        linha('Conservador','sem mudança (70% pós-fixado · 25% inflação · 5% prefixado)') +
        linha('Moderado','50% pós-fixado · 30% inflação · 10% prefixado · 5% renda variável · 5% internacional') +
        linha('Arrojado','22,5% pós-fixado · 30% inflação · 10% prefixado · 15% renda variável · 17,5% internacional · 5% alternativos'))}
      ${bloco('📋','Perfil de investidor obrigatório', txt('Para objetivos acima de 4 anos, o Dashboard só sugere carteira depois que você preenche o perfil de investidor. Se o seu perfil ainda não está preenchido, ou tem mais de 6 meses, vale fazer agora: leva poucos minutos.'))}
    </table>

    <p style="margin:18px 0 8px;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:#9ca3af;${F}">O que fazer agora</p>
    ${passo(1, 'Abra a tela de <strong>Reservas</strong> e veja a carteira sugerida de cada objetivo, com o comparativo entre o sugerido e o que você tem hoje.')}
    ${passo(2, 'Não é preciso vender tudo para se ajustar. Na maioria dos casos, o caminho é direcionar os <strong>próximos aportes</strong> para as classes que estão abaixo do sugerido.')}
    ${passo(3, 'Se a diferença for grande ou você tiver dúvida, traga para o nosso próximo encontro.')}

    <a href="https://dashboard.flaviaschusciman.com/reservas.html" style="${S.btn}">
      Ver meus objetivos →
    </a>
    <p style="${S.pSmall}">Com carinho,<br><strong style="color:#0D2B45;">Flávia Schusciman, CFP®</strong></p>
  `);
}

/**
 * E-mail: aviso de atualização da Política de Privacidade do site (29/10/2026)
 * — Pixel da Meta só com consentimento, aviso de cookies. A própria política
 * (seção 11) promete avisar por e-mail em alterações relevantes. Só pra ativas.
 */
function emailPoliticaPrivacidadeOut2026(nome) {
  const primeiroNome = (nome || 'você').split(' ')[0];
  return layout(`
    <h2 style="${S.h2}">Atualizamos nossa Política de Privacidade</h2>
    <p style="${S.p}">Olá, ${primeiroNome}!</p>
    <p style="${S.p}">
      Passando para avisar que atualizamos a Política de Privacidade do nosso site.
    </p>
    <p style="${S.p}">
      O que mudou: passamos a usar o Pixel da Meta (Facebook e Instagram) para medir
      as visitas ao site e mostrar nossos conteúdos a quem já passou por lá. Ele só é
      ativado se você clicar em "Aceitar" no aviso de cookies que aparece no site. Se
      preferir recusar, nada é carregado, e você pode mudar sua escolha quando quiser
      pelo link "Alterar minha escolha de cookies", na própria Política.
    </p>
    <p style="${S.p}">
      Nada muda na forma como cuidamos dos seus dados pessoais, nas suas respostas de
      formulário ou nos seus direitos pela LGPD.
    </p>
    <a href="https://flaviaschusciman.com/privacidade/" style="${S.btn}">Ler a Política completa</a>
    <p style="${S.p}">Qualquer dúvida, é só responder este e-mail.</p>
    <p style="${S.pSmall}">Com carinho,<br><strong style="color:#0D2B45;">Flávia Schusciman, CFP®</strong></p>
  `);
}

/**
 * E-mail: aviso da Política de Privacidade do Dashboard com a seção de IA
 * (27/11/2026, vigência 12/12/2026). Texto aprovado pela Flávia, sem
 * alterações. Vai para PF ativas, PJ ativas e parceiros com vínculo ativo.
 */
function emailPoliticaPrivacidadeNov2026(nome) {
  const primeiroNome = esc((nome || '').trim().split(' ')[0]);
  return layout(`
    <h2 style="${S.h2}">Atualizamos nossa Política de Privacidade</h2>
    <p style="${S.p}">${primeiroNome ? `Olá, ${primeiroNome}.` : 'Olá.'}</p>
    <p style="${S.p}">Atualizamos a Política de Privacidade do Dashboard Trilogia.</p>
    <p style="${S.p}">
      O que muda: passamos a informar com clareza que alguns recursos usam inteligência
      artificial. São eles a categorização de extratos e documentos que você envia, o
      Fechamento Mensal e a Trilogia, nossa analista de números. A política explica o que
      é enviado, para qual provedor e por quanto tempo.
    </p>
    <p style="${S.p}">
      Seus números continuam sendo calculados pelo sistema. A IA apenas escreve a
      explicação, e nada é gravado ou alterado por ela.
    </p>
    <p style="${S.p}">
      Você pode deixar de usar esses recursos. Se não quiser receber o Fechamento Mensal,
      responda este e-mail.
    </p>
    <p style="${S.p}">
      A nova versão vale a partir de 12 de dezembro de 2026. No primeiro acesso depois
      dessa data, vamos pedir o seu aceite.
    </p>
    <p style="${S.p}">
      <a href="https://dashboard.flaviaschusciman.com/privacidade.html" style="${S.btn}">Leia a política completa</a>
    </p>
    <p style="${S.p}">Dúvidas: flaviasch@gmail.com.</p>
    <p style="${S.pSmall}"><strong style="color:#0D2B45;">Flávia Schusciman, CFP®</strong></p>
  `);
}

/**
 * E-mail: convite para o grupo de teste da TrilogIA (27/11/2026). Só para os
 * e-mails de config/trilogia.emailsTeste.
 */
function emailTrilogiaTesteNov2026(nome) {
  const primeiroNome = esc((nome || '').trim().split(' ')[0]);
  const item = (t) => `<li style="margin:0 0 6px;">${t}</li>`;
  return layout(`
    <h2 style="${S.h2}">Você vai testar a TrilogIA antes de todo mundo</h2>
    <p style="${S.p}">${primeiroNome ? `Olá, ${primeiroNome}.` : 'Olá.'}</p>
    <p style="${S.p}">
      Antes, um aviso rápido: o nosso painel agora se chama <strong>Dashboard Trilogia</strong>
      (antes era "Trilogia Dashboard"). O endereço, o login e todos os seus dados continuam iguais.
      No app instalado no celular, o nome novo pode levar uns dias para aparecer.
    </p>
    <p style="${S.p}">
      E a novidade: você faz parte do pequeno grupo que vai testar a TrilogIA, a nova analista de números
      do Dashboard Trilogia. Ela responde perguntas sobre o seu mês usando os números que
      você já lançou:
    </p>
    <ul style="${S.p}padding-left:20px;">
      ${item('Por que minha sobra mudou?')}
      ${item('Onde passei do limite?')}
      ${item('Como evoluiu meu patrimônio?')}
      ${item('Como estão minhas reservas?')}
      ${item('Quanto falta para minha meta?')}
    </ul>
    <p style="${S.p}">
      <strong>Onde encontrar:</strong> no computador, na tela inicial, logo abaixo da Missão do mês.
      No celular, no fim da tela do Orçamento. Toque em "Perguntar à TrilogIA" e escolha a pergunta.
    </p>
    <p style="${S.p}">
      Os números são calculados pelo sistema. A IA apenas escreve a explicação, e nada é gravado
      ou alterado nos seus dados. É orientação educacional e não substitui um profissional.
    </p>
    <p style="${S.p}">
      Como é um teste, a sua opinião faz toda a diferença. Se alguma resposta parecer estranha
      ou confusa, tire um print e me mande no WhatsApp.
    </p>
    <p style="${S.p}">
      <a href="https://dashboard.flaviaschusciman.com/index.html" style="${S.btn}">Abrir o Dashboard</a>
    </p>
    <p style="${S.pSmall}">Com carinho,<br><strong style="color:#0D2B45;">Flávia Schusciman, CFP®</strong></p>
  `);
}

function emailNovoConteudoClube(nome, item) {
  const emojiPorTipo = { gravacao: '🎬', documento: '📄', agenda: '🗓️' };
  const labelPorTipo  = { gravacao: 'Nova gravação', documento: 'Novo documento', agenda: 'Novo encontro na agenda' };
  const emoji = emojiPorTipo[item.tipo] || '✨';
  const label = labelPorTipo[item.tipo] || 'Novo conteúdo';

  return layout(`
    <h2 style="${S.h2}">${emoji} ${label} no Clube</h2>
    <p style="${S.p}">Olá, ${nome}!</p>
    <p style="${S.p}">
      Acabou de entrar um conteúdo novo no Clube:
    </p>

    <table cellpadding="0" cellspacing="0" border="0" width="100%" style="margin-bottom:8px;">
      <tr><td style="padding:11px 0;border-bottom:1px solid #f3f4f6;vertical-align:top;">
        <table cellpadding="0" cellspacing="0" border="0" width="100%"><tr>
          <td style="width:28px;vertical-align:top;padding-top:2px;font-size:18px;">${emoji}</td>
          <td style="padding-left:10px;">
            <p style="margin:0 0 3px;font-size:13px;font-weight:700;color:#0D2B45;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">${item.titulo}</p>
            ${item.descricao ? `<p style="margin:0;font-size:12px;color:#6b7280;line-height:1.55;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">${item.descricao}</p>` : ''}
          </td>
        </tr></table>
      </td></tr>
    </table>

    <a href="https://dashboard.flaviaschusciman.com/clube.html" style="${S.btn}">
      Ver no Clube →
    </a>
    <p style="${S.pSmall}">Com carinho,<br><strong style="color:#0D2B45;">Flávia Schuscimann, CFP®</strong></p>
  `);
}

// ─── E-mails mensais do Dashboard PJ (desenho aprovado 30/11/2026) ───────────
// Textos montados em lib/fechamentoPJ.js; aqui só o HTML. Todo texto que veio
// de usuária (nome, empresa) passa por esc().

const FONTE_PJ = "font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;";
const SPJ = {
  h3:    `margin:28px 0 4px;font-size:16px;font-weight:700;color:#0D2B45;${FONTE_PJ}`,
  sub:   `margin:0 0 10px;font-size:12px;color:#9ca3af;${FONTE_PJ}`,
  caixa: 'margin:20px 0 8px;padding:18px 20px;background:#faf7f0;border:1px solid #CFAE65;border-radius:10px;',
  tit:   `margin:0 0 6px;font-size:15px;font-weight:700;color:#0D2B45;${FONTE_PJ}`,
  td:    `padding:6px 0;font-size:14px;color:#4b5563;${FONTE_PJ}`,
  tdNum: `padding:6px 0;font-size:14px;color:#111827;text-align:right;white-space:nowrap;${FONTE_PJ}`,
  li:    `margin:0 0 6px;font-size:14px;color:#4b5563;line-height:1.6;${FONTE_PJ}`,
  tab:   'width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;"',
};

function _brlPJ(v) { return (Math.round((Number(v) || 0) * 100) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }); }
function _dataPJ(d) { return d ? d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : ''; }
function _maiuscPJ(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }
function _olaPJ(primeiroNome) { return primeiroNome ? `Olá, ${esc(primeiroNome)}.` : 'Olá.'; }
function _linhaPJ(rotulo, valor, forte = false, cor = null) {
  const peso = forte ? 'font-weight:700;' : '';
  const c = cor ? `color:${cor};` : '';
  return `<tr><td style="${SPJ.td}${peso}">${rotulo}</td><td style="${SPJ.tdNum}${peso}${c}">${valor}</td></tr>`;
}

/**
 * Fechamento do mês PJ (dia 5).
 * @param {object} d  saída de montarDadosFechamentoPJ (lib/fechamentoPJ.js)
 */
function emailFechamentoPJ(d) {
  const r = d.resultado;
  const pr = d.prioridade;
  const blocos = [];

  blocos.push(`
    <h2 style="${S.h2}">Fechamento de ${d.mesNome}: ${esc(d.empresa)}</h2>
    <p style="${S.p}">${_olaPJ(d.primeiroNome)} Aqui está o resumo de ${d.mesNome} da sua empresa.</p>
    <p style="${S.p}">${esc(d.leitura)}</p>
    <div style="${SPJ.caixa}">
      <p style="${SPJ.tit}">Prioridade de ${d.mesAtualNome}</p>
      <p style="${S.p}">${esc(pr.texto)}</p>
      <a href="${pr.url}" style="${S.btn}">${pr.botao}</a>
    </div>`);

  if (d.temMovimento) {
    const linhas = [_linhaPJ('Receita bruta', _brlPJ(r.receitaBruta))];
    if (d.temTributo) linhas.push(_linhaPJ('Impostos', _brlPJ(r.impostos)));
    linhas.push(_linhaPJ('Despesas operacionais', _brlPJ(r.despesasOperacionais)));
    linhas.push(_linhaPJ('Taxas e juros de recebimento', _brlPJ(r.despesasFinanceiras)));
    if (d.temTributo) {
      const prejuizo = r.lucroLiquido < 0;
      linhas.push(_linhaPJ(prejuizo ? 'Prejuízo' : 'Lucro líquido', _brlPJ(Math.abs(r.lucroLiquido)), true, prejuizo ? '#b91c1c' : '#15803d'));
    } else {
      linhas.push(_linhaPJ('Resultado antes de impostos', _brlPJ(r.receitaBruta - r.despesasOperacionais - r.despesasFinanceiras), true));
    }
    const comp = [];
    if (d.anterior) comp.push(`Mês anterior: ${_brlPJ(d.anterior.lucro)}.`);
    if (d.media) comp.push(`Média dos últimos ${d.media.n} meses: ${_brlPJ(d.media.media)}.`);
    blocos.push(`
      <h3 style="${SPJ.h3}">Resultado de ${d.mesNome}</h3>
      <p style="${SPJ.sub}">Pelo mês da venda, tenha o dinheiro entrado ou não.</p>
      <table ${SPJ.tab}>${linhas.join('')}</table>
      ${comp.length ? `<p style="${S.pSmall}">${comp.join(' ')}</p>` : ''}`);
  }

  const c = d.caixa;
  const linhasCaixa = [
    _linhaPJ(`Entrou em ${d.mesNome}`, _brlPJ(c.entrou)),
    _linhaPJ(`Saiu em ${d.mesNome}`, _brlPJ(c.saiu)),
  ];
  if (c.guardado > 0) linhasCaixa.push(_linhaPJ('Guardado em reservas', _brlPJ(c.guardado)));
  if (c.informadoEm) linhasCaixa.push(_linhaPJ(`Saldo informado em ${_dataPJ(c.informadoEm)}`, _brlPJ(c.saldo)));
  const avisoSaldo = c.situacaoSaldo === 'velho' ? 'Atualize o saldo no Fluxo de Caixa.'
    : c.situacaoSaldo === 'nunca' ? 'Você ainda não informou o saldo. Registre no Fluxo de Caixa.' : '';
  blocos.push(`
    <h3 style="${SPJ.h3}">Caixa</h3>
    <p style="${SPJ.sub}">Só o que foi confirmado.</p>
    <table ${SPJ.tab}>${linhasCaixa.join('')}</table>
    ${avisoSaldo ? `<p style="${S.pSmall}">${avisoSaldo}</p>` : ''}`);

  if (d.mostrarEmAberto) {
    const p = d.pendencias;
    const venc = [];
    if (p.impostos.n) venc.push(_linhaPJ('Impostos sem pagamento registrado', `${p.impostos.n}, ${_brlPJ(p.impostos.total)}`));
    if (p.contas.n) venc.push(_linhaPJ('Contas e faturas sem confirmação', `${p.contas.n}, ${_brlPJ(p.contas.total)}`));
    if (p.recebimentos.n) venc.push(_linhaPJ('Recebimentos sem confirmação', `${p.recebimentos.n}, ${_brlPJ(p.recebimentos.total)}`));
    const mesAt = [];
    if (d.venceNoMes.pagar > 0) mesAt.push(_linhaPJ('A pagar', _brlPJ(d.venceNoMes.pagar)));
    if (d.venceNoMes.receber > 0) mesAt.push(_linhaPJ('A receber', _brlPJ(d.venceNoMes.receber)));
    blocos.push(`
      <h3 style="${SPJ.h3}">Em aberto</h3>
      ${venc.length ? `<p style="${SPJ.sub}">Vencidos</p><table ${SPJ.tab}>${venc.join('')}</table>` : ''}
      ${mesAt.length ? `<p style="${SPJ.sub}margin-top:10px;">Vence em ${d.mesAtualNome}</p><table ${SPJ.tab}>${mesAt.join('')}</table>` : ''}`);
  }

  if (d.pontoEquilibrio && d.temMovimento) {
    blocos.push(`
      <h3 style="${SPJ.h3}">Ponto de equilíbrio</h3>
      <p style="${S.p}">Para cobrir custos e a retirada mínima, a empresa precisa faturar <strong>${_brlPJ(d.pontoEquilibrio.faturamentoMinimo)}</strong> por mês. Em ${d.mesNome}, faturou <strong>${_brlPJ(r.receitaBruta)}</strong>.</p>
      <p style="${S.pSmall}">Cálculo com a configuração atual e custo de cartão assumido de 10%.</p>`);
  }

  return layout(blocos.join('\n'), { rodape: 'pjMensal', previa: `Seu resultado, o caixa e a prioridade de ${d.mesAtualNome}` });
}

/** Mês sem nenhum lançamento: substitui o fechamento (seção 4). */
function emailMesVazioPJ({ empresa, primeiroNome, mesNome }) {
  return layout(`
    <h2 style="${S.h2}">${esc(empresa)}: ${mesNome} ficou sem lançamentos</h2>
    <p style="${S.p}">${_olaPJ(primeiroNome)} Não há lançamentos de ${mesNome}, então o fechamento não foi gerado.</p>
    <p style="${S.p}">Comece importando o extrato do mês. Aceitamos PDF, imagem ou OFX.</p>
    <a href="https://dashboard.flaviaschusciman.com/contas-a-pagar-pj.html?importar=1" style="${S.btn}">Importar extrato</a>
  `, { rodape: 'pjMensal', previa: `${_maiuscPJ(mesNome)} ficou sem lançamentos.` });
}

/**
 * Lembrete do dia 1 (seção 7).
 * @param {{ primeiroNome:string, mesNome:string, lista:{itens:string[], botao:string, url:string, emDia:boolean} }} x
 */
function emailInicioMesPJ({ primeiroNome, mesNome, lista }) {
  const corpo = lista.emDia
    ? `<p style="${S.p}">${esc(lista.itens[0])}</p>`
    : `<p style="${S.p}">Para ele vir certo, falta pouco:</p>
       <ul style="margin:0 0 20px;padding-left:20px;">${lista.itens.map(t => `<li style="${SPJ.li}">${esc(t)}</li>`).join('')}</ul>`;
  return layout(`
    <h2 style="${S.h2}">Confira ${mesNome} até o dia 4</h2>
    <p style="${S.p}">${_olaPJ(primeiroNome)} O fechamento de ${mesNome} da sua empresa sai no dia 5.</p>
    ${corpo}
    <a href="${lista.url}" style="${S.btn}">${lista.botao}</a>
  `, { rodape: 'pjMensal', previa: `O fechamento de ${mesNome} sai no dia 5.` });
}

module.exports = {
  sendEmail,
  emailFechamentoPJ,
  emailMesVazioPJ,
  emailInicioMesPJ,
  emailConviteParceiro,
  emailVinculoAceito,
  emailVinculoRecusado,
  emailRenovacaoPerfil,
  emailSemPerfil,
  emailLembreteOrcamento,
  emailLembreteAporte,
  emailOnboardingParado,
  emailLembretePlanejamento,
  emailCaixaBaixoPJ,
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
  emailComunicadoTecnico,
  emailIR,
  emailReenvioAcesso,
  emailConviteUsuarioSecundarioPJ,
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
  emailUpgradeDashboard,
};
