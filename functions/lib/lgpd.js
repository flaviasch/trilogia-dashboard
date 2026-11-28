'use strict';

/**
 * Histórico de aceites da Política de Privacidade (28/11/2026).
 * Cada aceite vira uma entrada { versao, data } em `lgpdHistorico`. Os campos
 * antigos (última data e versão) continuam sendo gravados para as telas atuais.
 * O aceite que existia antes do histórico é preservado como primeira entrada.
 */
function montarHistoricoLGPD(dados, camposData, versaoNova, agora) {
  const atual = dados || {};
  const historico = Array.isArray(atual.lgpdHistorico) ? [...atual.lgpdHistorico] : [];
  if (!historico.length) {
    const dataAnterior = camposData.map(c => atual[c]).find(Boolean);
    if (dataAnterior) historico.push({ versao: atual.lgpdVersao || null, data: dataAnterior });
  }
  const jaAceitouEssaVersao = historico.some(h => h.versao === versaoNova);
  if (!jaAceitouEssaVersao) historico.push({ versao: versaoNova, data: agora });
  return { historico, novo: !jaAceitouEssaVersao };
}

module.exports = { montarHistoricoLGPD };
