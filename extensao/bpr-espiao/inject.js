// BPR Espião — roda dentro da página da Shopee.
// Só LÊ as respostas que a própria Shopee já está carregando (busca, loja, categoria).
// Não faz nenhuma consulta extra em nome da conta.
(function () {
  if (window.__bprEspiao) return;
  window.__bprEspiao = true;

  const INTERESSA = /\/api\/v4\/(search\/search_items|shop\/rcmd_items|recommend\/recommend|search\/search_hint|pdp\/get_pc|item\/get)/;

  function enviar(url, texto) {
    try {
      if (!texto || texto[0] !== '{') return;
      const data = JSON.parse(texto);
      window.postMessage({ __bprEspiao: true, url: String(url), data }, '*');
    } catch (e) { /* resposta não era JSON */ }
  }

  const fetchOriginal = window.fetch;
  window.fetch = async function (...args) {
    const resp = await fetchOriginal.apply(this, args);
    try {
      const url = (args[0] && args[0].url) || args[0];
      if (INTERESSA.test(String(url))) resp.clone().text().then(t => enviar(url, t)).catch(() => {});
    } catch (e) {}
    return resp;
  };

  const openOriginal = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (metodo, url, ...resto) {
    this.__bprUrl = url;
    return openOriginal.call(this, metodo, url, ...resto);
  };
  const sendOriginal = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function (...args) {
    if (this.__bprUrl && INTERESSA.test(String(this.__bprUrl))) {
      this.addEventListener('load', () => {
        try {
          const t = (this.responseType === '' || this.responseType === 'text') ? this.responseText
            : (this.responseType === 'json' ? JSON.stringify(this.response) : null);
          enviar(this.__bprUrl, t);
        } catch (e) {}
      });
    }
    return sendOriginal.apply(this, args);
  };
})();
