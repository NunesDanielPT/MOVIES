import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Search, Film, Tv, Download, Check, Star, Library, Magnet, Users, Settings as Cog, Copy, X } from 'lucide-react';
import { api, formatBytes, timeAgo } from '../api.js';
import { Segmented, Spinner, Empty, useToast, Poster } from '../components/ui.jsx';

export default function Discover() {
  const [tab, setTab] = useState('movies');
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Procurar torrents</h1>
          <p className="muted">Filmes pela API configurada (formato YTS) e séries pelo teu indexador Torznab (Jackett/Prowlarr). Um clique envia o magnet para o uTorrent com os dados do IMDb já guardados para a importação.</p>
        </div>
      </div>
      <div className="toolbar">
        <Segmented value={tab} onChange={setTab} options={[{ value: 'movies', label: 'Filmes', icon: Film }, { value: 'series', label: 'Séries', icon: Tv }]} />
      </div>
      {tab === 'movies' ? <Movies /> : <SeriesSearch />}
    </div>
  );
}

function SourceMissing({ what, error }) {
  return (
    <div className="card">
      <Empty icon={Cog} title={`${what} não configurado`}>
        {error} <Link className="link" to="/definicoes">Abrir Definições → Fontes</Link>
      </Empty>
    </div>
  );
}

/* ---------------- Filmes (API tipo YTS) ---------------- */

function Movies() {
  const toast = useToast();
  const [q, setQ] = useState('');
  const [quality, setQuality] = useState('');
  const [sort, setSort] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(null);
  const [sent, setSent] = useState({});

  async function load(p = 1) {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({ page: p });
      if (q.trim()) qs.set('q', q.trim());
      if (quality) qs.set('quality', quality);
      if (sort) qs.set('sort', sort);
      const d = await api(`/admin/discover/movies?${qs}`);
      setData(p === 1 ? d : { ...d, items: [...(data?.items || []), ...d.items] });
      setPage(p);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(1); }, [quality, sort]);

  async function download(m, t) {
    try {
      await api('/admin/discover/download', {
        method: 'POST',
        body: {
          magnet: t.magnet,
          label: 'Filmes',
          meta: { type: 'movies', imdbid: m.imdbid, title: m.title, year: m.year, imdbrating: m.imdbrating, poster: m.poster, genre: m.genres.join(', '), plot: m.plot },
        },
      });
      setSent((s) => ({ ...s, [t.hash]: true }));
      toast(`${m.title} (${t.quality}) enviado para o uTorrent`);
    } catch (e) { toast(e.message, 'error'); }
  }

  if (error && /Configura/.test(error)) return <SourceMissing what="API de filmes" error={error} />;

  return (
    <>
      <form className="discover-bar" onSubmit={(e) => { e.preventDefault(); load(1); }}>
        <div className="search grow"><Search size={16} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Título, ator, realizador ou tt1234567 (vazio = mais recentes)" /></div>
        <select className="input w-sort" value={quality} onChange={(e) => setQuality(e.target.value)}>
          <option value="">Todas as qualidades</option>
          <option value="720p">720p</option>
          <option value="1080p">1080p</option>
          <option value="2160p">2160p (4K)</option>
          <option value="3D">3D</option>
        </select>
        <select className="input w-sort" value={sort} onChange={(e) => setSort(e.target.value)}>
          <option value="">Relevância / recentes</option>
          <option value="date_added">Adicionados</option>
          <option value="seeds">Mais seeds</option>
          <option value="rating">Rating</option>
          <option value="year">Ano</option>
          <option value="download_count">Mais descarregados</option>
        </select>
        <button className="btn btn-primary" disabled={loading}>{loading ? <Spinner /> : <Search size={16} />}Procurar</button>
      </form>
      {error && <div className="alert alert-error">{error}</div>}
      {!data ? (loading && <div className="loading-block"><Spinner size={22} /></div>) : data.items.length === 0 ? (
        <div className="card"><Empty icon={Film} title="Sem resultados" /></div>
      ) : (
        <>
          <div className="discover-grid">
            {data.items.map((m) => (
              <div key={m.id} className={`discover-card ${open === m.id ? 'open' : ''}`}>
                <button className="discover-poster" onClick={() => setOpen(open === m.id ? null : m.id)}>
                  <Poster src={m.poster} alt={m.title} />
                  {m.inLibrary && <span className="discover-flag"><Library size={12} />Na biblioteca</span>}
                  {m.imdbrating && <span className="poster-rating"><Star size={11} fill="currentColor" />{m.imdbrating.split('/')[0]}</span>}
                </button>
                <div className="poster-title ellipsis" title={m.title}>{m.title}</div>
                <div className="poster-sub">{m.year} · {m.genres.slice(0, 2).join(', ')}</div>
                <div className="discover-torrents">
                  {m.torrents.map((t) => (
                    <button
                      key={t.hash}
                      className={`q-chip ${t.inClient || sent[t.hash] ? 'done' : ''}`}
                      onClick={() => !(t.inClient || sent[t.hash]) && download(m, t)}
                      title={`${t.type || ''} ${t.codec || ''} · ${t.size} · ${t.seeds} seeds / ${t.peers} peers`}
                    >
                      {t.inClient || sent[t.hash] ? <Check size={12} /> : <Download size={12} />}
                      {t.quality}{t.type && t.type !== 'web' ? ` ${t.type}` : ''}
                      <span className="q-size">{t.size}</span>
                    </button>
                  ))}
                </div>
                {open === m.id && m.plot && <p className="small muted discover-plot">{m.plot}</p>}
              </div>
            ))}
          </div>
          {data.items.length < data.total && (
            <div className="center mt"><button className="btn btn-ghost" disabled={loading} onClick={() => load(page + 1)}>{loading ? <Spinner /> : null}Carregar mais ({data.items.length}/{data.total})</button></div>
          )}
        </>
      )}
    </>
  );
}

/* ---------------- Séries (Torznab) ---------------- */

function SeriesSearch() {
  const toast = useToast();
  const [q, setQ] = useState('');
  const [season, setSeason] = useState('');
  const [episode, setEpisode] = useState('');
  const [meta, setMeta] = useState(null);
  const [suggest, setSuggest] = useState([]);
  const [showSuggest, setShowSuggest] = useState(false);
  const [items, setItems] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState({});
  const [filter, setFilter] = useState('');
  const timer = useRef();

  // sugestões do IMDb enquanto escreves
  useEffect(() => {
    clearTimeout(timer.current);
    if (!q.trim() || meta?.title === q) { setSuggest([]); return; }
    timer.current = setTimeout(() => {
      api(`/admin/imdb/search?q=${encodeURIComponent(q)}&type=series`).then((r) => { setSuggest(r.slice(0, 6)); setShowSuggest(true); }).catch(() => {});
    }, 300);
  }, [q, meta]);

  async function search(e) {
    e?.preventDefault();
    if (!q.trim()) return;
    setShowSuggest(false);
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({ q: q.trim(), type: 'series' });
      if (season) qs.set('season', season);
      if (episode) qs.set('episode', episode);
      setItems(await api(`/admin/discover/torznab?${qs}`));
    } catch (err) {
      setError(err.message);
      setItems(null);
    } finally {
      setLoading(false);
    }
  }

  async function download(it) {
    try {
      await api('/admin/discover/download', {
        method: 'POST',
        body: {
          magnet: it.magnet || undefined,
          url: it.magnet ? undefined : it.download,
          label: 'Séries',
          meta: { type: 'series', imdbid: meta?.imdbid, title: meta?.title || q, year: meta?.year, poster: meta?.poster, season: season || null },
        },
      });
      setSent((s) => ({ ...s, [it.title]: true }));
      toast('Enviado para o uTorrent');
    } catch (err) { toast(err.message, 'error'); }
  }

  function copy(text) {
    navigator.clipboard?.writeText(text).then(() => toast('Magnet copiado', 'info')).catch(() => {});
  }

  if (error && /Configura/.test(error)) return <SourceMissing what="Indexador Torznab" error={error} />;

  const shown = (items || []).filter((x) => !filter || x.title.toLowerCase().includes(filter.toLowerCase()));

  return (
    <>
      <form className="discover-bar" onSubmit={search}>
        <div className="suggest-wrap grow">
          <div className="search">
            {meta?.poster ? <img className="suggest-thumb" src={meta.poster} alt="" /> : <Search size={16} />}
            <input value={q} onChange={(e) => { setQ(e.target.value); setMeta(null); }} onFocus={() => suggest.length && setShowSuggest(true)} placeholder="Nome da série (sugestões do IMDb)" />
            {meta && <button type="button" className="icon-btn" onClick={() => { setMeta(null); setQ(''); }}><X size={14} /></button>}
          </div>
          {showSuggest && suggest.length > 0 && (
            <div className="suggest">
              {suggest.map((s) => (
                <button type="button" key={s.imdbid} onClick={() => { setMeta(s); setQ(s.title); setShowSuggest(false); }}>
                  {s.poster ? <img src={s.poster} alt="" /> : <div className="imdb-noimg">{s.title[0]}</div>}
                  <div><b>{s.title}</b><div className="small muted">{s.years || s.year} · {s.stars}</div></div>
                </button>
              ))}
            </div>
          )}
        </div>
        <input className="input w-num" value={season} onChange={(e) => setSeason(e.target.value.replace(/\D/g, ''))} placeholder="Temp." />
        <input className="input w-num" value={episode} onChange={(e) => setEpisode(e.target.value.replace(/\D/g, ''))} placeholder="Ep." />
        <button className="btn btn-primary" disabled={loading || !q.trim()}>{loading ? <Spinner /> : <Search size={16} />}Procurar</button>
      </form>
      {meta && <p className="small muted">Metadados do IMDb ({meta.imdbid}) vão ser guardados com o torrent para pré-preencher a importação.</p>}
      {error && <div className="alert alert-error">{error}</div>}

      {items && (
        items.length === 0 ? <div className="card"><Empty icon={Tv} title="Sem resultados">Tenta sem episódio, só com a temporada, ou outro nome.</Empty></div> : (
          <>
            <div className="toolbar">
              <span className="muted small">{items.length} resultado(s), ordenados por seeds</span>
              <div className="search"><Search size={14} /><input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filtrar (1080p, x265, …)" /></div>
            </div>
            <div className="card table-card">
              <table className="table">
                <thead><tr><th>Nome</th><th className="w-speed">Tamanho</th><th className="w-eta">Seeds</th><th className="w-speed">Indexador</th><th className="w-actions" /></tr></thead>
                <tbody>
                  {shown.map((it, i) => (
                    <tr key={i}>
                      <td>
                        <div className="t-title" title={it.title}>{it.title}</div>
                        <div className="t-meta">{it.date && <span>{timeAgo(it.date)}</span>}{it.magnet ? <span><Magnet size={12} />magnet</span> : <span>.torrent</span>}</div>
                      </td>
                      <td className="mono small">{it.size ? formatBytes(it.size) : '—'}</td>
                      <td className="mono small"><span className={it.seeders > 10 ? 'ok' : it.seeders > 0 ? '' : 'err'}><Users size={12} /> {it.seeders >= 0 ? it.seeders : '?'}</span></td>
                      <td className="small muted">{it.indexer || '—'}</td>
                      <td>
                        <div className="row-actions">
                          {it.magnet && <button className="icon-btn" onClick={() => copy(it.magnet)} title="Copiar magnet"><Copy size={15} /></button>}
                          {it.inClient || sent[it.title]
                            ? <span className="pill pill-success"><Check size={12} />No uTorrent</span>
                            : <button className="btn btn-sm btn-primary" onClick={() => download(it)}><Download size={14} />Descarregar</button>}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )
      )}
    </>
  );
}
