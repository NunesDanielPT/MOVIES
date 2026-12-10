import { useCallback, useEffect, useState } from 'react';
import { HardDrive, ArrowDown, ArrowUp, Activity, Plus, Trash2, Save, CheckCircle2, AlertTriangle, FolderSearch, Star, Film, Tv, Download, Link2, Copy, Settings2, Network, Server } from 'lucide-react';
import { api, formatBytes, formatSpeed } from '../api.js';
import { Spinner, Progress, useToast, Modal } from '../components/ui.jsx';

export default function Disks() {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [editingTorrent, setEditingTorrent] = useState(false);

  const [mesh, setMesh] = useState(null); // discos dos outros servidores (APIMesh)

  const load = useCallback(() => api('/admin/disks').then((d) => { setData(d); setError(''); }).catch((e) => setError(e.message)), []);
  const loadMesh = useCallback(() => api('/admin/mesh/disks').then((d) => setMesh(d.peers)).catch(() => setMesh([])), []);

  useEffect(() => {
    load();
    loadMesh();
    const id = setInterval(() => document.visibilityState === 'visible' && load(), 2000);
    const id2 = setInterval(() => document.visibilityState === 'visible' && loadMesh(), 5000);
    return () => { clearInterval(id); clearInterval(id2); };
  }, [load, loadMesh]);

  if (error && !data) return <div className="page"><div className="alert alert-error">{error}</div></div>;
  if (!data) return <div className="page"><div className="loading-block"><Spinner size={22} /></div></div>;

  const online = data.disks.filter((d) => d.online);
  // discos no mesmo dispositivo físico contam uma vez nos totais
  const seen = new Set();
  const totals = online.reduce((t, d) => {
    if (seen.has(d.device)) return t;
    seen.add(d.device);
    return { total: t.total + d.total, used: t.used + d.used, free: t.free + d.free, read: t.read + (d.readSpeed || 0), write: t.write + (d.writeSpeed || 0) };
  }, { total: 0, used: 0, free: 0, read: 0, write: 0 });

  // rede: cada servidor conta os seus dispositivos uma vez
  const net = (mesh || []).filter((p) => p.ok).reduce((t, p) => {
    const seenP = new Set();
    for (const d of p.disks.filter((x) => x.online)) {
      if (seenP.has(d.device)) continue;
      seenP.add(d.device);
      t.total += d.total || 0; t.used += d.used || 0; t.free += d.free || 0; t.read += d.readSpeed || 0; t.write += d.writeSpeed || 0; t.disks++;
    }
    return t;
  }, { total: 0, used: 0, free: 0, read: 0, write: 0, disks: 0 });
  const hasNet = net.disks > 0;
  const all = { total: totals.total + net.total, used: totals.used + net.used, free: totals.free + net.free, read: totals.read + net.read, write: totals.write + net.write };
  const split = (a, b) => (hasNet ? `${formatBytes(a)} + ${formatBytes(b)}` : '');

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Discos</h1>
          <p className="muted">Espaço, leitura e escrita em tempo real de cada disco da biblioteca.</p>
        </div>
        <button className="btn btn-primary" onClick={() => setEditing(true)}><FolderSearch size={16} />Configurar discos</button>
      </div>

      <div className="stats">
        <Stat icon={hasNet ? Network : HardDrive} label={hasNet ? 'Total (aqui + rede)' : 'Capacidade total'} value={formatBytes(all.total)} sub={split(totals.total, net.total)} />
        <Stat icon={HardDrive} label="Em uso" value={formatBytes(all.used)} sub={all.total ? `${Math.round((all.used / all.total) * 100)}%` : ''} />
        <Stat icon={HardDrive} label="Livre" value={formatBytes(all.free)} sub={split(totals.free, net.free)} tone={all.total && all.free / all.total < 0.1 ? 'error' : 'success'} />
        <Stat icon={ArrowDown} label="Leitura agora" value={formatSpeed(all.read)} sub={hasNet ? `aqui ${formatSpeed(totals.read)}` : ''} tone="info" mono />
        <Stat icon={ArrowUp} label="Escrita agora" value={formatSpeed(all.write)} sub={hasNet ? `aqui ${formatSpeed(totals.write)}` : ''} tone="accent" mono />
      </div>

      {data.orphan.length > 0 && (
        <div className="alert alert-warn">
          <AlertTriangle size={16} />
          Há títulos em discos que não estão configurados: {data.orphan.map((o) => <b key={o.disk}>&nbsp;{o.disk} ({o.movies} filmes, {o.episodes} episódios)</b>)}. Adiciona-os em “Configurar caminhos”.
        </div>
      )}

      <h2 className="section-h">Pasta dos torrents descarregados</h2>
      <TorrentCard t={data.torrent} onEdit={() => setEditingTorrent(true)} />

      <h2 className="section-h">Discos da biblioteca</h2>
      <div className="disk-cards">
        {data.disks.map((d) => <DiskCard key={d.name} d={d} isDefault={d.name === data.defaultDisk} />)}
      </div>

      {mesh?.length > 0 && (
        <>
          <h2 className="section-h"><Network size={17} /> Discos da rede (APIMesh)</h2>
          {mesh.map((p) => (
            <div key={p.id} className="mesh-disks">
              <div className="mesh-disks-head">
                <Server size={16} /><b>{p.name}</b>
                {p.ok ? (
                  <span className="small muted">
                    {p.disks.length} disco(s) · {formatBytes(p.disks.filter((d) => d.online).reduce((a, d) => a + (d.free || 0), 0))} livres de {formatBytes(p.disks.filter((d) => d.online).reduce((a, d) => a + (d.total || 0), 0))} · {p.latency} ms
                  </span>
                ) : <span className="small err"><AlertTriangle size={13} /> {p.error}</span>}
              </div>
              {p.ok && <div className="disk-cards">{p.disks.map((d) => <DiskCard key={d.name} d={d} remote />)}</div>}
            </div>
          ))}
        </>
      )}

      {editing && <DiskEditor onClose={() => setEditing(false)} onSaved={() => { setEditing(false); toast('Discos guardados'); load(); }} />}
      {editingTorrent && <TorrentEditor t={data.torrent} onClose={() => setEditingTorrent(false)} onSaved={(msg) => { setEditingTorrent(false); toast(msg); load(); }} />}
    </div>
  );
}

function Stat({ icon: Icon, label, value, sub, tone = 'muted', mono }) {
  return (
    <div className={`stat stat-${tone}`}>
      <div className="stat-icon"><Icon size={17} /></div>
      <div>
        <div className={`stat-value ${mono ? 'mono' : ''}`}>{value}</div>
        <div className="stat-label">{label}{sub && <span className="muted"> · {sub}</span>}</div>
      </div>
    </div>
  );
}

function TorrentCard({ t, onEdit }) {
  const ut = t.utorrent || {};
  const pct = t.total ? (t.used / t.total) * 100 : 0;
  return (
    <section className={`card pad disk-card torrent-card ${t.online ? '' : 'offline'}`}>
      <div className="disk-card-head">
        <div className={`disk-icon ${t.online ? 'tor' : 'err'}`}><Download size={20} /></div>
        <div className="grow">
          <h3>Downloads do uTorrent</h3>
          <div className="mono small muted">{t.root || 'não configurada'}{t.clientDir && t.clientDir !== t.root ? <>  ·  no uTorrent: {t.clientDir}</> : null}</div>
        </div>
        <button className="btn btn-sm btn-ghost" onClick={onEdit}><Settings2 size={14} />Configurar</button>
      </div>

      {!t.root ? (
        <p className="small muted">Indica a pasta onde o uTorrent guarda os downloads. A API usa-a para encontrar os ficheiros ao importar, e podes aplicá-la diretamente no uTorrent.</p>
      ) : !t.online ? (
        <p className="small err"><AlertTriangle size={14} /> {t.error}</p>
      ) : (
        <>
          <div className="disk-space">
            <div className="disk-space-nums">
              <span><b>{formatBytes(t.used)}</b> <span className="muted">usados no disco</span>{t.entries != null && <span className="muted"> · {t.entries} item(s) na pasta</span>}</span>
              <span className="muted">{formatBytes(t.free)} livres de {formatBytes(t.total)}</span>
            </div>
            <div className="disk-bar"><Progress value={pct} state={pct > 90 ? 'error' : pct > 75 ? 'warn' : 'info'} /><span className="mono small">{pct.toFixed(1)}%</span></div>
          </div>
          <div className="disk-io">
            <div className="io-box"><div className="io-label"><ArrowDown size={13} />Leitura</div><div className="io-value mono">{t.readSpeed != null ? formatSpeed(t.readSpeed) : 'n/d'}</div></div>
            <div className="io-box"><div className="io-label"><ArrowUp size={13} />Escrita</div><div className="io-value mono">{t.writeSpeed != null ? formatSpeed(t.writeSpeed) : 'n/d'}</div></div>
            <div className="io-box"><div className="io-label"><Activity size={13} />Escrita na pasta</div><div className="io-value">{t.writable ? <span className="ok"><CheckCircle2 size={15} />sim</span> : <span className="err"><AlertTriangle size={15} />não</span>}</div></div>
          </div>
          <div className="disk-foot small">
            {t.hardlinkDisks.length > 0 && <span className="ok"><Link2 size={13} />Hardlink (sem gastar espaço): {t.hardlinkDisks.join(', ')}</span>}
            {t.copyDisks.length > 0 && <span className="muted"><Copy size={13} />Cópia (outro disco): {t.copyDisks.join(', ')}</span>}
          </div>
        </>
      )}
      <div className="disk-foot small muted">
        {ut.online
          ? <span>uTorrent: descarrega para <span className="mono">{ut.activeDir || 'pasta por defeito do uTorrent'}</span>{ut.completedDir ? <> · move os concluídos para <span className="mono">{ut.completedDir}</span></> : null}</span>
          : <span className="err"><AlertTriangle size={13} />uTorrent desligado — {ut.error}</span>}
      </div>
    </section>
  );
}

function TorrentEditor({ t, onClose, onSaved }) {
  const toast = useToast();
  const [dir, setDir] = useState(t.root || '');
  const [clientDir, setClientDir] = useState(t.clientDir && t.clientDir !== t.root ? t.clientDir : '');
  const [apply, setApply] = useState(true);
  const [check, setCheck] = useState(null);
  const [saving, setSaving] = useState(false);
  const [mounts, setMounts] = useState([]);

  useEffect(() => { api('/admin/disks/mounts').then(setMounts).catch(() => {}); }, []);

  async function test() {
    setCheck({ loading: true });
    setCheck(await api(`/admin/disks/check?path=${encodeURIComponent(dir)}`).catch((e) => ({ ok: false, error: e.message })));
  }

  async function save() {
    setSaving(true);
    try {
      const r = await api('/admin/disks/torrent', { method: 'PUT', body: { dir: dir.trim(), clientDir: clientDir.trim(), applyToClient: apply } });
      if (r.client && !r.client.ok) toast(`Guardado, mas o uTorrent recusou: ${r.client.error}`, 'error');
      onSaved(r.client?.ok ? `Pasta guardada e aplicada no uTorrent (${r.client.dir})` : 'Pasta dos torrents guardada');
    } catch (e) { toast(e.message, 'error'); } finally { setSaving(false); }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Pasta dos torrents descarregados"
      subtitle="Onde o uTorrent guarda os downloads — a API vai buscar lá os ficheiros para os importar."
      footer={<>
        <button className="btn btn-ghost" onClick={onClose}>Cancelar</button>
        <button className="btn btn-primary" disabled={saving} onClick={save}>{saving ? <Spinner /> : <Save size={16} />}Guardar</button>
      </>}
    >
      <div className="form-grid">
        <label className="field span-2">
          <span className="field-label">Pasta (dentro do contentor da API)</span>
          <div className="path-cell">
            <div className="inline-row">
              <input className="input mono" value={dir} placeholder="/media/jupiter/torrents" onChange={(e) => { setDir(e.target.value); setCheck(null); }} onBlur={() => dir && test()} />
              <button className="btn btn-ghost" onClick={test} disabled={!dir}>{check?.loading ? <Spinner size={13} /> : 'Testar'}</button>
            </div>
            {check && !check.loading && (check.ok
              ? <span className="ok small"><CheckCircle2 size={13} />Existe · {formatBytes(check.free)} livres de {formatBytes(check.total)}</span>
              : <span className="err small"><AlertTriangle size={13} />{check.error}</span>)}
            <span className="field-hint">Tem de estar montada no <span className="mono">movies-api</span> (volumes do stack). Se estiver dentro de um disco da biblioteca, a importação usa hardlinks e não gasta espaço.</span>
          </div>
        </label>
        <label className="field span-2">
          <span className="field-label">Caminho como o uTorrent a vê (opcional)</span>
          <input className="input mono" value={clientDir} placeholder={dir || 'igual ao de cima'} onChange={(e) => setClientDir(e.target.value)} />
          <span className="field-hint">Só se for diferente — ex.: uTorrent no Windows <span className="mono">D:\Torrents</span> ou noutro contentor com outro caminho. A API traduz um para o outro sozinha.</span>
        </label>
      </div>
      <label className="toggle-row">
        <span className="switch"><input type="checkbox" checked={apply} onChange={(e) => setApply(e.target.checked)} /><span /></span>
        <span><span className="toggle-title">Configurar também no uTorrent</span><span className="small muted block">Define esta pasta como destino dos downloads novos no uTorrent (os torrents que já existem não mudam de sítio).</span></span>
      </label>

      {mounts.length > 0 && (
        <>
          <div className="section-label mt">Pastas montadas no contentor</div>
          <div className="mounts">
            {mounts.map((m) => (
              <button key={m.path} className="mount" onClick={() => { setDir(m.path); setCheck(null); }}>
                <HardDrive size={15} className="muted" />
                <span className="mono small grow ellipsis">{m.path}</span>
                <span className="tag">{m.fstype}</span>
                {m.usage && <span className="small muted">{formatBytes(m.usage.free)} livres</span>}
              </button>
            ))}
          </div>
        </>
      )}
    </Modal>
  );
}

function DiskCard({ d, isDefault, remote }) {
  if (!d.online) {
    return (
      <section className="card pad disk-card offline">
        <div className="disk-card-head">
          <div className="disk-icon err"><HardDrive size={20} /></div>
          <div className="grow"><h3>{d.name}</h3><div className="mono small muted">{d.root}</div></div>
          <span className="pill pill-error"><span className="pill-dot" />Indisponível</span>
        </div>
        <p className="small err"><AlertTriangle size={14} /> {d.error}</p>
        {!remote && <p className="small muted">Confirma que a pasta está montada no contentor <span className="mono">movies-api</span> (volumes do stack) e que o caminho é o mesmo.</p>}
      </section>
    );
  }
  const pct = d.total ? (d.used / d.total) * 100 : 0;
  const tone = pct > 90 ? 'error' : pct > 75 ? 'warn' : 'info';
  return (
    <section className="card pad disk-card">
      <div className="disk-card-head">
        <div className="disk-icon"><HardDrive size={20} /></div>
        <div className="grow">
          <h3>{d.name} {isDefault && <span className="tag tag-accent"><Star size={10} fill="currentColor" />por defeito</span>}</h3>
          {!remote && <div className="mono small muted">{d.root}</div>}
          {remote && <div className="small muted">disco de outro servidor</div>}
        </div>
        {(!remote || d.fstype) && <div className="disk-device mono small" title={d.source ? `${d.fstype} · ${d.source}` : 'Dispositivo'}>{remote ? d.fstype : d.ioSource === 'app' ? (d.fstype || 'rede') : (d.deviceName || d.device)}</div>}
      </div>

      <div className="disk-space">
        <div className="disk-space-nums">
          <span><b>{formatBytes(d.used)}</b> <span className="muted">usados</span></span>
          <span className="muted">{formatBytes(d.free)} livres de {formatBytes(d.total)}</span>
        </div>
        <div className="disk-bar"><Progress value={pct} state={tone} /><span className="mono small">{pct.toFixed(1)}%</span></div>
      </div>

      <div className="disk-io">
        <div className="io-box">
          <div className="io-label"><ArrowDown size={13} />Leitura</div>
          <div className="io-value mono">{d.readSpeed != null ? formatSpeed(d.readSpeed) : 'n/d'}</div>
          <div className="io-total small muted">{d.totalRead != null ? `${formatBytes(d.totalRead)} desde o arranque` : ''}</div>
        </div>
        <div className="io-box">
          <div className="io-label"><ArrowUp size={13} />Escrita</div>
          <div className="io-value mono">{d.writeSpeed != null ? formatSpeed(d.writeSpeed) : 'n/d'}</div>
          <div className="io-total small muted">{d.totalWritten != null ? `${formatBytes(d.totalWritten)} desde o arranque` : ''}</div>
        </div>
        <div className="io-box">
          <div className="io-label"><Activity size={13} />Ocupação</div>
          <div className="io-value mono">{d.busy != null ? `${d.busy.toFixed(0)}%` : 'n/d'}</div>
          <div className="io-total small muted">{d.ioSource === 'app' ? 'não disponível em discos de rede' : 'tempo do disco ocupado'}</div>
        </div>
      </div>

      {d.ioSource === 'app' && (
        <div className="small muted disk-app-io">
          Disco de rede{d.fstype ? ` (${d.fstype})` : ''}: o sistema não dá a leitura/escrita deste disco, por isso aqui aparece o que a MOVIESFLIX lê e escreve nele (vídeos a tocar, cópias e conversões).
        </div>
      )}
      <Sparkline history={d.history} app={d.ioSource === 'app'} />

      <div className="disk-foot small muted">
        <span><Film size={13} /> {d.library.movies} filmes</span>
        <span><Tv size={13} /> {d.library.series} séries · {d.library.episodes} episódios</span>
        {d.sharedWith?.length > 0 && <span>mesmo disco físico que: {d.sharedWith.join(', ')}</span>}
      </div>
    </section>
  );
}

/** gráfico de leitura (azul) e escrita (vermelho) dos últimos 2 minutos */
function Sparkline({ history, app }) {
  const W = 600, H = 70;
  if (!history?.length) return <div className="spark-empty small muted">{app ? 'Ainda sem atividade da MOVIESFLIX neste disco.' : 'Sem estatísticas de leitura/escrita para este dispositivo.'}</div>;
  const max = Math.max(1024 * 1024, ...history.map((h) => Math.max(h.read, h.write)));
  const pts = (key) => history.map((h, i) => `${(i / Math.max(1, history.length - 1)) * W},${H - (h[key] / max) * (H - 4) - 2}`).join(' ');
  const area = (key) => `0,${H} ${pts(key)} ${W},${H}`;
  return (
    <div className="spark">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
        <polygon points={area('read')} className="spark-read-area" />
        <polyline points={pts('read')} className="spark-read" />
        <polygon points={area('write')} className="spark-write-area" />
        <polyline points={pts('write')} className="spark-write" />
      </svg>
      <div className="spark-legend small muted">
        <span><i className="dot-read" />leitura</span><span><i className="dot-write" />escrita</span>
        <span className="ml-auto">pico {formatSpeed(max)} · últimos 2 min</span>
      </div>
    </div>
  );
}

/* ---------------- editor de caminhos ---------------- */

function DiskEditor({ onClose, onSaved }) {
  const toast = useToast();
  const [rows, setRows] = useState(null);
  const [def, setDef] = useState('');
  const [checks, setChecks] = useState({});
  const [mounts, setMounts] = useState([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api('/admin/settings').then((s) => {
      setRows(Object.entries(s.disks || {}).map(([name, path]) => ({ name, path })));
      setDef(s.default_disk || Object.keys(s.disks || {})[0] || '');
    });
    api('/admin/disks/mounts').then(setMounts).catch(() => {});
  }, []);

  const set = (i, patch) => setRows((l) => l.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  async function check(i) {
    const p = rows[i].path;
    setChecks((c) => ({ ...c, [i]: { loading: true } }));
    const r = await api(`/admin/disks/check?path=${encodeURIComponent(p)}`).catch((e) => ({ ok: false, error: e.message }));
    setChecks((c) => ({ ...c, [i]: r }));
  }

  async function save() {
    const clean = rows.filter((r) => r.name.trim() && r.path.trim());
    const names = clean.map((r) => r.name.trim());
    if (new Set(names).size !== names.length) return toast('Há nomes de disco repetidos', 'error');
    setSaving(true);
    try {
      await api('/admin/settings', {
        method: 'PUT',
        body: { disks: Object.fromEntries(clean.map((r) => [r.name.trim(), r.path.trim()])), default_disk: names.includes(def) ? def : names[0] || '' },
      });
      onSaved();
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title="Configurar caminhos dos discos"
      subtitle="O nome é o que fica no campo “disk” de cada título; o caminho é a pasta dentro do contentor da API."
      footer={<>
        <button className="btn btn-ghost" onClick={onClose}>Cancelar</button>
        <button className="btn btn-primary" disabled={saving || !rows} onClick={save}>{saving ? <Spinner /> : <Save size={16} />}Guardar</button>
      </>}
    >
      {!rows ? <div className="loading-block"><Spinner /></div> : (
        <>
          <div className="disk-edit">
            <div className="disk-row head small muted"><span>Nome</span><span>Caminho</span><span>Por defeito</span><span /><span /></div>
            {rows.map((r, i) => {
              const c = checks[i];
              return (
                <div key={i} className="disk-row">
                  <input className="input" value={r.name} placeholder="ex.: earth" onChange={(e) => set(i, { name: e.target.value.replace(/[^a-z0-9_-]/gi, '') })} />
                  <div className="path-cell">
                    <input className="input mono" value={r.path} placeholder="/srv/media/library" onChange={(e) => { set(i, { path: e.target.value }); setChecks((x) => ({ ...x, [i]: null })); }} onBlur={() => r.path && check(i)} />
                    {c && !c.loading && (c.ok
                      ? <span className="ok small"><CheckCircle2 size={13} />{formatBytes(c.free)} livres de {formatBytes(c.total)}</span>
                      : <span className="err small"><AlertTriangle size={13} />{c.error}</span>)}
                  </div>
                  <label className="radio small"><input type="radio" name="def" checked={def === r.name} onChange={() => setDef(r.name)} />defeito</label>
                  <button className="btn btn-sm btn-ghost" onClick={() => check(i)} disabled={!r.path}>{c?.loading ? <Spinner size={13} /> : 'Testar'}</button>
                  <button className="icon-btn danger" onClick={() => setRows((l) => l.filter((_, j) => j !== i))}><Trash2 size={15} /></button>
                </div>
              );
            })}
          </div>
          <button className="btn btn-sm btn-ghost mt-s" onClick={() => setRows((l) => [...l, { name: '', path: '/' }])}><Plus size={14} />Adicionar disco</button>

          <div className="section-label mt">Pastas montadas no contentor</div>
          <p className="small muted">Clica para usar como caminho de um disco novo. Se a pasta que queres não aparece, falta acrescentá-la aos <span className="mono">volumes</span> do serviço <span className="mono">movies-api</span> no stack (montada no mesmo caminho do servidor) e fazer <i>Update the stack</i>.</p>
          <div className="mounts">
            {mounts.map((m) => (
              <button key={m.path} className="mount" onClick={() => setRows((l) => [...l, { name: m.path.split('/').filter(Boolean).pop() || 'disco', path: m.path }])}>
                <HardDrive size={15} className="muted" />
                <span className="mono small grow ellipsis">{m.path}</span>
                <span className="tag">{m.fstype}</span>
                {m.usage && <span className="small muted">{formatBytes(m.usage.free)} livres</span>}
              </button>
            ))}
          </div>
        </>
      )}
    </Modal>
  );
}
