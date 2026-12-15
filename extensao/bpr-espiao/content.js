// BPR Espião — desenha o painel em cima dos anúncios da Shopee.
(function () {
  const itens = new Map();      // item_id -> dados normalizados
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
    // formato antigo: o.item_basic ; formato novo: o.item_data + o.item_card_displayed_asset
    const b = o.item_basic || o.item_data || o;
    const as = o.item_card_displayed_asset || b.item_card_displayed_asset || {};
    const id = b.itemid || b.item_id || o.itemid || o.item_id;
    const shop = b.shopid || b.shop_id || o.shopid || o.shop_id;
    const nome = b.name || o.name || as.name || b.title;
    if (!id || !shop || !nome) return null;

    const dp = b.item_card_display_price || o.item_card_display_price || as.display_price || {};
    const ds = b.item_card_display_sold_count || o.item_card_display_sold_count || {};
    const p = preco(dp.price) || preco(b.price) || preco(b.price_min);
    const pOrig = preco(dp.strikethrough_price) || preco(b.price_before_discount) || preco(b.price_min_before_discount);

    let aproximado = false;
    let vMes = num(ds.monthly_sold_count);
    if (vMes === null) vMes = num(b.sold);
    if (vMes === null) vMes = num(ds.rounded_local_monthly_sold_count);
    if (vMes === null && ds.monthly_sold_count_text) { vMes = lerTexto(ds.monthly_sold_count_text); aproximado = true; }
    let vTot = num(ds.historical_sold_count);
    if (vTot === null) vTot = num(b.historical_sold);
    if (vTot === null) vTot = num(b.global_sold_count);
    if (vTot === null) vTot = num(ds.rounded_display_sold_count);
    if (vTot === null) {
      const t = ds.historical_sold_count_text || (as.sold_count && as.sold_count.text);
      if (t) { vTot = lerTexto(t); aproximado = true; }
    }

    const r = b.item_rating || {};
    const rc = Array.isArray(r.rating_count) ? r.rating_count[0] : num(r.rating_count);
    let estrela = num(r.rating_star);
    if (estrela === null && as.rating && as.rating.rating_text) estrela = num(as.rating.rating_text);
    const ctime = num(b.ctime);
    const img = b.image || (b.images && b.images[0]) || as.image || (as.images && as.images[0]);
    const loja = b.shop_name || o.shop_name || (b.shop_data && b.shop_data.shop_name) || null;
    const local = b.shop_location || o.shop_location || as.shop_location || null;
    const ads = o.adsid || b.adsid || o.ads_keyword || b.ads_keyword || o.campaignid || (as.icon_in_image && as.icon_in_image.ads_text);

    return {
      item_id: String(id),
      shop_id: String(shop),
      nome: String(nome),
      loja,
      localizacao: local,
      imagem: img ? (String(img).startsWith('http') ? img : 'https://down-br.img.susercontent.com/file/' + img) : null,
      url: 'https://shopee.com.br/product/' + shop + '/' + id,
      preco: p,
      preco_original: pOrig && p && pOrig > p ? pOrig : null,
      vendas_mes: vMes,
      vendidos_total: vTot,
      avaliacao: estrela ? Math.round(estrela * 10) / 10 : null,
      num_avaliacoes: num(rc),
      favoritos: num(b.liked_count),
      anuncio_criado_em: ctime ? new Date(ctime * 1000).toISOString() : null,
      patrocinado: !!ads,
      aproximado,
      palavra_chave: (extra && extra.palavra_chave) || null
    };
  }

  function procurarItens(no, saida, prof) {
    if (!no || typeof no !== 'object' || prof > 8) return;
    if (Array.isArray(no)) { no.forEach(x => procurarItens(x, saida, prof + 1)); return; }
    if (no.item_basic || no.item_data || ((no.itemid || no.item_id) && (no.shopid || no.shop_id) && (no.name || no.title))) {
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
  const curto = v => { v = Number(v) || 0; return v >= 1e6 ? 'R$ ' + (v / 1e6).toFixed(1).replace('.', ',') + ' mi' : v >= 1e3 ? 'R$ ' + (v / 1e3).toFixed(1).replace('.', ',') + ' mil' : brl0(v); };

  let foco = null;      // anúncio em destaque no painel da esquerda
  let fixado = false;   // clicou na etiqueta: fica preso até clicar em outro

  function htmlDetalhe(it) {
    const c = calc(it);
    const salvo = cfg.salvos.has(it.item_id);
    const idade = c.dias == null ? '' : `<span class="bpr-idade ${c.dias <= 90 ? 'bpr-novo' : 'bpr-velho'}">há ${int(c.dias)} dias</span>`;
    return `
      <div class="bpr-nome">${it.patrocinado ? '<span class="bpr-tag">Patrocinado</span> ' : ''}${esc(it.nome)}</div>
      <div class="bpr-topo">${idade}${fixado ? '<span class="bpr-fix">📌 fixado</span>' : ''}</div>
      <div class="bpr-rot">Faturamento estimado / mês</div>
      <div class="bpr-fat">${brl(c.liqMes)}</div>
      <div class="bpr-sub">bruto ${brl(c.brutoMes)} · −${brl(c.tx)} por venda${c.liqTotal != null ? `<br>acumulado ${brl0(c.liqTotal)}` : ''}</div>
      <div class="bpr-grade">
        <div><b>${it.preco ? brl(it.preco) : '—'}</b><span>preço</span></div>
        <div><b>${it.vendas_mes != null ? int(it.vendas_mes) : '—'}</b><span>vendas/mês</span></div>
        <div><b>${it.vendidos_total != null ? int(it.vendidos_total) : '—'}</b><span>vendidos total</span></div>
        <div><b>${it.favoritos != null ? int(it.favoritos) : '—'}</b><span>favoritos</span></div>
        <div><b>${it.avaliacao != null ? String(it.avaliacao).replace('.', ',') + '★' : '—'}</b><span>${it.num_avaliacoes != null ? int(it.num_avaliacoes) + ' aval.' : 'avaliação'}</span></div>
        <div><b>${it.anuncio_criado_em ? new Date(it.anuncio_criado_em).toLocaleDateString('pt-BR') : '—'}</b><span>criado em</span></div>
      </div>
      ${it.loja || it.localizacao ? `<div class="bpr-loja">🏪 ${esc([it.loja, it.localizacao].filter(Boolean).join(' · '))}</div>` : ''}
      <button class="bpr-btn ${salvo ? 'bpr-salvo' : ''}" data-bpr-salvar="${esc(it.item_id)}">${salvo ? '✓ Monitorando no sistema' : '+ Monitorar no sistema'}</button>
      <div class="bpr-nota">${it.aproximado ? 'aproximado · ' : ''}estimativa já sem taxas Shopee · não é lucro</div>`;
  }

  function itensNaTela() {
    const vistos = new Set(), lista = [];
    document.querySelectorAll('li[data-bpr-id]').forEach(li => {
      const id = li.dataset.bprId;
      if (vistos.has(id) || !itens.has(id)) return;
      vistos.add(id); lista.push(itens.get(id));
    });
    return lista;
  }

  const nichoStatus = {};
  function metricasNicho(lista) {
    const ok = lista.filter(x => x.preco);
    const calcs = ok.map(it => ({ it, c: calc(it) }));
    const total = calcs.reduce((s, x) => s + x.c.liqMes, 0);
    const bruto = calcs.reduce((s, x) => s + x.c.brutoMes, 0);
    const ord = calcs.slice().sort((a, b) => b.c.liqMes - a.c.liqMes);
    const top5 = ord.slice(0, 5).reduce((s, x) => s + x.c.liqMes, 0);
    const vendendo = calcs.filter(x => (x.it.vendas_mes || 0) > 0);
    const comIdade = vendendo.filter(x => x.c.dias != null);
    const precos = ok.map(x => x.preco).sort((a, b) => a - b);
    const mediana = precos.length ? (precos.length % 2 ? precos[(precos.length - 1) / 2] : (precos[precos.length / 2 - 1] + precos[precos.length / 2]) / 2) : null;
    const r2 = v => v == null ? null : Math.round(v * 100) / 100;
    return {
      plataforma: 'Shopee',
      palavra_chave: palavraChave(),
      anuncios_lidos: ok.length,
      mercado_mes: r2(total),
      mercado_bruto_mes: r2(bruto),
      vendas_mes_total: calcs.reduce((s, x) => s + (x.it.vendas_mes || 0), 0),
      top5_pct: total > 0 ? r2(top5 / total * 100) : null,
      preco_medio: precos.length ? r2(precos.reduce((s, v) => s + v, 0) / precos.length) : null,
      preco_mediano: r2(mediana),
      preco_min: precos.length ? precos[0] : null,
      preco_max: precos.length ? precos[precos.length - 1] : null,
      idade_media: comIdade.length ? Math.round(comIdade.reduce((s, x) => s + x.c.dias, 0) / comIdade.length) : null,
      com_vendas: vendendo.length,
      novos_vendendo: comIdade.filter(x => x.c.dias <= 90).length,
      patrocinados: ok.filter(x => x.patrocinado).length,
      top_anuncios: ord.slice(0, 10).map(x => ({
        item_id: x.it.item_id, shop_id: x.it.shop_id, nome: x.it.nome, loja: x.it.loja, imagem: x.it.imagem, url: x.it.url,
        preco: x.it.preco, vendas_mes: x.it.vendas_mes, vendidos_total: x.it.vendidos_total, liq_mes: r2(x.c.liqMes),
        dias: x.c.dias, patrocinado: x.it.patrocinado
      }))
    };
  }

  function htmlResumo(lista) {
    const ok = lista.filter(x => x.preco);
    if (!ok.length) return '';
    const calcs = ok.map(it => ({ it, c: calc(it) }));
    const total = calcs.reduce((s, x) => s + x.c.liqMes, 0);
    const ord = calcs.slice().sort((a, b) => b.c.liqMes - a.c.liqMes);
    const top5 = ord.slice(0, 5).reduce((s, x) => s + x.c.liqMes, 0);
    const conc = total > 0 ? top5 / total * 100 : 0;
    const vendendo = calcs.filter(x => (x.it.vendas_mes || 0) > 0 && x.c.dias != null);
    const idadeMedia = vendendo.length ? vendendo.reduce((s, x) => s + x.c.dias, 0) / vendendo.length : null;
    const novosVendendo = vendendo.filter(x => x.c.dias <= 90).length;
    const precoMed = ok.reduce((s, x) => s + x.preco, 0) / ok.length;
    const leitura = conc >= 60 ? 'concentrado: poucos levam quase tudo' : conc <= 30 ? 'aberto: vendas bem divididas' : 'equilíbrio intermediário';
    return `
      <div class="bpr-sec">NICHO · ${esc(palavraChave() || 'esta página')}</div>
      <div class="bpr-res-l"><span>Anúncios lidos</span><b>${ok.length}</b></div>
      <div class="bpr-res-l"><span>Mercado estimado/mês</span><b>${brl0(total)}</b></div>
      <div class="bpr-res-l"><span>Top 5 concentram</span><b>${conc.toFixed(0)}%</b></div>
      <div class="bpr-res-l"><span>Preço médio</span><b>${brl(precoMed)}</b></div>
      <div class="bpr-res-l"><span>Idade média de quem vende</span><b>${idadeMedia != null ? int(idadeMedia) + ' dias' : '—'}</b></div>
      <div class="bpr-res-l"><span>Novos (≤90 dias) vendendo</span><b>${novosVendendo}</b></div>
      <div class="bpr-res-nota">Nicho ${leitura}.</div>
      ${palavraChave() ? `<button class="bpr-btn bpr-btn-nicho" data-bpr-nicho>${esc(nichoStatus[palavraChave()] || '💾 Salvar nicho "' + palavraChave().slice(0, 28) + '" na pesquisa')}</button>` : ''}
      <div class="bpr-sec" style="margin-top:8px">TOP 5 DA PÁGINA</div>
      ${ord.slice(0, 5).map((x, i) => `<div class="bpr-top" data-bpr-ir="${esc(x.it.item_id)}"><span>${i + 1}. ${esc(x.it.nome.slice(0, 34))}</span><b>${curto(x.c.liqMes)}</b></div>`).join('')}`;
  }

  // posição do painel: na coluna da esquerda, abaixo dos filtros, sem passar da grade de resultados
  function acharGrade() {
    const g = document.querySelector('ul.shopee-search-item-result__items');
    if (g) return g;
    let melhor = null, n = 0;
    document.querySelectorAll('ul').forEach(u => { const k = u.querySelectorAll(':scope > li[data-bpr-id]').length; if (k > n) { n = k; melhor = u; } });
    return melhor;
  }
  function posicionar(box) {
    const grade = acharGrade();
    if (!grade) return;
    const g = grade.getBoundingClientRect();
    const painelFiltro = document.querySelector('.shopee-filter-panel');
    const pf = painelFiltro ? painelFiltro.getBoundingClientRect() : null;
    const limite = Math.min(innerHeight - 12, g.bottom);
    if (g.bottom < 160) { box.style.display = 'none'; return; }   // já passou dos resultados (rodapé)
    box.style.display = '';
    box.classList.remove('bpr-canto');

    // 1) Monitor largo: faixa livre à esquerda dos filtros, sempre visível
    const margem = pf ? pf.left : g.left;
    if (margem - 24 >= 230) {
      const larg = Math.min(310, margem - 24);
      box.style.width = larg + 'px';
      box.style.left = Math.max(12, margem - larg - 12) + 'px';
      box.style.top = '80px';
      box.style.maxHeight = Math.max(120, limite - 80) + 'px';
      return;
    }
    // 2) Monitor menor: dentro da coluna dos filtros, logo abaixo do último filtro
    if (pf && pf.width >= 180) {
      let fim = pf.top;
      [...painelFiltro.children].forEach(ch => { const r = ch.getBoundingClientRect(); if (r.height) fim = Math.max(fim, r.bottom); });
      let topo = Math.max(70, fim + 12);
      if (limite - topo < 150) topo = Math.min(topo, innerHeight - 46);   // filtros ainda na tela: só a aba aparece
      box.style.width = pf.width + 'px';
      box.style.left = pf.left + 'px';
      box.style.top = topo + 'px';
      box.style.maxHeight = Math.max(34, limite - topo) + 'px';
      return;
    }
    // 3) Sem espaço: canto inferior direito
    box.classList.add('bpr-canto');
    box.style.cssText = '';
  }

  function desenhar() {
    if (!cfg.ligado) {
      document.querySelectorAll('.bpr-etq, #bpr-lado').forEach(e => e.remove());
      document.querySelectorAll('li[data-bpr-id]').forEach(li => li.classList.remove('bpr-li'));
      return;
    }
    // etiqueta pequena em cima da foto de cada anúncio
    document.querySelectorAll('li[data-bpr-id]').forEach(li => {
      const it = itens.get(li.dataset.bprId);
      if (!it) return;
      const c = calc(it);
      const txt = `${curto(c.liqMes)}/mês · ${it.vendas_mes != null ? int(it.vendas_mes) : '—'} vendas`;
      let etq = li.querySelector(':scope .bpr-etq');
      li.classList.add('bpr-li');
      if (!etq) { etq = document.createElement('div'); etq.className = 'bpr-etq'; li.appendChild(etq); }
      const cls = 'bpr-etq' + (cfg.salvos.has(it.item_id) ? ' bpr-etq-salvo' : '') + (foco === it.item_id ? ' bpr-etq-foco' : '');
      if (etq.className !== cls) etq.className = cls;
      if (etq.textContent !== txt) { etq.textContent = txt; etq.dataset.bprFoco = it.item_id; }
    });

    const lista = itensNaTela();
    let box = document.getElementById('bpr-lado');
    if (!lista.length) { if (box) box.remove(); return; }
    if (!box) { box = document.createElement('div'); box.id = 'bpr-lado'; document.body.appendChild(box); }
    if (!foco || !itens.has(foco)) { foco = null; }
    const html = `<div class="bpr-cab"><span class="bpr-marca">BPR ESPIÃO</span><button class="bpr-x" data-bpr-min>${minimizado ? '▲' : '▼'}</button></div>` +
      (minimizado ? '' :
        `<div class="bpr-det">${foco ? htmlDetalhe(itens.get(foco)) : '<div class="bpr-dica">Passe o mouse em um anúncio para ver os números dele aqui. Clique na etiqueta laranja para fixar.</div>'}</div>` +
        htmlResumo(lista) +
        `<div class="bpr-res-nota">Taxas: ${cfg.taxas.origem === 'sistema' ? 'tabela da Precificação do sistema' : 'tabela padrão da Shopee'}.</div>`);
    if (box.__html !== html) { box.__html = html; box.innerHTML = html; }
    posicionar(box);
  }

  let minimizado = false;

  let timer = null;
  function agendar() { clearTimeout(timer); timer = setTimeout(desenhar, 200); }
  window.addEventListener('scroll', () => { const b = document.getElementById('bpr-lado'); if (b) posicionar(b); }, { passive: true });
  window.addEventListener('resize', agendar);
  window.addEventListener('message', ev => { if (ev.source === window && ev.data && ev.data.__bprEspiaoDom) agendar(); });

  document.addEventListener('mouseover', ev => {
    if (fixado) return;
    const li = ev.target.closest && ev.target.closest('li[data-bpr-id]');
    if (!li || li.dataset.bprId === foco || !itens.has(li.dataset.bprId)) return;
    foco = li.dataset.bprId; agendar();
  });

  document.addEventListener('click', async ev => {
    const etq = ev.target.closest('.bpr-etq');
    if (etq) {
      ev.preventDefault(); ev.stopPropagation();
      const id = etq.dataset.bprFoco;
      if (fixado && foco === id) fixado = false; else { foco = id; fixado = true; }
      minimizado = false; agendar(); return;
    }
    const ir = ev.target.closest('[data-bpr-ir]');
    if (ir) {
      const li = document.querySelector(`li[data-bpr-id="${CSS.escape(ir.dataset.bprIr)}"]`);
      foco = ir.dataset.bprIr; fixado = true;
      if (li) li.scrollIntoView({ behavior: 'smooth', block: 'center' });
      agendar(); return;
    }
    const bn = ev.target.closest('[data-bpr-nicho]');
    if (bn) {
      ev.preventDefault(); ev.stopPropagation();
      const m = metricasNicho(itensNaTela());
      if (!m.palavra_chave || !m.anuncios_lidos) { alert('Faça uma busca por palavra-chave para salvar o nicho.'); return; }
      bn.disabled = true; bn.textContent = 'Salvando...';
      const r = await enviarBg({ tipo: 'nicho', p: m });
      nichoStatus[m.palavra_chave] = r.ok ? '✓ Nicho salvo hoje (clique para atualizar)' : 'Erro ao salvar: ' + (r.erro || '') + ' — tentar de novo';
      const box = document.getElementById('bpr-lado'); if (box) box.__html = '';
      agendar();
      return;
    }
    const min = ev.target.closest('[data-bpr-min]');
    if (min) { minimizado = !minimizado; agendar(); return; }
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
    const box = document.getElementById('bpr-lado'); if (box) box.__html = '';
    agendar();
  }, true);

  async function carregarConfig() {
    const r = await enviarBg({ tipo: 'config' });
    if (r && r.ok) cfg = { taxas: r.taxas, salvos: new Set(r.salvos), ligado: r.ligado };
    pronto = true;
    agendar();
  }
  chrome.storage.onChanged.addListener(ch => { if (ch.ligado) { cfg.ligado = ch.ligado.newValue !== false; agendar(); } });

  carregarConfig();
})();
