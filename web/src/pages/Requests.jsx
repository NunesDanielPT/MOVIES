import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Search, Check, Clock, X, Plus, Film } from 'lucide-react';
import { api } from '../api.js';
import { useStore } from '../store.jsx';

const STATUS = {
  pending: { label: 'Pendente', icon: Clock, cls: 'st-pending' },
  approved: { label: 'Aprovado — a caminho', icon: Check, cls: 'st-approved' },
  done: { label: 'Disponível', icon: Check, cls: 'st-done' },
  rejected: { label: 'Recusado', icon: X, cls: 'st-rejected' },
};

export default function Requests() {
  const [params] = useSearchParams();
  const { notify } = useStore();
  const [q, setQ] = useState(params.get('q') || '');
  const [type, setType] = useState('');
  const [results, setResults] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [mine, setMine] = useState([]);

  const loadMine = () => api('/me/requests').then(setMine).catch(() => {});
  useEffect(() => { loadMine(); if (q) search(); /* eslint-disable-next-line */ }, []);

  async function search(e) {
    e?.preventDefault();
    if (!q.trim()) return;
    setLoading(true);
    setError('');
    try {
      setResults(await api(`/requests/search?q=${encodeURIComponent(q)}${type ? `&type=${type}` : ''}`));
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function request(r) {
    try {
      await api('/requests', { method: 'POST', body: { imdbid: r.imdbid, title: r.title, year: r.year, type: r.type, poster: r.poster } });
      notify(`Pedido enviado: ${r.title}`);
      setResults((list) => list.map((x) => (x.imdbid === r.imdbid ? { ...x, requested: 'pending' } : x)));
      loadMine();
    } catch (err) {
      notify(err.message);
    }
  }

  async function cancel(r) {
    await api(`/me/requests/${r.id}`, { method: 'DELETE' }).catch(() => {});
    loadMine();
  }

  return (
    <main className="page">
      <div className="page-top"><h1>Pedir um título</h1></div>
      <p className="muted lead">Não encontras o que queres ver? Procura e faz o pedido — o administrador é avisado.</p>

      <form className="req-search" onSubmit={search}>
        <div className="req-input"><Search size={20} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nome do filme ou série" autoFocus /></div>
        <select className="select" value={type} onChange={(e) => setType(e.target.value)}>
          <option value="">Filmes e séries</option>
          <option value="movies">Só filmes</option>
          <option value="series">Só séries</option>
        </select>
        <button className="btn btn-red btn-lg" disabled={loading}>{loading ? 'A procurar…' : 'Procurar'}</button>
      </form>
      {error && <div className="page-msg small"><p>{error}</p></div>}

      {results && (
        results.length === 0 ? <p className="muted">Sem resultados.</p> : (
          <div className="req-results">
            {results.map((r) => (
              <div key={r.imdbid} className="req-card">
                {r.poster ? <img src={r.poster} alt="" loading="lazy" /> : <div className="art art-fallback"><Film size={28} /></div>}
                <div className="req-card-body">
                  <div className="req-title">{r.title}</div>
                  <div className="small muted">{r.year} · {r.type === 'series' ? 'Série' : 'Filme'}</div>
                  {r.available ? <span className="req-chip st-done"><Check size={13} />Já disponível</span>
                    : r.requested ? <span className={`req-chip ${STATUS[r.requested]?.cls}`}>{STATUS[r.requested]?.label}</span>
                      : <button className="btn btn-white btn-sm" onClick={() => request(r)}><Plus size={15} />Pedir</button>}
                </div>
              </div>
            ))}
          </div>
        )
      )}

      {mine.length > 0 && (
        <section className="my-requests">
          <h2 className="row-title">Os meus pedidos</h2>
          {mine.map((r) => {
            const st = STATUS[r.status] || STATUS.pending;
            return (
              <div key={r.id} className="my-req">
                {r.poster ? <img src={r.poster} alt="" /> : <div className="art art-fallback sm"><Film size={16} /></div>}
                <div className="grow">
                  <b>{r.title}</b> <span className="muted">{r.year}</span>
                  {r.admin_note && <div className="small muted">“{r.admin_note}”</div>}
                </div>
                <span className={`req-chip ${st.cls}`}><st.icon size={13} />{st.label}</span>
                {r.status === 'pending' && <button className="round" onClick={() => cancel(r)} title="Cancelar pedido"><X size={15} /></button>}
              </div>
            );
          })}
        </section>
      )}
    </main>
  );
}
