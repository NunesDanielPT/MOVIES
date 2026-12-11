import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Plus, Upload, Search, Play, Pause, RotateCcw, Trash2, FolderInput, ChevronRight, Link2,
  ArrowDown, ArrowUp, Users, CheckCircle2, AlertTriangle, Download, Sprout, FileVideo, FileText, File, Library, Zap,
} from 'lucide-react';
import { api, formatBytes, formatSpeed, formatEta, timeAgo } from '../api.js';
import { Progress, Segmented, Spinner, Empty, useToast, Modal } from '../components/ui.jsx';
import ImportModal from './ImportModal.jsx';

export const STATE = {
  downloading: { label: 'A descarregar', tone: 'info' },
  seeding: { label: 'A semear', tone: 'success' },
  finished: { label: 'Concluído', tone: 'success' },
  paused: { label: 'Pausado', tone: 'muted' },
  stopped: { label: 'Parado', tone: 'muted' },
  queued: { label: 'Em fila', tone: 'muted' },
  queued_seed: { label: 'Em fila', tone: 'muted' },
  checking: { label: 'A verificar', tone: 'warn' },
  error: { label: 'Erro', tone: 'error' },
};

const FILTERS = {
  all: () => true,
  downloading: (t) => ['downloading', 'queued', 'checking'].includes(t.state),
  seeding: (t) => ['seeding', 'queued_seed'].includes(t.state),
  done: (t) => t.progress >= 100,
  paused: (t) => ['paused', 'stopped'].includes(t.state),
  error: (t) => t.state === 'error',
};

export default function Torrents() {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('all');
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState(new Set());
  const [expanded, setExpanded] = useState(null);
  const [busy, setBusy] = useState({});
  const [importing, setImporting] = useState(null);
  const [removing, setRemoving] = useState(null);
  const [dragging, setDragging] = useState(false);

  const load = useCallback(async () => {
    try {
      const d = await api('/admin/torrents');
      setData(d);
      setError('');
    } catch (e) {
      setError(e.message);
    }
  }, []);

  useEffect(() => {
    load();
    const id = setInterval(() => document.visibilityState === 'visible' && load(), 2000);
    return () => clearInterval(id);
  }, [load]);

  const items = data?.items || [];
  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return items.filter(FILTERS[filter]).filter((t) => !needle || t.name.toLowerCase().includes(needle));
  }, [items, filter, q]);

  const counts = useMemo(() => Object.fromEntries(Object.keys(FILTERS).map((k) => [k, items.filter(FILTERS[k]).length])), [items]);

  async function act(hash, action, okMsg) {
    setBusy((b) => ({ ...b, [hash]: action }));
    try {
      await api(`/admin/torrents/${hash}/${action}`, { method: 'POST' });
      if (okMsg) toast(okMsg);
      await load();
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setBusy((b) => ({ ...b, [hash]: null }));
    }
  }

  async function bulk(action, extra = {}) {
    const hashes = [...selected];
    try {
      await api('/admin/torrents/bulk', { method: 'POST', body: { action, hashes, ...extra } });
      toast(`${hashes.length} torrent(s) atualizados`);
      if (action === 'remove') setSelected(new Set());
      await load();
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  async function addFiles(files) {
    const list = [...files].filter((f) => f.name.toLowerCase().endsWith('.torrent'));
    if (!list.length) return toast('Só ficheiros .torrent', 'error');
    const form = new FormData();
    list.forEach((f) => form.append('files', f));
    try {
      await api('/admin/torrents/add-file', { method: 'POST', form });
      toast(`${list.length} torrent(s) adicionado(s)`);
      setTimeout(load, 800);
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  // arrastar .torrent para qualquer sítio da página
  useEffect(() => {
    let depth = 0;
    const enter = (e) => { if (e.dataTransfer?.types?.includes('Files')) { depth++; setDragging(true); } };
    const leave = () => { depth = Math.max(0, depth - 1); if (!depth) setDragging(false); };
    const over = (e) => e.preventDefault();
    const drop = (e) => { e.preventDefault(); depth = 0; setDragging(false); if (e.dataTransfer.files?.length) addFiles(e.dataTransfer.files); };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', over);
      window.removeEventListener('drop', drop);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const allSelected = filtered.length > 0 && filtered.every((t) => selected.has(t.hash));
  const toggleAll = () => setSelected(allSelected ? new Set() : new Set(filtered.map((t) => t.hash)));
  const toggle = (h) => setSelected((s) => { const n = new Set(s); n.has(h) ? n.delete(h) : n.add(h); return n; });

  const s = data?.summary;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Torrents</h1>
          <p className="muted">Descarrega, acompanha e envia para a biblioteca de filmes e séries.</p>
        </div>
      </div>

      <div className="stats">
        <Stat icon={Download} label="A descarregar" value={counts.downloading} tone="info" />
        <Stat icon={Sprout} label="A semear" value={counts.seeding} tone="success" />
        <Stat icon={AlertTriangle} label="Com erro" value={counts.error} tone={counts.error ? 'error' : 'muted'} />
        <Stat icon={ArrowDown} label="Download" value={s ? formatSpeed(s.downloadSpeed) : '—'} mono />
        <Stat icon={ArrowUp} label="Upload" value={s ? formatSpeed(s.uploadSpeed) : '—'} mono />
      </div>

      <AddBar onAdded={() => setTimeout(load, 800)} onFiles={addFiles} />

      {error && (
        <div className="alert alert-error">
          <AlertTriangle size={16} /> {error}
        </div>
      )}

      <div className="toolbar">
        <Segmented
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: 'Todos', count: counts.all },
            { value: 'downloading', label: 'A descarregar', count: counts.downloading },
            { value: 'seeding', label: 'A semear', count: counts.seeding },
            { value: 'done', label: 'Concluídos', count: counts.done },
            { value: 'paused', label: 'Pausados', count: counts.paused },
            { value: 'error', label: 'Erros', count: counts.error },
          ]}
        />
        <div className="search">
          <Search size={16} />
          <input placeholder="Procurar torrent…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </div>

      {selected.size > 0 && (
        <div className="bulkbar">
          <span><b>{selected.size}</b> selecionado(s)</span>
          <button className="btn btn-sm btn-ghost" onClick={() => bulk('start')}><Play size={14} />Iniciar</button>
          <button className="btn btn-sm btn-ghost" onClick={() => bulk('pause')}><Pause size={14} />Pausar</button>
          <button className="btn btn-sm btn-ghost" onClick={() => bulk('resume')}><Zap size={14} />Retomar</button>
          <button className="btn btn-sm btn-ghost" onClick={() => bulk('recheck')}><RotateCcw size={14} />Verificar</button>
          <button className="btn btn-sm btn-danger-ghost" onClick={() => setRemoving({ hashes: [...selected], name: `${selected.size} torrents` })}><Trash2 size={14} />Remover</button>
          <button className="btn btn-sm btn-ghost ml-auto" onClick={() => setSelected(new Set())}>Limpar</button>
        </div>
      )}

      <div className="card table-card">
        {!data && !error ? (
          <div className="loading-block"><Spinner size={22} /></div>
        ) : filtered.length === 0 ? (
          <Empty icon={Download} title={items.length ? 'Nada neste filtro' : 'Sem torrents'}>
            {items.length ? 'Experimenta outro filtro ou pesquisa.' : 'Cola um magnet acima ou arrasta um ficheiro .torrent para esta página.'}
          </Empty>
        ) : (
          <table className="table torrents">
            <thead>
              <tr>
                <th className="w-check"><input type="checkbox" checked={allSelected} onChange={toggleAll} /></th>
                <th>Nome</th>
                <th className="w-status">Estado</th>
                <th className="w-progress">Progresso</th>
                <th className="w-speed">Velocidade</th>
                <th className="w-eta">ETA</th>
                <th className="w-actions" />
              </tr>
            </thead>
            <tbody>
              {filtered.map((t) => (
                <Fragment key={t.hash}>
                  <TorrentRow
                    t={t}
                    selected={selected.has(t.hash)}
                    onSelect={() => toggle(t.hash)}
                    expanded={expanded === t.hash}
                    onExpand={() => setExpanded(expanded === t.hash ? null : t.hash)}
                    busy={busy[t.hash]}
                    onAct={act}
                    onImport={() => setImporting(t)}
                    onRemove={() => setRemoving({ hashes: [t.hash], name: t.name })}
                  />
                  {expanded === t.hash && (
                    <tr className="files-row">
                      <td colSpan={7}><FilesPanel hash={t.hash} /></td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {dragging && (
        <div className="dropzone-overlay">
          <div className="dropzone-inner"><Upload size={36} /><h2>Larga os ficheiros .torrent</h2></div>
        </div>
      )}

      {importing && (
        <ImportModal
          torrent={importing}
          onClose={() => setImporting(null)}
          onDone={() => { setImporting(null); load(); }}
        />
      )}

      <RemoveModal
        target={removing}
        onClose={() => setRemoving(null)}
        onDone={async (data) => {
          const hashes = removing.hashes;
          try {
            if (hashes.length === 1) await api(`/admin/torrents/${hashes[0]}?data=${data ? 1 : 0}`, { method: 'DELETE' });
            else await api('/admin/torrents/bulk', { method: 'POST', body: { action: 'remove', hashes, data } });
            toast(data ? 'Torrent e ficheiros removidos' : 'Torrent removido');
            setSelected(new Set());
            load();
          } catch (e) {
            toast(e.message, 'error');
          }
          setRemoving(null);
        }}
      />
    </div>
  );
}

function Stat({ icon: Icon, label, value, tone = 'muted', mono }) {
  return (
    <div className={`stat stat-${tone}`}>
      <div className="stat-icon"><Icon size={17} /></div>
      <div>
        <div className={`stat-value ${mono ? 'mono' : ''}`}>{value ?? '—'}</div>
        <div className="stat-label">{label}</div>
      </div>
    </div>
  );
}

function AddBar({ onAdded, onFiles }) {
  const toast = useToast();
  const [url, setUrl] = useState('');
  const [label, setLabel] = useState('');
  const [loading, setLoading] = useState(false);
  const fileRef = useRef();

  async function submit(e) {
    e?.preventDefault();
    if (!url.trim()) return;
    setLoading(true);
    try {
      const r = await api('/admin/torrents/add-url', { method: 'POST', body: { url: url.trim(), label: label || undefined } });
      toast(`${r.added} torrent(s) adicionado(s)`);
      setUrl('');
      onAdded();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setLoading(false);
    }
  }

  async function paste() {
    try {
      const t = await navigator.clipboard.readText();
      if (t) setUrl(t.trim());
    } catch { /* sem permissão */ }
  }

  return (
    <form className="addbar" onSubmit={submit}>
      <div className="addbar-input">
        <Link2 size={18} className="muted" />
        <input
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="Cola um link magnet ou URL de um .torrent (vários: um por linha)"
          onPaste={(e) => {
            const t = e.clipboardData.getData('text');
            if (/^magnet:/i.test(t.trim())) { e.preventDefault(); setUrl(t.trim()); }
          }}
        />
        {!url && <button type="button" className="btn btn-sm btn-ghost" onClick={paste}>Colar</button>}
      </div>
      <input className="input addbar-label" placeholder="Label (opcional)" value={label} onChange={(e) => setLabel(e.target.value)} />
      <button className="btn btn-primary" disabled={!url.trim() || loading}>
        {loading ? <Spinner /> : <Plus size={16} />} Adicionar
      </button>
      <button type="button" className="btn btn-ghost" onClick={() => fileRef.current.click()}>
        <Upload size={16} /> .torrent
      </button>
      <input ref={fileRef} type="file" accept=".torrent,application/x-bittorrent" multiple hidden onChange={(e) => { onFiles(e.target.files); e.target.value = ''; }} />
    </form>
  );
}

function TorrentRow({ t, selected, onSelect, expanded, onExpand, busy, onAct, onImport, onRemove }) {
  const st = STATE[t.state] || { label: t.state, tone: 'muted' };
  const running = ['downloading', 'seeding', 'checking', 'queued', 'queued_seed'].includes(t.state);
  const done = t.progress >= 100;
  const barState = t.state === 'error' ? 'error' : done ? 'success' : t.state === 'paused' || t.state === 'stopped' ? 'muted' : 'info';

  return (
    <tr className={`${selected ? 'selected' : ''} ${expanded ? 'expanded' : ''}`}>
      <td className="w-check"><input type="checkbox" checked={selected} onChange={onSelect} /></td>
      <td>
        <div className="t-name">
          <button className={`chev ${expanded ? 'open' : ''}`} onClick={onExpand} aria-label="Ficheiros"><ChevronRight size={16} /></button>
          <div className="t-name-text">
            <div className="t-title" title={t.name}>{t.name}</div>
            <div className="t-meta">
              <span>{formatBytes(t.size)}</span>
              {t.label && <span className="tag">{t.label}</span>}
              <span>{timeAgo(t.addedOn)}</span>
              {(t.peersConnected > 0 || t.seedsConnected > 0) && (
                <span title="seeds / peers ligados"><Users size={12} /> {t.seedsConnected}/{t.peersConnected}</span>
              )}
              {t.ratio > 0 && <span title="ratio">R {t.ratio.toFixed(2)}</span>}
              {t.mediaId && <span className="tag tag-success"><Library size={11} /> Na biblioteca</span>}
            </div>
          </div>
        </div>
      </td>
      <td className="w-status">
        <span className={`pill pill-${st.tone}`} title={t.status}>
          <span className="pill-dot" />{st.label}
        </span>
        {t.state === 'error' && <div className="status-msg" title={t.status}>{t.status.replace(/^Error:\s*/i, '')}</div>}
      </td>
      <td className="w-progress">
        <div className="progress-cell">
          <Progress value={t.progress} state={barState} />
          <span className="mono small">{done ? <CheckCircle2 size={15} className="ok" /> : `${t.progress.toFixed(1)}%`}</span>
        </div>
      </td>
      <td className="w-speed mono small">
        <div className="speeds">
          <span className={t.downloadSpeed ? 'down' : 'muted'}><ArrowDown size={12} />{formatSpeed(t.downloadSpeed)}</span>
          <span className={t.uploadSpeed ? 'up' : 'muted'}><ArrowUp size={12} />{formatSpeed(t.uploadSpeed)}</span>
        </div>
      </td>
      <td className="w-eta mono small">{done ? '—' : formatEta(t.eta)}</td>
      <td className="w-actions">
        <div className="row-actions">
          {t.state === 'error' ? (
            /can.?t open \.?torrent|torrent file|no such file/i.test(t.status || '') ? (
              <button className="btn btn-sm btn-warn" disabled={!!busy} onClick={() => onAct(t.hash, 'readd', 'A voltar a pôr no uTorrent e a verificar os ficheiros…')} title="O uTorrent perdeu o .torrent: volta a pô-lo na mesma pasta e verifica o que já está descarregado (não descarrega outra vez)">
                {busy ? <Spinner size={14} /> : <Zap size={14} />} Recuperar
              </button>
            ) : (
              <button className="btn btn-sm btn-warn" disabled={!!busy} onClick={() => onAct(t.hash, 'resume', 'A retomar…')} title="Parar → verificar → iniciar">
                {busy ? <Spinner size={14} /> : <Zap size={14} />} Retomar
              </button>
            )
          ) : running ? (
            <button className="icon-btn" disabled={!!busy} onClick={() => onAct(t.hash, 'pause')} title="Pausar">{busy ? <Spinner size={15} /> : <Pause size={16} />}</button>
          ) : (
            <button className="icon-btn" disabled={!!busy} onClick={() => onAct(t.hash, t.state === 'paused' ? 'unpause' : 'start')} title="Iniciar">{busy ? <Spinner size={15} /> : <Play size={16} />}</button>
          )}
          <button className="icon-btn" disabled={!!busy} onClick={() => onAct(t.hash, 'recheck', 'A verificar ficheiros')} title="Verificar ficheiros"><RotateCcw size={16} /></button>
          <button className="icon-btn accent" disabled={!done} onClick={onImport} title={done ? 'Guardar na biblioteca' : 'Disponível quando terminar'}><FolderInput size={16} /></button>
          <button className="icon-btn danger" onClick={onRemove} title="Remover"><Trash2 size={16} /></button>
        </div>
      </td>
    </tr>
  );
}

/**
 * Ficheiros do torrent. Cada um pode ser descarregado ou não (prioridade 0 no uTorrent):
 * ex.: temporada inteira só para ter o episódio que falta → "Só este" ou "Só os que me faltam".
 */
function FilesPanel({ hash }) {
  const toast = useToast();
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api(`/admin/torrents/${hash}`).then(setD).catch((e) => setErr(e.message)), [hash]);
  useEffect(() => { load(); }, [load]);
  if (err) return <div className="files-panel muted">{err}</div>;
  if (!d) return <div className="files-panel"><Spinner /></div>;

  const have = new Set(d.library || []);
  const inLib = (f) => f.episode != null && have.has(`${Number(f.season) || 0}x${Number(f.episode)}`);
  const epKey = (f) => (f.episode != null ? `${Number(f.season) || 0}x${Number(f.episode)}` : null);
  const wanted = d.files.filter((f) => f.priority !== 0);

  // aplica { índice: prioridade } e recarrega
  async function apply(map, msg) {
    const set = Object.fromEntries(Object.entries(map).filter(([i, p]) => (d.files.find((f) => f.index === Number(i))?.priority === 0) !== (p === 0)));
    if (!Object.keys(set).length) return toast('Já está assim', 'info');
    setBusy(true);
    try {
      await api(`/admin/torrents/${hash}/files/priority`, { method: 'PUT', body: { set } });
      toast(msg);
      await load();
    } catch (e) { toast(e.message, 'error'); } finally { setBusy(false); }
  }
  // só estes episódios (+ as legendas desses episódios); o resto fica por descarregar
  const onlyEpisodes = (keys, msg) => apply(Object.fromEntries(d.files.map((f) => [f.index, (epKey(f) && keys.has(epKey(f))) ? 2 : 0])), msg);
  const toggle = (f) => apply({ [f.index]: f.priority === 0 ? 2 : 0 }, f.priority === 0 ? `Vai descarregar ${f.name}` : `Não vai descarregar ${f.name}`);
  const missingKeys = new Set(d.files.filter((f) => f.isVideo && f.episode != null && !inLib(f)).map(epKey));
  const series = d.files.some((f) => f.isVideo && f.episode != null);

  return (
    <div className="files-panel">
      <div className="files-head">
        <span className="muted small mono" title="Pasta">{d.path}</span>
        <span className="muted small">{wanted.length} de {d.files.length} ficheiro(s) a descarregar · {formatBytes(wanted.reduce((a, f) => a + f.size, 0))}</span>
      </div>
      <div className="files-actions">
        {busy && <Spinner size={14} />}
        <button className="btn btn-sm btn-ghost" disabled={busy} onClick={() => apply(Object.fromEntries(d.files.map((f) => [f.index, 2])), 'Vai descarregar todos os ficheiros')}>Descarregar todos</button>
        {series && d.library?.length > 0 && missingKeys.size > 0 && missingKeys.size < new Set(d.files.filter((f) => f.isVideo && f.episode != null).map(epKey)).size && (
          <button className="btn btn-sm btn-primary" disabled={busy} onClick={() => onlyEpisodes(missingKeys, `Só os ${missingKeys.size} episódio(s) que faltam na biblioteca`)}>
            Só os que me faltam ({missingKeys.size})
          </button>
        )}
        <span className="small muted">Desmarca o que não queres: o uTorrent deixa de o descarregar (o que já veio fica).</span>
      </div>
      <ul className="files">
        {d.files.map((f) => {
          const Icon = f.isVideo ? FileVideo : f.isSubtitle ? FileText : File;
          const on = f.priority !== 0;
          return (
            <li key={f.index} className={on ? '' : 'skipped'}>
              <input type="checkbox" className="file-cb" checked={on} disabled={busy} onChange={() => toggle(f)} title={on ? 'Não descarregar este ficheiro' : 'Descarregar este ficheiro'} />
              <Icon size={15} className={f.isVideo ? 'accent-text' : 'muted'} />
              <span className="file-name" title={f.name}>{f.name}</span>
              {inLib(f) && <span className="tag tag-success" title="Este episódio já está na biblioteca">já tens</span>}
              {!on && <span className="tag">não descarrega</span>}
              {f.isVideo && f.episode != null && (
                <button className="btn btn-xs btn-ghost" disabled={busy} onClick={() => onlyEpisodes(new Set([epKey(f)]), `Só S${String(f.season).padStart(2, '0')}E${String(f.episode).padStart(2, '0')}: o resto deixa de descarregar`)} title="Descarregar só este episódio (e a legenda dele)">Só este</button>
              )}
              {f.episode != null && <span className="tag">S{String(f.season).padStart(2, '0')}E{String(f.episode).padStart(2, '0')}</span>}
              <span className="mono small muted">{formatBytes(f.size)}</span>
              <div className="file-progress"><Progress value={f.progress} state={f.progress >= 100 ? 'success' : 'info'} /></div>
              <span className="mono small w-pct">{f.progress}%</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function RemoveModal({ target, onClose, onDone }) {
  const [withData, setWithData] = useState(false);
  const [loading, setLoading] = useState(false);
  useEffect(() => { setWithData(false); setLoading(false); }, [target]);
  return (
    <Modal
      open={!!target}
      onClose={onClose}
      title="Remover torrent"
      size="sm"
      footer={<>
        <button className="btn btn-ghost" onClick={onClose}>Cancelar</button>
        <button className="btn btn-danger" disabled={loading} onClick={async () => { setLoading(true); await onDone(withData); }}>
          {loading ? <Spinner /> : <Trash2 size={15} />} Remover
        </button>
      </>}
    >
      <p className="muted">Vais remover <b className="text">{target?.name}</b> do uTorrent.</p>
      <label className="check-row danger">
        <input type="checkbox" checked={withData} onChange={(e) => setWithData(e.target.checked)} />
        <div>
          <div>Apagar também os ficheiros descarregados</div>
          <div className="small muted">Ficheiros já importados por hardlink/cópia continuam na biblioteca.</div>
        </div>
      </label>
    </Modal>
  );
}
