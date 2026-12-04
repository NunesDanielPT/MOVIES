/** Estado global: site, utilizador, "a minha lista" e o modal de detalhe */
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api, auth } from './api.js';

const Ctx = createContext(null);
export const useStore = () => useContext(Ctx);

export function StoreProvider({ site, user, onLogout, onUser, children }) {
  const [listKeys, setListKeys] = useState(new Set());
  const [detail, setDetail] = useState(null); // cartão aberto no modal
  const [toast, setToast] = useState(null);

  const loadList = useCallback(() => {
    if (!auth.token) return;
    api('/me/list/keys').then((k) => setListKeys(new Set(k))).catch(() => {});
  }, []);

  useEffect(() => { loadList(); }, [loadList, user]);

  const notify = useCallback((msg) => {
    setToast(msg);
    clearTimeout(notify.t);
    notify.t = setTimeout(() => setToast(null), 2600);
  }, []);

  const toggleList = useCallback(async (key) => {
    if (!user) return notify('Entra na tua conta para usar a lista');
    const has = listKeys.has(key);
    setListKeys((s) => { const n = new Set(s); has ? n.delete(key) : n.add(key); return n; });
    try {
      if (has) await api(`/me/list?key=${encodeURIComponent(key)}`, { method: 'DELETE' });
      else await api('/me/list', { method: 'POST', body: { key } });
      notify(has ? 'Removido da tua lista' : 'Adicionado à tua lista');
    } catch {
      loadList();
    }
  }, [listKeys, user, loadList, notify]);

  return (
    <Ctx.Provider value={{ site, user, onLogout, setUser: onUser, listKeys, toggleList, detail, openDetail: setDetail, closeDetail: () => setDetail(null), notify }}>
      {children}
      {toast && <div className="toast">{toast}</div>}
    </Ctx.Provider>
  );
}
