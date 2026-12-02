import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Inbox, Check, X, CheckCheck, Trash2, ExternalLink, Library, Clock } from 'lucide-react';
import { api, timeAgo } from '../api.js';
import { Segmented, Spinner, Empty, useToast, Poster } from '../components/ui.jsx';

const STATUS = {
  pending: { label: 'Pendente', tone: 'warn' },
  approved: { label: 'Aprovado', tone: 'info' },
  done: { label: 'Disponível', tone: 'success' },
  rejected: { label: 'Recusado', tone: 'muted' },
};

export default function Requests() {
  const toast = useToast();
  const [filter, setFilter] = useState('pending');
  const [items, setItems] = useState(null);

  const load = useCallback(() => {
    api(`/admin/requests${filter === 'all' ? '' : `?status=${filter}`}`).then(setItems).catch((e) => toast(e.message, 'error'));
  }, [filter, toast]);

  useEffect(() => { setItems(null); load(); }, [load]);

  async function setStatus(r, status) {
    try {
      await api(`/admin/requests/${r.id}`, { method: 'PUT', body: { status } });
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
                    <b>{r.title}</b> <span className="muted">{r.year || ''}</span>
                    <span className="tag">{r.type === 'series' ? 'Série' : 'Filme'}</span>
                    <span className={`pill pill-${st.tone}`}><span className="pill-dot" />{st.label}</span>
                    {r.in_library && <span className="tag tag-success"><Library size={11} />Já na biblioteca</span>}
                  </div>
                  <div className="small muted request-meta">
                    <span className="avatar avatar-xs" style={{ background: r.color || '#555' }}>{(r.display_name || r.username || '?').slice(0, 1).toUpperCase()}</span>
                    {r.display_name || r.username || 'utilizador apagado'} · <Clock size={12} /> {timeAgo(r.created_at)}
                    {r.imdbid && <a className="link" href={`https://www.imdb.com/title/${r.imdbid}/`} target="_blank" rel="noreferrer">{r.imdbid} <ExternalLink size={11} /></a>}
                  </div>
                  {r.note && <p className="small request-note">“{r.note}”</p>}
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
