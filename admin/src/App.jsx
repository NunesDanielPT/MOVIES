import { createContext, lazy, Suspense, useContext, useEffect, useState } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { api, auth, setUnauthorizedHandler } from './api.js';
import { Spinner } from './components/ui.jsx';

/**
 * Páginas em Ant Design: cada uma é carregada só quando se abre, já dentro do tema (AntdProvider).
 * O antd fica num pedaço partilhado entre elas, por isso o resto do painel não fica mais pesado.
 */
function antdPage(load) {
  const Page = lazy(() => Promise.all([import('./antd.jsx'), load()])
    .then(([{ AntdProvider }, m]) => ({ default: (props) => <AntdProvider><m.default {...props} /></AntdProvider> })));
  return function AntdRoute(props) {
    return <Suspense fallback={<div className="page"><div className="loading-block"><Spinner size={22} /></div></div>}><Page {...props} /></Suspense>;
  };
}
// entrada: também em Ant Design; enquanto carrega, o ecrã escuro com o spinner
const Login = lazy(() => Promise.all([import('./antd.jsx'), import('./pages/Login.jsx')])
  .then(([{ AntdProvider }, m]) => ({ default: (props) => <AntdProvider><m.default {...props} /></AntdProvider> })));
const Users = antdPage(() => import('./pages/Users.jsx'));
const Requests = antdPage(() => import('./pages/Requests.jsx'));
const Tasks = antdPage(() => import('./pages/Tasks.jsx'));
const Logs = antdPage(() => import('./pages/Logs.jsx'));
const Audit = antdPage(() => import('./pages/Audit.jsx'));
const Changelog = antdPage(() => import('./pages/Changelog.jsx'));
const Dashboard = antdPage(() => import('./pages/Dashboard.jsx'));
const Security = antdPage(() => import('./pages/Security.jsx'));
const Traffic = antdPage(() => import('./pages/Traffic.jsx'));
const Torrents = antdPage(() => import('./pages/Torrents.jsx'));
const Library = antdPage(() => import('./pages/Library.jsx'));
const Disks = antdPage(() => import('./pages/Disks.jsx'));
const Settings = antdPage(() => import('./pages/Settings.jsx'));
const Discover = antdPage(() => import('./pages/Discover.jsx'));
const Migration = antdPage(() => import('./pages/Migration.jsx'));
const Mesh = antdPage(() => import('./pages/Mesh.jsx'));
const TitleEdit = antdPage(() => import('./pages/TitleEdit.jsx'));
const SeriesEdit = antdPage(() => import('./pages/SeriesEdit.jsx'));
// a versão clássica usa a tabela de dispositivos da Segurança (antd), por isso também vem dentro do tema
const UsersClassic = antdPage(() => import('./pages/UsersClassic.jsx'));
// moldura do painel (menu lateral em Ant Design): vem no mesmo pedaço do antd que as páginas
const Shell = lazy(() => import('./Shell.jsx'));

const SiteCtx = createContext({ siteName: 'MOVIESFLIX' });
export const useSite = () => useContext(SiteCtx);

export default function App() {
  const [site, setSite] = useState({ siteName: 'MOVIESFLIX' });
  const [me, setMe] = useState(null);
  const [checking, setChecking] = useState(!!auth.token);

  const refreshSite = () => api('/config').then(setSite).catch(() => {});

  useEffect(() => {
    refreshSite();
    setUnauthorizedHandler(() => setMe(null));
    if (auth.token) {
      api('/auth/me')
        .then((u) => (u.role === 'admin' ? setMe(u) : (auth.clear(), setMe(null))))
        .catch(() => setMe(null))
        .finally(() => setChecking(false));
    }
  }, []);

  useEffect(() => { document.title = `Admin · ${site.siteName}`; }, [site.siteName]);

  if (checking) return <div className="loading-screen"><Spinner size={28} /></div>;
  if (!me) return <SiteCtx.Provider value={{ ...site, refreshSite }}><Suspense fallback={<div className="loading-screen"><Spinner size={28} /></div>}><Login onLogin={setMe} /></Suspense></SiteCtx.Provider>;

  return (
    <SiteCtx.Provider value={{ ...site, refreshSite, me }}>
      <Suspense fallback={<div className="loading-screen"><Spinner size={28} /></div>}>
        <Shell me={me} onLogout={() => { auth.clear(); setMe(null); }}>
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/torrents" element={<Torrents />} />
            <Route path="/procurar" element={<Discover />} />
            <Route path="/discos" element={<Disks />} />
            <Route path="/migracao" element={<Migration />} />
            <Route path="/apimesh" element={<Mesh />} />
            <Route path="/logs" element={<Logs />} />
            <Route path="/auditoria" element={<Audit />} />
            <Route path="/novidades" element={<Changelog />} />
            <Route path="/biblioteca" element={<Library />} />
            <Route path="/biblioteca/novo" element={<TitleEdit />} />
            <Route path="/biblioteca/editar/:id" element={<TitleEdit />} />
            <Route path="/biblioteca/serie/*" element={<SeriesEdit />} />
            <Route path="/pedidos" element={<Requests />} />
            <Route path="/utilizadores" element={<Users />} />
            <Route path="/utilizadores-classico" element={<UsersClassic />} />
            <Route path="/seguranca" element={<Security />} />
            <Route path="/trafego" element={<Traffic />} />
            <Route path="/definicoes" element={<Settings />} />
            <Route path="/tarefas" element={<Tasks />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Shell>
      </Suspense>
    </SiteCtx.Provider>
  );
}
