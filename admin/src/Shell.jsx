import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Badge, Button, Drawer, Layout, Menu, Tooltip } from 'antd';
import {
  LayoutDashboard, Download, Clapperboard, Inbox, Users as UsersIcon, Settings as SettingsIcon,
  LogOut, Menu as MenuIcon, ArrowDown, ArrowUp, ExternalLink, Search, HardDrive, DatabaseZap, ScrollText, ShieldCheck, Network, ShieldAlert, Activity,
  ListChecks, PanelLeftClose, PanelLeftOpen, FolderOpen, UserCog, Wrench, Smartphone, Tv, Sparkles,
} from 'lucide-react';
import { AntdProvider } from './antd.jsx';
import { api, formatSpeed, SITE_URL } from './api.js';
import { useSite } from './App.jsx';
import { DownloadTargetProvider } from './components/DownloadTarget.jsx';
import { BrowserNotifier } from './components/BrowserNotify.jsx';

const COLLAPSED_KEY = 'movies.admin.navcollapsed';
const OPEN_KEY = 'movies.admin.navopen';
const GROUPS = ['conteudo', 'pessoas', 'sistema'];
const MOBILE_Q = '(max-width: 980px)';

const readJSON = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch { return d; } };
const saveJSON = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* */ } };

function useMobile() {
  const [m, setM] = useState(() => window.matchMedia(MOBILE_Q).matches);
  useEffect(() => {
    const q = window.matchMedia(MOBILE_Q);
    const on = () => setM(q.matches);
    q.addEventListener('change', on);
    return () => q.removeEventListener('change', on);
  }, []);
  return m;
}

/** contadores do menu: torrents a descarregar, tarefas, pedidos pendentes, segurança (só com o separador visível) */
function useCounters() {
  const [summary, setSummary] = useState(null);
  const [pending, setPending] = useState(0);
  const [sec, setSec] = useState(null);
  const [tasks, setTasks] = useState(0);
  const [news, setNews] = useState(0);
  useEffect(() => {
    // Novidades: quantos PRs integrados ainda não foram vistos na página (a 1.ª vez não conta o histórico)
    let alive = true;
    const KEY = 'movies.admin.changelog.seen';
    const top = { n: 0, merged: [] };
    const count = () => {
      let seen = Number(localStorage.getItem(KEY) || 0);
      if (!seen && top.n) { try { localStorage.setItem(KEY, String(top.n)); } catch { /* */ } seen = top.n; }
      setNews(top.merged.filter((n) => n > seen).length);
    };
    const load = () => api('/admin/changelog').then((d) => {
      if (!alive) return;
      top.merged = (d.items || []).filter((x) => x.state === 'merged').map((x) => x.number);
      top.n = Math.max(0, ...top.merged);
      count();
    }).catch(() => {});
    load();
    const t = setInterval(load, 30 * 60 * 1000);
    window.addEventListener('changelog-seen', count);
    return () => { alive = false; clearInterval(t); window.removeEventListener('changelog-seen', count); };
  }, []);
  useEffect(() => {
    let alive = true;
    const vis = () => document.visibilityState === 'visible';
    const torrents = () => vis() && api('/admin/torrents').then((d) => alive && setSummary(d.summary)).catch(() => alive && setSummary(null));
    const requests = () => vis() && api('/admin/requests/count').then((d) => alive && setPending(d.pending)).catch(() => {});
    const security = () => vis() && api('/admin/security/summary').then((d) => alive && setSec(d)).catch(() => {});
    const jobs = () => vis() && api('/admin/jobs').then((d) => alive && setTasks((d || []).filter((j) => j.state === 'running' || j.state === 'queued').length)).catch(() => {});
    torrents(); requests(); security(); jobs();
    const t = [setInterval(jobs, 5000), setInterval(security, 30000), setInterval(torrents, 10000), setInterval(requests, 120000)];
    window.addEventListener('movies:security-changed', security);
    window.addEventListener('movies:requests-changed', requests);
    return () => {
      alive = false; t.forEach(clearInterval);
      window.removeEventListener('movies:requests-changed', requests);
      window.removeEventListener('movies:security-changed', security);
    };
  }, []);
  return { summary, pending, sec, tasks, news, active: summary ? (summary.count?.downloading || 0) : 0 };
}

/** a casa do menu para o endereço atual (/biblioteca/editar/… → /biblioteca) */
function selectedKey(pathname) {
  if (pathname === '/' || pathname === '') return '/';
  const first = `/${pathname.split('/')[1]}`;
  return first === '/utilizadores-classico' ? '/utilizadores' : first;
}

export default function Shell({ me, onLogout, children }) {
  const { siteName } = useSite();
  const mobile = useMobile();
  const location = useLocation();
  const [collapsed, setCollapsed] = useState(() => !!readJSON(COLLAPSED_KEY, false));
  const [openKeys, setOpenKeys] = useState(() => readJSON(OPEN_KEY, GROUPS));
  const [drawer, setDrawer] = useState(false);
  const counters = useCounters();

  useEffect(() => { setDrawer(false); }, [location.pathname]);
  useEffect(() => { if (!mobile) setDrawer(false); }, [mobile]);
  const toggleCollapsed = () => setCollapsed((c) => { saveJSON(COLLAPSED_KEY, !c); return !c; });
  const changeOpen = (keys) => { setOpenKeys(keys); saveJSON(OPEN_KEY, keys); };

  const brand = (small) => (
    <div className={`brand side-brand ${small ? 'side-brand-mini' : ''}`}>
      {small
        ? <span className="brand-name" title={siteName}>{(siteName || 'M').slice(0, 1)}</span>
        : <><span className="brand-name">{siteName}</span><span className="brand-tag">admin</span></>}
    </div>
  );

  const side = (mini) => (
    <div className={`side-inner ${mini ? 'mini' : ''}`}>
      <div className="side-scroll">
        {brand(mini)}
        <SideMenu mini={mini} counters={counters} selected={selectedKey(location.pathname)}
          openKeys={mini ? undefined : openKeys} onOpenChange={changeOpen} />
        <SideBottom mini={mini} summary={counters.summary} />
      </div>
      <SideFoot mini={mini} me={me} onLogout={onLogout} onToggle={mobile ? null : toggleCollapsed} />
    </div>
  );

  return (
    <AntdProvider>
      <Layout className="app" hasSider={!mobile}>
        {mobile ? (
          <>
            <header className="topbar">
              <Button type="text" className="topbar-menu" onClick={() => setDrawer(true)} aria-label="Abrir menu" icon={<MenuIcon size={20} />} />
              {brand(false)}
            </header>
            <Drawer open={drawer} onClose={() => setDrawer(false)} placement="left" size={290} closable={false}
              className="nav-drawer" styles={{ body: { padding: 0 } }}>
              {side(false)}
            </Drawer>
          </>
        ) : (
          <Layout.Sider className="sidebar" width={248} collapsedWidth={76} collapsed={collapsed} trigger={null} theme="dark">
            {side(collapsed)}
          </Layout.Sider>
        )}
        <Layout.Content className="main"><DownloadTargetProvider>{children}</DownloadTargetProvider></Layout.Content>
        <BrowserNotifier />
      </Layout>
    </AntdProvider>
  );
}

function SideMenu({ mini, counters, selected, openKeys, onOpenChange }) {
  const { active, tasks, pending, sec, news } = counters;
  const nBadge = { n: news, kind: 'info', title: 'Novidades por ver' };
  const secBadge = sec?.pending > 0 ? { n: sec.pending, kind: '', title: 'Dispositivos à espera de aprovação' }
    : sec?.alerts > 0 ? { n: sec.alerts, kind: 'warn', title: 'Alertas por ver' }
      : sec?.live?.count > 0 ? { n: sec.live.count, kind: 'info', title: 'A ver agora' } : null;

  const item = (to, Icon, label, badge) => ({
    key: to,
    icon: mini && badge?.n ? <Badge dot className={`nav-dot ${badge.kind || ''}`}><Icon size={18} /></Badge> : <Icon size={18} />,
    label: (
      <Link to={to} className="nav-link">
        <span className="nav-text">{label}</span>
        {badge?.n > 0 && <span className={`nav-badge ${badge.kind || ''}`} title={badge.title}>{badge.n}</span>}
      </Link>
    ),
  });
  // grupo fechado: mostra a soma dos contadores no título, para não se perder nada
  const group = (key, Icon, label, children, badges = []) => {
    const n = badges.filter((b) => b?.n > 0);
    const closed = !mini && openKeys && !openKeys.includes(key);
    return {
      key, icon: <Icon size={18} />, children,
      label: <span className="nav-link"><span className="nav-text">{label}</span>{closed && n.length > 0 && <span className={`nav-badge ${n.some((b) => !b.kind) ? '' : n[0].kind}`}>{n.reduce((s, b) => s + b.n, 0)}</span>}</span>,
    };
  };

  const tBadge = { n: active, kind: 'info', title: 'A descarregar' };
  const jBadge = { n: tasks, kind: 'info', title: 'Tarefas a correr ou na fila' };
  const pBadge = { n: pending, kind: '', title: 'Pedidos pendentes' };

  const items = [
    item('/', LayoutDashboard, 'Painel'),
    group('conteudo', FolderOpen, 'Conteúdo', [
      item('/torrents', Download, 'Torrents', tBadge),
      item('/procurar', Search, 'Procurar'),
      item('/biblioteca', Clapperboard, 'Biblioteca'),
      item('/discos', HardDrive, 'Discos'),
      item('/tarefas', ListChecks, 'Tarefas', jBadge),
      item('/pedidos', Inbox, 'Pedidos', pBadge),
    ], [tBadge, jBadge, pBadge]),
    group('pessoas', UserCog, 'Pessoas', [
      item('/utilizadores', UsersIcon, 'Utilizadores'),
      item('/seguranca', ShieldAlert, 'Segurança', secBadge),
      item('/trafego', Activity, 'Tráfego'),
    ], [secBadge]),
    group('sistema', Wrench, 'Sistema', [
      item('/definicoes', SettingsIcon, 'Definições'),
      item('/migracao', DatabaseZap, 'Migração'),
      item('/apimesh', Network, 'APIMesh'),
      item('/logs', ScrollText, 'Logs'),
      item('/auditoria', ShieldCheck, 'Auditoria'),
      item('/novidades', Sparkles, 'Novidades', nBadge),
    ], [nBadge]),
  ];

  return (
    <nav className="side-nav">
      <Menu mode="inline" theme="dark" inlineCollapsed={mini} selectedKeys={[selected]}
        {...(openKeys ? { openKeys, onOpenChange } : {})} items={items} />
    </nav>
  );
}

/** velocidade curta para o menu encolhido: 0, 812, 94K, 1.2M */
function shortSpeed(n) {
  n = Number(n) || 0;
  if (n < 1024) return String(Math.round(n));
  const [v, u] = n < 1024 ** 2 ? [n / 1024, 'K'] : n < 1024 ** 3 ? [n / 1024 ** 2, 'M'] : [n / 1024 ** 3, 'G'];
  return `${v < 10 ? v.toFixed(1) : Math.round(v)}${u}`;
}

function SideBottom({ mini, summary }) {
  const speedTitle = summary ? `uTorrent ligado · ↓ ${formatSpeed(summary.downloadSpeed)} · ↑ ${formatSpeed(summary.uploadSpeed)}` : 'uTorrent desligado';
  const speed = mini ? (
    <div className={`speed-box mini ${summary ? '' : 'offline'}`}>
      <div className="speed-box-head"><span className="dot" /></div>
      {summary && <div className="speed-mini mono"><ArrowDown size={10} />{shortSpeed(summary.downloadSpeed)}</div>}
    </div>
  ) : (
    <div className={`speed-box row ${summary ? '' : 'offline'}`} title={speedTitle}>
      <span className="dot" />
      <div className="speed-box-row"><ArrowDown size={13} /><span className="mono">{summary ? formatSpeed(summary.downloadSpeed) : '—'}</span></div>
      <div className="speed-box-row"><ArrowUp size={13} /><span className="mono">{summary ? formatSpeed(summary.uploadSpeed) : '—'}</span></div>
    </div>
  );
  return (
    <div className="side-bottom">
      {mini
        ? <Tooltip placement="right" title={speedTitle}>{speed}</Tooltip>
        : speed}
      <SideLink mini={mini} href={SITE_URL} target="_blank" icon={<ExternalLink size={15} />} label="Abrir o site" />
      <AppLinks mini={mini} />
      {!mini && <Versions />}
    </div>
  );
}

/** sempre visível em baixo: quem tem a sessão, terminar sessão e encolher o menu */
function SideFoot({ mini, me, onLogout, onToggle }) {
  const avatar = <div className="avatar" style={{ background: me.color }}>{(me.display_name || me.username).slice(0, 1).toUpperCase()}</div>;
  return (
    <div className="side-foot">
      <div className="me">
        {mini ? <Tooltip placement="right" title={`${me.display_name} (@${me.username})`}>{avatar}</Tooltip> : avatar}
        {!mini && (
          <div className="me-text">
            <div className="me-name">{me.display_name}</div>
            <div className="small muted">@{me.username}</div>
          </div>
        )}
        {!mini && <Tooltip title="Terminar sessão"><Button type="text" size="small" onClick={onLogout} icon={<LogOut size={16} />} aria-label="Terminar sessão" /></Tooltip>}
      </div>
      {mini && <Tooltip placement="right" title="Terminar sessão"><Button type="text" className="side-icon-btn" onClick={onLogout} icon={<LogOut size={16} />} aria-label="Terminar sessão" /></Tooltip>}
      {onToggle && (
        <Tooltip placement="right" title={mini ? 'Mostrar o menu completo' : ''}>
          <Button type="text" className="side-collapse" onClick={onToggle} icon={mini ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}>
            {!mini && 'Encolher menu'}
          </Button>
        </Tooltip>
      )}
    </div>
  );
}

function SideLink({ mini, href, target, icon, label, sub, title }) {
  const a = (
    <a className={`side-link ${mini ? 'mini' : ''}`} href={href} target={target} rel={target ? 'noreferrer' : undefined} title={mini ? undefined : title} aria-label={label}>
      {icon}{!mini && label}{!mini && sub && <span className="side-link-sub">{sub}</span>}
    </a>
  );
  return mini ? <Tooltip placement="right" title={title || label}>{a}</Tooltip> : a;
}

/** versões do painel e da API (commit) — se forem diferentes, alguma imagem não foi atualizada */
function Versions() {
  const site = useSite();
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
function AppLinks({ mini }) {
  const [apps, setApps] = useState([]);
  useEffect(() => { api('/apps').then((r) => setApps(r.apps || [])).catch(() => {}); }, []);
  return apps.map((a) => {
    const label = `APK ${a.key === 'tv' ? 'Android TV' : 'telemóvel'}`;
    const when = a.date ? new Date(a.date) : null;
    return (
      <SideLink key={a.key} mini={mini} href={a.url} label={label}
        icon={mini ? (a.key === 'tv' ? <Tv size={15} /> : <Smartphone size={15} />) : <Download size={15} />}
        sub={when?.toLocaleDateString('pt-PT', { day: '2-digit', month: '2-digit' })}
        title={`Descarregar a app ${a.label}${when ? ` (versão de ${when.toLocaleString('pt-PT')})` : ''}`} />
    );
  });
}
