import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { X, Play, Plus, Check, Star, Captions, RotateCcw, Volume2, VolumeX, Clapperboard } from 'lucide-react';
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
  const [details, setDetails] = useState(null); // ficha do IMDb (sinopse, elenco, trailer…)
  const [muted, setMuted] = useState(true);
  const [teaserOn, setTeaserOn] = useState(false);
  const [trailerOpen, setTrailerOpen] = useState(false);
  const teaser = useRef();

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

  const imdbid = (isSeries ? series?.imdbid : movie?.imdbid) || card.imdbid || null;
  useEffect(() => {
    if (!imdbid) return;
    let off = false;
    api(`/title/${imdbid}?type=${isSeries ? 'series' : 'movies'}`).then((d) => !off && setDetails(d)).catch(() => {});
    return () => { off = true; };
  }, [imdbid, isSeries]);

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
  const d = details || {};
  const plot = d.plotLocal || info?.plot || card.plot || d.plot;
  const genres = d.genres?.length ? d.genres.join(', ') : info?.genre || card.genre;
  const ratingText = d.rating ? d.rating.toFixed(1) : rating(info?.imdbrating || card.imdbrating);
  const imdbTrailer = d.trailer?.type === 'imdb' ? d.trailer : null;
  const ytTrailer = d.trailer?.type === 'youtube' ? d.trailer : null;
  const titleText = isSeries ? (series?.name || card.title || seriesName) : card.title;
  const [logoOk, setLogoOk] = useState(true);
  const showLogo = d.logo && logoOk;
  // trailer do YouTube a tocar sem som no fundo (quando não há o do IMDb)
  const ytBg = !imdbTrailer && ytTrailer && !trailerOpen;
  const ytFrame = useRef();
  useEffect(() => {
    if (!ytBg) return;
    const t = setTimeout(() => setTeaserOn(true), 2500); // o iframe não avisa quando começa a tocar
    return () => clearTimeout(t);
  }, [ytBg]);
  const ytCmd = (func) => ytFrame.current?.contentWindow?.postMessage(JSON.stringify({ event: 'command', func, args: [] }), '*');
  const toggleMute = () => {
    setMuted((m) => {
      if (ytBg) ytCmd(m ? 'unMute' : 'mute');
      return !m;
    });
  };
  const epInfo = (s, e) => d.episodes?.find((x) => x.season === s && x.episode === e);
  const people = (list, n = 3) => (list?.length ? `${list.slice(0, n).join(', ')}${list.length > n ? ', mais' : ''}` : null);
  const runtimeText = d.runtime ? `${Math.floor(d.runtime / 60) ? `${Math.floor(d.runtime / 60)} h ` : ''}${d.runtime % 60} min` : null;

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && closeDetail()}>
      <div className="detail">
        <button className="detail-close" onClick={closeDetail} aria-label="Fechar"><X size={22} /></button>
        <div className={`detail-head ${teaserOn ? 'with-teaser' : ''} ${d.backdrop ? 'with-backdrop' : ''}`}>
          {d.backdrop
            ? <img className="detail-backdrop" src={d.backdrop} alt="" />
            : <div className="detail-bg" style={{ backgroundImage: cover ? `url(${imageUrl(cover)})` : d.poster ? `url(${d.poster})` : 'none' }} />}
          {ytBg && (
            <div className={`detail-teaser yt ${teaserOn ? 'on' : ''}`}>
              <iframe
                ref={ytFrame}
                src={`https://www.youtube-nocookie.com/embed/${ytTrailer.key}?autoplay=1&mute=1&controls=0&loop=1&playlist=${ytTrailer.key}&modestbranding=1&rel=0&playsinline=1&iv_load_policy=3&disablekb=1&enablejsapi=1`}
                title="Trailer"
                allow="autoplay; encrypted-media"
                tabIndex={-1}
              />
            </div>
          )}
          {/* trailer do IMDb a tocar sem som por trás, como na Netflix */}
          {imdbTrailer && (
            <video
              ref={teaser}
              className={`detail-teaser ${teaserOn ? 'on' : ''}`}
              src={imdbTrailer.url}
              poster={imdbTrailer.thumbnail || undefined}
              autoPlay
              muted={muted}
              playsInline
              loop
              onPlaying={() => setTeaserOn(true)}
              onError={() => setTeaserOn(false)}
            />
          )}
          <div className="detail-shade" />
          {teaserOn && (
            <button className="round teaser-mute" onClick={toggleMute} title={muted ? 'Ligar o som' : 'Tirar o som'}>
              {muted ? <VolumeX size={18} /> : <Volume2 size={18} />}
            </button>
          )}
          <div className="detail-head-content">
            {!teaserOn && !d.backdrop && <div className="detail-poster"><Art id={cover} title={card.title} /></div>}
            <div className="detail-text">
              <div className="hero-kicker">{isSeries ? 'SÉRIE' : 'FILME'}</div>
              {showLogo ? (
                <h2 className="detail-logo-wrap">
                  <img className={`detail-logo ${d.logoRatio && d.logoRatio < 1.6 ? 'tall' : ''}`} src={d.logo} alt={titleText} onError={() => setLogoOk(false)} />
                </h2>
              ) : <h2 className="detail-title">{titleText}</h2>}
              {d.tagline && <div className="detail-tagline">{d.tagline}</div>}
              <div className="hero-actions">
                <button className="btn btn-white btn-lg" disabled={!mainId} onClick={() => go(mainId)}>
                  <Play size={20} fill="currentColor" />
                  {resuming ? 'Retomar' : 'Ver'}
                  {isSeries && resumeEp && <span className="btn-sub">T{resumeEp.season}:E{resumeEp.episode}</span>}
                </button>
                {(imdbTrailer || ytTrailer) && (
                  <button className="btn btn-grey btn-lg" onClick={() => { teaser.current?.pause(); setTeaserOn(false); setTrailerOpen(true); }}><Clapperboard size={18} />Trailer</button>
                )}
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
          <div className="detail-cols">
            <div className="detail-main">
              <div className="detail-meta">
                {ratingText && <span className="imdb"><Star size={13} fill="currentColor" />{ratingText}{d.votes ? <span className="muted"> ({fmtVotes(d.votes)})</span> : null}</span>}
                {(d.years || info?.year || card.year) && <span>{isSeries ? d.years || info?.year || card.year : info?.year || card.year || d.years}</span>}
                {d.certificate && <span className="cert">{d.certificate}</span>}
                {!isSeries && runtimeText && <span>{runtimeText}</span>}
                {isSeries && series && <span>{series.seasons.length} {series.seasons.length === 1 ? 'temporada' : 'temporadas'}</span>}
                <span className="hd-badge">HD</span>
                {!isSeries && movie?.has_subtitle && <span className="hd-badge"><Captions size={13} />PT</span>}
              </div>
              {plot ? <p className="detail-plot">{plot}</p> : !info && (
                <div className="detail-sk"><div className="sk sk-line" /><div className="sk sk-line" /><div className="sk sk-line short" /></div>
              )}
            </div>
            <aside className="detail-side small">
              {d.cast?.length > 0 && <p><span className="muted">Elenco: </span>{people(d.cast.map((c) => c.name), 4)}</p>}
              {genres && <p><span className="muted">Géneros: </span>{genres}</p>}
              {(d.creators?.length > 0 || d.directors?.length > 0) && <p><span className="muted">{d.creators?.length ? 'Criação: ' : 'Realização: '}</span>{people(d.creators?.length ? d.creators : d.directors)}</p>}
            </aside>
          </div>

          {isSeries && !series && (
            <div className="episodes">
              <div className="episodes-head"><h3>Episódios</h3></div>
              {[0, 1, 2].map((i) => (
                <div key={i} className="episode ep-sk">
                  <div className="sk ep-sk-thumb" /><div className="ep-sk-text"><div className="sk sk-line" /><div className="sk sk-line short" /></div>
                </div>
              ))}
            </div>
          )}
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
                const ei = epInfo(e.season, e.episode);
                return (
                  <button key={e.id} className={`episode ${resumeEp?.id === e.id ? 'current' : ''}`} onClick={() => go(e.id)}>
                    <span className="ep-num">{e.episode}</span>
                    <div className="ep-thumb">
                      {!e.has_image && ei?.image ? <img src={ei.image} alt="" loading="lazy" /> : <Art id={e.has_image ? e.id : cover} title={`E${e.episode}`} />}
                      <span className="ep-play"><Play size={22} fill="currentColor" /></span>
                      {pct > 0 && <div className="card-progress"><div style={{ width: `${pct}%` }} /></div>}
                    </div>
                    <div className="ep-info">
                      <div className="ep-title-row">
                        <span className="ep-title">{ei?.title && !/^Episode #?\d/i.test(ei.title) ? ei.title : `Episódio ${e.episode}`}</span>
                        {ei?.runtime && <span className="small muted">{ei.runtime} min</span>}
                      </div>
                      {ei?.plot && <p className="ep-plot small">{ei.plot}</p>}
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

          {d.cast?.length > 0 && (
            <div className="cast">
              <h3>Elenco</h3>
              <div className="cast-row">
                {d.cast.slice(0, 18).map((c) => (
                  <div key={c.name} className="cast-card">
                    <div className="cast-photo">{c.photo ? <img src={c.photo} alt={c.name} loading="lazy" /> : <span>{c.name.split(' ').map((w) => w[0]).slice(0, 2).join('')}</span>}</div>
                    <div className="cast-name">{c.name}</div>
                    {c.character && <div className="cast-char">{c.character}</div>}
                  </div>
                ))}
              </div>
            </div>
          )}

          {(d.directors?.length > 0 || d.writers?.length > 0 || d.cast?.length > 0) && (
            <div className="about">
              <h3>Sobre {isSeries ? (series?.name || card.title) : card.title}</h3>
              {d.creators?.length > 0 && <p><span className="muted">Criação: </span>{d.creators.join(', ')}</p>}
              {d.directors?.length > 0 && <p><span className="muted">Realização: </span>{d.directors.join(', ')}</p>}
              {d.cast?.length > 0 && <p><span className="muted">Elenco: </span>{d.cast.map((c) => c.name).join(', ')}</p>}
              {d.writers?.length > 0 && <p><span className="muted">Argumento: </span>{d.writers.join(', ')}</p>}
              {genres && <p><span className="muted">Géneros: </span>{genres}</p>}
              {d.certificate && <p><span className="muted">Classificação etária: </span><span className="cert">{d.certificate}</span></p>}
              {d.originalTitle && <p><span className="muted">Título original: </span>{d.originalTitle}</p>}
            </div>
          )}
        </div>
      </div>

      {trailerOpen && (
        <div className="trailer-overlay" onMouseDown={(e) => e.target === e.currentTarget && setTrailerOpen(false)}>
          <button className="detail-close" onClick={() => setTrailerOpen(false)} aria-label="Fechar"><X size={22} /></button>
          {imdbTrailer
            ? <video className="trailer-video" src={imdbTrailer.url} controls controlsList="nodownload noplaybackrate noremoteplayback" disablePictureInPicture disableRemotePlayback onContextMenu={(e) => e.preventDefault()} autoPlay playsInline />
            : <iframe className="trailer-video" src={`https://www.youtube-nocookie.com/embed/${ytTrailer.key}?autoplay=1&rel=0`} title="Trailer" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen />}
        </div>
      )}
    </div>
  );
}

function fmtVotes(n) {
  if (n >= 1e6) return `${(n / 1e6).toFixed(1).replace('.0', '')} M`;
  if (n >= 1e3) return `${Math.round(n / 1e3)} mil`;
  return String(n);
}
