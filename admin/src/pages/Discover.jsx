import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Search, Film, Tv, Download, Check, Star, Library, Magnet, Users, Settings as Cog, Copy, Inbox, AlertTriangle, ChevronDown, ChevronUp,
} from 'lucide-react';
import { api } from '../api.js';
import { Segmented, Spinner, Empty, useToast, Poster } from '../components/ui.jsx';

/**
 * Pesquisa unificada: IMDb → para cada título, torrents nas fontes configuradas
 * (filmes: API YTS por IMDb ID + Torznab; séries: Torznab). Sem torrents → adicionar aos pedidos.
 */
export default function Discover() {
  const toast = useToast();
  const [q, setQ] = useState('');
  const [type, setType] = useState('all');
  const [season, setSeason] = useState('');
  const [episode, setEpisode] = useState('');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function search(e) {
    e?.preventDefault();
    if (!q.trim()) return;
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({ q: q.trim() });
      if (type !== 'all') qs.set('type', type);
      if (season) qs.set('season', season);
      if (episode) qs.set('episode', episode);
      setData(await api(`/admin/discover/search?${qs}`));
    } catch (err) {
      setError(err.message);
      setData(null);
    } finally {
      setLoading(false);
    }
  }

  const update = (imdbid, patch) => setData((d) => ({ ...d, results: d.results.map((r) => (r.imdbid === imdbid ? { ...r, ...patch } : r)) }));

  async function download(item, t) {
    try {
      await api('/admin/discover/download', {
        method: 'POST',
        body: {
          magnet: t.magnet || undefined,
          url: t.magnet ? undefined : t.download,
          label: item.type === 'series' ? 'Séries' : 'Filmes',
          requestId: item.request?.id,
          meta: {
            type: item.type, imdbid: item.imdbid, title: item.title, year: item.year, imdbrating: item.imdbrating,
            poster: item.poster, genre: item.genre, plot: item.plot, season: season || null,
          },
        },
      });
      update(item.imdbid, { torrents: item.torrents.map((x) => (x === t ? { ...x, inClient: true } : x)) });
      toast(`${item.title}${t.quality ? ` (${t.quality})` : ''} enviado para o uTorrent`);
    } catch (err) { toast(err.message, 'error'); }
  }

  async function addRequest(item) {
    try {
      const r = await api('/admin/requests', { method: 'POST', body: { imdbid: item.imdbid, title: item.title, year: item.year, type: item.type, poster: item.poster } });
      window.dispatchEvent(new Event('movies:requests-changed'));
      update(item.imdbid, { request: { id: r.id, status: 'pending' } });
      toast(r.existing ? 'Já estava nos pedidos' : `${item.title} adicionado aos pedidos`);
    } catch (err) { toast(err.message, 'error'); }
  }

  const noSources = data && !data.sources.yts && !data.sources.torznab;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Procurar</h1>
          <p className="muted">Procura no IMDb e, para cada título, vai buscar os torrents às fontes certas — filmes à API YTS (pelo IMDb ID) e ao Torznab, séries ao Torznab. Sem torrents? Adiciona aos pedidos.</p>
        </div>
      </div>

      <form className="discover-bar" onSubmit={search}>
        <div className="search grow"><Search size={16} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nome do filme ou série, ou tt1234567" autoFocus /></div>
        <Segmented
          value={type}
          onChange={setType}
          options={[{ value: 'all', label: 'Tudo' }, { value: 'movies', label: 'Filmes', icon: Film }, { value: 'series', label: 'Séries', icon: Tv }]}
        />
        {type !== 'movies' && <>
          <input className="input w-num" value={season} onChange={(e) => setSeason(e.target.value.replace(/\D/g, ''))} placeholder="Temp." title="Temporada (séries)" />
          <input className="input w-num" value={episode} onChange={(e) => setEpisode(e.target.value.replace(/\D/g, ''))} placeholder="Ep." title="Episódio (séries)" />
        </>}
        <button className="btn btn-primary" disabled={loading || !q.trim()}>{loading ? <Spinner /> : <Search size={16} />}Procurar</button>
      </form>

      {error && <div className="alert alert-error"><AlertTriangle size={16} />{error}</div>}
      {noSources && (
        <div className="alert alert-warn"><Cog size={16} />Nenhuma fonte de torrents configurada. <Link className="link" to="/definicoes">Definições → Fontes de torrents</Link></div>
      )}

      {loading && <div className="loading-block"><Spinner size={22} /><p className="small muted">A procurar no IMDb e nas fontes de torrents…</p></div>}

      {!loading && data && (data.results.length === 0
        ? <div className="card"><Empty icon={Search} title="Nada encontrado no IMDb">Experimenta outro nome ou o IMDb ID (tt…).</Empty></div>
        : <div className="results">{data.results.map((item) => <ResultCard key={item.imdbid} item={item} onDownload={download} onRequest={addRequest} />)}</div>)}
    </div>
  );
}

const REQ_LABEL = { pending: 'Nos pedidos (pendente)', approved: 'Pedido aprovado', done: 'Pedido concluído', rejected: 'Pedido recusado' };

function ResultCard({ item, onDownload, onRequest }) {
  const toast = useToast();
  const [all, setAll] = useState(false);
  const shown = all ? item.torrents : item.torrents.slice(0, 6);
  const copy = (t) => navigator.clipboard?.writeText(t.magnet).then(() => toast('Magnet copiado', 'info')).catch(() => {});

  return (
    <section className="card result">
      <div className="result-poster"><Poster src={item.poster} alt={item.title} /></div>
      <div className="result-body">
        <div className="result-head">
          <div>
            <h3>{item.title} <span className="muted">{item.years || item.year || ''}</span></h3>
            <div className="result-meta small muted">
              <span className="tag">{item.type === 'series' ? 'Série' : 'Filme'}</span>
              <a className="link mono" href={`https://www.imdb.com/title/${item.imdbid}/`} target="_blank" rel="noreferrer">{item.imdbid}</a>
              {item.imdbrating && <span className="imdb-r"><Star size={12} fill="currentColor" />{item.imdbrating.split('/')[0]}</span>}
              {item.genre && <span>{item.genre}</span>}
              {item.stars && <span className="ellipsis">{item.stars}</span>}
            </div>
          </div>
          <div className="result-flags">
            {item.inLibrary && <span className="tag tag-success"><Library size={11} />Na biblioteca</span>}
            {item.request && <span className="tag tag-warn"><Inbox size={11} />{REQ_LABEL[item.request.status] || 'Nos pedidos'}</span>}
          </div>
        </div>

        {item.torrents.length === 0 ? (
          <div className="no-torrents">
            <span className="muted">Sem torrents disponíveis{item.errors.length ? '' : ' nas fontes configuradas'}.</span>
            {item.request
              ? <span className="small muted">Já está nos pedidos — a página Pedidos verifica de novo sempre que a abres.</span>
              : <button className="btn btn-sm btn-primary" onClick={() => onRequest(item)}><Inbox size={14} />Adicionar aos pedidos</button>}
          </div>
        ) : (
          <div className="torrent-list">
            {shown.map((t, i) => (
              <div key={(t.hash || t.title) + i} className="torrent-row">
                <span className="tag">{t.source}</span>
                {t.quality && <span className="q-badge">{t.quality}</span>}
                <span className="grow ellipsis small" title={t.title}>{t.title}{t.codec ? ` · ${t.codec}` : ''}</span>
                <span className="mono small muted">{t.sizeText}</span>
                <span className={`mono small ${t.seeds > 10 ? 'ok' : t.seeds > 0 ? '' : 'err'}`} title="seeds"><Users size={12} />{t.seeds >= 0 ? t.seeds : '?'}</span>
                {t.magnet && <button className="icon-btn" onClick={() => copy(t)} title="Copiar magnet"><Copy size={14} /></button>}
                {t.inClient
                  ? <span className="pill pill-success"><Check size={12} />No uTorrent</span>
                  : <button className="btn btn-sm btn-primary" onClick={() => onDownload(item, t)}>{t.magnet ? <Magnet size={13} /> : <Download size={13} />}Descarregar</button>}
              </div>
            ))}
            {item.torrents.length > 6 && (
              <button className="btn btn-sm btn-ghost" onClick={() => setAll((v) => !v)}>
                {all ? <><ChevronUp size={14} />Mostrar menos</> : <><ChevronDown size={14} />Mais {item.torrents.length - 6} torrents</>}
              </button>
            )}
          </div>
        )}
        {item.errors.length > 0 && <div className="small err result-err"><AlertTriangle size={13} />{item.errors.join(' · ')}</div>}
      </div>
    </section>
  );
}
