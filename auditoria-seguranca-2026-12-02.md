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

- A tela não foi aberta no navegador.
- A transação do contador diário não foi testada contra o emulador do Firestore.
- `npm audit` e o console do Google Cloud ficaram fora desta rodada.
- Não confirmei o que já está em produção da TrilogIA.

## Plano de ação

| # | Ação | Prazo | Status |
|---|---|---|---|
| 1 | Deploy das funções: `firebase deploy --only functions:perguntarTrilogia,functions:simularLiberdadeFinanceira` | Antes de liberar a TrilogIA além do grupo de teste | Concluída em 02/12/2026 (só as duas funções) |
| 2 | Deploy das telas: `git push origin main`, adicionando só os arquivos desta mudança | Junto com a ação 1 | Concluída em 02/12/2026 (commit 40514b1) |
| 3 | Em conta de teste, fazer 11 perguntas no mesmo dia e confirmar a mensagem de limite. Enviar um Mapa com 4 objetivos e confirmar a recusa. | Logo após o deploy | Pendente |
| 4 | Testar a transação do contador diário no emulador do Firestore | Antes da fatia 2 | Pendente |
| 5 | Definir o limite diário definitivo com o custo medido na fatia 2 | Fatia 2 | Pendente |

## Próxima revisão sugerida

Antes de abrir a TrilogIA para todas as clientes e depois da fatia 2 (cache e limite com custo medido). A revisão regular do Dashboard segue o ciclo da auditoria de 19/10.

## Reversão

- Telas: `git revert HEAD --no-edit` e `git push origin main`.
- Funções: reimplantar `functions/index.js` e `functions/lib/` do commit anterior.
- O campo `trilogiaUsoDia` que ficar nos documentos das usuárias é inofensivo.
