import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Activity, CalendarDays, CalendarRange, Radio, Download, Gauge, Users as UsersIcon, Film, Clock, MonitorSmartphone, KeyRound, Table2, BarChart3, Wifi } from 'lucide-react';
import { api, API_BASE, auth, formatBytes, formatSpeed, timeAgo } from '../api.js';
import { Spinner, useToast, Segmented, Empty } from '../components/ui.jsx';
import { KIND, KindTag } from './Security.jsx';

const DAY_FMT = new Intl.DateTimeFormat('pt-PT', { day: '2-digit', month: 'short' });
const fmtDay = (iso) => DAY_FMT.format(new Date(`${iso}T12:00:00Z`)).replace('.', '');

export default function Traffic() {
  const toast = useToast();
  const [days, setDays] = useState(30);
  const [d, setD] = useState(null);
  const [view, setView] = useState('chart');

  const load = useCallback(() => api(`/admin/traffic?days=${days}`).then(setD).catch((e) => toast(e.message, 'error')), [days, toast]);
  useEffect(() => {
    load();
    const t = setInterval(() => document.visibilityState === 'visible' && load(), 30000);
    return () => clearInterval(t);
  }, [load]);

  async function exportCsv() {
    try {
      const res = await fetch(`${API_BASE}/admin/traffic/export.csv?days=${days}`, { headers: { Authorization: `Bearer ${auth.token}` } });
      if (!res.ok) throw new Error(`Erro ${res.status}`);
      const url = URL.createObjectURL(await res.blob());
      const a = Object.assign(document.createElement('a'), { href: url, download: `trafego-${days}d.csv` });
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (e) { toast(e.message, 'error'); }
  }

  // horas em UTC → hora local do browser
  const hours = useMemo(() => {
    if (!d) return [];
    const off = -new Date().getTimezoneOffset() / 60;
    const out = Array.from({ length: 24 }, (_, h) => ({ h, sessions: 0, bytes: 0 }));
    for (const x of d.hours) {
      const h = (((x.h + off) % 24) + 24) % 24;
      out[Math.floor(h)].sessions += x.sessions;
      out[Math.floor(h)].bytes += x.bytes;
    }
    return out;
  }, [d]);

  const kinds = useMemo(() => {
    if (!d) return [];
    const tot = {};
    for (const day of d.daily) for (const k of Object.keys(KIND)) tot[k] = (tot[k] || 0) + (day[k] || 0);
    return Object.entries(tot).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  }, [d]);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Tráfego</h1>
          <p className="muted">Quanto cada pessoa, dispositivo e título gasta da tua ligação (vídeo servido pelo site, APK e APIMesh).</p>
        </div>
        <div className="toolbar">
          <Segmented value={days} onChange={setDays} options={[{ value: 7, label: '7 dias' }, { value: 30, label: '30 dias' }, { value: 90, label: '90 dias' }, { value: 365, label: '1 ano' }]} />
          <button className="btn btn-ghost" onClick={exportCsv}><Download size={15} />CSV</button>
        </div>
      </div>

      {!d ? <div className="loading-block"><Spinner size={22} /></div> : (
        <>
          <div className="stats">
            <Stat icon={Activity} label="Hoje" value={formatBytes(d.totals.today)} />
            <Stat icon={CalendarDays} label="Este mês" value={formatBytes(d.totals.month)} />
            <Stat icon={CalendarRange} label={`Últimos ${d.days} dias`} value={formatBytes(d.totals.period)} />
            <Link to="/seguranca?tab=live" className="stat stat-link">
              <div className="stat-icon"><Radio size={18} /></div>
              <div><div className="stat-value">{d.live.count}</div><div className="stat-label">a ver agora<span className="muted"> · {formatSpeed(d.live.rate)}</span></div></div>
            </Link>
          </div>

          <div className="limits-bar small muted mb">
            <Gauge size={14} />
            Limites: por stream <b>{d.limits.stream_mbps ? `${d.limits.stream_mbps} Mbps` : 'sem limite'}</b> · servidor <b>{d.limits.server_mbps ? `${d.limits.server_mbps} Mbps` : 'sem limite'}</b> · teto mensal <b>{d.limits.cap_gb ? `${d.limits.cap_gb} GB (${d.limits.cap_action === 'block' ? 'bloqueia' : 'só avisa'})` : 'sem teto'}</b>
            <Link to="/seguranca?tab=settings" className="ml-auto"><KeyRound size={13} /> Alterar</Link>
          </div>

          <section className="card pad mb">
            <div className="chart-head">
              <h3 className="section-title"><BarChart3 size={17} />Tráfego por dia</h3>
              <Segmented value={view} onChange={setView} options={[{ value: 'chart', label: 'Gráfico', icon: BarChart3 }, { value: 'table', label: 'Tabela', icon: Table2 }]} />
            </div>
            {view === 'chart' ? (
              <Bars
                data={d.daily.map((x) => ({ key: x.day, value: x.bytes, label: fmtDay(x.day), tip: <DayTip x={x} /> }))}
                fmt={(v) => formatBytes(v, 0)}
                every={Math.ceil(d.daily.length / 10)}
              />
            ) : (
              <div className="table-scroll">
                <table className="table compact">
                  <thead><tr><th>Dia</th><th>Total</th>{Object.keys(KIND).map((k) => <th key={k}>{KIND[k].label}</th>)}<th>Sessões</th></tr></thead>
                  <tbody>
                    {[...d.daily].reverse().map((x) => (
                      <tr key={x.day}><td>{fmtDay(x.day)}</td><td><b>{formatBytes(x.bytes)}</b></td>{Object.keys(KIND).map((k) => <td key={k} className="muted">{x[k] ? formatBytes(x[k]) : '—'}</td>)}<td>{x.sessions}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <div className="settings-grid mb">
            <section className="card pad">
              <h3 className="section-title"><Clock size={17} />Horas de maior uso</h3>
              <Bars data={hours.map((x) => ({ key: x.h, value: x.sessions, label: `${x.h}h`, tip: <><b>{x.h}h–{x.h + 1}h</b><div>{x.sessions} sessões · {formatBytes(x.bytes)}</div></> }))} fmt={(v) => `${v}`} every={3} height={150} />
            </section>
            <section className="card pad">
              <h3 className="section-title"><MonitorSmartphone size={17} />Por tipo de acesso</h3>
              {kinds.length === 0 ? <p className="muted small">Sem tráfego neste período.</p> : (
                <HBars rows={kinds.map(([k, v]) => ({ key: k, label: <KindTag kind={k} />, value: v }))} />
              )}
            </section>
          </div>

          <section className="card table-card mb">
            <div className="pad-h"><h3 className="section-title"><UsersIcon size={17} />Por utilizador</h3></div>
            <table className="table">
              <thead><tr><th>Utilizador</th><th>Este mês</th><th>Últimos {d.days} dias</th><th>Sessões</th><th>Dispositivos</th><th>IPs</th><th>Último acesso</th><th>Velocidade</th></tr></thead>
              <tbody>
                {d.users.map((u) => (
                  <tr key={u.user_id} className={u.active ? '' : 'dimmed'}>
                    <td>
                      <div className="user-cell">
                        <div className="avatar" style={{ background: u.color }}>{u.display_name.slice(0, 1).toUpperCase()}</div>
                        <div><b>{u.display_name}</b><div className="small muted">@{u.username}{!u.active && ' · desativado'}</div></div>
                      </div>
                    </td>
                    <td style={{ minWidth: 170 }}>
                      <div><b>{formatBytes(u.month_bytes)}</b>{u.cap_gb ? <span className="muted small"> / {u.cap_gb} GB{u.custom_cap && ' *'}</span> : null}</div>
                      {u.cap_gb ? (
                        <div className={`cap-bar ${u.cap_pct >= 100 ? 'over' : u.cap_pct >= 80 ? 'near' : ''}`} title={`${u.cap_pct}% do teto`}><span style={{ width: `${Math.min(100, u.cap_pct)}%` }} /></div>
                      ) : null}
                    </td>
                    <td>{formatBytes(u.bytes)}</td>
                    <td>{u.sessions}</td>
                    <td>{u.devices}</td>
                    <td className={u.ips > 3 ? 'txt-warn' : ''}>{u.ips}</td>
                    <td className="small">{u.last_at ? <>{timeAgo(u.last_at)}<div className="muted mono">{u.last_ip}{u.last_location && ` · ${u.last_location}`}</div></> : <span className="muted">nunca viu</span>}</td>
                    <td className="small">{u.stream_mbps ? `${u.stream_mbps} Mbps` : <span className="muted">sem limite</span>}{u.custom_speed && ' *'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="pad-h small muted">* valor só deste utilizador (muda em Utilizadores → editar).</div>
          </section>

          <div className="settings-grid">
            <section className="card table-card">
              <div className="pad-h"><h3 className="section-title"><Film size={17} />Títulos que mais gastam</h3></div>
              {d.titles.length === 0 ? <Empty icon={Film} title="Sem dados" /> : (
                <table className="table compact">
                  <thead><tr><th>Título</th><th>Tráfego</th><th>Pessoas</th><th>Sessões</th></tr></thead>
                  <tbody>{d.titles.map((t) => <tr key={t.media_id}><td className="ellipsis" style={{ maxWidth: 260 }} title={t.title}>{t.title}</td><td><b>{formatBytes(t.bytes)}</b></td><td>{t.viewers}</td><td>{t.sessions}</td></tr>)}</tbody>
                </table>
              )}
            </section>
            <section className="card table-card">
              <div className="pad-h"><h3 className="section-title"><MonitorSmartphone size={17} />Dispositivos que mais gastam</h3></div>
              {d.devices.length === 0 ? <Empty icon={MonitorSmartphone} title="Sem dados" /> : (
                <table className="table compact">
                  <thead><tr><th>Dispositivo</th><th>Quem</th><th>Tráfego</th><th>Último</th></tr></thead>
                  <tbody>{d.devices.map((x, i) => <tr key={`${x.device_id}-${x.kind}-${i}`}><td><div className="small">{x.device_name || '—'}</div><KindTag kind={x.kind} /></td><td className="small">{x.username ? `@${x.username}` : x.kind === 'mesh' ? 'outro servidor' : 'anónimo'}</td><td><b>{formatBytes(x.bytes)}</b></td><td className="small muted">{timeAgo(x.last_at)}</td></tr>)}</tbody>
                </table>
              )}
            </section>
          </div>
          <NetTests />
        </>
      )}
    </div>
  );
}

const VERDICT = {
  ok: ['Tudo bem', 'ok'],
  slow: ['Lento até ao servidor', 'warn'],
  unstable: ['Ligação instável', 'warn'],
  path: ['Internet do utilizador boa · servidor/caminho lento', 'bad'],
  server: ['Servidor ocupado', 'bad'],
  user: ['Rede do utilizador', 'bad'],
};
const f1 = (n) => (n == null ? '—' : Number(n).toFixed(1).replace('.', ','));

/** testes de rede feitos pelos utilizadores no site (sem IP) */
function NetTests() {
  const [items, setItems] = useState(null);
  useEffect(() => { api('/admin/net-tests?limit=100').then((r) => setItems(r.items)).catch(() => setItems([])); }, []);
  return (
    <section className="card table-card mt">
      <h3 className="section-title"><Wifi size={17} />Testes de rede dos utilizadores</h3>
      <p className="small muted" style={{ margin: '0 16px 10px' }}>Feitos em “Teste de rede” no site (menu do perfil ou no leitor). Mostra a ligação de cada um até ao servidor, a internet dele em geral (Cloudflare) e como estava o servidor nesse momento.</p>
      {!items ? <div className="loading-block"><Spinner /></div> : !items.length ? <Empty title="Ainda ninguém fez o teste" /> : (
        <div className="table-scroll">
          <table className="table compact">
            <thead><tr><th>Quando</th><th>Quem</th><th>Resultado</th><th>Ping</th><th>Download</th><th>Internet geral</th><th>Servidor</th></tr></thead>
            <tbody>
              {items.map((x) => {
                const [label, cls] = VERDICT[x.verdict] || [x.verdict || '—', ''];
                return (
                  <tr key={x.id}>
                    <td className="small muted" title={new Date(x.created_at).toLocaleString('pt-PT')}>{timeAgo(x.created_at)}</td>
                    <td className="small"><div>@{x.username || '—'}</div><div className="muted">{[...new Set([x.device_name, x.client].filter(Boolean)), x.conn].filter(Boolean).join(' · ')}</div></td>
                    <td><span className={`tag ${cls === 'ok' ? 'tag-success' : cls === 'warn' ? 'tag-warn' : cls === 'bad' ? 'tag-accent' : ''}`}>{label}</span></td>
                    <td className="small mono">{x.ping_ms == null ? '—' : `${Math.round(x.ping_ms)} ms`}<div className="muted">±{x.jitter_ms == null ? '—' : Math.round(x.jitter_ms)} · {x.loss_pct ? `${Math.round(x.loss_pct)}% perd.` : '0% perd.'}</div></td>
                    <td className="small mono"><b>{f1(x.down_mbps)}</b> Mbps<div className="muted">envio {f1(x.up_mbps)}</div></td>
                    <td className="small mono">{x.inet_down_mbps == null ? '—' : `${f1(x.inet_down_mbps)} Mbps`}<div className="muted">{x.inet_ping_ms == null ? '' : `${Math.round(x.inet_ping_ms)} ms`}</div></td>
                    <td className="small mono">{x.server_load == null ? '—' : `carga ${Math.round(x.server_load)}%`}<div className="muted">{x.server_streams ?? 0} a ver · {f1(x.server_out_mbps)} Mbps</div></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Stat({ icon: Icon, label, value }) {
  return (
    <div className="stat">
      <div className="stat-icon"><Icon size={18} /></div>
      <div><div className="stat-value">{value}</div><div className="stat-label">{label}</div></div>
    </div>
  );
}

function DayTip({ x }) {
  const parts = Object.keys(KIND).filter((k) => x[k] > 0);
  return (
    <>
      <b>{fmtDay(x.day)} · {formatBytes(x.bytes)}</b>
      {parts.map((k) => <div key={k} className="tip-row"><span>{KIND[k].label}</span><span>{formatBytes(x[k])}</span></div>)}
      <div className="tip-row muted"><span>Sessões</span><span>{x.sessions}</span></div>
    </>
  );
}

/** barras verticais simples (uma série), com grelha discreta e tooltip */
function Bars({ data, fmt, every = 1, height = 190 }) {
  const [hover, setHover] = useState(null);
  const max = Math.max(1, ...data.map((x) => x.value));
  const empty = data.every((x) => !x.value);
  return (
    <div className="bars" style={{ height }} onMouseLeave={() => setHover(null)}>
      <div className="bars-grid">
        <span style={{ bottom: '100%' }}><i>{fmt(max)}</i></span>
        <span style={{ bottom: '50%' }}><i>{fmt(max / 2)}</i></span>
        <span style={{ bottom: '0%' }}><i>0</i></span>
      </div>
      <div className="bars-plot">
        {data.map((x, i) => (
          <div key={x.key} className={`bar-col ${hover === i ? 'hover' : ''}`} onMouseEnter={() => setHover(i)}>
            <div className="bar" style={{ height: x.value ? `max(3px, ${(x.value / max) * 100}%)` : 0 }} />
            {i % every === 0 && <span className="bar-label">{x.label}</span>}
            {hover === i && <div className={`bar-tip ${i > data.length * 0.6 ? 'left' : ''}`}>{x.tip}</div>}
          </div>
        ))}
        {empty && <div className="bars-empty muted small">Sem tráfego neste período</div>}
      </div>
    </div>
  );
}

function HBars({ rows }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <div className="hbars">
      {rows.map((r) => (
        <div key={r.key} className="hbar-row">
          <div className="hbar-label">{r.label}</div>
          <div className="hbar-track"><span style={{ width: `${(r.value / max) * 100}%` }} /></div>
          <div className="hbar-value">{formatBytes(r.value)}</div>
        </div>
      ))}
    </div>
  );
}
