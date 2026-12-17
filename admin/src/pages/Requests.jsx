import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Inbox, Check, X, CheckCheck, Trash2, ExternalLink, Library, Network, Clock, AlertTriangle, ChevronDown, ChevronUp, RefreshCw, Star, Sparkles } from 'lucide-react';
import TorrentGroups from '../components/TorrentGroups.jsx';
import { existsFor } from '../components/Availability.jsx';
import { api, timeAgo } from '../api.js';
import { Segmented, Spinner, Empty, useToast, useConfirm, Poster } from '../components/ui.jsx';
import { useDownloadTarget } from '../components/DownloadTarget.jsx';

const STATUS = {
  pending: { label: 'Pendente', tone: 'warn' },
  approved: { label: 'Aprovado', tone: 'info' },
  done: { label: 'Disponível', tone: 'success' },
  rejected: { label: 'Recusado', tone: 'muted' },
};

export default function Requests() {
  const toast = useToast();
  const pickTarget = useDownloadTarget();
  const confirm = useConfirm();
  const [filter, setFilter] = useState('pending');
  const [items, setItems] = useState(null);
  const [checks, setChecks] = useState({}); // id → resultado da verificação de torrents
  const [checking, setChecking] = useState(false);
  const [open, setOpen] = useState(null);

  // sempre que a página carrega: verifica se já há torrents para os pedidos em aberto
  const check = useCallback(async (list, fresh = false) => {
    const ids = (list || []).filter((r) => r.status === 'pending' || r.status === 'approved').map((r) => r.id);
    if (!ids.length) return;
    setChecking(true);
    try {
      const r = await api('/admin/requests/check', { method: 'POST', body: { ids, fresh } });
      setChecks((c) => ({ ...c, ...r.results }));
      // a verificação também atualiza o pedido com os dados do IMDb
      setItems((l) => l && l.map((x) => (r.results[x.id]?.imdb?.request ? { ...x, ...r.results[x.id].imdb.request, imdb_checked_at: r.results[x.id].imdb.checkedAt } : x)));
      const upd = Object.values(r.results).filter((x) => x.imdb?.updated).length;
      if (fresh || upd) toast(`${ids.length} pedido(s) verificados${upd ? ` · ${upd} atualizado(s) com o IMDb` : ''}`);
    } catch (e) {
      toast(`Verificação de torrents: ${e.message}`, 'error');
    } finally {
      setChecking(false);
    }
  }, [toast]);

  const load = useCallback(() => {
    api(`/admin/requests${filter === 'all' ? '' : `?status=${filter}`}`)
      .then((list) => { setItems(list); check(list); })
      .catch((e) => toast(e.message, 'error'));
  }, [filter, toast, check]);

  async function download(rq, t) {
    const dup = existsFor({ type: rq.type, inLibrary: rq.in_library, network: (rq.in_network || []).map((server) => ({ server, seasons: {} })) }, t);
    if (dup && rq.type !== 'series' && !(await confirm({ title: 'Já existe', message: `${dup} Descarregar na mesma?`, confirmLabel: 'Descarregar na mesma' }))) return;
    const peer = await pickTarget({ title: `${rq.title}${t.quality ? ` · ${t.quality}` : ''}` });
    if (peer === null) return;
    try {
      const res = await api('/admin/discover/download', {
        method: 'POST',
        body: {
          peer: peer || undefined,
          magnet: t.magnet || undefined, url: t.magnet ? undefined : t.download,
          label: rq.type === 'series' ? 'Séries' : 'Filmes', requestId: rq.id,
          meta: { type: rq.type, imdbid: rq.imdbid, title: rq.title, year: rq.year, poster: rq.poster, ...(checks[rq.id]?.meta || {}) },
        },
      });
      toast(`${rq.title}${t.quality ? ` (${t.quality})` : ''} enviado para o uTorrent${res.peer ? ` de ${res.peer}` : ''} — pedido aprovado`);
      setChecks((c) => ({ ...c, [rq.id]: { ...c[rq.id], torrents: c[rq.id].torrents.map((x) => (x === t ? { ...x, inClient: true } : x)) } }));
      setItems((l) => l.map((x) => (x.id === rq.id && x.status === 'pending' ? { ...x, status: 'approved' } : x)));
    } catch (e) { toast(e.message, 'error'); }
  }

  useEffect(() => { setItems(null); load(); }, [load]);

  async function setStatus(r, status) {
    try {
      await api(`/admin/requests/${r.id}`, { method: 'PUT', body: { status } });
      window.dispatchEvent(new Event('movies:requests-changed'));
      toast(`"${r.title}" → ${STATUS[status].label.toLowerCase()}`);
      load();
    } catch (e) { toast(e.message, 'error'); }
  }

  async function remove(r) {
    try {
      await api(`/admin/requests/${r.id}`, { method: 'DELETE' });
      load();
    } catch (e) { toast(e.message, 'error'); }
  }

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Pedidos</h1>
          <p className="muted">Títulos que os utilizadores pediram no site.</p>
        </div>
      </div>

      <div className="toolbar">
        <button className="btn btn-ghost btn-sm" onClick={() => check(items, true)} disabled={checking || !items} title="Ao abrir a página usa torrents com até 15 min e dados do IMDb com até 6 h; este botão pergunta de novo ao IMDb e às APIs de torrents">{checking ? <Spinner size={14} /> : <RefreshCw size={14} />}Verificar IMDb e torrents</button>
        <Segmented
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'pending', label: 'Pendentes' },
            { value: 'approved', label: 'Aprovados' },
            { value: 'done', label: 'Disponíveis' },
            { value: 'rejected', label: 'Recusados' },
            { value: 'all', label: 'Todos' },
          ]}
        />
      </div>

      {!items ? <div className="loading-block"><Spinner size={22} /></div> : items.length === 0 ? (
        <div className="card"><Empty icon={Inbox} title="Sem pedidos">Quando alguém pedir um filme ou série, aparece aqui.</Empty></div>
      ) : (
        <div className="request-list">
          {items.map((r) => {
            const st = STATUS[r.status];
            return (
              <div key={r.id} className="card request">
                <Poster src={r.poster} alt={r.title} className="poster-sm" />
                <div className="grow">
                  <div className="request-title">
                    <b>{r.title}</b> <span className="muted">{r.years || r.year || ''}</span>
                    <span className="tag">{r.type === 'series' ? 'Série' : 'Filme'}</span>
                    <span className={`pill pill-${st.tone}`}><span className="pill-dot" />{st.label}</span>
                    {r.in_library && <span className="tag tag-success"><Library size={11} />Já na biblioteca</span>}
                    {r.in_network?.length > 0 && <span className="tag tag-info" title={r.in_network.join(', ')}><Network size={11} />Na rede · {r.in_network.join(', ')}</span>}
                  </div>
                  <div className="small muted request-meta">
                    <span className="avatar avatar-xs" style={{ background: r.color || '#555' }}>{(r.display_name || r.username || '?').slice(0, 1).toUpperCase()}</span>
                    {r.display_name || r.username || 'utilizador apagado'} · <Clock size={12} /> {timeAgo(r.created_at)}
                    {r.imdbid && <a className="link" href={`https://www.imdb.com/title/${r.imdbid}/`} target="_blank" rel="noreferrer">{r.imdbid} <ExternalLink size={11} /></a>}
                  </div>
                  <ImdbInfo r={r} c={checks[r.id]} />
                  {r.note && <p className="small request-note">“{r.note}”</p>}
                  {(r.status === 'pending' || r.status === 'approved') && (
                    <TorrentCheck r={r} c={checks[r.id]} checking={checking} open={open === r.id} onToggle={() => setOpen(open === r.id ? null : r.id)} onDownload={download} />
                  )}
                </div>
                <div className="row-actions">
                  {r.status === 'pending' && <button className="btn btn-sm btn-ghost" onClick={() => setStatus(r, 'approved')}><Check size={14} />Aprovar</button>}
                  {r.status !== 'done' && <button className="btn btn-sm btn-ghost" onClick={() => setStatus(r, 'done')}><CheckCheck size={14} />Disponível</button>}
                  {r.status !== 'rejected' && r.status !== 'done' && <button className="btn btn-sm btn-ghost" onClick={() => setStatus(r, 'rejected')}><X size={14} />Recusar</button>}
                  <Link className="btn btn-sm btn-ghost" to="/torrents">Torrents</Link>
                  <button className="icon-btn danger" onClick={() => remove(r)} title="Apagar pedido"><Trash2 size={15} /></button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function TorrentCheck({ r, c, checking, open, onToggle, onDownload }) {
  if (!c) return <div className="req-check small muted">{checking ? <><Spinner size={12} />A procurar torrents…</> : null}</div>;
  if (!c.count) {
    return (
      <div className="req-check small muted">
        <span className="dot-grey" />Ainda sem torrents{c.errors?.length ? '' : ' nas fontes configuradas'}
        {c.cached && <span className="muted">· verificado {timeAgo(c.checkedAt)}</span>}
        {c.errors?.length > 0 && <span className="err"><AlertTriangle size={12} />{c.errors.join(' · ')}</span>}
      </div>
    );
  }
  return (
    <div className="req-check-wrap">
      <button className="req-check found small" onClick={onToggle}>
        <span className="dot-green" /><b>{c.count} torrent(s) disponíve{c.count === 1 ? 'l' : 'is'}</b>
        <span className="muted">· {[...new Set(c.torrents.map((t) => t.source))].sort((a, b) => (/^yts/i.test(a) ? -1 : /^yts/i.test(b) ? 1 : 0)).join(', ')}</span>
        {c.cached && <span className="muted">· {timeAgo(c.checkedAt)}</span>}
        {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
      </button>
      {open && <TorrentGroups torrents={c.torrents} onDownload={(t) => onDownload(r, t)} />}
    </div>
  );
}

function ImdbInfo({ r, c }) {
  const im = c?.imdb;
  if (!r.imdbrating && !r.genre && !r.plot && !r.stars && !im) return null;
  return (
    <div className="req-imdb small">
      <div className="req-imdb-line">
        {r.imdbrating && <span className="imdb-r"><Star size={12} fill="currentColor" />{String(r.imdbrating).split('/')[0]}</span>}
        {r.genre && <span>{r.genre}</span>}
        {r.stars && <span className="muted ellipsis" title={r.stars}>{r.stars}</span>}
        {im?.updated && <span className="tag tag-success" title={`Alterado: ${im.changed.join(', ')}`}><Sparkles size={11} />Atualizado do IMDb</span>}
        {im?.error && <span className="err"><AlertTriangle size={12} />IMDb: {im.error}</span>}
        {r.imdb_checked_at && !im?.error && <span className="muted">IMDb verificado {timeAgo(r.imdb_checked_at)}</span>}
      </div>
      {r.plot && <p className="req-plot muted">{r.plot}</p>}
    </div>
  );
}
