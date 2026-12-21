import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Film, Tv, Users, Eye, Inbox, HardDrive, Download, ArrowDown, ArrowUp, AlertTriangle, ImageOff, Captions, CheckCircle2,
} from 'lucide-react';
import { api, imageUrl, formatBytes, formatSpeed, timeAgo, epCode } from '../api.js';
import { Alert, Progress, Spin, Tag } from 'antd';
import { Poster } from '../components/ui.jsx';

const pct = (v) => Math.max(0, Math.min(100, v || 0));

export default function Dashboard() {
  const [d, setD] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const load = () => api('/admin/dashboard').then(setD).catch((e) => setError(e.message));
    load();
    const id = setInterval(() => document.visibilityState === 'visible' && load(), 10000);
    return () => clearInterval(id);
  }, []);

  if (error) return <div className="page"><Alert type="error" showIcon title={error} /></div>;
  if (!d) return <div className="page"><div className="loading-block"><Spin /></div></div>;
  const c = d.counts;
  const t = d.torrents;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Painel</h1>
          <p className="muted">Visão geral da biblioteca, downloads e de quem está a ver.</p>
        </div>
      </div>

      <div className="stats">
        <BigStat icon={Film} label="Filmes" value={c.movies} to="/biblioteca?tab=movies" />
        <BigStat icon={Tv} label="Séries" value={c.series} sub={`${c.episodes} episódios`} to="/biblioteca?tab=series" />
        <BigStat icon={Eye} label="Visualizações" value={c.hits} />
        <BigStat icon={Users} label="Utilizadores" value={c.users} to="/utilizadores" />
        <BigStat icon={Inbox} label="Pedidos pendentes" value={c.pendingRequests} to="/pedidos" tone={c.pendingRequests ? 'accent' : ''} />
      </div>

      <div className="dash-grid">
        <section className="card pad">
          <div className="card-head">
            <h3><Download size={17} /> Downloads</h3>
            <Link to="/torrents" className="link small">Abrir torrents →</Link>
          </div>
          {!t.online ? (
            <Alert type="error" showIcon title={<span className="small">{t.error} — <Link to="/definicoes" className="link">verificar definições</Link></span>} />
          ) : (
            <div className="mini-stats">
              <div><span className="mini-value">{t.downloading}</span><span className="small muted">a descarregar</span></div>
              <div><span className="mini-value">{t.seeding}</span><span className="small muted">a semear</span></div>
              <div><span className="mini-value">{t.ready}</span><span className="small muted">concluídos</span></div>
              <div><span className={`mini-value ${t.error ? 'err' : ''}`}>{t.error}</span><span className="small muted">com erro</span></div>
              <div><span className="mini-value mono small-val"><ArrowDown size={13} />{formatSpeed(t.downloadSpeed)}</span><span className="small muted">download</span></div>
              <div><span className="mini-value mono small-val"><ArrowUp size={13} />{formatSpeed(t.uploadSpeed)}</span><span className="small muted">upload</span></div>
            </div>
          )}
        </section>

        <section className="card pad">
          <div className="card-head"><h3><HardDrive size={17} /> Discos</h3><Link to="/discos" className="link small">Detalhes →</Link></div>
          {d.disks.length === 0 && <p className="muted small">Nenhum disco configurado. <Link to="/discos" className="link">Adicionar</Link></p>}
          <div className="disks">
            {d.disks.map((k) => (
              <div key={k.name} className="disk">
                <div className="disk-head">
                  <b>{k.name}</b>
                  <span className="mono small muted">{k.root}</span>
                  {k.online ? <span className="small muted ml-auto">{formatBytes(k.free)} livres de {formatBytes(k.total)}</span> : <Tag color="error" className="ml-auto">Indisponível</Tag>}
                </div>
                {k.online && <Progress percent={pct(100 - (k.free / k.total) * 100)} showInfo={false} size="small" strokeColor={k.free / k.total < 0.1 ? '#ff4d5e' : '#4ea1ff'} />}
              </div>
            ))}
          </div>
        </section>

        <section className="card pad">
          <div className="card-head"><h3><Eye size={17} /> Mais vistos</h3></div>
          {d.top.length === 0 ? <p className="muted small">Ainda ninguém viu nada.</p> : (
            <ol className="top-list">
              {d.top.map((x, i) => (
                <li key={x.k}>
                  <span className="rank">{i + 1}</span>
                  <Poster src={x.image_id ? imageUrl(x.image_id) : null} alt={x.name} className="poster-xs" />
                  <span className="ellipsis grow">{x.name}</span>
                  <Tag>{x.type === 'series' ? 'Série' : 'Filme'}</Tag>
                  <span className="mono small">{x.hits}</span>
                </li>
              ))}
            </ol>
          )}
        </section>

        <section className="card pad">
          <div className="card-head"><h3><Users size={17} /> Atividade recente</h3></div>
          {d.activity.length === 0 ? <p className="muted small">Sem atividade.</p> : (
            <ul className="activity">
              {d.activity.map((a, i) => (
                <li key={i}>
                  <div className="avatar avatar-sm" style={{ background: a.color }}>{(a.display_name || a.username).slice(0, 1).toUpperCase()}</div>
                  <div className="grow">
                    <div className="small"><b>{a.display_name || a.username}</b> viu <b>{a.name}</b>{a.type === 'series' && <> {epCode(a.season, a.episode)}</>}</div>
                    {a.duration > 0 && <Progress percent={pct((a.position / a.duration) * 100)} showInfo={false} size="small" />}
                  </div>
                  <span className="small muted">{timeAgo(a.updated_at)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card pad span-2">
          <div className="card-head">
            <h3><Film size={17} /> Adicionados recentemente</h3>
            <div className="health">
              <HealthChip icon={ImageOff} n={c.noImage} label="sem imagem" />
              <HealthChip icon={Captions} n={c.noSubtitle} label="sem legenda" />
              <HealthChip icon={AlertTriangle} n={c.noImdb} label="sem IMDb" />
            </div>
          </div>
          <div className="recent-strip">
            {d.recent.map((m) => (
              <Link key={m.id} to={`/biblioteca?tab=${m.type}&q=${encodeURIComponent(m.name)}`} className="recent-item">
                <Poster src={m.has_image ? imageUrl(m.id) : null} alt={m.name} />
                <div className="ellipsis small">{m.name}</div>
                <div className="small muted">{m.type === 'series' ? epCode(m.season, m.episode) : m.year || ''} · {timeAgo(m.creation_date)}</div>
              </Link>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}

function BigStat({ icon: Icon, label, value, sub, to, tone }) {
  const inner = (
    <>
      <div className="stat-icon"><Icon size={18} /></div>
      <div>
        <div className="stat-value">{value}</div>
        <div className="stat-label">{label}{sub && <span className="muted"> · {sub}</span>}</div>
      </div>
    </>
  );
  return to ? <Link to={to} className={`stat stat-link ${tone ? `stat-${tone}` : ''}`}>{inner}</Link> : <div className={`stat ${tone ? `stat-${tone}` : ''}`}>{inner}</div>;
}

function HealthChip({ icon: Icon, n, label }) {
  return (
    <span className={`health-chip ${n ? 'warn' : 'ok'}`}>
      {n ? <Icon size={13} /> : <CheckCircle2 size={13} />} {n} {label}
    </span>
  );
}
