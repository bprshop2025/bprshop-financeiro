// BPR Espião — fala com o Supabase do sistema da BPR Shop.
const SB_URL = 'https://fsddalxqcjjvssfzxioj.supabase.co';
const SB_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImZzZGRhbHhxY2pqdnNzZnp4aW9qIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODAwMjQ2MDIsImV4cCI6MjA5NTYwMDYwMn0.06fvjh4iygwcLKrS7G0hHfFQuJHXshRw6YcS1WNF5U4';
const HEADERS = { apikey: SB_KEY, Authorization: 'Bearer ' + SB_KEY, 'Content-Type': 'application/json' };

// Faixas atuais da Shopee (usadas só se o sistema não responder)
const TAXAS_PADRAO = [
  { valor_minimo: 0, valor_maximo: 79.99, comissao_percentual: 20, taxa_fixa: 5.5, frete_percentual: 0 },
  { valor_minimo: 80, valor_maximo: 99.99, comissao_percentual: 14, taxa_fixa: 17, frete_percentual: 0 },
  { valor_minimo: 100, valor_maximo: 199.99, comissao_percentual: 14, taxa_fixa: 21, frete_percentual: 0 },
  { valor_minimo: 200, valor_maximo: null, comissao_percentual: 14, taxa_fixa: 27, frete_percentual: 0 }
];

async function sb(path, opts = {}) {
  const r = await fetch(SB_URL + '/rest/v1/' + path, { ...opts, headers: { ...HEADERS, ...(opts.headers || {}) } });
  if (!r.ok) throw new Error('Supabase ' + r.status + ': ' + (await r.text()).slice(0, 200));
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}

async function getTaxas() {
  const { taxasCache } = await chrome.storage.local.get('taxasCache');
  if (taxasCache && Date.now() - taxasCache.em < 6 * 3600e3) return taxasCache;
  try {
    const rows = await sb('taxas_plataforma?plataforma=eq.Shopee&select=valor_minimo,valor_maximo,comissao_percentual,taxa_fixa,frete_percentual&order=valor_minimo');
    if (rows && rows.length) {
      const c = { em: Date.now(), faixas: rows, origem: 'sistema' };
      await chrome.storage.local.set({ taxasCache: c });
      return c;
    }
  } catch (e) { console.warn('[BPR Espião] taxas', e); }
  return { em: 0, faixas: TAXAS_PADRAO, origem: 'padrão' };
}

let salvosCache = { em: 0, ids: [] };
async function getSalvos(forcar) {
  if (!forcar && Date.now() - salvosCache.em < 5 * 60e3) return salvosCache.ids;
  try {
    const rows = await sb('concorrentes_anuncios?plataforma=eq.Shopee&ativo=eq.true&select=item_id');
    salvosCache = { em: Date.now(), ids: (rows || []).map(r => String(r.item_id)) };
  } catch (e) { console.warn('[BPR Espião] salvos', e); }
  return salvosCache.ids;
}

function hojeSP() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
}

async function registrar(p, salvar) {
  // Atualização automática: no máximo 1 vez por dia por anúncio
  if (!salvar) {
    const chave = 'atu_' + hojeSP();
    const st = await chrome.storage.local.get(chave);
    const feitos = st[chave] || {};
    if (feitos[p.item_id]) return { ok: true, pulado: true };
    feitos[p.item_id] = 1;
    await chrome.storage.local.set({ [chave]: feitos });
  }
  const id = await sb('rpc/concorrente_registrar', { method: 'POST', body: JSON.stringify({ p, p_salvar: !!salvar }) });
  if (salvar) await getSalvos(true);
  return { ok: true, id };
}

async function remover(itemId) {
  await sb('concorrentes_anuncios?plataforma=eq.Shopee&item_id=eq.' + encodeURIComponent(itemId), {
    method: 'PATCH', body: JSON.stringify({ ativo: false }), headers: { Prefer: 'return=minimal' }
  });
  await getSalvos(true);
  return { ok: true };
}

chrome.runtime.onMessage.addListener((msg, _sender, responder) => {
  (async () => {
    try {
      if (msg.tipo === 'config') {
        const [taxas, salvos, st] = await Promise.all([getTaxas(), getSalvos(), chrome.storage.local.get('ligado')]);
        return { ok: true, taxas, salvos, ligado: st.ligado !== false };
      }
      if (msg.tipo === 'registrar') return await registrar(msg.p, msg.salvar);
      if (msg.tipo === 'remover') return await remover(msg.item_id);
      if (msg.tipo === 'nicho') {
        const id = await sb('rpc/nicho_registrar', { method: 'POST', body: JSON.stringify({ p: msg.p }) });
        return { ok: true, id };
      }
      if (msg.tipo === 'status') {
        const salvos = await getSalvos(true);
        const taxas = await getTaxas();
        return { ok: true, salvos: salvos.length, taxasOrigem: taxas.origem };
      }
      return { ok: false, erro: 'tipo desconhecido' };
    } catch (e) {
      return { ok: false, erro: String(e.message || e) };
    }
  })().then(responder);
  return true;
});
