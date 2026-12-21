import { createContext, lazy, Suspense, useContext, useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import BrandMark from './components/BrandMark.jsx';
import { Navigate, NavLink, Route, Routes } from 'react-router-dom';
import {
  LayoutDashboard, Download, Clapperboard, Inbox, Users as UsersIcon, Settings as SettingsIcon,
  LogOut, Play, Menu, X, ArrowDown, ArrowUp, ExternalLink, Search, HardDrive, DatabaseZap, ScrollText, ShieldCheck, Network, ShieldAlert, Activity,
  ListChecks,
} from 'lucide-react';
import { api, auth, setUnauthorizedHandler, formatSpeed, SITE_URL } from './api.js';
import Login from './pages/Login.jsx';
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
const Users = antdPage(() => import('./pages/Users.jsx'));
const Requests = antdPage(() => import('./pages/Requests.jsx'));
const Tasks = antdPage(() => import('./pages/Tasks.jsx'));
const Logs = antdPage(() => import('./pages/Logs.jsx'));
const Audit = antdPage(() => import('./pages/Audit.jsx'));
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

const SiteCtx = createContext({ siteName: 'MOVIESFLIX' });
export const useSite = () => useContext(SiteCtx);

export default function App() {
  const [site, setSite] = useState({ siteName: 'MOVIESFLIX' });
  const [me, setMe] = useState(null);
  const [checking, setChecking] = useState(!!auth.token);
  const [navOpen, setNavOpen] = useState(false);
  const location = useLocation();
  // no telemóvel o menu fecha sozinho ao mudar de página
  useEffect(() => { setNavOpen(false); }, [location.pathname]);
  useEffect(() => {
    document.body.classList.toggle('nav-locked', navOpen);
    return () => document.body.classList.remove('nav-locked');
  }, [navOpen]);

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
  if (!me) return <SiteCtx.Provider value={{ ...site, refreshSite }}><Login onLogin={setMe} /></SiteCtx.Provider>;

  return (
    <SiteCtx.Provider value={{ ...site, refreshSite, me }}>
      <div className={`app ${navOpen ? 'nav-open' : ''}`}>
        <header className="topbar">
          <button className="icon-btn topbar-menu" onClick={() => setNavOpen((v) => !v)} aria-label={navOpen ? 'Fechar menu' : 'Abrir menu'}>
            {navOpen ? <X size={20} /> : <Menu size={20} />}
          </button>
          <div className="brand topbar-brand">
            <BrandMark />
            <span className="brand-name">{site.siteName}</span>
            <span className="brand-tag">admin</span>
          </div>
        </header>
        <div className="nav-backdrop" onClick={() => setNavOpen(false)} />
        <Sidebar me={me} onLogout={() => { auth.clear(); setMe(null); }} />
        <main className="main">
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/torrents" element={<Torrents />} />
            <Route path="/procurar" element={<Discover />} />
            <Route path="/discos" element={<Disks />} />
            <Route path="/migracao" element={<Migration />} />
            <Route path="/apimesh" element={<Mesh />} />
            <Route path="/logs" element={<Logs />} />
            <Route path="/auditoria" element={<Audit />} />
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
        </main>
      </div>
    </SiteCtx.Provider>
  );
}

function Sidebar({ me, onLogout }) {
  const { siteName } = useSite();
  const [summary, setSummary] = useState(null);
  const [pending, setPending] = useState(0);
  const [sec, setSec] = useState(null);
  const [tasks, setTasks] = useState(0); // tarefas a correr ou na fila

  // velocidades do uTorrent a cada 10 s; pedidos pendentes só a cada 2 min e por uma contagem leve
  // (nunca vai às APIs de torrents)
  useEffect(() => {
    let alive = true;
    const torrents = () => document.visibilityState === 'visible'
      && api('/admin/torrents').then((d) => alive && setSummary(d.summary)).catch(() => alive && setSummary(null));
    const requests = () => document.visibilityState === 'visible'
      && api('/admin/requests/count').then((d) => alive && setPending(d.pending)).catch(() => {});
    const security = () => document.visibilityState === 'visible'
      && api('/admin/security/summary').then((d) => alive && setSec(d)).catch(() => {});
    const jobs = () => document.visibilityState === 'visible'
      && api('/admin/jobs').then((d) => alive && setTasks((d || []).filter((j) => j.state === 'running' || j.state === 'queued').length)).catch(() => {});
    torrents();
    requests();
    security();
    jobs();
    const j = setInterval(jobs, 5000);
    const c = setInterval(security, 30000);
    window.addEventListener('movies:security-changed', security);
    const a = setInterval(torrents, 10000);
    const b = setInterval(requests, 120000);
    window.addEventListener('movies:requests-changed', requests);
    return () => {
      alive = false; clearInterval(a); clearInterval(b); clearInterval(c); clearInterval(j);
      window.removeEventListener('movies:requests-changed', requests);
      window.removeEventListener('movies:security-changed', security);
    };
  }, []);

  const active = summary ? (summary.count.downloading || 0) : 0;

  return (
    <aside className="sidebar">
      <div className="brand">
        <BrandMark />
        <span className="brand-name">{siteName}</span>
        <span className="brand-tag">admin</span>
      </div>

      <nav className="side-nav">
        <NavLink to="/" end><LayoutDashboard size={18} />Painel</NavLink>
        <NavLink to="/torrents"><Download size={18} />Torrents{active > 0 && <span className="nav-badge info">{active}</span>}</NavLink>
        <NavLink to="/procurar"><Search size={18} />Procurar</NavLink>
        <NavLink to="/biblioteca"><Clapperboard size={18} />Biblioteca</NavLink>
        <NavLink to="/discos"><HardDrive size={18} />Discos</NavLink>
        <NavLink to="/tarefas"><ListChecks size={18} />Tarefas{tasks > 0 && <span className="nav-badge info">{tasks}</span>}</NavLink>
        <NavLink to="/pedidos"><Inbox size={18} />Pedidos{pending > 0 && <span className="nav-badge">{pending}</span>}</NavLink>
        <NavLink to="/utilizadores"><UsersIcon size={18} />Utilizadores</NavLink>
        <NavLink to="/seguranca">
          <ShieldAlert size={18} />Segurança
          {sec?.pending > 0 ? <span className="nav-badge" title="Dispositivos à espera de aprovação">{sec.pending}</span>
            : sec?.alerts > 0 ? <span className="nav-badge warn" title="Alertas por ver">{sec.alerts}</span>
              : sec?.live?.count > 0 ? <span className="nav-badge info" title="A ver agora">{sec.live.count}</span> : null}
        </NavLink>
        <NavLink to="/trafego"><Activity size={18} />Tráfego</NavLink>
        <NavLink to="/definicoes"><SettingsIcon size={18} />Definições</NavLink>
        <NavLink to="/migracao"><DatabaseZap size={18} />Migração</NavLink>
        <NavLink to="/apimesh"><Network size={18} />APIMesh</NavLink>
        <div className="nav-sep" />
        <NavLink to="/logs"><ScrollText size={18} />Logs</NavLink>
        <NavLink to="/auditoria"><ShieldCheck size={18} />Auditoria</NavLink>
      </nav>

      <div className="side-bottom">
        <div className={`speed-box ${summary ? '' : 'offline'}`}>
          <div className="speed-box-head"><span className="dot" />{summary ? 'uTorrent ligado' : 'uTorrent desligado'}</div>
          <div className="speed-box-row"><ArrowDown size={13} /><span className="mono">{summary ? formatSpeed(summary.downloadSpeed) : '—'}</span></div>
          <div className="speed-box-row"><ArrowUp size={13} /><span className="mono">{summary ? formatSpeed(summary.uploadSpeed) : '—'}</span></div>
        </div>
        <a className="side-link" href={SITE_URL} target="_blank" rel="noreferrer"><ExternalLink size={15} />Abrir o site</a>
        <AppLinks />
        <Versions />
        <div className="me">
          <div className="avatar" style={{ background: me.color }}>{(me.display_name || me.username).slice(0, 1).toUpperCase()}</div>
          <div className="me-text">
            <div className="me-name">{me.display_name}</div>
            <div className="small muted">@{me.username}</div>
          </div>
          <button className="icon-btn" onClick={onLogout} title="Terminar sessão"><LogOut size={16} /></button>
        </div>
      </div>
    </aside>
  );
}

/** versões do painel e da API (commit) — se forem diferentes, alguma imagem não foi atualizada */
function Versions() {
  const { site } = useSite();
  const web = (import.meta.env.VITE_APP_VERSION || 'dev').slice(0, 7);
  const apiV = site?.version || '?';
  const diff = web !== 'dev' && apiV !== 'dev' && apiV !== '?' && web !== apiV;
  return (
    <div className={`versions ${diff ? 'diff' : ''}`} title={diff ? 'O painel e a API são de versões diferentes — faz Update the stack com Re-pull image nas duas imagens (movies-web e movies-api)' : 'Versão (commit) do painel e da API'}>
      painel <span className="mono">{web}</span> · API <span className="mono">{apiV}</span>{diff ? ' ⚠️' : ''}
    </div>
  );
}

/** APKs das apps Android (sempre a última versão publicada) */
function AppLinks() {
  const [apps, setApps] = useState([]);
  useEffect(() => { api('/apps').then((r) => setApps(r.apps || [])).catch(() => {}); }, []);
  if (!apps.length) return null;
  return apps.map((a) => (
    <a key={a.key} className="side-link" href={a.url} title={`Descarregar a app ${a.label}${a.date ? ` (versão de ${new Date(a.date).toLocaleString('pt-PT')})` : ''}`}>
      <Download size={15} />APK {a.key === 'tv' ? 'Android TV' : 'telemóvel'}
      {a.date && <span className="side-link-sub">{new Date(a.date).toLocaleDateString('pt-PT', { day: '2-digit', month: '2-digit' })}</span>}
    </a>
  ));
}
