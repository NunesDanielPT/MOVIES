import { useCallback, useEffect, useRef, useState } from 'react';
import { useRangeSelect, noTextSelect } from '../components/rangeSelect.js';
import { useSearchParams } from 'react-router-dom';
import { Film, Tv, Search, Plus, Captions, Star, Eye, Clapperboard, LayoutGrid, Rows3, Trash2, Pencil, X, Network, HardDrive, Layers, RefreshCw, Wand2, ArrowRightLeft, VolumeX, ListFilter, Lock } from 'lucide-react';
import { api, imageUrl, timeAgo, formatBytes } from '../api.js';
import { Segmented, Spinner, Empty, Poster, Modal, useToast, useConfirm } from '../components/ui.jsx';
import { useConvertJobs, isMp4, ConvertState, cancelJob, confirmReconvert, CompatBadge, needsFix, fixCompat } from '../components/Convert.jsx';
import MediaEditor from './MediaEditor.jsx';
import SeriesModal from './SeriesModal.jsx';
import BulkDeleteModal from '../components/BulkDeleteModal.jsx';
import ImdbBulkModal from '../components/ImdbBulkModal.jsx';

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
  const [source, setSource] = useState(() => { try { return localStorage.getItem('movies.admin.libsource') || 'local'; } catch { return 'local'; } });
  const [remoteInfo, setRemoteInfo] = useState(null);
  const [bulkImdb, setBulkImdb] = useState(false);
  // compatibilidade com o browser (sem som, vídeo que não toca…) — ver api/src/lib/compat.js
  const [compat, setCompat] = useState(null);
  const [onlyBad, setOnlyBad] = useState(false);
  const loadCompat = useCallback(() => api('/admin/compat').then(setCompat).catch(() => {}), []);
  const toast = useToast();
  const { byMedia, refresh: refreshJobs, jobs } = useConvertJobs();
  // quando uma conversão termina, a lista volta a carregar (a extensão passa a .mp4)
  const doneCount = jobs.filter((j) => j.mediaId && j.state === 'done').length;
  const changeSource = (v) => { setSource(v); setSelected(new Set()); try { localStorage.setItem('movies.admin.libsource', v); } catch { /* */ } };

  const changeView = (v) => { setView(v); setSelected(new Set()); try { localStorage.setItem('movies.admin.libview', v); } catch { /* */ } };
  // títulos da rede: abre o editor se o dono deixar editar, senão só a informação
  const openRemote = (it, type) => {
    if (it.editable) { if (type === 'series') setSeries(it.key); else setEditing(it.id); } else setRemoteInfo({ ...it, type });
  };
  const keyOf = (it) => (it.remote ? `r:${it.id || it.key}` : tab === 'movies' ? it.id : it.name);
  const localItems = (items || []).filter((it) => !it.remote);
  // clique marca um; Shift/Ctrl + clique marca o intervalo desde o último
  const pick = useRangeSelect(localItems.map(keyOf), setSelected);
  const toggle = (k, e) => pick(k, e);
  const allSelected = localItems.length > 0 && localItems.every((it) => selected.has(keyOf(it)));
  const toggleAll = () => setSelected(allSelected ? new Set() : new Set(localItems.map(keyOf)));
  const askDelete = () => setDeleting(tab === 'movies' ? { ids: [...selected], series: [] } : { ids: [], series: [...selected] });

  // silent = recarrega sem o spinner (ex.: enquanto a análise de som/vídeo avança)
  const load = useCallback(async (silent = false) => {
    if (silent !== true) setItems(null);
    const qs = new URLSearchParams({ sort });
    if (q) qs.set('q', q);
    const getLocal = async () => {
      if (tab === 'movies') {
        const lq = new URLSearchParams(qs);
        lq.set('type', 'movies');
        lq.set('limit', '500');
        if (onlyBad) lq.set('compat', 'bad');
        return (await api(`/admin/media?${lq}`)).items;
      }
      const list = await api(`/admin/series?${qs}`);
      return onlyBad ? list.filter((s) => s.compat_bad > 0) : list;
    };
    const getNetwork = () => api(`/admin/mesh/library?${new URLSearchParams({ ...Object.fromEntries(qs), type: tab })}`).catch(() => []);
    if (source === 'network') return setItems(await getNetwork());
    if (source === 'all') {
      const [l, n] = await Promise.all([getLocal(), getNetwork()]);
      return setItems([...l, ...n]);
    }
    setItems(await getLocal());
  }, [tab, q, sort, source, onlyBad]);

  useEffect(() => {
    const id = setTimeout(load, q ? 250 : 0);
    return () => clearTimeout(id);
  }, [load, q]);

  const lastDone = useRef(null);
  useEffect(() => {
    if (lastDone.current !== null && doneCount > lastDone.current) setTimeout(() => { load(); loadCompat(); }, 1500);
    lastDone.current = doneCount;
    /* eslint-disable-next-line */
  }, [doneCount]);
  useEffect(() => { loadCompat(); }, [loadCompat]);
  useEffect(() => { // enquanto a análise corre, atualiza as contagens de 10 em 10 s
    if (!compat?.pending) return undefined;
    const t = setInterval(() => document.visibilityState === 'visible' && loadCompat(), 10000);
    return () => clearInterval(t);
  }, [compat?.pending, loadCompat]);
  // a análise avançou → as etiquetas "Sem som" / "Vídeo" aparecem na lista sem recarregar a página
  const lastPending = useRef(null);
  useEffect(() => {
    const p = compat?.pending;
    if (p == null) return;
    if (lastPending.current != null && p < lastPending.current) load(true);
    lastPending.current = p;
    /* eslint-disable-next-line */
  }, [compat?.pending]);

  const confirm = useConfirm();
  const selFree = tab === 'movies' ? localItems.filter((it) => selected.has(keyOf(it)) && !['queued', 'running'].includes(byMedia[it.id]?.state)) : [];
  const selectedToConvert = selFree.filter((it) => !isMp4(it.ext));
  const selectedMp4 = selFree.filter((it) => isMp4(it.ext));
  const selectedFix = selFree.filter((it) => needsFix(it.compat));
  const selectedSeriesFix = tab === 'series' ? localItems.filter((it) => selected.has(keyOf(it)) && it.compat_bad > 0) : [];
  async function fixSelected() {
    const body = tab === 'movies' ? { ids: selectedFix.map((it) => it.id) } : { series: selectedSeriesFix.map((it) => it.name) };
    const count = tab === 'movies' ? selectedFix.length : selectedSeriesFix.reduce((n, s) => n + s.compat_bad, 0);
    if (await fixCompat(body, { confirm, toast, count, what: tab === 'movies' ? 'filme(s)' : 'episódio(s)' })) refreshJobs();
  }
  async function fixAll() {
    if (await fixCompat({ all: true }, { confirm, toast, count: compat?.fixable, what: 'ficheiro(s) da biblioteca' })) refreshJobs();
  }
  // mover filmes selecionados para outro disco
  const [disks, setDisks] = useState({});
  useEffect(() => { api('/admin/settings').then((x) => setDisks(x.disks || {})).catch(() => {}); }, []);
  // filmes livres, ou séries escolhidas (movem-se todos os episódios)
  const selectedMovable = tab === 'movies' ? selFree : localItems.filter((it) => selected.has(keyOf(it)));
  async function moveSelected(disk) {
    if (!disk || !selectedMovable.length) return;
    const isSeries = tab === 'series';
    const n = isSeries ? selectedMovable.length : selectedMovable.filter((it) => it.disk !== disk).length;
    if (!n) { toast(`Já estão todos no disco ${disk}`, 'info'); return; }
    const eps = isSeries ? selectedMovable.reduce((a, it) => a + (it.episodes || 0), 0) : 0;
    if (!(await confirm({
      title: isSeries ? `Mover ${n} série(s) (${eps} episódio(s)) para "${disk}"?` : `Mover ${n} filme(s) para "${disk}"?`,
      message: `Os ficheiros passam para ${disks[disk]}. No mesmo disco físico é instantâneo; entre discos diferentes é copiado (pela fila de cópias) e só depois apagado do disco antigo. A biblioteca só muda quando cada cópia acabar.${isSeries ? ' Os episódios que já estão nesse disco ficam como estão.' : ''}`,
      confirmLabel: 'Mover',
    }))) return;
    try {
      const body = isSeries ? { series: selectedMovable.map((it) => it.name), disk } : { ids: selectedMovable.map((it) => it.id), disk };
      const r = await api('/admin/media/move', { method: 'POST', body });
      const already = r.skipped.filter((x) => /já está neste disco/.test(x.error)).length;
      const other = r.skipped.filter((x) => !/já está neste disco/.test(x.error));
      toast(
        `${r.started} a mover para ${disk}${already ? ` · ${already} já lá estavam` : ''}${other.length ? ` · ${other.length} ignorado(s): ${other[0].name ? `${other[0].name} — ` : ''}${other[0].error}` : ''}`,
        r.started || already ? 'success' : 'error',
      );
      refreshJobs();
      setSelected(new Set());
    } catch (e) { toast(e.message, 'error'); }
  }

  async function convertSelected(force = false) {
    const list = force ? selectedMp4 : selectedToConvert;
    if (force && !(await confirmReconvert(confirm, list.length))) return;
    try {
      const r = await api('/admin/media/convert', { method: 'POST', body: { ids: list.map((it) => it.id), force } });
      toast(`${r.queued} na fila de conversão${r.skipped.length ? ` · ${r.skipped.length} ignorado(s)` : ''}`);
      refreshJobs();
    } catch (e) { toast(e.message, 'error'); }
  }

  const setTab = (t) => { setParams({ tab: t }); setQ(''); setSelected(new Set()); };
  const refresh = () => { setBust(Date.now()); load(); };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Biblioteca</h1>
          <p className="muted">Tudo o que aparece no site. Edita metadados, posters, legendas e ficheiros.</p>
        </div>
        <div className="head-actions">
          <button className="btn btn-ghost" onClick={() => setBulkImdb(true)}><RefreshCw size={16} />Atualizar do IMDb</button>
          <button className="btn btn-primary" onClick={() => setEditing('new')}><Plus size={16} />Adicionar manualmente</button>
        </div>
      </div>

      {compat && (compat.fixable > 0 || compat.pending > 0) && (
        <div className={`alert ${compat.fixable > 0 ? 'alert-warn' : 'alert-info'} compat-alert`}>
          {compat.fixable > 0 ? <VolumeX size={18} /> : <Spinner size={14} />}
          <div className="grow small">
            {compat.fixable > 0 && (<>
              <b>{compat.fixable} ficheiro(s) não tocam bem no browser</b>
              {' — '}
              {[
                compat.audio > 0 && `${compat.audio} sem som (áudio AC3/DTS)`,
                compat.video > 0 && `${compat.video} com vídeo incompatível`,
                compat.container > 0 && `${compat.container} não são MP4`,
              ].filter(Boolean).join(' · ')}
              .{' '}
            </>)}
            {compat.pending > 0 && <span className="muted">A analisar a biblioteca… faltam {compat.pending}.</span>}
          </div>
          {compat.fixable > 0 && (<>
            <button className={`btn btn-sm ${onlyBad ? 'btn-primary' : 'btn-ghost'}`} onClick={() => { setOnlyBad((v) => !v); setSelected(new Set()); }}><ListFilter size={14} />{onlyBad ? 'Mostrar tudo' : 'Ver só estes'}</button>
            <button className="btn btn-sm btn-primary" onClick={fixAll}><Wand2 size={14} />Corrigir todos ({compat.fixable})</button>
          </>)}
        </div>
      )}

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
          value={source}
          onChange={changeSource}
          options={[{ value: 'local', label: 'Os meus', icon: HardDrive }, { value: 'network', label: 'Rede', icon: Network }, { value: 'all', label: 'Todos', icon: Layers }]}
        />
        <Segmented
          value={view}
          onChange={changeView}
          options={[{ value: 'grid', label: 'Posters', icon: LayoutGrid }, { value: 'table', label: 'Tabela', icon: Rows3 }]}
        />
      </div>

      {selected.size > 0 && (
        <div className="bulkbar">
          <span><b>{selected.size}</b> {tab === 'movies' ? 'filme(s)' : 'série(s)'} selecionado(s)</span>
          {selectedMovable.length > 0 && Object.keys(disks).length > 1 && (
            <label className="move-disk" title="Mover os ficheiros para outro disco">
              <ArrowRightLeft size={14} />
              <select className="input input-sm" value="" onChange={(e) => moveSelected(e.target.value)}>
                <option value="">Mover para o disco…</option>
                {Object.entries(disks).map(([k, v]) => <option key={k} value={k}>{k} — {v}</option>)}
              </select>
            </label>
          )}
          {(tab === 'movies' ? selectedFix.length : selectedSeriesFix.length) > 0 && <button className="btn btn-sm btn-primary" onClick={fixSelected} title="Converte só o que o browser não toca (ex.: o som), pela fila"><VolumeX size={14} />Corrigir ({tab === 'movies' ? selectedFix.length : selectedSeriesFix.reduce((n, s) => n + s.compat_bad, 0)})</button>}
          {selectedToConvert.length > 0 && <button className="btn btn-sm btn-ghost" onClick={() => convertSelected(false)}><Wand2 size={14} />Converter para MP4 ({selectedToConvert.length})</button>}
          {selectedMp4.length > 0 && <button className="btn btn-sm btn-ghost" onClick={() => convertSelected(true)} title="Volta a codificar com as definições atuais do ffmpeg"><RefreshCw size={14} />Reconverter ({selectedMp4.length})</button>}
          <button className="btn btn-sm btn-danger-ghost" onClick={askDelete}><Trash2 size={14} />Apagar selecionados</button>
          <button className="btn btn-sm btn-ghost ml-auto" onClick={() => setSelected(new Set())}><X size={14} />Limpar seleção</button>
        </div>
      )}

      {!items ? (
        <div className="loading-block"><Spinner size={22} /></div>
      ) : items.length === 0 ? (
        <div className="card">{source === 'network'
          ? <Empty icon={Network} title="Nada na rede">Liga-te a outros servidores em APIMesh para veres aqui o que eles têm.</Empty>
          : <Empty icon={Clapperboard} title="Nada por aqui">Importa a partir de um torrent ou adiciona manualmente.</Empty>}</div>
      ) : view === 'table' ? (
        <div className="card table-card">
          <table className="table lib-table">
            <thead>
              <tr>
                <th className="w-check"><input type="checkbox" checked={allSelected} onChange={toggleAll} /></th>
                <th className="w-thumb" />
                <th>{tab === 'movies' ? 'Filme' : 'Série'}</th>
                {source !== 'local' && <th>Origem</th>}
                <th>Ano</th>
                <th>IMDb</th>
                {tab === 'movies' ? <><th>Disco</th><th>Legenda</th></> : <><th>Temporadas</th><th>Episódios</th></>}
                <th>Tamanho</th>
                <th>Vistos</th>
                <th>Adicionado</th>
                <th className="w-actions-s" />
              </tr>
            </thead>
            <tbody>
              {items.map((it) => {
                const k = keyOf(it);
                const isMovie = tab === 'movies';
                if (it.remote) {
                  return (
                    <tr key={k} className="row-remote" onClick={() => openRemote(it, tab)} title={it.editable ? `De ${it.server} — podes editar a informação, capa, legendas e intro/créditos` : `De ${it.server} — só ver`}>
                      <td className="w-check" />
                      <td className="w-thumb"><Poster src={isMovie ? (it.has_image ? imageUrl(it.id) : null) : (it.cover_id ? imageUrl(it.cover_id) : null)} alt={it.name} className="poster-xs" /></td>
                      <td><b>{it.name}</b>{it.imdbrating && <span className="imdb-r small"> <Star size={11} fill="currentColor" />{String(it.imdbrating).split('/')[0]}</span>}</td>
                      <td><span className="tag tag-info"><Network size={11} />{it.server}</span></td>
                      <td>{it.year || '—'}</td>
                      <td className="mono small">{it.imdbid || '—'}</td>
                      {isMovie ? <><td className="muted">—</td><td>{it.has_subtitle ? <Captions size={15} className="ok" /> : <span className="muted">—</span>}</td></> : <><td>{it.seasons}</td><td>{it.episodes}</td></>}
                      <td className="muted">—</td>
                      <td>{it.hits}</td>
                      <td className="small muted">{timeAgo(it.added)}</td>
                      <td className="ta-r">{it.editable ? <button className="icon-btn" title={`Editar (no servidor ${it.server})`} onClick={(e) => { e.stopPropagation(); openRemote(it, tab); }}><Pencil size={15} /></button> : <Lock size={14} className="muted" title="Só ver: o dono não te deu permissão para editar" />}</td>
                    </tr>
                  );
                }
                return (
                  <tr key={k} className={selected.has(k) ? 'selected' : ''} onMouseDown={noTextSelect} onClick={(e) => { if (e.target.closest('button,input,a')) return; toggle(k, e); }}>
                    <td className="w-check"><input type="checkbox" checked={selected.has(k)} onChange={() => {}} onClick={(e) => toggle(k, e)} title="Shift ou Ctrl + clique: seleciona o intervalo" /></td>
                    <td className="w-thumb"><Poster src={isMovie ? (it.has_image ? imageUrl(it.id, bust) : null) : (it.cover_id ? imageUrl(it.cover_id, bust) : null)} alt={it.name} className="poster-xs" /></td>
                    <td>
                      <b>{it.name}</b>{it.imdbrating && <span className="imdb-r small"> <Star size={11} fill="currentColor" />{it.imdbrating.split('/')[0]}</span>}
                      {isMovie && !isMp4(it.ext) && <span className="tag tag-warn ext-tag" title="Não é MP4 — abre para converter">.{it.ext}</span>}
                      {!isMovie && it.not_mp4 > 0 && <span className="tag tag-warn ext-tag" title="Episódios que não são MP4">{it.not_mp4} por converter</span>}
                      {isMovie && <CompatBadge compat={it.compat} variant="tag" />}
                      {!isMovie && it.compat_audio > 0 && <span className="tag tag-warn ext-tag" title="Episódios com áudio que o browser não toca (AC3/DTS) — abre a série para corrigir"><VolumeX size={12} />{it.compat_audio} sem som</span>}
                      {isMovie && <ConvertState job={byMedia[it.id]} onCancel={() => cancelJob(byMedia[it.id].id, toast).then(refreshJobs)} />}
                    </td>
                    {source !== 'local' && <td><span className="tag"><HardDrive size={11} />Local</span></td>}
                    <td>{it.year || '—'}</td>
                    <td className="mono small">{it.imdbid || <span className="err">—</span>}</td>
                    {isMovie
                      ? <><td>{it.disk}</td><td>{it.has_subtitle ? <Captions size={15} className="ok" /> : <span className="muted">—</span>}</td></>
                      : <><td>{it.seasons}</td><td>{it.episodes}</td></>}
                    <td className="mono small nowrap" title={it.size ? `${it.size.toLocaleString('pt-PT')} bytes` : 'Ficheiro não encontrado'}>{it.size ? formatBytes(it.size) : <span className="muted">—</span>}</td>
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
          {items.map((m) => m.remote ? <RemoteCard key={keyOf(m)} it={m} onOpen={() => openRemote(m, 'movies')} /> : (
            <button key={m.id} className="poster-card" onClick={() => setEditing(m.id)}>
              <div className="poster-wrap">
                <Poster src={m.has_image ? imageUrl(m.id, bust) : null} alt={m.name} />
                <div className="poster-badges">
                  {!isMp4(m.ext) && <span className="badge badge-warn" title="Não é MP4 — abre para converter">{String(m.ext).toUpperCase()}</span>}
                  <CompatBadge compat={m.compat} />
                  {['queued', 'running'].includes(byMedia[m.id]?.state) && <span className="badge badge-info" title="Conversão">{byMedia[m.id].state === 'queued' ? 'na fila' : `${Math.round(byMedia[m.id].progress || 0)}%`}</span>}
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
          {items.map((s) => s.remote ? <RemoteCard key={keyOf(s)} it={s} series onOpen={() => openRemote(s, 'series')} /> : (
            <button key={s.name} className="poster-card" onClick={() => setSeries(s.name)}>
              <div className="poster-wrap">
                <Poster src={s.cover_id ? imageUrl(s.cover_id, bust) : null} alt={s.name} />
                <div className="poster-badges">
                  {s.not_mp4 > 0 && <span className="badge badge-warn" title="Episódios que não são MP4">{s.not_mp4} por converter</span>}
                  {s.compat_audio > 0 && <span className="badge badge-warn" title="Episódios com áudio que o browser não toca (AC3/DTS) — abre a série para corrigir"><VolumeX size={12} />{s.compat_audio} sem som</span>}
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
      {bulkImdb && <ImdbBulkModal onClose={() => setBulkImdb(false)} onDone={refresh} />}
      {remoteInfo && <RemoteInfo it={remoteInfo} onClose={() => setRemoteInfo(null)} />}
      {series && (
        <SeriesModal
          name={series}
          onClose={() => setSeries(null)}
          onChanged={(newName) => { if (newName === null) setSeries(null); else if (newName) setSeries(newName); refresh(); loadCompat(); }}
        />
      )}
    </div>
  );
}

function RemoteCard({ it, series, onOpen }) {
  const img = series ? (it.cover_id ? imageUrl(it.cover_id) : null) : (it.has_image ? imageUrl(it.id) : null);
  return (
    <button className="poster-card remote" onClick={onOpen} title={`Na rede · ${it.server}`}>
      <div className="poster-wrap">
        <Poster src={img} alt={it.name} />
        <div className="poster-badges">
          <span className="badge badge-net"><Network size={11} />{it.server}</span>
          {series && <span className="badge">{it.seasons} T · {it.episodes} ep</span>}
        </div>
        {it.imdbrating && <span className="poster-rating"><Star size={11} fill="currentColor" />{String(it.imdbrating).split('/')[0]}</span>}
      </div>
      <div className="poster-title ellipsis">{it.name}</div>
      <div className="poster-sub">{it.year || '—'} · na rede{it.editable ? ' · editável' : ''}</div>
    </button>
  );
}

function RemoteInfo({ it, onClose }) {
  const series = it.type === 'series';
  const img = series ? (it.cover_id ? imageUrl(it.cover_id) : null) : (it.has_image ? imageUrl(it.id) : null);
  return (
    <Modal open onClose={onClose} title={it.name} subtitle={`${series ? 'Série' : 'Filme'} na rede · ${it.server} — só leitura`} footer={<button className="btn btn-primary" onClick={onClose}>Fechar</button>}>
      <div className="remote-info">
        <div className="remote-info-poster"><Poster src={img} alt={it.name} /></div>
        <div className="remote-info-body">
          <div className="result-meta small">
            {it.year && <span>{it.year}</span>}
            {it.imdbid && <a className="link mono" href={`https://www.imdb.com/title/${it.imdbid}/`} target="_blank" rel="noreferrer">{it.imdbid}</a>}
            {it.imdbrating && <span className="imdb-r"><Star size={12} fill="currentColor" />{String(it.imdbrating).split('/')[0]}</span>}
            {it.genre && <span className="muted">{it.genre}</span>}
          </div>
          {it.plot && <p className="small muted">{it.plot}</p>}
          <div className="small"><span className="tag tag-info"><Network size={11} />{it.server}</span> {it.hits ? <span className="muted">· {it.hits} visualizações lá</span> : null}</div>
          {series && it.season_list && (
            <div className="remote-seasons">
              {Object.entries(it.season_list).sort((a, b) => Number(a[0]) - Number(b[0])).map(([s, eps]) => (
                <div key={s} className="small"><b>Temporada {s}</b> <span className="muted">— {eps.length} ep: {eps.sort((a, b) => a - b).map((e) => `E${String(e).padStart(2, '0')}`).join(' ')}</span></div>
              ))}
            </div>
          )}
          <p className="small muted">Aparece no teu site como se fosse teu. Para poderes editar a informação, capa, legendas e intro/créditos, o dono de <b>{it.server}</b> tem de te dar permissão (no APIMesh dele: “Pode editar” no token que te deu); depois carrega em Verificar no teu APIMesh. Apagar, converter e ficheiros ficam sempre com o dono.</p>
        </div>
      </div>
    </Modal>
  );
}
