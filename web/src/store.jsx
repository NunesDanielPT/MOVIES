/** Estado global: site, utilizador, "a minha lista" e o modal de detalhe */
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api, auth, setProfileHeader } from './api.js';

const Ctx = createContext(null);
export const useStore = () => useContext(Ctx);

export function StoreProvider({ site, user, onLogout, onUser, children }) {
  const [listKeys, setListKeys] = useState(new Set());
  const [detail, setDetail] = useState(null); // cartão aberto no modal
  const [toast, setToast] = useState(null);
  // perfis da conta
  const [profiles, setProfiles] = useState({ list: [], colors: [], icons: [], max: 5 });
  const [profile, setProfile] = useState(null);
  const [picking, setPicking] = useState(false);   // ecrã "Quem está a ver?"
  const [managing, setManaging] = useState(false); // ecrã "Gerir perfis"
  const [profileRev, setProfileRev] = useState(0); // muda ao trocar de perfil → as páginas recarregam
  const pKey = user ? `movies.profile.${user.id}` : null;

  const reloadProfiles = useCallback(async () => {
    if (!auth.token || !user) return null;
    const r = await api('/me/profiles').catch(() => null);
    if (!r) return null;
    setProfiles({ list: r.profiles, colors: r.colors, icons: r.icons, max: r.max });
    return r.profiles;
  }, [user]);

  useEffect(() => {
    if (!user) { setProfile(null); setProfileHeader(null); return; }
    let off = false;
    (async () => {
      const list = await reloadProfiles();
      if (off || !list) return;
      let saved = null;
      try { saved = localStorage.getItem(pKey); } catch { /* */ }
      const cur = list.find((p) => p.id === saved) || list[0];
      setProfile(cur);
      setProfileHeader(cur.main ? null : cur.id);
      let picked = false;
      try { picked = !!sessionStorage.getItem(`${pKey}.picked`); } catch { /* */ }
      if (list.length > 1 && !picked) setPicking(true);
      if (!cur.main) { setProfileRev((n) => n + 1); }
    })();
    return () => { off = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const chooseProfile = useCallback((p) => {
    const cur = p || profiles.list[0] || null;
    setProfile(cur);
    setProfileHeader(cur && !cur.main ? cur.id : null);
    try {
      if (cur) localStorage.setItem(pKey, cur.id); else localStorage.removeItem(pKey);
      sessionStorage.setItem(`${pKey}.picked`, '1');
    } catch { /* */ }
    setPicking(false);
    setManaging(false);
    setProfileRev((n) => n + 1);
  }, [profiles.list, pKey]);

  const loadList = useCallback(() => {
    if (!auth.token) return;
    api('/me/list/keys').then((k) => setListKeys(new Set(k))).catch(() => {});
  }, []);

  useEffect(() => { loadList(); }, [loadList, user, profileRev]);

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
    <Ctx.Provider value={{
      site, user, onLogout, setUser: onUser, listKeys, toggleList, detail, openDetail: setDetail, closeDetail: () => setDetail(null), notify,
      profiles, profile, chooseProfile, reloadProfiles, picking, setPicking, managing, setManaging, profileRev,
    }}>
      {children}
      {toast && <div className="toast">{toast}</div>}
    </Ctx.Provider>
  );
}
