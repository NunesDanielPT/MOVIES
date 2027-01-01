import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, SkipForward, AlertTriangle, Activity } from 'lucide-react';
import { api, streamUrl, subtitleUrl, onlineSubtitleUrl, trackSubtitleUrl, thumbsUrl, API_IS_CROSS_ORIGIN } from '../api.js';
import PlayerControls from '../components/PlayerControls.jsx';
import { useStore } from '../store.jsx';
import Intro, { shouldShowIntro, markIntroSeen } from '../components/Intro.jsx';

export default function Watch() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user, site } = useStore();
  const loc = useLocation();
  const video = useRef();
  // introdução: 'pending' até saber o título; true = a mostrar; false = não/terminada
  const [intro, setIntro] = useState('pending');
  const [media, setMedia] = useState(null);
  const [next, setNext] = useState(null);
  const [showNext, setShowNext] = useState(false);
  const [showSkip, setShowSkip] = useState(false); // botão "Saltar intro"
  const [countdown, setCountdown] = useState(10);
  const [error, setError] = useState('');
  const [idle, setIdle] = useState(false);
  const [subs, setSubs] = useState({ stored: false, online: [], loading: true });
  const [sub, setSub] = useState('off'); // 'off' | 'stored' | id da legenda online
  const [thumbs, setThumbs] = useState(null);
  const root = useRef();
  // como pedir o vídeo: undefined = a verificar · null = ?t= de sempre · "st=…" = link protegido
  const [playQ, setPlayQ] = useState(undefined);
  const recovering = useRef(false);
  const counted = useRef(false);
  const dismissed = useRef(false);
  const autoSkipped = useRef(false);
  const pl = site?.player || { nextCountdown: 10, skipIntro: 'button' };
  const lastSave = useRef(0);

  useEffect(() => {
    setMedia(null); setNext(null); setShowNext(false); setShowSkip(false); setError(''); setIntro('pending'); counted.current = false; dismissed.current = false; autoSkipped.current = false;
    setPlayQ(undefined);
    // reserva o ecrã e obtém o link do vídeo (ecrãs a mais / teto / link protegido)
    api(`/play/${id}`, { method: 'POST' })
      .then((p) => setPlayQ(p?.query || null))
      .catch((e) => { if (e.status === 404 && !e.code) setPlayQ(null); else setError(e.message); });
    (async () => {
      try {
        const m = await api(`/media/${id}?lite=1`);
        setMedia(m);
        // entre episódios seguidos (próximo episódio automático) não repete a intro
        const key = m.imdbid || m.name;
        setIntro(!loc.state?.fromNext && shouldShowIntro(site?.intro, key));
        // legendas: a padrão (ligada sozinha) + outras línguas da biblioteca; OpenSubtitles só para o administrador
        const tracks = Array.isArray(m.subtitles) && m.subtitles.length ? m.subtitles : (m.has_subtitle ? [{ id: 'main', lang: m.subtitle_lang, name: 'Legenda', default: true }] : []);
        if (localStorage.getItem('movies.subLang') === 'off') localStorage.removeItem('movies.subLang'); // antigo: "desligadas" valia para tudo
        const lang = localStorage.getItem('movies.subLang'); // última língua escolhida (ex.: eng)
        const mine = localStorage.getItem(`movies.sub.${id}`); // escolha feita NESTE título
        const val = (t) => (t.id === 'main' ? 'stored' : `x:${t.id}`);
        let first = 'off';
        if (mine === 'off') first = 'off';
        else if (mine && (mine === 'stored' ? tracks.some((t) => t.id === 'main') : tracks.some((t) => val(t) === mine))) first = mine;
        else if (tracks.length) first = val((lang && tracks.find((t) => t.lang === lang)) || tracks[0]);
        setSub(first);
        setSubs({ stored: m.has_subtitle, tracks, online: [], loading: user?.role === 'admin', clientOnly: user?.role !== 'admin' });
        if (user?.role === 'admin') {
          api(`/media/${id}/subtitles`).then((r) => {
            setSubs((x) => ({ ...x, ...r, tracks, loading: false }));
            if (!tracks.length && !mine) {
              const o = r.online.find((x) => (lang ? x.lang === lang : true));
              if (o) setSub(o.id);
            }
          }).catch(() => setSubs((x) => ({ ...x, loading: false })));
        }
        if (m.type === 'series') {
          const s = await api(`/series/${encodeURIComponent(m.series_key || m.name)}`);
          const eps = s.seasons.flatMap((x) => x.episodes);
          const idx = eps.findIndex((e) => e.id === m.id);
          setNext(eps[idx + 1] || null);
        }
        const p = user ? await api(`/me/progress/${id}`).catch(() => null) : null;
        const start = Number(m.start_at) || 0; // início marcado no painel (salta publicidade/lixo do início)
        let at = 0;
        if (p && p.position > 20 && (!p.duration || p.position < p.duration * 0.93)) at = p.position;
        if (at < start) at = start;
        if (at > 0) {
          const v = video.current;
          const seek = () => { v.currentTime = at; };
          if (v && v.readyState >= 1) seek(); else v?.addEventListener('loadedmetadata', seek, { once: true });
        }
      } catch (e) {
        setError(e.message);
      }
    })();
  }, [id, user]);

  // miniaturas da barra de tempo: se ainda estão a ser geradas, volta a perguntar daqui a pouco
  useEffect(() => {
    setThumbs(null);
    let off = false;
    let tries = 0;
    let t;
    const ask = () => api(`/media/${id}/thumbs`).then((r) => {
      if (off) return;
      setThumbs(r);
      if (r.pending && tries++ < 12) t = setTimeout(ask, 30000);
    }).catch(() => {});
    ask();
    return () => { off = true; clearTimeout(t); };
  }, [id]);

  const save = (force) => {
    const v = video.current;
    if (!user || !v || !v.duration || !isFinite(v.duration)) return;
    const now = Date.now();
    if (!force && now - lastSave.current < 10000) return;
    lastSave.current = now;
    api(`/me/progress/${id}`, { method: 'PUT', body: { position: v.currentTime, duration: v.duration }, keepalive: true }).catch(() => {});
  };

  useEffect(() => {
    const stop = () => api(`/play/${id}/stop`, { method: 'POST', keepalive: true }).catch(() => {});
    const onHide = () => { save(true); stop(); };
    window.addEventListener('pagehide', onHide);
    return () => { window.removeEventListener('pagehide', onHide); save(true); stop(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // esconde os controlos quando o rato está parado (com o vídeo em pausa ficam sempre visíveis)
  const idleTimer = useRef();
  const wake = () => {
    setIdle(false);
    clearTimeout(idleTimer.current);
    idleTimer.current = setTimeout(() => { if (!video.current?.paused) setIdle(true); }, 3000);
  };
  useEffect(() => {
    wake();
    window.addEventListener('mousemove', wake);
    return () => { clearTimeout(idleTimer.current); window.removeEventListener('mousemove', wake); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // contagem para o próximo episódio (0 nas definições = só o botão, não passa sozinho)
  // com uma cena depois dos créditos (marcada no painel ou detetada) também não passa sozinho
  const nextCount = media?.post_credits ? 0 : pl.nextCountdown;
  const goNext = () => { save(true); navigate(`/ver/${next.id}`, { replace: true, state: { fromNext: true } }); };
  useEffect(() => {
    if (!showNext || !nextCount) return;
    if (countdown <= 0) { goNext(); return; }
    const t = setTimeout(() => setCountdown((c) => c - 1), 1000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showNext, countdown, next, nextCount]);

  const skipIntro = () => {
    const v = video.current;
    if (v && media?.intro_end != null) v.currentTime = media.intro_end;
    setShowSkip(false);
  };

  const onTime = () => {
    const v = video.current;
    save(false);
    if (!v?.duration) return;
    const t = v.currentTime;
    // intro marcada no painel: botão "Saltar intro" (ou salta sozinho)
    const inIntro = media?.intro_start != null && pl.skipIntro !== 'off' && t >= media.intro_start && t < media.intro_end - 0.5;
    if (inIntro && pl.skipIntro === 'auto' && !autoSkipped.current) { autoSkipped.current = true; skipIntro(); return; }
    if (inIntro !== showSkip) setShowSkip(inIntro);
    // créditos: marcados no painel (tempo antes do fim) ou, sem marca, os últimos 25 s
    const creditsAt = v.duration - (media?.credits_len != null ? media.credits_len : 25);
    if (next && !dismissed.current && t >= creditsAt && !showNext) { setShowNext(true); setCountdown(nextCount || 0); }
    if (t < creditsAt - 3) {
      if (showNext) setShowNext(false);
      dismissed.current = false; // voltou atrás: a contagem pode aparecer outra vez
    }
  };

  // o vídeo falhou a meio: link expirado (renova e continua) ou sessão/ecrã recusado (mostra o motivo)
  const onVideoError = async () => {
    const v = video.current;
    if (!v || recovering.current || playQ === undefined) return;
    recovering.current = true;
    const at = v.currentTime || 0;
    try {
      const p = await api(`/play/${id}`, { method: 'POST' });
      const q = p?.query || null;
      if (q !== playQ) {
        setPlayQ(q);
        v.addEventListener('loadedmetadata', () => { v.currentTime = at; v.play().catch(() => {}); }, { once: true });
      } else {
        setError('Não foi possível reproduzir este ficheiro. Se for .mkv/.avi, o browser pode não suportar o formato — converte para .mp4 (H.264/AAC).');
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setTimeout(() => { recovering.current = false; }, 3000);
    }
  };

  const onPlay = () => {
    if (counted.current) return;
    counted.current = true;
    api(`/media/${id}/hit`, { method: 'POST' }).catch(() => {});
  };

  function choose(v) {
    setSub(v);
    // fica lembrado só para este título; a língua escolhida passa a ser a preferida nos outros
    try { localStorage.setItem(`movies.sub.${id}`, v); } catch { /* */ }
    const t = (subs.tracks || []).find((x) => (x.id === 'main' ? 'stored' : `x:${x.id}`) === v);
    const lang = t?.lang || subs.online?.find((x) => x.id === v)?.lang;
    if (v !== 'off' && lang) localStorage.setItem('movies.subLang', lang);
  }


  const title = media ? (media.type === 'series' ? `${media.name} · T${media.season}:E${media.episode}` : media.name) : '';
  const back = () => (window.history.length > 1 ? navigate(-1) : navigate('/'));

  const endIntro = () => {
    markIntroSeen(site?.intro, media?.imdbid || media?.name);
    setIntro(false);
    setTimeout(() => video.current?.play().catch(() => {}), 30);
  };

  return (
    <div ref={root} className={`watch ${idle ? 'idle' : ''}`}>
      {intro === true && <Intro name={site?.siteName || 'MOVIESFLIX'} sound={site?.intro?.sound !== false} onDone={endIntro} />}
      <div className="watch-top">
        <button className="watch-back" onClick={back}><ArrowLeft size={28} /></button>
        <div className="watch-title">{title}</div>
        <button className="watch-cc" onClick={() => { save(true); navigate('/rede'); }} title="O vídeo pára ou demora? Testa a rede"><Activity size={24} /></button>
      </div>
      {error ? (
        <div className="watch-error"><AlertTriangle size={36} /><p>{error}</p><div className="watch-error-actions"><button className="btn btn-white" onClick={back}>Voltar</button><button className="btn btn-grey" onClick={() => navigate('/rede')}><Activity size={16} />Testar a rede</button></div></div>
      ) : (
        <video
          key={id}
          ref={video}
          className="watch-video"
          src={playQ === undefined ? undefined : streamUrl(id, playQ)}
          onError={onVideoError}
          // controlos próprios (PlayerControls); sem imagem-na-imagem nem "Guardar vídeo como…"
          disablePictureInPicture
          disableRemotePlayback
          onContextMenu={(e) => e.preventDefault()}
          autoPlay={intro === false}
          crossOrigin={API_IS_CROSS_ORIGIN ? 'anonymous' : undefined}
          playsInline
          onTimeUpdate={onTime}
          onPause={() => { save(true); wake(); }}
          onPlay={onPlay}
          onEnded={() => { save(true); if (next) navigate(`/ver/${next.id}`, { replace: true, state: { fromNext: true } }); }}
        >
          {sub !== 'off' && (
            <track
              key={sub}
              kind="subtitles"
              src={sub === 'stored' ? subtitleUrl(id, playQ) : sub.startsWith('x:') ? trackSubtitleUrl(id, sub.slice(2), playQ) : onlineSubtitleUrl(id, sub, playQ)}
              srcLang={sub === 'stored' || sub.startsWith('x:') ? 'pt' : (subs.online.find((x) => x.id === sub)?.iso || 'und')}
              label={sub === 'stored' || sub.startsWith('x:') ? 'Legenda' : (subs.online.find((x) => x.id === sub)?.language || 'Legenda')}
              default
              onLoad={(e) => { const t = e.target.track; if (t) t.mode = e.target.parentElement?.webkitDisplayingFullscreen ? 'showing' : 'hidden'; }}
            />
          )}
        </video>
      )}
      {!error && intro !== true && (
        <PlayerControls
          video={video}
          root={root}
          idle={idle}
          wake={wake}
          title={title}
          next={next}
          onNext={goNext}
          subs={subs}
          sub={sub}
          onChooseSub={choose}
          thumbs={thumbs}
          thumbsUrl={thumbsUrl(id, playQ)}
          onBack={back}
          startAt={Number(media?.start_at) || 0}
        />
      )}
      {showSkip && !showNext && (
        <button className="skip-intro" onClick={skipIntro}>Saltar intro</button>
      )}
      {showNext && next && (
        <div className="next-up">
          <div className="small muted">A seguir</div>
          <div className="next-title">T{next.season}:E{next.episode}</div>
          <div className="next-actions">
            <button
              className={`btn btn-white next-go ${nextCount ? 'counting' : ''}`}
              style={nextCount ? { '--next-p': `${Math.max(0, Math.min(1, 1 - countdown / nextCount)) * 100}%` } : undefined}
              onClick={goNext}
            >
              <SkipForward size={18} />Próximo episódio{nextCount ? ` (${countdown})` : ''}
            </button>
            <button className="btn btn-glass" onClick={() => { dismissed.current = true; setShowNext(false); }}>Cancelar</button>
          </div>
        </div>
      )}
    </div>
  );
}
