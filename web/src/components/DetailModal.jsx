import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { X, Play, Plus, Check, Star, Captions, RotateCcw } from 'lucide-react';
import { api, imageUrl, rating, fmtTime } from '../api.js';
import { useStore } from '../store.jsx';
import { Art } from './Cards.jsx';

export default function DetailModal() {
  const { detail: card, closeDetail, listKeys, toggleList, user } = useStore();
  const navigate = useNavigate();
  const isSeries = card.kind === 'series' || card.kind === 'episode';
  const seriesName = card.series_key || (card.kind === 'episode' ? card.name : card.name || card.title);
  const listKey = isSeries ? `s:${seriesName}` : card.key;

  const [series, setSeries] = useState(null);
  const [movie, setMovie] = useState(null);
  const [season, setSeason] = useState(null);
  const [progress, setProgress] = useState({});

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && closeDetail();
    window.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = ''; };
  }, [closeDetail]);

  useEffect(() => {
    if (isSeries) {
      api(`/series/${encodeURIComponent(seriesName)}`).then((s) => {
        setSeries(s);
        setSeason(card.kind === 'episode' ? card.season : s.seasons[0]?.season);
        if (user) {
          const ids = s.seasons.flatMap((x) => x.episodes.map((e) => e.id));
          api(`/me/progress?ids=${ids.join(',')}`).then(setProgress).catch(() => {});
        }
      }).catch(() => {});
    } else {
      api(`/media/${card.id}?lite=1`).then(setMovie).catch(() => {});
      if (user) api(`/me/progress/${card.id}`).then((p) => setProgress({ [card.id]: p })).catch(() => {});
    }
  }, [card, isSeries, seriesName, user]);

  // episódio para o botão principal: o último em curso, senão o seguinte ao último visto, senão o 1.º
  const allEps = series ? series.seasons.flatMap((x) => x.episodes) : [];
  let resumeEp = null;
  if (series) {
    const watched = allEps.filter((e) => progress[e.id]);
    const last = watched.sort((a, b) => allEps.indexOf(b) - allEps.indexOf(a))[0];
    if (last) {
      const p = progress[last.id];
      const finished = p.duration && p.position > p.duration * 0.93;
      resumeEp = finished ? allEps[allEps.indexOf(last) + 1] || last : last;
    } else resumeEp = allEps[0];
  }
  const mainId = isSeries ? resumeEp?.id : card.id;
  const mainProg = mainId && progress[mainId];
  const resuming = mainProg && mainProg.position > 20 && (!mainProg.duration || mainProg.position < mainProg.duration * 0.93);

  const go = (id) => { closeDetail(); navigate(`/ver/${id}`); };
  const info = isSeries ? series : movie;
  const cover = isSeries ? series?.cover_id || card.image_id : card.image_id;
  const current = series?.seasons.find((x) => x.season === season);

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && closeDetail()}>
      <div className="detail">
        <button className="detail-close" onClick={closeDetail} aria-label="Fechar"><X size={22} /></button>
        <div className="detail-head">
          <div className="detail-bg" style={{ backgroundImage: cover ? `url(${imageUrl(cover)})` : 'none' }} />
          <div className="detail-shade" />
          <div className="detail-head-content">
            <div className="detail-poster"><Art id={cover} title={card.title} /></div>
            <div className="detail-text">
              <div className="hero-kicker">{isSeries ? 'SÉRIE' : 'FILME'}</div>
              <h2 className="detail-title">{isSeries ? (series?.name || card.title || seriesName) : card.title}</h2>
              <div className="hero-meta">
                {rating(info?.imdbrating || card.imdbrating) && <span className="imdb"><Star size={13} fill="currentColor" />{rating(info?.imdbrating || card.imdbrating)}</span>}
                {(info?.year || card.year) && <span>{info?.year || card.year}</span>}
                {isSeries && series && <span>{series.seasons.length} {series.seasons.length === 1 ? 'temporada' : 'temporadas'} · {series.episodes} episódios</span>}
                {!isSeries && movie?.has_subtitle && <span className="hd-badge"><Captions size={13} />PT</span>}
              </div>
              <div className="hero-actions">
                <button className="btn btn-white btn-lg" disabled={!mainId} onClick={() => go(mainId)}>
                  <Play size={20} fill="currentColor" />
                  {resuming ? 'Retomar' : 'Ver'}
                  {isSeries && resumeEp && <span className="btn-sub">T{resumeEp.season}:E{resumeEp.episode}</span>}
                </button>
                <button className="round round-lg" onClick={() => toggleList(listKey)} title="A minha lista">{listKeys.has(listKey) ? <Check size={20} /> : <Plus size={20} />}</button>
              </div>
              {resuming && (
                <div className="resume-bar">
                  <div className="card-progress"><div style={{ width: `${(mainProg.position / mainProg.duration) * 100}%` }} /></div>
                  <span className="small muted">{fmtTime(mainProg.duration - mainProg.position)} restantes</span>
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="detail-body">
          {(info?.plot || card.plot) && <p className="detail-plot">{info?.plot || card.plot}</p>}
          {(info?.genre || card.genre) && <p className="small"><span className="muted">Géneros: </span>{info?.genre || card.genre}</p>}

          {isSeries && series && (
            <div className="episodes">
              <div className="episodes-head">
                <h3>Episódios</h3>
                {series.seasons.length > 1 && (
                  <select className="season-select" value={season ?? ''} onChange={(e) => setSeason(Number(e.target.value))}>
                    {series.seasons.map((s) => <option key={s.season} value={s.season}>Temporada {s.season}</option>)}
                  </select>
                )}
                {series.seasons.length === 1 && <span className="muted">Temporada {season}</span>}
              </div>
              {current?.episodes.map((e) => {
                const p = progress[e.id];
                const pct = p?.duration ? Math.min(100, (p.position / p.duration) * 100) : 0;
                return (
                  <button key={e.id} className={`episode ${resumeEp?.id === e.id ? 'current' : ''}`} onClick={() => go(e.id)}>
                    <span className="ep-num">{e.episode}</span>
                    <div className="ep-thumb">
                      <Art id={e.has_image ? e.id : cover} title={`E${e.episode}`} />
                      <span className="ep-play"><Play size={22} fill="currentColor" /></span>
                      {pct > 0 && <div className="card-progress"><div style={{ width: `${pct}%` }} /></div>}
                    </div>
                    <div className="ep-info">
                      <div className="ep-title">Episódio {e.episode}</div>
                      <div className="small muted">
                        {pct >= 93 ? <><RotateCcw size={12} /> Visto</> : p?.duration ? `${fmtTime(p.duration - p.position)} restantes` : `T${e.season}:E${e.episode}`}
                        {e.has_subtitle && <span className="hd-badge sm"><Captions size={11} />PT</span>}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
