import { useEffect, useState } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { api, auth, setUnauthorizedHandler } from './api.js';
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
import Watch from './pages/Watch.jsx';
import Intro from './components/Intro.jsx';

export default function App() {
  const [site, setSite] = useState(null);
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    setUnauthorizedHandler(() => setUser(null));
    (async () => {
      let cfg = await api('/config').catch((e) => ({ siteName: 'MOVIESFLIX', requireLogin: true, apiError: e.message }));
      if (!cfg || typeof cfg !== 'object' || !cfg.siteName) cfg = { siteName: 'MOVIESFLIX', requireLogin: true, apiError: 'Resposta inválida da API' };
      setSite(cfg);
      document.title = cfg.siteName;
      if (auth.token) {
        try { setUser(await api('/auth/me')); } catch { auth.clear(); }
      }
      setReady(true);
    })();
  }, []);

  if (!ready) return <div className="splash"><div className="splash-logo">{site?.siteName || ''}</div></div>;

  const logout = () => { auth.clear(); setUser(null); };
  if (site.requireLogin && !user) return <Login site={site} onLogin={setUser} />;

  return (
    <StoreProvider site={site} user={user} onLogout={logout}>
      <Shell onLogin={setUser} />
    </StoreProvider>
  );
}

function Shell({ onLogin }) {
  const { site, user, detail } = useStore();
  const loc = useLocation();
  const watching = loc.pathname.startsWith('/ver/');
  // pré-visualização a partir do painel: /?intro=preview
  const [preview, setPreview] = useState(() => new URLSearchParams(window.location.search).get('intro') === 'preview');
  return (
    <>
      {preview && <Intro name={site.siteName} sound={site.intro?.sound !== false} onDone={() => { setPreview(false); window.history.replaceState(null, '', window.location.pathname); }} />}
      {!watching && <Navbar />}
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/filmes" element={<Browse type="movies" />} />
        <Route path="/series" element={<Browse type="series" />} />
        <Route path="/pesquisa" element={<Search />} />
        <Route path="/lista" element={user ? <MyList /> : <Navigate to="/entrar" />} />
        <Route path="/pedidos" element={user ? <Requests /> : <Navigate to="/entrar" />} />
        <Route path="/ver/:id" element={<Watch />} />
        <Route path="/entrar" element={user ? <Navigate to="/" /> : <Login site={site} onLogin={onLogin} embedded />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      {!watching && <MobileNav />}
      {detail && <DetailModal />}
    </>
  );
}
