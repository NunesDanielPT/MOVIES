import { useCallback, useEffect, useRef, useState } from 'react';
import { ShieldCheck, Search, RefreshCw, ArrowRight, AlertTriangle, Copy } from 'lucide-react';
import { api, timeAgo } from '../api.js';
import { Modal, Spinner, Empty, useToast } from '../components/ui.jsx';

const ENTITY = { media: 'Título', series: 'Série', torrent: 'Torrent', request: 'Pedido', user: 'Utilizador', settings: 'Definições', disk: 'Disco', search: 'Pesquisa', migration: 'Migração', logs: 'Logs', system: 'Sistema' };

export default function Audit() {
  const [items, setItems] = useState(null);
  const [facets, setFacets] = useState({ users: [], actions: [] });
  const [f, setF] = useState({ user: '', action: '', q: '' });
  const [more, setMore] = useState(true);
  const [detail, setDetail] = useState(null);
  const toast = useToast();
  const qTimer = useRef();

  const params = useCallback((extra = {}) => {
    const qs = new URLSearchParams({ limit: '100', ...extra });
    Object.entries(f).forEach(([k, v]) => v && qs.set(k, v));
    return qs;
  }, [f]);

  const load = useCallback(async () => {
    try {
      const r = await api(`/admin/audit?${params()}`);
      setItems(r);
      setMore(r.length >= 100);
    } catch (e) { toast(e.message, 'error'); }
  }, [params, toast]);

  useEffect(() => { api('/admin/audit/facets').then(setFacets).catch(() => {}); }, []);
  useEffect(() => {
    clearTimeout(qTimer.current);
    qTimer.current = setTimeout(load, f.q ? 300 : 0);
  }, [load, f.q]);

  async function loadMore() {
    const r = await api(`/admin/audit?${params({ before: items[items.length - 1].id })}`);
    setItems((l) => [...l, ...r]);
    setMore(r.length >= 100);
  }

  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Auditoria</h1>
          <p className="muted">Cada passo dado no painel de administração: quem, quando, o quê e o que mudou (antes → depois).</p>
        </div>
      </div>

      <div className="toolbar">
        <select className="input w-sort" value={f.user} onChange={set('user')}>
          <option value="">Todos os utilizadores</option>
          {facets.users.map((u) => <option key={u} value={u}>{u}</option>)}
        </select>
        <select className="input w-action" value={f.action} onChange={set('action')}>
          <option value="">Todas as ações</option>
          {facets.actions.map((a) => <option key={a.action} value={a.action}>{a.label} ({a.n})</option>)}
        </select>
        <div className="search"><Search size={16} /><input placeholder="Título, utilizador, resumo…" value={f.q} onChange={set('q')} /></div>
        <button className="icon-btn" onClick={load} title="Atualizar"><RefreshCw size={16} /></button>
      </div>

      <div className="card table-card">
        {!items ? <div className="loading-block"><Spinner size={22} /></div> : items.length === 0 ? (
          <Empty icon={ShieldCheck} title="Sem registos">As ações feitas no painel aparecem aqui.</Empty>
        ) : (
          <table className="table audit-table">
            <thead><tr><th className="w-time">Quando</th><th>Utilizador</th><th>Ação</th><th>Sobre</th><th>Resumo</th><th className="w-status-s">Resultado</th></tr></thead>
            <tbody>
              {items.map((a) => (
                <tr key={a.id} className={a.ok ? '' : 'row-error'} onClick={() => setDetail(a)}>
                  <td className="small"><div>{new Date(a.ts).toLocaleString('pt-PT')}</div><div className="muted">{timeAgo(a.ts)}</div></td>
                  <td className="small"><b>{a.username || '—'}</b>{a.ip && <div className="muted mono">{a.ip}</div>}</td>
                  <td><div className="small"><b>{a.label}</b></div><span className="mono small muted">{a.action}</span></td>
                  <td className="small">{a.entity_type && <span className="tag">{ENTITY[a.entity_type] || a.entity_type}</span>} {a.entity_name || <span className="mono muted">{a.entity_id || ''}</span>}</td>
                  <td className="small audit-sum">
                    {a.summary && <div className="ellipsis" title={a.summary}>{a.summary}</div>}
                    {a.changes?.changes?.length > 0 && <div className="muted ellipsis">{a.changes.changes.slice(0, 3).map((c) => c.field).join(', ')}{a.changes.changes.length > 3 ? '…' : ''} alterado(s)</div>}
                  </td>
                  <td>{a.ok ? <span className="pill pill-success">{a.status || 'ok'}</span> : <span className="pill pill-error">{a.status || 'erro'}</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {items && more && <div className="center mt"><button className="btn btn-ghost" onClick={loadMore}>Carregar mais</button></div>}
      {detail && <AuditDetail a={detail} onClose={() => setDetail(null)} />}
    </div>
  );
}

function show(v) {
  if (v === null || v === undefined || v === '') return <span className="muted">—</span>;
  if (typeof v === 'object') return <span className="mono small break">{JSON.stringify(v)}</span>;
  return <span className="break">{String(v)}</span>;
}

function AuditDetail({ a, onClose }) {
  const toast = useToast();
  const changes = a.changes?.changes;
  const copy = () => navigator.clipboard?.writeText(JSON.stringify(a, null, 2)).then(() => toast('Copiado', 'info'));
  return (
    <Modal open onClose={onClose} size="lg" title={a.label} subtitle={`${new Date(a.ts).toLocaleString('pt-PT')} · ${a.username || '—'}${a.ip ? ` · ${a.ip}` : ''} · ${a.action}`}>
      <div className="kv">
        <div className="kv-row"><span className="kv-k">Sobre</span><span className="kv-v">{ENTITY[a.entity_type] || a.entity_type || '—'} {a.entity_name && <b>{a.entity_name}</b>} {a.entity_id && <span className="mono small muted">{a.entity_id}</span>}</span></div>
        {a.summary && <div className="kv-row"><span className="kv-k">Resumo</span><span className="kv-v">{a.summary}</span></div>}
        <div className="kv-row"><span className="kv-k">Resultado</span><span className="kv-v">{a.ok ? <span className="ok">sucesso ({a.status || 200})</span> : <span className="err"><AlertTriangle size={13} />falhou ({a.status})</span>}</span></div>
      </div>

      {changes?.length > 0 && (
        <>
          <div className="section-label mt">O que mudou</div>
          <table className="table changes">
            <thead><tr><th>Campo</th><th>Antes</th><th /><th>Depois</th></tr></thead>
            <tbody>
              {changes.map((c) => (
                <tr key={c.field}><td className="mono small"><b>{c.field}</b></td><td className="small chg-before">{show(c.before)}</td><td><ArrowRight size={14} className="muted" /></td><td className="small chg-after">{show(c.after)}</td></tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      {a.changes && !changes && (a.changes.before || a.changes.after) && (
        <>
          <div className="section-label mt">Dados</div>
          <pre className="pre">{JSON.stringify(a.changes, null, 2)}</pre>
        </>
      )}
      {a.meta && (
        <>
          <div className="section-label mt">Pedido (body / query / resultado)</div>
          <div className="pre-wrap"><button className="icon-btn pre-copy" onClick={copy} title="Copiar tudo"><Copy size={13} /></button><pre className="pre">{JSON.stringify(a.meta, null, 2)}</pre></div>
        </>
      )}
    </Modal>
  );
}
