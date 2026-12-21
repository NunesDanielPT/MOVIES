import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Plus, Upload, Play, Pause, RotateCcw, Trash2, FolderInput, Link2,
  ArrowDown, ArrowUp, Users, CheckCircle2, AlertTriangle, Download, Sprout, FileVideo, FileText, File, Library, Zap, X,
} from 'lucide-react';
import { Alert, App, Badge, Button, Checkbox, Input, Modal, Progress, Segmented, Spin, Tag, Tooltip } from 'antd';
import { api, formatBytes, formatSpeed, formatEta, timeAgo } from '../api.js';
import { Empty } from '../components/ui.jsx';
import ResponsiveTable from '../components/ResponsiveTable.jsx';
import ImportModal from './ImportModal.jsx';

const BLUE = '#4ea1ff';
const TONE = { info: 'processing', success: 'success', muted: 'default', warn: 'warning', error: 'error' };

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
const FILTER_LABEL = { all: 'Todos', downloading: 'A descarregar', seeding: 'A semear', done: 'Concluídos', paused: 'Pausados', error: 'Erros' };

export default function Torrents() {
  const { message } = App.useApp();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('all');
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState([]);
  const [expanded, setExpanded] = useState([]);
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
      if (okMsg) message.success(okMsg);
      await load();
    } catch (e) {
      message.error(e.message);
    } finally {
      setBusy((b) => ({ ...b, [hash]: null }));
    }
  }

  async function bulk(action, extra = {}) {
    const hashes = [...selected];
    try {
      await api('/admin/torrents/bulk', { method: 'POST', body: { action, hashes, ...extra } });
      message.success(`${hashes.length} torrent(s) atualizados`);
      if (action === 'remove') setSelected([]);
      await load();
    } catch (e) {
      message.error(e.message);
    }
  }

  async function addFiles(files) {
    const list = [...files].filter((f) => f.name.toLowerCase().endsWith('.torrent'));
    if (!list.length) return message.error('Só ficheiros .torrent');
    const form = new FormData();
    list.forEach((f) => form.append('files', f));
    try {
      await api('/admin/torrents/add-file', { method: 'POST', form });
      message.success(`${list.length} torrent(s) adicionado(s)`);
      setTimeout(load, 800);
    } catch (e) {
      message.error(e.message);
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

  const s = data?.summary;
  const columns = torrentColumns({ busy, act, onImport: setImporting, onRemove: (t) => setRemoving({ hashes: [t.hash], name: t.name }) });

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

      {error && <Alert className="mb" type="error" showIcon title={error} />}

      <div className="antd-toolbar">
        <div className="seg-scroll">
          <Segmented
            value={filter}
            onChange={setFilter}
            options={Object.keys(FILTERS).map((k) => ({ value: k, label: <span className="seg-label">{FILTER_LABEL[k]}{counts[k] ? <Badge count={counts[k]} size="small" color={k === 'error' ? undefined : '#2c313b'} /> : null}</span> }))}
          />
        </div>
        <Input.Search className="antd-w-280" allowClear placeholder="Procurar torrent…" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>

      {selected.length > 0 && (
        <div className="bulkbar">
          <span><b>{selected.length}</b> selecionado(s)</span>
          <Button size="small" icon={<Play size={14} />} onClick={() => bulk('start')}>Iniciar</Button>
          <Button size="small" icon={<Pause size={14} />} onClick={() => bulk('pause')}>Pausar</Button>
          <Button size="small" icon={<Zap size={14} />} onClick={() => bulk('resume')}>Retomar</Button>
          <Button size="small" icon={<RotateCcw size={14} />} onClick={() => bulk('recheck')}>Verificar</Button>
          <Button size="small" danger icon={<Trash2 size={14} />} onClick={() => setRemoving({ hashes: [...selected], name: `${selected.length} torrents` })}>Remover</Button>
          <Button size="small" type="text" className="ml-auto" icon={<X size={14} />} onClick={() => setSelected([])}>Limpar</Button>
        </div>
      )}

      <div className="card table-card">
        {!data && !error ? (
          <div className="loading-block"><Spin /></div>
        ) : filtered.length === 0 ? (
          <Empty icon={Download} title={items.length ? 'Nada neste filtro' : 'Sem torrents'}>
            {items.length ? 'Experimenta outro filtro ou pesquisa.' : 'Cola um magnet acima ou arrasta um ficheiro .torrent para esta página.'}
          </Empty>
        ) : (
          <ResponsiveTable
            rowKey="hash" size="middle" pagination={false} dataSource={filtered} columns={columns} tableLayout="fixed" scroll={{ x: 1050 }}
            rowSelection={{ selectedRowKeys: selected, onChange: setSelected, columnWidth: 40 }}
            rowClassName={(t) => (t.state === 'error' ? 'antd-row-error' : '')}
            expandable={{ expandedRowKeys: expanded, onExpandedRowsChange: (k) => setExpanded([...k]), expandedRowRender: (t) => <FilesPanel hash={t.hash} />, columnWidth: 34 }}
          />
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
        onDone={async (withData) => {
          const hashes = removing.hashes;
          try {
            if (hashes.length === 1) await api(`/admin/torrents/${hashes[0]}?data=${withData ? 1 : 0}`, { method: 'DELETE' });
            else await api('/admin/torrents/bulk', { method: 'POST', body: { action: 'remove', hashes, data: withData } });
            message.success(withData ? 'Torrent e ficheiros removidos' : 'Torrent removido');
            setSelected([]);
            load();
          } catch (e) {
            message.error(e.message);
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
  const { message } = App.useApp();
  const [url, setUrl] = useState('');
  const [label, setLabel] = useState('');
  const [loading, setLoading] = useState(false);
  const fileRef = useRef();

  async function submit() {
    if (!url.trim()) return;
    setLoading(true);
    try {
      const r = await api('/admin/torrents/add-url', { method: 'POST', body: { url: url.trim(), label: label || undefined } });
      message.success(`${r.added} torrent(s) adicionado(s)`);
      setUrl('');
      onAdded();
    } catch (err) {
      message.error(err.message);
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
    <div className="addbar antd-addbar">
      <Input
        className="addbar-url"
        prefix={<Link2 size={16} className="muted" />}
        value={url}
        onChange={(e) => setUrl(e.target.value)}
        onPressEnter={submit}
        placeholder="Cola um link magnet ou URL de um .torrent (vários: um por linha)"
        onPaste={(e) => {
          const t = e.clipboardData.getData('text');
          if (/^magnet:/i.test(t.trim())) { e.preventDefault(); setUrl(t.trim()); }
        }}
        suffix={!url ? <Button size="small" type="text" onClick={paste}>Colar</Button> : null}
      />
      <Input className="addbar-label" placeholder="Label (opcional)" value={label} onChange={(e) => setLabel(e.target.value)} onPressEnter={submit} />
      <Button type="primary" icon={<Plus size={16} />} loading={loading} disabled={!url.trim()} onClick={submit}>Adicionar</Button>
      <Button icon={<Upload size={16} />} onClick={() => fileRef.current.click()}>.torrent</Button>
      <input ref={fileRef} type="file" accept=".torrent,application/x-bittorrent" multiple hidden onChange={(e) => { onFiles(e.target.files); e.target.value = ''; }} />
    </div>
  );
}

function torrentColumns({ busy, act, onImport, onRemove }) {
  return [
    {
      title: 'Nome', key: 'name', mobile: true,
      render: (_, t) => (
        <div className="t-name-text">
          <div className="t-title" title={t.name}>{t.name}</div>
          <div className="t-meta">
            <span>{formatBytes(t.size)}</span>
            {t.label && <Tag>{t.label}</Tag>}
            <span>{timeAgo(t.addedOn)}</span>
            {(t.peersConnected > 0 || t.seedsConnected > 0) && <span title="seeds / peers ligados"><Users size={12} /> {t.seedsConnected}/{t.peersConnected}</span>}
            {t.ratio > 0 && <span title="ratio">R {t.ratio.toFixed(2)}</span>}
            {t.mediaId && <Tag color="success" className="antd-tag-icon"><Library size={11} /> Na biblioteca</Tag>}
          </div>
        </div>
      ),
    },
    {
      title: 'Estado', key: 'state', width: 150,
      render: (_, t) => {
        const st = STATE[t.state] || { label: t.state, tone: 'muted' };
        return (
          <>
            <Tag color={TONE[st.tone]} title={t.status}>{st.label}</Tag>
            {t.state === 'error' && <div className="status-msg" title={t.status}>{t.status.replace(/^Error:\s*/i, '')}</div>}
          </>
        );
      },
    },
    {
      title: 'Progresso', key: 'progress', width: 190, mobile: true, mobileWidth: 112,
      render: (_, t) => {
        const done = t.progress >= 100;
        const color = t.state === 'error' ? '#ff4d5e' : done ? undefined : t.state === 'paused' || t.state === 'stopped' ? '#5b6270' : BLUE;
        return (
          <div className="job-prog">
            <Progress percent={Math.min(100, t.progress)} showInfo={false} size="small" status={done ? 'success' : 'normal'} strokeColor={color} />
            <span className="mono small">{done ? <CheckCircle2 size={15} className="ok" /> : `${t.progress.toFixed(1)}%`}</span>
          </div>
        );
      },
    },
    {
      title: 'Velocidade', key: 'speed', width: 120,
      render: (_, t) => (
        <div className="speeds mono small">
          <span className={t.downloadSpeed ? 'down' : 'muted'}><ArrowDown size={12} />{formatSpeed(t.downloadSpeed)}</span>
          <span className={t.uploadSpeed ? 'up' : 'muted'}><ArrowUp size={12} />{formatSpeed(t.uploadSpeed)}</span>
        </div>
      ),
    },
    { title: 'ETA', key: 'eta', width: 90, render: (_, t) => <span className="mono small">{t.progress >= 100 ? '—' : formatEta(t.eta)}</span> },
    {
      title: '', detailTitle: 'Ações', key: 'actions', width: 220, align: 'right',
      render: (_, t) => {
        const b = busy[t.hash];
        const running = ['downloading', 'seeding', 'checking', 'queued', 'queued_seed'].includes(t.state);
        const done = t.progress >= 100;
        return (
          <span className="row-actions">
            {t.state === 'error' ? (
              /can.?t open \.?torrent|torrent file|no such file/i.test(t.status || '') ? (
                <Tooltip title="O uTorrent perdeu o .torrent: volta a pô-lo na mesma pasta e verifica o que já está descarregado (não descarrega outra vez)">
                  <Button size="small" className="btn-antd-warn" loading={!!b} icon={<Zap size={14} />} onClick={() => act(t.hash, 'readd', 'A voltar a pôr no uTorrent e a verificar os ficheiros…')}>Recuperar</Button>
                </Tooltip>
              ) : (
                <Tooltip title="Parar → verificar → iniciar">
                  <Button size="small" className="btn-antd-warn" loading={!!b} icon={<Zap size={14} />} onClick={() => act(t.hash, 'resume', 'A retomar…')}>Retomar</Button>
                </Tooltip>
              )
            ) : running ? (
              <Button type="text" size="small" loading={!!b} icon={<Pause size={16} />} onClick={() => act(t.hash, 'pause')} title="Pausar" />
            ) : (
              <Button type="text" size="small" loading={!!b} icon={<Play size={16} />} onClick={() => act(t.hash, t.state === 'paused' ? 'unpause' : 'start')} title="Iniciar" />
            )}
            <Button type="text" size="small" disabled={!!b} icon={<RotateCcw size={16} />} onClick={() => act(t.hash, 'recheck', 'A verificar ficheiros')} title="Verificar ficheiros" />
            <Button type="text" size="small" className="btn-antd-accent" disabled={!done} icon={<FolderInput size={16} />} onClick={() => onImport(t)} title={done ? 'Guardar na biblioteca' : 'Disponível quando terminar'} />
            <Button type="text" size="small" danger icon={<Trash2 size={16} />} onClick={() => onRemove(t)} title="Remover" />
          </span>
        );
      },
    },
  ];
}

/**
 * Ficheiros do torrent. Cada um pode ser descarregado ou não (prioridade 0 no uTorrent):
 * ex.: temporada inteira só para ter o episódio que falta → "Só este" ou "Só os que me faltam".
 */
function FilesPanel({ hash }) {
  const { message } = App.useApp();
  const toast = (text, kind) => (kind === 'error' ? message.error(text) : kind === 'info' ? message.info(text) : message.success(text));
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api(`/admin/torrents/${hash}`).then(setD).catch((e) => setErr(e.message)), [hash]);
  useEffect(() => { load(); }, [load]);
  if (err) return <div className="files-panel muted">{err}</div>;
  if (!d) return <div className="files-panel"><Spin size="small" /></div>;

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
        {busy && <Spin size="small" />}
        <Button size="small" disabled={busy} onClick={() => apply(Object.fromEntries(d.files.map((f) => [f.index, 2])), 'Vai descarregar todos os ficheiros')}>Descarregar todos</Button>
        {series && d.library?.length > 0 && missingKeys.size > 0 && missingKeys.size < new Set(d.files.filter((f) => f.isVideo && f.episode != null).map(epKey)).size && (
          <Button size="small" type="primary" disabled={busy} onClick={() => onlyEpisodes(missingKeys, `Só os ${missingKeys.size} episódio(s) que faltam na biblioteca`)}>
            Só os que me faltam ({missingKeys.size})
          </Button>
        )}
        <span className="small muted">Desmarca o que não queres: o uTorrent deixa de o descarregar (o que já veio fica).</span>
      </div>
      <ul className="files">
        {d.files.map((f) => {
          const Icon = f.isVideo ? FileVideo : f.isSubtitle ? FileText : File;
          const on = f.priority !== 0;
          return (
            <li key={f.index} className={on ? '' : 'skipped'}>
              <Checkbox className="file-cb" checked={on} disabled={busy} onChange={() => toggle(f)} title={on ? 'Não descarregar este ficheiro' : 'Descarregar este ficheiro'} />
              <Icon size={15} className={f.isVideo ? 'accent-text' : 'muted'} />
              <span className="file-name" title={f.name}>{f.name}</span>
              {inLib(f) && <Tag color="success" title="Este episódio já está na biblioteca">já tens</Tag>}
              {!on && <Tag>não descarrega</Tag>}
              {f.isVideo && f.episode != null && (
                <Button size="small" type="text" disabled={busy} onClick={() => onlyEpisodes(new Set([epKey(f)]), `Só S${String(f.season).padStart(2, '0')}E${String(f.episode).padStart(2, '0')}: o resto deixa de descarregar`)} title="Descarregar só este episódio (e a legenda dele)">Só este</Button>
              )}
              {f.episode != null && <Tag>S{String(f.season).padStart(2, '0')}E{String(f.episode).padStart(2, '0')}</Tag>}
              <span className="mono small muted">{formatBytes(f.size)}</span>
              <div className="file-progress"><Progress percent={Math.min(100, f.progress || 0)} showInfo={false} size="small" status={f.progress >= 100 ? 'success' : 'normal'} strokeColor={f.progress >= 100 ? undefined : BLUE} /></div>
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
      onCancel={onClose}
      title="Remover torrent"
      width={460}
      okText="Remover"
      cancelText="Cancelar"
      okButtonProps={{ danger: true, icon: <Trash2 size={15} />, loading }}
      onOk={async () => { setLoading(true); await onDone(withData); }}
    >
      <p className="muted">Vais remover <b className="text">{target?.name}</b> do uTorrent.</p>
      <Checkbox checked={withData} onChange={(e) => setWithData(e.target.checked)}>
        <div>Apagar também os ficheiros descarregados</div>
        <div className="small muted">Ficheiros já importados por hardlink/cópia continuam na biblioteca.</div>
      </Checkbox>
    </Modal>
  );
}
