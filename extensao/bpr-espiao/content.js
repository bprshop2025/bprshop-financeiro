// BPR Espião — desenha o painel em cima dos anúncios da Shopee.
(function () {
  const itens = new Map();      // item_id -> dados normalizados
  let ultimaBusca = [];         // itens da última resposta de busca (para o resumo)
  let cfg = { taxas: { faixas: [] }, salvos: new Set(), ligado: true };
  let pronto = false;

  // ---------- util ----------
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const brl = v => 'R$ ' + (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const brl0 = v => 'R$ ' + Math.round(Number(v) || 0).toLocaleString('pt-BR');
  const int = v => Math.round(Number(v) || 0).toLocaleString('pt-BR');
  const num = v => (v === null || v === undefined || v === '' || isNaN(Number(v))) ? null : Number(v);
  const preco = v => { const n = num(v); if (n === null || n <= 0) return null; return n >= 1e5 ? n / 1e5 : n; };

  function lerTexto(t) { // "2,9mil vendidos" -> 2900 ; "10mil+" -> 10000
    if (t == null) return null;
    const s = String(t).toLowerCase().replace(/\./g, '').replace(',', '.');
    const m = s.match(/([\d.]+)\s*(mil|k|mi)?/);
    if (!m) return null;
    let n = parseFloat(m[1]);
    if (m[2] === 'mil' || m[2] === 'k') n *= 1000;
    if (m[2] === 'mi') n *= 1e6;
    return Math.round(n);
  }

  function enviarBg(msg) {
    return new Promise(res => {
      try { chrome.runtime.sendMessage(msg, r => res(r || { ok: false, erro: chrome.runtime.lastError && chrome.runtime.lastError.message })); }
      catch (e) { res({ ok: false, erro: String(e) }); }
    });
  }

  function palavraChave() {
    try { return new URL(location.href).searchParams.get('keyword') || null; } catch (e) { return null; }
  }

  // ---------- taxas da Shopee (mesma tabela do módulo Precificação) ----------
  function taxaPorVenda(p) {
    const faixas = (cfg.taxas && cfg.taxas.faixas) || [];
    if (!faixas.length || !p) return 0;
    let f = faixas[faixas.length - 1];
    for (const x of faixas) {
      const min = Number(x.valor_minimo) || 0;
      const max = x.valor_maximo == null ? Infinity : Number(x.valor_maximo);
      if (p >= min && p <= max) { f = x; break; }
    }
    return p * (Number(f.comissao_percentual) || 0) / 100 + (Number(f.taxa_fixa) || 0) + p * (Number(f.frete_percentual) || 0) / 100;
  }

  // ---------- leitura dos dados que a Shopee carregou ----------
  function normalizar(o, extra) {
    const b = o.item_basic || o;
    const id = b.itemid || b.item_id || o.itemid || o.item_id;
    const shop = b.shopid || b.shop_id || o.shopid || o.shop_id;
    const nome = b.name || b.title || (o.item_card_displayed_asset && o.item_card_displayed_asset.name);
    if (!id || !shop || !nome) return null;

    const dp = o.item_card_display_price || b.item_card_display_price || {};
    const ds = o.item_card_display_sold_count || b.item_card_display_sold_count || {};
    const p = preco(dp.price) || preco(b.price) || preco(b.price_min);
    const pOrig = preco(dp.strikethrough_price) || preco(b.price_before_discount) || preco(b.price_min_before_discount);

    let aproximado = false;
    let vMes = num(ds.monthly_sold_count);
    if (vMes === null) vMes = num(b.sold);
    if (vMes === null && ds.display_sold_count != null) { vMes = lerTexto(ds.display_sold_count); aproximado = true; }
    let vTot = num(ds.historical_sold_count);
    if (vTot === null) vTot = num(b.historical_sold);
    if (vTot === null) vTot = num(b.global_sold_count);
    if (vTot === null && ds.rounded_historical_sold_count != null) { vTot = lerTexto(ds.rounded_historical_sold_count); aproximado = true; }

    const r = b.item_rating || {};
    const rc = Array.isArray(r.rating_count) ? r.rating_count[0] : num(r.rating_count);
    const ctime = num(b.ctime);
    const img = b.image || (b.images && b.images[0]);

    return {
      item_id: String(id),
      shop_id: String(shop),
      nome: String(nome),
      loja: b.shop_name || o.shop_name || null,
      localizacao: b.shop_location || o.shop_location || null,
      imagem: img ? (String(img).startsWith('http') ? img : 'https://down-br.img.susercontent.com/file/' + img) : null,
      url: 'https://shopee.com.br/product/' + shop + '/' + id,
      preco: p,
      preco_original: pOrig && p && pOrig > p ? pOrig : null,
      vendas_mes: vMes,
      vendidos_total: vTot,
      avaliacao: num(r.rating_star) ? Math.round(num(r.rating_star) * 10) / 10 : null,
      num_avaliacoes: num(rc),
      favoritos: num(b.liked_count),
      anuncio_criado_em: ctime ? new Date(ctime * 1000).toISOString() : null,
      patrocinado: !!(o.adsid || b.adsid || o.ads_keyword || b.ads_keyword || o.campaignid),
      aproximado,
      palavra_chave: (extra && extra.palavra_chave) || null
    };
  }

  function procurarItens(no, saida, prof) {
    if (!no || typeof no !== 'object' || prof > 8) return;
    if (Array.isArray(no)) { no.forEach(x => procurarItens(x, saida, prof + 1)); return; }
    if (no.item_basic || ((no.itemid || no.item_id) && (no.shopid || no.shop_id) && (no.name || no.title))) {
      saida.push(no);
      return;
    }
    for (const k in no) procurarItens(no[k], saida, prof + 1);
  }

  window.addEventListener('message', ev => {
    if (ev.source !== window || !ev.data || !ev.data.__bprEspiao) return;
    const brutos = [];
    procurarItens(ev.data.data, brutos, 0);
    if (!brutos.length) return;
    const kw = palavraChave();
    const lidos = [];
    brutos.forEach(o => {
      const it = normalizar(o, { palavra_chave: kw });
      if (!it) return;
      const antes = itens.get(it.item_id);
      itens.set(it.item_id, antes ? { ...antes, ...Object.fromEntries(Object.entries(it).filter(([, v]) => v !== null)) } : it);
      lidos.push(itens.get(it.item_id));
    });
    if (/search_items/.test(ev.data.url)) {
      const novaPagina = /newest=0(&|$)/.test(ev.data.url);
      ultimaBusca = novaPagina ? lidos : ultimaBusca.concat(lidos);
    }
    atualizarSalvos(lidos);
    agendar();
  });

  // Anúncios já salvos no sistema: grava a "foto do dia" automaticamente
  function atualizarSalvos(lista) {
    if (!pronto) { setTimeout(() => atualizarSalvos(lista), 800); return; }
    lista.forEach(it => {
      if (cfg.salvos.has(it.item_id)) enviarBg({ tipo: 'registrar', p: payload(it), salvar: false });
    });
  }

  function payload(it) {
    const p = { plataforma: 'Shopee' };
    ['item_id', 'shop_id', 'nome', 'loja', 'localizacao', 'imagem', 'url', 'palavra_chave', 'preco', 'preco_original',
      'vendas_mes', 'vendidos_total', 'avaliacao', 'num_avaliacoes', 'favoritos', 'anuncio_criado_em'].forEach(k => {
      if (it[k] !== null && it[k] !== undefined) p[k] = it[k];
    });
    return p;
  }

  // ---------- desenho ----------
  function calc(it) {
    const tx = taxaPorVenda(it.preco);
    const liqUn = (it.preco || 0) - tx;
    const dias = it.anuncio_criado_em ? Math.max(0, Math.floor((Date.now() - new Date(it.anuncio_criado_em)) / 864e5)) : null;
    return {
      tx,
      brutoMes: (it.vendas_mes || 0) * (it.preco || 0),
      liqMes: (it.vendas_mes || 0) * liqUn,
      liqTotal: it.vendidos_total != null ? it.vendidos_total * liqUn : null,
      dias
    };
  }

  function htmlPainel(it) {
    const c = calc(it);
    const salvo = cfg.salvos.has(it.item_id);
    const idade = c.dias == null ? '' :
      `<span class="bpr-idade ${c.dias <= 90 ? 'bpr-novo' : 'bpr-velho'}">há ${int(c.dias)} dias</span>`;
    return `
      <div class="bpr-topo"><span class="bpr-marca">BPR ESPIÃO</span>${it.patrocinado ? '<span class="bpr-tag">Patrocinado</span>' : ''}${idade}</div>
      <div class="bpr-rot">Faturamento estimado / mês</div>
      <div class="bpr-fat">${brl(c.liqMes)}</div>
      <div class="bpr-sub">bruto ${brl(c.brutoMes)} · −${brl(c.tx)} por venda${c.liqTotal != null ? `<br>acumulado ${brl0(c.liqTotal)}` : ''}</div>
      <div class="bpr-grade">
        <div><b>${it.vendas_mes != null ? int(it.vendas_mes) : '—'}</b><span>vendas/mês</span></div>
        <div><b>${it.vendidos_total != null ? int(it.vendidos_total) : '—'}</b><span>vendidos total</span></div>
        <div><b>${it.avaliacao != null ? String(it.avaliacao).replace('.', ',') + '★' : '—'}</b><span>${it.num_avaliacoes != null ? int(it.num_avaliacoes) + ' aval.' : 'avaliação'}</span></div>
        <div><b>${it.favoritos != null ? int(it.favoritos) : '—'}</b><span>favoritos</span></div>
      </div>
      ${it.localizacao || it.loja ? `<div class="bpr-loja">${esc([it.loja, it.localizacao].filter(Boolean).join(' · '))}</div>` : ''}
      <button class="bpr-btn ${salvo ? 'bpr-salvo' : ''}" data-bpr-salvar="${esc(it.item_id)}">${salvo ? '✓ Monitorando no sistema' : '+ Monitorar no sistema'}</button>
      <div class="bpr-nota">${it.aproximado ? 'aproximado · ' : ''}estimativa sem taxas Shopee · não é lucro</div>`;
  }

  function idDoLink(href) {
    if (!href) return null;
    let m = href.match(/-i\.(\d+)\.(\d+)/);
    if (m) return m[2];
    m = href.match(/\/product\/(\d+)\/(\d+)/);
    return m ? m[2] : null;
  }

  function desenhar() {
    if (!cfg.ligado) {
      document.querySelectorAll('.bpr-painel, #bpr-resumo').forEach(e => e.remove());
      return;
    }
    document.querySelectorAll('a[href*="-i."], a[href*="/product/"]').forEach(a => {
      const id = idDoLink(a.getAttribute('href'));
      if (!id || !itens.has(id)) return;
      const card = a.closest('li') || a.closest('[data-sqe="item"]') || a.parentElement;
      if (!card || card.closest('.bpr-painel')) return;
      let painel = card.querySelector(':scope > .bpr-painel');
      const it = itens.get(id);
      const assinatura = id + '|' + it.vendas_mes + '|' + it.preco + '|' + cfg.salvos.has(id);
      if (painel && painel.dataset.ass === assinatura) return;
      if (!painel) {
        painel = document.createElement('div');
        painel.className = 'bpr-painel';
        card.appendChild(painel);
      }
      painel.dataset.ass = assinatura;
      painel.innerHTML = htmlPainel(it);
    });
    desenharResumo();
  }

  let minimizado = false;
  function desenharResumo() {
    let box = document.getElementById('bpr-resumo');
    const lista = ultimaBusca.filter(x => x.preco);
    if (!lista.length || !/\/search/.test(location.pathname)) { if (box) box.remove(); return; }
    if (!box) { box = document.createElement('div'); box.id = 'bpr-resumo'; document.body.appendChild(box); }
    const calcs = lista.map(it => ({ it, c: calc(it) }));
    const total = calcs.reduce((s, x) => s + x.c.liqMes, 0);
    const ord = calcs.slice().sort((a, b) => b.c.liqMes - a.c.liqMes);
    const top5 = ord.slice(0, 5).reduce((s, x) => s + x.c.liqMes, 0);
    const conc = total > 0 ? top5 / total * 100 : 0;
    const vendendo = calcs.filter(x => (x.it.vendas_mes || 0) > 0 && x.c.dias != null);
    const idadeMedia = vendendo.length ? vendendo.reduce((s, x) => s + x.c.dias, 0) / vendendo.length : null;
    const precoMed = lista.reduce((s, x) => s + x.preco, 0) / lista.length;
    const leitura = conc >= 60 ? 'concentrado: poucos levam quase tudo' : conc <= 30 ? 'aberto: vendas bem divididas' : 'equilíbrio intermediário';
    box.className = minimizado ? 'bpr-min' : '';
    const html = minimizado
      ? `<button class="bpr-x" data-bpr-min>▲</button><b>BPR Espião</b> · ${brl0(total)}/mês`
      : `<button class="bpr-x" data-bpr-min>▼</button>
        <div class="bpr-marca">BPR ESPIÃO · ${esc(palavraChave() || 'esta página')}</div>
        <div class="bpr-res-l"><span>Anúncios lidos</span><b>${lista.length}</b></div>
        <div class="bpr-res-l"><span>Mercado estimado/mês</span><b>${brl0(total)}</b></div>
        <div class="bpr-res-l"><span>Top 5 concentram</span><b>${conc.toFixed(0)}%</b></div>
        <div class="bpr-res-l"><span>Preço médio</span><b>${brl(precoMed)}</b></div>
        <div class="bpr-res-l"><span>Idade média de quem vende</span><b>${idadeMedia != null ? int(idadeMedia) + ' dias' : '—'}</b></div>
        <div class="bpr-res-nota">Nicho ${leitura}. Valores líquidos das taxas Shopee (${cfg.taxas.origem === 'sistema' ? 'tabela do sistema' : 'tabela padrão'}).</div>`;
    if (box.__html !== html) { box.__html = html; box.innerHTML = html; }
  }

  let timer = null;
  function agendar() { clearTimeout(timer); timer = setTimeout(desenhar, 250); }

  document.addEventListener('click', async ev => {
    const min = ev.target.closest('[data-bpr-min]');
    if (min) { minimizado = !minimizado; desenharResumo(); return; }
    const b = ev.target.closest('[data-bpr-salvar]');
    if (!b) return;
    ev.preventDefault(); ev.stopPropagation();
    const id = b.getAttribute('data-bpr-salvar');
    const it = itens.get(id);
    if (!it) return;
    b.disabled = true;
    if (cfg.salvos.has(id)) {
      if (!confirm('Parar de monitorar este anúncio no sistema? O histórico já salvo continua lá.')) { b.disabled = false; return; }
      const r = await enviarBg({ tipo: 'remover', item_id: id });
      if (r.ok) cfg.salvos.delete(id); else alert('Não consegui remover: ' + r.erro);
    } else {
      b.textContent = 'Salvando...';
      const r = await enviarBg({ tipo: 'registrar', p: payload(it), salvar: true });
      if (r.ok) cfg.salvos.add(id); else alert('Não consegui salvar no sistema: ' + r.erro);
    }
    b.disabled = false;
    document.querySelectorAll('.bpr-painel').forEach(p => { p.dataset.ass = ''; });
    desenhar();
  }, true);

  async function carregarConfig() {
    const r = await enviarBg({ tipo: 'config' });
    if (r && r.ok) cfg = { taxas: r.taxas, salvos: new Set(r.salvos), ligado: r.ligado };
    pronto = true;
    agendar();
  }
  chrome.storage.onChanged.addListener(ch => { if (ch.ligado) { cfg.ligado = ch.ligado.newValue !== false; agendar(); } });

  carregarConfig();
  const iniciar = () => new MutationObserver(agendar).observe(document.body, { childList: true, subtree: true });
  if (document.body) iniciar(); else document.addEventListener('DOMContentLoaded', iniciar);
})();
