import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Alert, App, Button, Input, Modal, Segmented, Spin, Tag } from 'antd';
import {
  Search, Film, Tv, Star, Settings as Cog, Inbox, AlertTriangle, Magnet, RefreshCw, TrendingUp, X, Layers, History,
} from 'lucide-react';
import TorrentGroups from '../components/TorrentGroups.jsx';
import SeasonBrowser from '../components/SeasonBrowser.jsx';
import TitleDetails from '../components/TitleDetails.jsx';
import { useDownloadTarget } from '../components/DownloadTarget.jsx';
import { AvailabilityTags, existsFor } from '../components/Availability.jsx';
import { api, timeAgo } from '../api.js';
import { Empty, Poster } from '../components/ui.jsx';

const segIcon = (Icon, label) => <span className="seg-label"><Icon size={14} />{label}</span>;
const TYPE_OPTS = [{ value: 'all', label: 'Tudo' }, { value: 'movies', label: segIcon(Film, 'Filmes') }, { value: 'series', label: segIcon(Tv, 'Séries') }];

/**
 * Procurar: pesquisa só no IMDb (rápido, cache de 5 min). Cada título tem um botão para ir
 * buscar os torrents às fontes configuradas (filmes: YTS + Torznab; séries: Torznab), também com
 * cache de 5 min. Sem pesquisa, mostra o top 10 do IMDb do momento (cache de 1 dia).
 */
export default function Discover() {
  const { message, modal } = App.useApp();
  const toast = (text, type = 'success') => message[type === 'error' ? 'error' : 'success'](text);
  const pickTarget = useDownloadTarget();
  const confirm = ({ title, message: content, confirmLabel }) => modal.confirm({ title, content, okText: confirmLabel, cancelText: 'Cancelar' });
  const [q, setQ] = useState('');
  const [type, setType] = useState('all');
  const [data, setData] = useState(null);
  const [lastQ, setLastQ] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(null); // título do top 10 aberto (torrents)
  const [details, setDetails] = useState(null); // resumo do título (poster grande, sinopse, elenco)

  async function search(e, again) {
    e?.preventDefault();
    const term = (again?.q ?? q).trim();
    const kind = again ? (again.type || 'all') : type;
    if (again) { setQ(again.q); setType(kind); }
    if (!term) return;
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({ q: term });
      if (kind !== 'all') qs.set('type', kind);
      setData(await api(`/admin/discover/search?${qs}`));
      setLastQ(term);
    } catch (err) {
      setError(err.message);
      setData(null);
    } finally {
      setLoading(false);
    }
  }

  function clear() { setQ(''); setData(null); setLastQ(''); setError(''); }

  const patch = (imdbid, p) => setData((d) => (d ? { ...d, results: d.results.map((r) => (r.imdbid === imdbid ? { ...r, ...p } : r)) } : d));

  async function download(item, t, season, { quiet = false, target } = {}) {
    const dup = quiet ? null : existsFor(item, t);
    if (dup && !(await confirm({ title: 'Já existe', message: `${dup} Descarregar na mesma?`, confirmLabel: 'Descarregar na mesma' }))) return false;
    // noutra máquina da rede? (só pergunta se algum servidor do APIMesh deixar)
    const peer = target !== undefined ? target : await pickTarget({ title: `${item.title}${t.quality ? ` · ${t.quality}` : ''}` });
    if (peer === null) return false;
    try {
      const r = await api('/admin/discover/download', {
        method: 'POST',
        body: {
          peer: peer || undefined,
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
      if (!quiet) toast(`${item.title}${t.quality ? ` (${t.quality})` : ''} enviado para o uTorrent${r.peer ? ` de ${r.peer}` : ''}`);
      return true;
    } catch (err) { toast(err.message, 'error'); return false; }
  }

  async function addRequest(item) {
    try {
      const r = await api('/admin/requests', { method: 'POST', body: { imdbid: item.imdbid, title: item.title, year: item.year, type: item.type, poster: item.poster } });
      window.dispatchEvent(new Event('movies:requests-changed'));
      const request = { id: r.id, status: 'pending' };
      patch(item.imdbid, { request });
      if (open?.imdbid === item.imdbid) setOpen({ ...open, request });
      toast(r.existing ? 'Já estava nos pedidos' : `${item.title} adicionado aos pedidos`);
      return request;
    } catch (err) { toast(err.message, 'error'); return null; }
  }

  const noSources = data && !data.sources.yts && !data.sources.torznab;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Procurar</h1>
          <p className="muted">Procura no IMDb. Em cada título, carrega em <b>Procurar torrents</b> para ver o que há nas fontes configuradas (filmes: YTS.mx e Torznab · séries: Torznab). Sem torrents? Adiciona aos pedidos.</p>
        </div>
      </div>

      <form className="discover-bar" onSubmit={search}>
        <Input className="grow" size="large" prefix={<Search size={16} />} allowClear={{ clearIcon: <X size={14} /> }} value={q}
          onChange={(e) => (e.type === 'click' && !e.target.value ? clear() : setQ(e.target.value))}
          placeholder="Nome do filme ou série, ou tt1234567" autoFocus enterKeyHint="search" />
        <div className="seg-scroll"><Segmented size="large" value={type} onChange={setType} options={TYPE_OPTS} /></div>
        <Button type="primary" size="large" htmlType="submit" disabled={!q.trim()} loading={loading} icon={<Search size={16} />}>Procurar</Button>
      </form>

      {error && <Alert className="antd-mb" type="error" showIcon title={error} />}
      {noSources && (
        <Alert className="antd-mb" type="warning" showIcon icon={<Cog size={16} />} title={<>Nenhuma fonte de torrents configurada. <Link className="link" to="/definicoes">Definições → Fontes de torrents</Link></>} />
      )}

      {loading && <div className="loading-block"><Spin /><p className="small muted">A procurar no IMDb…</p></div>}

      {!loading && data && (
        <>
          <div className="results-head">
            <span className="muted small">{data.results.length} resultado(s) no IMDb para <b className="text">“{lastQ}”</b></span>
            <Button size="small" onClick={clear} icon={<TrendingUp size={14} />}>Ver o top 10</Button>
          </div>
          {data.results.length === 0
            ? <div className="card"><Empty icon={Search} title="Nada encontrado no IMDb">Experimenta outro nome ou o IMDb ID (tt…).</Empty></div>
            : <div className="results">{data.results.map((item) => <ResultCard key={item.imdbid} item={item} onDownload={download} onRequest={addRequest} onDetails={setDetails} />)}</div>}
        </>
      )}

      {!loading && !data && <RecentSearches onPick={(r) => search(null, r)} />}
      {!loading && !data && <Trending onOpen={setOpen} onDetails={setDetails} />}

      <Modal open={!!open} onCancel={() => setOpen(null)} footer={null} width={960} destroyOnHidden
        title={<div className="antd-modal-title">{open?.title}<div className="antd-modal-sub">{open ? `${open.type === 'series' ? 'Série' : 'Filme'}${open.year ? ` · ${open.years || open.year}` : ''} · ${open.imdbid}` : ''}</div></div>}>
        {open && <ResultCard item={open} onDownload={download} onRequest={addRequest} autoLoad bare />}
      </Modal>

      <TitleDetails item={details} onClose={() => setDetails(null)} onTorrents={(it) => { setDetails(null); setOpen(it); }} />
    </div>
  );
}

/* ---------------- Últimas pesquisas ---------------- */

function RecentSearches({ onPick }) {
  const [items, setItems] = useState(null);
  useEffect(() => { api('/admin/discover/recent').then(setItems).catch(() => setItems([])); }, []);
  if (!items?.length) return null;
  async function clearAll() {
    await api('/admin/discover/recent', { method: 'DELETE' }).catch(() => {});
    setItems([]);
  }
  return (
    <section className="recent-searches">
      <div className="trending-head">
        <h2><History size={18} />Últimas pesquisas</h2>
        <Button size="small" onClick={clearAll} icon={<X size={14} />}>Limpar</Button>
      </div>
      <div className="recent-list">
        {items.map((r) => (
          <button key={`${r.q}-${r.type || ''}`} className="recent-chip" onClick={() => onPick(r)} title={`Procurar "${r.q}" outra vez`}>
            {r.type === 'series' ? <Tv size={14} /> : r.type === 'movies' ? <Film size={14} /> : <Search size={14} />}
            <span className="recent-q">{r.q}</span>
            <span className="recent-meta">{r.results} · {timeAgo(r.created_at)}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

/* ---------------- Top 10 do IMDb ---------------- */

function Trending({ onOpen, onDetails }) {
  const [type, setType] = useState('movies');
  const [state, setState] = useState({ loading: true, items: [], error: '' });

  useEffect(() => {
    let alive = true;
    setState((s) => ({ ...s, loading: true, error: '' }));
    api(`/admin/discover/trending?type=${type}`)
      .then((d) => alive && setState({ loading: false, items: d.results || [], error: '' }))
      .catch((e) => alive && setState({ loading: false, items: [], error: e.message }));
    return () => { alive = false; };
  }, [type]);

  return (
    <section className="trending">
      <div className="trending-head">
        <h2><TrendingUp size={18} />Top 10 do momento no IMDb</h2>
        <Segmented value={type} onChange={setType} options={TYPE_OPTS.slice(1)} />
      </div>
      {state.loading && <div className="loading-block"><Spin /></div>}
      {!state.loading && state.error && <Alert type="warning" showIcon title={`Não foi possível obter o top 10: ${state.error}`} />}
      {!state.loading && !state.error && state.items.length === 0 && <div className="card"><Empty icon={TrendingUp} title="Sem sugestões de momento" /></div>}
      {!state.loading && state.items.length > 0 && (
        <div className="trend-grid">
          {state.items.map((it, i) => (
            <article key={it.imdbid} className="trend-card">
              <button className="trend-poster" onClick={() => onOpen(it)} title="Procurar torrents">
                <Poster src={it.poster} alt={it.title} />
                <span className="trend-rank">{it.rank || i + 1}</span>
                {(it.inLibrary || it.library) && <span className="trend-have">Na biblioteca</span>}
              </button>
              <div className="trend-info">
                <button type="button" className="trend-title title-link ellipsis" title={`${it.title} · ver detalhes`} onClick={() => onDetails(it)}>{it.title}</button>
                <div className="small muted trend-meta">
                  <span>{it.years || it.year || ''}</span>
                  {it.imdbrating && <span className="imdb-r"><Star size={11} fill="currentColor" />{it.imdbrating.split('/')[0]}</span>}
                </div>
                <Button size="small" block onClick={() => onOpen(it)} icon={<Magnet size={13} />}>Procurar torrents</Button>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

/* ---------------- Um título do IMDb (+ torrents a pedido) ---------------- */

const REQ_LABEL = { pending: 'Nos pedidos (pendente)', approved: 'Pedido aprovado', done: 'Pedido concluído', rejected: 'Pedido recusado' };

function ResultCard({ item: base, onDownload, onRequest, onDetails, autoLoad = false, bare = false }) {
  const [item, setItem] = useState(base);
  const [season, setSeason] = useState('');
  const [episode, setEpisode] = useState('');
  const [tor, setTor] = useState(null); // { torrents, errors, checkedAt, meta }
  const [loading, setLoading] = useState(false);
  const [browse, setBrowse] = useState(false); // séries: temporadas e episódios

  useEffect(() => { setItem((it) => (it.imdbid === base.imdbid ? { ...it, ...base } : base)); }, [base]);

  async function loadTorrents(fresh = false) {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ imdbid: item.imdbid, title: item.title, type: item.type });
      if (item.year) qs.set('year', item.year);
      if (item.type === 'series' && season) qs.set('season', season);
      if (item.type === 'series' && episode) qs.set('episode', episode);
      if (fresh) qs.set('fresh', '1');
      const d = await api(`/admin/discover/torrents?${qs}`);
      setTor(d);
      if (d.meta) setItem((it) => ({ ...it, ...Object.fromEntries(Object.entries(d.meta).filter(([k, v]) => v && !it[k])) }));
    } catch (e) {
      setTor({ torrents: [], errors: [e.message], checkedAt: null });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { if (autoLoad && item.type !== 'series') loadTorrents(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function download(t) {
    const ok = await onDownload(item, t, season);
    if (ok) setTor((d) => ({ ...d, torrents: d.torrents.map((x) => (x === t ? { ...x, inClient: true } : x)) }));
  }

  async function request() {
    const rq = await onRequest(item);
    if (rq) setItem((it) => ({ ...it, request: rq }));
  }

  const isSeries = item.type === 'series';

  return (
    <section className={`${bare ? '' : 'card '}result`}>
      <div className="result-poster">
        {onDetails
          ? <button type="button" className="result-poster-btn" onClick={() => onDetails(item)} title="Ver detalhes"><Poster src={item.poster} alt={item.title} /></button>
          : <Poster src={item.poster} alt={item.title} />}
      </div>
      <div className="result-body">
        <div className="result-head">
          <div className="result-title">
            {!bare && <h3>{onDetails ? <button type="button" className="title-link" onClick={() => onDetails(item)} title="Ver detalhes">{item.title}</button> : item.title} <span className="muted">{item.years || item.year || ''}</span></h3>}
            <div className="result-meta small muted">
              <Tag className="antd-mb-0">{isSeries ? 'Série' : 'Filme'}</Tag>
              <a className="link mono" href={`https://www.imdb.com/title/${item.imdbid}/`} target="_blank" rel="noreferrer">{item.imdbid}</a>
              {item.imdbrating && <span className="imdb-r"><Star size={12} fill="currentColor" />{String(item.imdbrating).split('/')[0]}</span>}
              {item.genre && <span>{item.genre}</span>}
              {item.stars && <span className="ellipsis result-stars">{item.stars}</span>}
            </div>
          </div>
          <div className="result-flags">
            <AvailabilityTags item={item} />
            {item.request && <Tag color="warning" className="antd-tag-icon"><Inbox size={11} />{REQ_LABEL[item.request.status] || 'Nos pedidos'}</Tag>}
          </div>
        </div>

        {isSeries && (
          <div className="torrent-actions">
            <Button size="small" type={browse ? 'default' : 'primary'} onClick={() => setBrowse((v) => !v)} icon={<Layers size={14} />}>
              {browse ? 'Esconder temporadas' : 'Temporadas e episódios'}
            </Button>
            <span className="small muted">vê a lista do IMDb, o que já tens e procura a temporada inteira ou os episódios em falta</span>
          </div>
        )}
        {isSeries && browse && <SeasonBrowser item={item} onDownload={onDownload} />}

        <div className="torrent-actions">
          {isSeries && <>
            <Input size="small" className="w-num" inputMode="numeric" value={season} onChange={(e) => setSeason(e.target.value.replace(/\D/g, ''))} placeholder="Temp." title="Temporada (opcional)" />
            <Input size="small" className="w-num" inputMode="numeric" value={episode} onChange={(e) => setEpisode(e.target.value.replace(/\D/g, ''))} placeholder="Ep." title="Episódio (opcional)" />
          </>}
          <Button size="small" type={isSeries ? 'default' : 'primary'} onClick={() => loadTorrents(false)} loading={loading} icon={<Magnet size={14} />}>
            {tor ? 'Procurar de novo' : isSeries ? 'Pesquisa livre' : 'Procurar torrents'}
          </Button>
          {tor && !loading && (
            <Button size="small" onClick={() => loadTorrents(true)} title="Ignorar a cache e perguntar de novo às fontes" icon={<RefreshCw size={13} />}>Atualizar</Button>
          )}
          {tor?.checkedAt && !loading && <span className="small dim">verificado às {new Date(tor.checkedAt).toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' })}</span>}
        </div>

        {loading && <div className="small muted torrent-loading"><Spin size="small" />A procurar nas fontes de torrents…</div>}

        {!loading && tor && (tor.torrents.length === 0 ? (
          <div className="no-torrents">
            <span className="muted">Sem torrents disponíveis{tor.errors?.length ? '' : ' nas fontes configuradas'}.</span>
            {item.request
              ? <span className="small muted">Já está nos pedidos — a página Pedidos verifica de novo sempre que a abres.</span>
              : <Button size="small" type="primary" onClick={request} icon={<Inbox size={14} />}>Adicionar aos pedidos</Button>}
          </div>
        ) : (
          <TorrentGroups torrents={tor.torrents} onDownload={download} existsFor={(t) => existsFor(item, t)} />
        ))}
        {!loading && tor?.errors?.length > 0 && <div className="small err result-err"><AlertTriangle size={13} />{tor.errors.join(' · ')}</div>}
      </div>
    </section>
  );
}
