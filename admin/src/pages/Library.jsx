import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Film, Tv, Search, Plus, Captions, Star, Eye, Clapperboard, LayoutGrid, Rows3, Trash2, Pencil, X } from 'lucide-react';
import { api, imageUrl, timeAgo } from '../api.js';
import { Segmented, Spinner, Empty, Poster } from '../components/ui.jsx';
import MediaEditor from './MediaEditor.jsx';
import SeriesModal from './SeriesModal.jsx';
import BulkDeleteModal from '../components/BulkDeleteModal.jsx';

export default function Library() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'series' ? 'series' : 'movies';
  const [q, setQ] = useState(params.get('q') || '');
  const [sort, setSort] = useState('recent');
  const [items, setItems] = useState(null);
  const [editing, setEditing] = useState(null); // id | 'new'
  const [series, setSeries] = useState(null);
  const [bust, setBust] = useState(Date.now());
  const [view, setView] = useState(() => { try { return localStorage.getItem('movies.admin.libview') || 'grid'; } catch { return 'grid'; } });
  const [selected, setSelected] = useState(new Set());
  const [deleting, setDeleting] = useState(null);

  const changeView = (v) => { setView(v); setSelected(new Set()); try { localStorage.setItem('movies.admin.libview', v); } catch { /* */ } };
  const keyOf = (it) => (tab === 'movies' ? it.id : it.name);
  const toggle = (k) => setSelected((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });
  const allSelected = items?.length > 0 && items.every((it) => selected.has(keyOf(it)));
  const toggleAll = () => setSelected(allSelected ? new Set() : new Set(items.map(keyOf)));
  const askDelete = () => setDeleting(tab === 'movies' ? { ids: [...selected], series: [] } : { ids: [], series: [...selected] });

  const load = useCallback(async () => {
    setItems(null);
    const qs = new URLSearchParams({ sort });
    if (q) qs.set('q', q);
    if (tab === 'movies') {
      qs.set('type', 'movies');
      qs.set('limit', '500');
      const r = await api(`/admin/media?${qs}`);
      setItems(r.items);
    } else {
      setItems(await api(`/admin/series?${qs}`));
    }
  }, [tab, q, sort]);

  useEffect(() => {
    const id = setTimeout(load, q ? 250 : 0);
    return () => clearTimeout(id);
  }, [load, q]);

  const setTab = (t) => { setParams({ tab: t }); setQ(''); setSelected(new Set()); };
  const refresh = () => { setBust(Date.now()); load(); };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Biblioteca</h1>
          <p className="muted">Tudo o que aparece no site. Edita metadados, posters, legendas e ficheiros.</p>
        </div>
        <button className="btn btn-primary" onClick={() => setEditing('new')}><Plus size={16} />Adicionar manualmente</button>
      </div>

      <div className="toolbar">
        <Segmented
          value={tab}
          onChange={setTab}
          options={[{ value: 'movies', label: 'Filmes', icon: Film }, { value: 'series', label: 'Séries', icon: Tv }]}
        />
        <div className="search">
          <Search size={16} />
          <input placeholder={tab === 'movies' ? 'Procurar filme ou tt…' : 'Procurar série…'} value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <select className="input w-sort" value={sort} onChange={(e) => setSort(e.target.value)}>
          <option value="recent">Mais recentes</option>
          <option value="name">Nome</option>
          <option value="year">Ano</option>
          <option value="hits">Mais vistos</option>
          {tab === 'movies' && <option value="rating">Rating IMDb</option>}
        </select>
        <Segmented
          value={view}
          onChange={changeView}
          options={[{ value: 'grid', label: 'Posters', icon: LayoutGrid }, { value: 'table', label: 'Tabela', icon: Rows3 }]}
        />
      </div>

      {selected.size > 0 && (
        <div className="bulkbar">
          <span><b>{selected.size}</b> {tab === 'movies' ? 'filme(s)' : 'série(s)'} selecionado(s)</span>
          <button className="btn btn-sm btn-danger-ghost" onClick={askDelete}><Trash2 size={14} />Apagar selecionados</button>
          <button className="btn btn-sm btn-ghost ml-auto" onClick={() => setSelected(new Set())}><X size={14} />Limpar seleção</button>
        </div>
      )}

      {!items ? (
        <div className="loading-block"><Spinner size={22} /></div>
      ) : items.length === 0 ? (
        <div className="card"><Empty icon={Clapperboard} title="Nada por aqui">Importa a partir de um torrent ou adiciona manualmente.</Empty></div>
      ) : view === 'table' ? (
        <div className="card table-card">
          <table className="table lib-table">
            <thead>
              <tr>
                <th className="w-check"><input type="checkbox" checked={allSelected} onChange={toggleAll} /></th>
                <th className="w-thumb" />
                <th>{tab === 'movies' ? 'Filme' : 'Série'}</th>
                <th>Ano</th>
                <th>IMDb</th>
                {tab === 'movies' ? <><th>Disco</th><th>Legenda</th></> : <><th>Temporadas</th><th>Episódios</th></>}
                <th>Vistos</th>
                <th>Adicionado</th>
                <th className="w-actions-s" />
              </tr>
            </thead>
            <tbody>
              {items.map((it) => {
                const k = keyOf(it);
                const isMovie = tab === 'movies';
                return (
                  <tr key={k} className={selected.has(k) ? 'selected' : ''} onClick={(e) => { if (e.target.closest('button,input,a')) return; toggle(k); }}>
                    <td className="w-check"><input type="checkbox" checked={selected.has(k)} onChange={() => toggle(k)} /></td>
                    <td className="w-thumb"><Poster src={isMovie ? (it.has_image ? imageUrl(it.id, bust) : null) : (it.cover_id ? imageUrl(it.cover_id, bust) : null)} alt={it.name} className="poster-xs" /></td>
                    <td><b>{it.name}</b>{it.imdbrating && <span className="imdb-r small"> <Star size={11} fill="currentColor" />{it.imdbrating.split('/')[0]}</span>}</td>
                    <td>{it.year || '—'}</td>
                    <td className="mono small">{it.imdbid || <span className="err">—</span>}</td>
                    {isMovie
                      ? <><td>{it.disk}</td><td>{it.has_subtitle ? <Captions size={15} className="ok" /> : <span className="muted">—</span>}</td></>
                      : <><td>{it.seasons}</td><td>{it.episodes}</td></>}
                    <td>{it.hits}</td>
                    <td className="small muted">{timeAgo(isMovie ? it.creation_date : it.last_added)}</td>
                    <td>
                      <div className="row-actions">
                        <button className="icon-btn" title="Editar" onClick={() => (isMovie ? setEditing(it.id) : setSeries(it.name))}><Pencil size={15} /></button>
                        <button className="icon-btn danger" title="Apagar" onClick={() => setDeleting(isMovie ? { ids: [it.id], series: [] } : { ids: [], series: [it.name] })}><Trash2 size={15} /></button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : tab === 'movies' ? (
        <div className="poster-grid">
          {items.map((m) => (
            <button key={m.id} className="poster-card" onClick={() => setEditing(m.id)}>
              <div className="poster-wrap">
                <Poster src={m.has_image ? imageUrl(m.id, bust) : null} alt={m.name} />
                <div className="poster-badges">
                  {m.has_subtitle && <span className="badge" title="Tem legenda"><Captions size={12} /></span>}
                  {m.hits > 0 && <span className="badge" title="Visualizações"><Eye size={12} />{m.hits}</span>}
                </div>
                {m.imdbrating && <span className="poster-rating"><Star size={11} fill="currentColor" />{m.imdbrating.split('/')[0]}</span>}
              </div>
              <div className="poster-title ellipsis">{m.name}</div>
              <div className="poster-sub">{m.year || '—'} · {m.disk} · .{m.ext}</div>
            </button>
          ))}
        </div>
      ) : (
        <div className="poster-grid">
          {items.map((s) => (
            <button key={s.name} className="poster-card" onClick={() => setSeries(s.name)}>
              <div className="poster-wrap">
                <Poster src={s.cover_id ? imageUrl(s.cover_id, bust) : null} alt={s.name} />
                <div className="poster-badges">
                  <span className="badge">{s.seasons} T</span>
                  <span className="badge">{s.episodes} ep</span>
                </div>
                {s.imdbrating && <span className="poster-rating"><Star size={11} fill="currentColor" />{s.imdbrating.split('/')[0]}</span>}
              </div>
              <div className="poster-title ellipsis">{s.name}</div>
              <div className="poster-sub">{s.year || '—'} · {s.hits} visualizações</div>
            </button>
          ))}
        </div>
      )}

      {editing && (
        <MediaEditor
          id={editing === 'new' ? null : editing}
          defaultType={tab}
          onClose={() => setEditing(null)}
          onSaved={(newId) => { setEditing(typeof newId === 'string' ? newId : null); refresh(); }}
        />
      )}
      {deleting && (
        <BulkDeleteModal
          selection={deleting}
          onClose={() => setDeleting(null)}
          onDone={() => { setDeleting(null); setSelected(new Set()); refresh(); }}
        />
      )}
      {series && (
        <SeriesModal
          name={series}
          onClose={() => setSeries(null)}
          onChanged={(newName) => { if (newName === null) setSeries(null); else if (newName) setSeries(newName); refresh(); }}
        />
      )}
    </div>
  );
}
