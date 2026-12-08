import { useEffect, useState } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { api, auth, setUnauthorizedHandler, setPendingHandler, setMediaKey } from './api.js';
import Pending from './pages/Pending.jsx';
import { StoreProvider, useStore } from './store.jsx';
import Navbar from './components/Navbar.jsx';
import MobileNav from './components/MobileNav.jsx';
import DetailModal from './components/DetailModal.jsx';
import Login from './pages/Login.jsx';
import Home from './pages/Home.jsx';
import Browse from './pages/Browse.jsx';
import Search from './pages/Search.jsx';
import MyList from './pages/MyList.jsx';
import Requests from './pages/Requests.jsx';
import Network from './pages/Network.jsx';
import Watch from './pages/Watch.jsx';
import Intro from './components/Intro.jsx';
import { ProfilePicker, ProfileManager } from './components/Profiles.jsx';

export default function App() {
  const [site, setSite] = useState(null);
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(false);
  const [pending, setPending] = useState(null); // dispositivo à espera de aprovação

  useEffect(() => {
    setUnauthorizedHandler(() => { setUser(null); setPending(null); });
    setPendingHandler((d) => setPending({ device: d.device }));
    (async () => {
      let cfg = await api('/config').catch((e) => ({ siteName: 'MOVIESFLIX', requireLogin: true, apiError: e.message }));
      if (!cfg || typeof cfg !== 'object' || !cfg.siteName) cfg = { siteName: 'MOVIESFLIX', requireLogin: true, apiError: 'Resposta inválida da API' };
      setSite(cfg);
      document.title = cfg.siteName;
      if (auth.token) {
        try {
          const me = await api('/auth/me');
          setMediaKey(me.media_key);
          setUser(me);
        } catch (e) {
          if (e.pending) setPending({ device: null }); else auth.clear();
        }
      }
      setReady(true);
    })();
  }, []);

  // a chave dos posters (links protegidos) dura 3 dias → renova de 12 em 12 horas
  useEffect(() => {
    if (!user || !site?.security?.secureLinks) return undefined;
    const t = setInterval(() => api('/auth/me').then((me) => setMediaKey(me.media_key)).catch(() => {}), 12 * 3600e3);
    return () => clearInterval(t);
  }, [user, site]);

  if (!ready) return <div className="splash"><div className="splash-logo">{site?.siteName || ''}</div></div>;

  const onLogin = (u, r) => {
    if (r?.pending) { setPending({ device: r.device?.name || null }); return; }
    setUser(u);
    api('/auth/me').then((me) => { setMediaKey(me.media_key); setUser(me); }).catch(() => {});
  };
  const logout = () => {
    if (auth.token) api('/auth/logout', { method: 'POST', keepalive: true }).catch(() => {});
    auth.clear(); setMediaKey(null); setUser(null); setPending(null);
  };
  if (pending) {
    return (
      <Pending
        site={site}
        device={pending.device}
        onApproved={(me) => { setPending(null); setMediaKey(me.media_key); setUser(me); }}
        onCancel={logout}
      />
    );
  }
  if (site.requireLogin && !user) return <Login site={site} onLogin={onLogin} />;

  return (
    <StoreProvider site={site} user={user} onLogout={logout} onUser={setUser}>
      <Shell onLogin={onLogin} />
    </StoreProvider>
  );
}

function Shell({ onLogin }) {
  const { site, user, detail, picking, managing, setManaging, profileRev } = useStore();
  const loc = useLocation();
  const watching = loc.pathname.startsWith('/ver/');
  // pré-visualização a partir do painel: /?intro=preview
  const [preview, setPreview] = useState(() => new URLSearchParams(window.location.search).get('intro') === 'preview');
  if (user && picking && !watching) return <ProfilePicker />;
  if (user && managing) return <ProfileManager onClose={() => setManaging(false)} />;
  return (
    <>
      {preview && <Intro name={site.siteName} sound={site.intro?.sound !== false} onDone={() => { setPreview(false); window.history.replaceState(null, '', window.location.pathname); }} />}
      {!watching && <Navbar />}
      <Routes key={profileRev}>
        <Route path="/" element={<Home />} />
        <Route path="/filmes" element={<Browse type="movies" />} />
        <Route path="/series" element={<Browse type="series" />} />
        <Route path="/pesquisa" element={<Search />} />
        <Route path="/lista" element={user ? <MyList /> : <Navigate to="/entrar" />} />
        <Route path="/pedidos" element={user ? <Requests /> : <Navigate to="/entrar" />} />
        <Route path="/rede" element={user ? <Network /> : <Navigate to="/entrar" />} />
        <Route path="/ver/:id" element={<Watch />} />
        <Route path="/entrar" element={user ? <Navigate to="/" /> : <Login site={site} onLogin={onLogin} embedded />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      {!watching && <MobileNav />}
      {detail && <DetailModal />}
    </>
  );
}
