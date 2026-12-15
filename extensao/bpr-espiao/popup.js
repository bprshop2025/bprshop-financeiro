const chk = document.getElementById('ligado');
chrome.storage.local.get('ligado').then(st => { chk.checked = st.ligado !== false; });
chk.addEventListener('change', () => chrome.storage.local.set({ ligado: chk.checked }));

chrome.runtime.sendMessage({ tipo: 'status' }, r => {
  if (!r || !r.ok) {
    document.getElementById('salvos').textContent = '—';
    document.getElementById('taxas').textContent = '—';
    document.getElementById('erro').textContent = 'Sem conexão com o sistema: ' + ((r && r.erro) || 'tente de novo');
    return;
  }
  document.getElementById('salvos').textContent = r.salvos;
  document.getElementById('taxas').textContent = r.taxasOrigem === 'sistema' ? 'do sistema ✓' : 'padrão';
});
