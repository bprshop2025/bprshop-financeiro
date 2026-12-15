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

  // ---- Leitura dos cards já desenhados (a 1ª busca da página não passa pelo fetch acima) ----
  // Cada card da Shopee guarda os dados do anúncio internamente (React). Só lemos, sem consultar nada.
  function itemDoCard(el) {
    const fk = Object.keys(el).find(k => k.startsWith('__reactFiber'));
    if (!fk) return null;
    // Dois formatos de card: {item_basic} (antigo) e {item_data + item_card_displayed_asset} (novo)
    let melhor = null, nota = 0;
    (function walk(fb, d) {
      if (!fb || d > 14 || nota >= 3) return;
      const p = fb.memoizedProps;
      if (p && typeof p === 'object') {
        for (const k in p) {
          const v = p[k];
          if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
          let n = 0;
          if (v.item_basic || (v.item_data && v.item_card_displayed_asset)) n = 3;
          else if (v.item_data) n = 2;
          else if (v.itemid && v.shopid && v.name) n = 1;
          if (n > nota) { nota = n; melhor = v; }
        }
      }
      walk(fb.child, d + 1);
      if (d > 0) walk(fb.sibling, d + 1);
    })(el[fk], 0);
    return melhor;
  }

  const enviados = new Map();
  function lerCards() {
    const novos = [];
    document.querySelectorAll('li').forEach(li => {
      if (!li.querySelector('a[href*="-i."], a[href*="/product/"]') && !li.dataset.bprId) return;
      const item = itemDoCard(li);
      if (!item) return;
      const b = item.item_basic || item.item_data || item;
      const id = String(b.itemid || item.itemid);
      if (!id || id === 'undefined') return;
      li.dataset.bprId = id;
      const ass = id + '|' + (item.item_basic ? 'b' : item.item_data ? 'd' : 'x');
      if (enviados.get(id) === ass) return;
      enviados.set(id, ass);
      try { novos.push(JSON.parse(JSON.stringify(item))); } catch (e) {}
    });
    if (novos.length) window.postMessage({ __bprEspiao: true, url: 'dom:' + location.pathname, data: { items: novos } }, '*');
    window.postMessage({ __bprEspiaoDom: true }, '*');
  }
  let t = null;
  const agendar = () => { clearTimeout(t); t = setTimeout(lerCards, 400); };
  const iniciar = () => { new MutationObserver(agendar).observe(document.body, { childList: true, subtree: true }); agendar(); };
  if (document.body) iniciar(); else document.addEventListener('DOMContentLoaded', iniciar);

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
