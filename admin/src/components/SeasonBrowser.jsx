import { useEffect, useMemo, useState } from 'react';
import { Layers, Download, CheckCircle2, Network, Circle, Magnet, ListChecks, ChevronUp } from 'lucide-react';
import { api } from '../api.js';
import { Spinner, useToast } from './ui.jsx';
import TorrentGroups from './TorrentGroups.jsx';
import { parseEpisode, existsFor } from './Availability.jsx';
import { useDownloadTarget } from './DownloadTarget.jsx';

const pad = (n) => String(n).padStart(2, '0');
const code = (s, e) => `S${pad(s)}E${pad(e)}`;
const QUAL_ORDER = ['2160p', '1080p', '720p', '480p'];

/** o nome do torrent é deste episódio? */
const isEpisode = (t, s, e) => { const p = parseEpisode(t.title); return !!p && !p.pack && p.season === s && p.episode === e; };
/** é um pack com a temporada inteira? */
const isPack = (t, s) => { const p = parseEpisode(t.title); return !!p && p.pack && p.season === s; };
/** séries com o mesmo nome (ex.: One Piece anime vs. live action) → exigir o ano no nome */
const hasYear = (t, year) => !!year && new RegExp(`\\b${year}\\b`).test(t.title || '');

/** melhor torrent: qualidade preferida primeiro, depois mais seeds */
function rank(list, quality) {
  return [...list].sort((a, b) => {
    const qa = quality === 'any' ? 0 : (a.quality === quality ? 0 : 1);
    const qb = quality === 'any' ? 0 : (b.quality === quality ? 0 : 1);
    return qa - qb || (b.seeds ?? -1) - (a.seeds ?? -1);
  });
}

async function fetchTorrents(item, season, episode) {
  const qs = new URLSearchParams({ imdbid: item.imdbid, title: item.title, type: 'series', season: String(season) });
  if (episode) qs.set('episode', String(episode));
  return api(`/admin/discover/torrents?${qs}`);
}

/**
 * Temporadas e episódios de uma série (lista do IMDb), com o que já existe na biblioteca/rede,
 * pesquisa do pack da temporada, pesquisa por episódio e "procurar todos os episódios em falta".
 */
export default function SeasonBrowser({ item, onDownload }) {
  const pickTarget = useDownloadTarget();
  const toast = useToast();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [season, setSeason] = useState(null);
  const [quality, setQuality] = useState('1080p');
  const [strictYear, setStrictYear] = useState(true);
  const [pack, setPack] = useState(null); // { season, loading, torrents }
  const [epOpen, setEpOpen] = useState({}); // "s-e" → { loading, torrents }
  const [missing, setMissing] = useState(null); // { season, running, done, total, rows: [{ episode, candidates, pick, checked }] }
  const [sending, setSending] = useState(false);

  useEffect(() => {
    let alive = true;
    api(`/admin/discover/episodes?imdbid=${item.imdbid}`)
      .then((d) => { if (!alive) return; setData(d); setSeason(d.seasons[0]?.season ?? null); })
      .catch((e) => alive && setError(e.message));
    return () => { alive = false; };
  }, [item.imdbid]);

  const year = item.year ? String(item.year).slice(0, 4) : null;
  const cur = data?.seasons.find((x) => x.season === season);

  // onde existe cada episódio
  const where = useMemo(() => {
    const m = {};
    if (!data) return m;
    for (const [s, eps] of Object.entries(data.library || {})) for (const e of eps) m[`${s}-${e}`] = 'local';
    for (const n of data.network || []) {
      for (const [s, eps] of Object.entries(n.seasons || {})) for (const e of eps) m[`${s}-${e}`] ||= n.server;
    }
    return m;
  }, [data]);

  const missingEps = (cur?.episodes || []).filter((e) => !where[`${season}-${e.episode}`]);
  const filterYear = (list) => (strictYear && year && list.some((t) => hasYear(t, year)) ? list.filter((t) => hasYear(t, year)) : list);

  async function searchPack() {
    setPack({ season, loading: true, torrents: [] });
    try {
      const d = await fetchTorrents(item, season);
      const list = filterYear(d.torrents);
      const packs = list.filter((t) => isPack(t, season));
      setPack({ season, loading: false, packs, episodes: list.filter((t) => !isPack(t, season)).length, errors: d.errors });
    } catch (e) { setPack({ season, loading: false, packs: [], errors: [e.message] }); }
  }

  async function searchEpisode(ep) {
    const k = `${season}-${ep}`;
    if (epOpen[k] && !epOpen[k].loading) { setEpOpen((o) => { const n = { ...o }; delete n[k]; return n; }); return; }
    setEpOpen((o) => ({ ...o, [k]: { loading: true, torrents: [] } }));
    try {
      const d = await fetchTorrents(item, season, ep);
      const list = filterYear(d.torrents).filter((t) => isEpisode(t, season, ep) || isPack(t, season));
      setEpOpen((o) => ({ ...o, [k]: { loading: false, torrents: rank(list, quality), errors: d.errors } }));
    } catch (e) { setEpOpen((o) => ({ ...o, [k]: { loading: false, torrents: [], errors: [e.message] } })); }
  }

  // procura o melhor torrent para cada episódio em falta (3 de cada vez)
  async function findMissing() {
    const eps = missingEps.map((e) => e.episode);
    if (!eps.length) return;
    const rows = eps.map((episode) => ({ episode, candidates: null, pick: 0, checked: true }));
    setMissing({ season, running: true, done: 0, total: eps.length, rows });
    let next = 0;
    const s = season;
    const worker = async () => {
      while (next < eps.length) {
        const i = next++;
        const ep = eps[i];
        let candidates = [];
        try {
          const d = await fetchTorrents(item, s, ep);
          candidates = rank(filterYear(d.torrents).filter((t) => isEpisode(t, s, ep)), quality).slice(0, 8);
        } catch { candidates = []; }
        setMissing((m) => (m && m.season === s ? {
          ...m, done: m.done + 1,
          rows: m.rows.map((r) => (r.episode === ep ? { ...r, candidates, checked: candidates.length > 0 && !candidates[0].inClient } : r)),
        } : m));
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    setMissing((m) => (m && m.season === s ? { ...m, running: false } : m));
  }

  async function sendMissing() {
    const chosen = missing.rows.filter((r) => r.checked && r.candidates?.length).map((r) => ({ r, t: r.candidates[r.pick] }));
    if (!chosen.length) return;
    const target = await pickTarget({ title: `${item.title} · T${missing.season} · ${chosen.length} episódio(s)` }); // uma pergunta para todos
    if (target === null) return;
    setSending(true);
    let ok = 0;
    for (const { r, t } of chosen) {
      // eslint-disable-next-line no-await-in-loop
      const sent = await onDownload(item, t, missing.season, { quiet: true, target });
      if (sent) {
        ok++;
        setMissing((m) => ({ ...m, rows: m.rows.map((x) => (x.episode === r.episode ? { ...x, checked: false, sent: true } : x)) }));
      }
    }
    setSending(false);
    toast(`${ok} episódio(s) enviados para o uTorrent`);
  }

  if (error) return <div className="small err">{error}</div>;
  if (!data) return <div className="small muted torrent-loading"><Spinner size={14} />A carregar as temporadas do IMDb…</div>;
  if (!data.seasons.length) return <div className="small muted">O IMDb não tem a lista de episódios desta série. Usa os campos Temp./Ep. acima.</div>;

  const local = (cur?.episodes || []).filter((e) => where[`${season}-${e.episode}`] === 'local').length;
  const net = (cur?.episodes || []).filter((e) => { const w = where[`${season}-${e.episode}`]; return w && w !== 'local'; }).length;

  return (
    <div className="season-browser">
      <div className="season-tabs">
        {data.seasons.map((x) => {
          const have = x.episodes.filter((e) => where[`${x.season}-${e.episode}`]).length;
          return (
            <button key={x.season} className={`season-tab ${x.season === season ? 'active' : ''}`} onClick={() => { setSeason(x.season); setPack(null); setMissing(null); }}>
              Temporada {x.season}
              <span className={`count ${have === x.episodes.length ? 'full' : ''}`}>{have}/{x.episodes.length}</span>
            </button>
          );
        })}
      </div>

      <div className="season-toolbar">
        <span className="small muted">
          <b className="text">{cur.episodes.length}</b> episódios · <span className="ok">{local} na biblioteca</span>
          {net > 0 && <> · <span className="info">{net} na rede</span></>} · <b className="text">{missingEps.length}</b> em falta
        </span>
        <div className="row-actions">
          <select className="input input-sm" value={quality} onChange={(e) => setQuality(e.target.value)} title="Qualidade preferida">
            {QUAL_ORDER.map((q) => <option key={q} value={q}>Preferir {q}</option>)}
            <option value="any">Qualquer qualidade</option>
          </select>
          {year && (
            <label className="check small" title={`Há séries com o mesmo nome (ex.: anime e versão real). Só mostra torrents com "${year}" no nome — se houver algum.`}>
              <input type="checkbox" checked={strictYear} onChange={(e) => setStrictYear(e.target.checked)} />Só com “{year}” no nome
            </label>
          )}
        </div>
      </div>

      <div className="season-actions">
        <button className="btn btn-sm btn-primary" onClick={searchPack} disabled={pack?.loading}>
          {pack?.loading ? <Spinner size={14} /> : <Layers size={14} />}Procurar a temporada {season} completa
        </button>
        <button className="btn btn-sm btn-ghost" onClick={findMissing} disabled={!missingEps.length || missing?.running}>
          {missing?.running ? <Spinner size={14} /> : <ListChecks size={14} />}Procurar os {missingEps.length} episódios em falta
        </button>
      </div>

      {pack && pack.season === season && !pack.loading && (
        <div className="season-block">
          <div className="season-block-head"><Layers size={14} /><b>Temporada {season} completa</b> <span className="muted small">— {pack.packs.length} pack(s){pack.episodes ? ` · ${pack.episodes} torrents de episódios soltos (usa a lista abaixo)` : ''}</span></div>
          {pack.packs.length
            ? <TorrentGroups torrents={pack.packs} onDownload={(t) => onDownload(item, t, season)} existsFor={(t) => existsFor(item, t)} />
            : <p className="small muted">Nenhum pack da temporada inteira. Experimenta "Procurar os episódios em falta".</p>}
          {pack.errors?.length > 0 && <div className="small err">{pack.errors.join(' · ')}</div>}
        </div>
      )}

      {missing && missing.season === season && (
        <div className="season-block">
          <div className="season-block-head">
            <ListChecks size={14} /><b>Episódios em falta</b>
            <span className="muted small">{missing.running ? `— a procurar ${missing.done}/${missing.total}…` : `— melhor torrent de cada (${quality === 'any' ? 'mais seeds' : `${quality} primeiro, depois seeds`})`}</span>
          </div>
          <div className="missing-list">
            {missing.rows.map((r) => {
              const t = r.candidates?.[r.pick];
              return (
                <div key={r.episode} className={`missing-row ${r.sent ? 'sent' : ''}`}>
                  <input type="checkbox" checked={!!r.checked} disabled={!r.candidates?.length || r.sent} onChange={(e) => setMissing((m) => ({ ...m, rows: m.rows.map((x) => (x.episode === r.episode ? { ...x, checked: e.target.checked } : x)) }))} />
                  <span className="mono ep-code">{code(missing.season, r.episode)}</span>
                  {r.candidates === null ? <span className="small muted"><Spinner size={12} /> a procurar…</span>
                    : !r.candidates.length ? <span className="small muted">sem torrents deste episódio</span>
                      : (
                        <select className="input input-sm grow" value={r.pick} disabled={r.sent} onChange={(e) => setMissing((m) => ({ ...m, rows: m.rows.map((x) => (x.episode === r.episode ? { ...x, pick: Number(e.target.value) } : x)) }))}>
                          {r.candidates.map((c, i) => <option key={c.hash || i} value={i}>{c.quality ? `[${c.quality}] ` : ''}{c.title} · {c.sizeText} · {c.seeds ?? '?'} seeds</option>)}
                        </select>
                      )}
                  {t?.inClient && <span className="tag">já no uTorrent</span>}
                  {r.sent && <span className="tag tag-success"><CheckCircle2 size={11} />enviado</span>}
                </div>
              );
            })}
          </div>
          {!missing.running && (
            <div className="row-actions">
              <button className="btn btn-sm btn-primary" disabled={sending || !missing.rows.some((r) => r.checked && r.candidates?.length)} onClick={sendMissing}>
                {sending ? <Spinner size={14} /> : <Download size={14} />}Descarregar selecionados ({missing.rows.filter((r) => r.checked && r.candidates?.length).length})
              </button>
            </div>
          )}
        </div>
      )}

      <div className="ep-browse">
        {cur.episodes.map((e) => {
          const k = `${season}-${e.episode}`;
          const w = where[k];
          const open = epOpen[k];
          return (
            <div key={k} className="ep-browse-item">
              <div className="ep-browse-row">
                <span className="mono ep-code">{code(season, e.episode)}</span>
                <span className="grow ellipsis">{e.title || `Episódio ${e.episode}`}{e.year ? <span className="muted small"> · {e.year}</span> : null}</span>
                {w === 'local' ? <span className="tag tag-success"><CheckCircle2 size={11} />na biblioteca</span>
                  : w ? <span className="tag tag-info"><Network size={11} />em {w}</span>
                    : <span className="tag"><Circle size={10} />em falta</span>}
                <button className="btn btn-sm btn-ghost" onClick={() => searchEpisode(e.episode)}>
                  {open?.loading ? <Spinner size={13} /> : open ? <ChevronUp size={13} /> : <Magnet size={13} />}{open && !open.loading ? 'Fechar' : 'Torrents'}
                </button>
              </div>
              {open && !open.loading && (
                <div className="ep-browse-torrents">
                  {open.torrents.length
                    ? <TorrentGroups torrents={open.torrents} onDownload={(t) => onDownload(item, t, season)} existsFor={(t) => existsFor(item, t)} />
                    : <p className="small muted">Sem torrents para {code(season, e.episode)}.</p>}
                  {open.errors?.length > 0 && <div className="small err">{open.errors.join(' · ')}</div>}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

