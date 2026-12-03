# Auditoria de Segurança e LGPD: medidor de reservas, TrilogIA e Mapa da Liberdade

Data: 02/12/2026
Escopo: somente a mudança desta data. `simularLiberdadeFinanceira` e `_simularLiberdade`, `perguntarTrilogia` e `_contextoTrilogia`, `functions/lib/reserva-calc.js`, `functions/lib/trilogia.js`, `js/reserva-indicador.js` (novo), `js/trilogia-ui.js`, `reservas.html` e `liberdade.html`.
Fora do escopo: o restante do Dashboard (coberto em `auditoria-seguranca-2026-10-19.md`), console do Google Cloud (IAM, chaves, logs), `npm audit` e o estado atual de produção.

## Resumo

2 achados: 1 médio e 1 baixo, nenhum crítico ou alto. Os dois já foram corrigidos no código e aguardam deploy. Nada na mudança envia dado novo a terceiros, então a política de privacidade e o aceite de 12/12 não mudam.

Plano anterior (19/10): não reconferido nesta auditoria, porque o escopo foi só a mudança de hoje.

## Achados

### 🔴 Crítico
Nenhum.

### 🟠 Alto
Nenhum.

### 🟡 Médio
- **`simularLiberdadeFinanceira` aceitava entrada sem limite.** `functions/index.js`, validação da função. Qualquer conta logada podia enviar `expectativaVida` ou `numOcorrencias` enormes, e o motor roda mês a mês. Medição com o motor: 3 ms com entrada normal, 863 ms com `expectativaVida` de 20.000, 129 ms com `numOcorrencias` de 5.000, e os dois crescem com o valor. Impacto: trava a instância compartilhada com outras usuárias e aumenta o tempo cobrado no Cloud Run, que concentra quase toda a fatura. O problema já existia antes desta mudança. Corrigido no código: idades de 0 a 120, até 3 objetivos extras, até 60 parcelas por objetivo e até 100 rendas e despesas (`_erroLimitesLiberdade`). A pergunta de meta de liberdade da TrilogIA também deixa de rodar o motor com Mapa salvo fora desses tetos. Pendente: deploy.

### ⚪ Baixo
- **`perguntarTrilogia` sem limite diário por conta.** Cada pergunta que chama o modelo (Haiku) podia ser repetida sem teto. Impacto: custo sem controle e abuso por conta logada. Corrigido no código: 10 perguntas por dia por conta (valor provisório, ajustável em `config/trilogia.limiteDiario`), com contador em transação e sem índice novo. Admin vendo a conta de outra pessoa não consome a cota dela. Pendente: deploy.

## Sem achados relevantes

- **Autorização:** `simularLiberdadeFinanceira` e `perguntarTrilogia` usam `requireSelfOrAdmin`. O campo novo `indicador` e o `atingimentoObjetivos` saem só dos dados da própria conta.
- **XSS:** `js/reserva-indicador.js`, `js/trilogia-ui.js` e `reservas.html` montam o medidor e o texto com `textContent` e `createElement`, sem `innerHTML`. O nome da reserva, que é texto livre da usuária, não vira HTML. A CSP não precisou mudar.
- **Privacidade e LGPD:** o `indicador` é calculado pelo código e não entra no pacote enviado ao modelo. Nenhum dado novo vai à Anthropic ou a outro terceiro.
- **Segredos:** nenhum segredo, chave ou token foi adicionado.
- **Integridade dos números:** o cálculo do indicador existe no servidor e na tela. Um teste de paridade (`js/test/reserva-indicador.test.mjs`, 34 casos) confere se os dois dão o mesmo resultado.

## Não verificado

- O visual do medidor (tema claro e celular) não foi conferido por mim. Flávia confirmou que o medidor funciona.
- Em produção: o limite diário de 10 perguntas e a recusa de entrada fora dos tetos do Mapa. Só os testes de lógica passaram.
- A transação do contador diário não foi testada contra o emulador do Firestore.
- `npm audit` e o console do Google Cloud ficaram fora desta rodada.
- Não confirmei o que já está em produção da TrilogIA.

## Plano de ação

| # | Ação | Prazo | Status |
|---|---|---|---|
| 1 | Deploy das funções: `firebase deploy --only functions:perguntarTrilogia,functions:simularLiberdadeFinanceira` | Antes de liberar a TrilogIA além do grupo de teste | Concluída em 02/12/2026 (só as duas funções) |
| 2 | Deploy das telas: `git push origin main`, adicionando só os arquivos desta mudança | Junto com a ação 1 | Concluída em 02/12/2026 (commit 40514b1) |
| 3 | Em conta de teste: (a) conferir o medidor, (b) fazer 11 perguntas no mesmo dia e confirmar a mensagem de limite, (c) enviar um Mapa com 4 objetivos e confirmar a recusa | Logo após o deploy | Parcial. (a) conferido por Flávia em 02/12/2026. (b) e (c) não foram testados em produção |
| 4 | Testar a transação do contador diário no emulador do Firestore | Antes da fatia 2 | Pendente |
| 5 | Definir o limite diário definitivo com o custo medido na fatia 2 | Fatia 2 | Pendente |

## Adendo (02/12/2026): indicador das reservas no e-mail de fechamento

Escopo: `functions/lib/fechamento.js`, `functions/lib/mailer.js` e o fluxo de envio do fechamento. Deploy em 02/12/2026.

- **Baixo, corrigido no código:** a validação do texto da IA (`validarTextoIA`) aceita como "permitido" qualquer número que esteja em `dados`. Ao pôr o indicador em `dados.reserva`, os números dele passariam a ser aceitos no texto da IA, que não os recebe. A validação agora ignora `indicador` e `maisDistante`. Há teste que falha sem essa exclusão.
- **Sem achado:** a IA continua recebendo só `dadosParaIA` (campos explícitos), sem o indicador e sem nomes de reserva novos. O nome da reserva no e-mail passa por `esc()` (teste com `<b>`). Nenhum dado novo vai a terceiros. A barra é tabela HTML, sem SVG nem imagem externa.
- **Risco operacional (não é de segurança):** o e-mail sai para todas as ativas em 01/01 e não tem como desfazer. A mitigação é testar antes pela `previewFechamentoMensal` com `enviar: true`, que envia só para quem chama. O disparo avulso não deve ser usado para teste.
- **Não verificado:** a renderização no Gmail e no Outlook, e o envio em produção.

| # | Ação | Prazo | Status |
|---|---|---|---|
| 6 | Deploy das funções `previewFechamentoMensal`, `enviarFechamentoMensalAvulso` e `notifDia1` | Antes de 01/01 | Concluída em 02/12/2026 (42e93ad; ajuste d734c45) |
| 7 | Prévia real por `previewFechamentoMensal` (`enviar: true`) em duas contas e conferência no Gmail web, celular e Outlook | Logo após o deploy, antes de 01/01 | Parcial. Prévia da conta da Flávia conferida no Gmail em 02/12/2026: bloco "Reservas projetadas na data-meta", barra em tabela e "Atinge N de M" corretos. A pedido dela, a frase da reserva mais distante saiu quando repete o quadro de foco (d734c45, com teste). Flávia aprovou em 03/12/2026. Não conferidos: conta com 4 reservas, Outlook e o caso de reserva sem data-meta (nenhuma conta ativa tem) |

## Próxima revisão sugerida

Antes de abrir a TrilogIA para todas as clientes e depois da fatia 2 (cache e limite com custo medido). A revisão regular do Dashboard segue o ciclo da auditoria de 19/10.

## Reversão

- Telas: `git revert HEAD --no-edit` e `git push origin main`.
- Funções: reimplantar `functions/index.js` e `functions/lib/` do commit anterior.
- O campo `trilogiaUsoDia` que ficar nos documentos das usuárias é inofensivo.
