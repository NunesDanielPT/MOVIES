import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, SkipForward, AlertTriangle, Captions, Check, Activity } from 'lucide-react';
import { api, streamUrl, subtitleUrl, onlineSubtitleUrl, API_IS_CROSS_ORIGIN } from '../api.js';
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
  const [countdown, setCountdown] = useState(10);
  const [error, setError] = useState('');
  const [idle, setIdle] = useState(false);
  const [subs, setSubs] = useState({ stored: false, online: [], loading: true });
  const [sub, setSub] = useState('off'); // 'off' | 'stored' | id da legenda online
  const [subMenu, setSubMenu] = useState(false);
  // como pedir o vídeo: undefined = a verificar · null = ?t= de sempre · "st=…" = link protegido
  const [playQ, setPlayQ] = useState(undefined);
  const recovering = useRef(false);
  const counted = useRef(false);
  const dismissed = useRef(false);
  const lastSave = useRef(0);

  useEffect(() => {
    setMedia(null); setNext(null); setShowNext(false); setError(''); setIntro('pending'); counted.current = false; dismissed.current = false;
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
        // legendas: guardada na BD + OpenSubtitles
        setSubs({ stored: m.has_subtitle, online: [], loading: true });
        const pref = localStorage.getItem('movies.subLang');
        setSub(pref === 'off' ? 'off' : m.has_subtitle ? 'stored' : 'off');
        api(`/media/${id}/subtitles`).then((r) => {
          setSubs({ ...r, loading: false });
          if (!m.has_subtitle && pref !== 'off') {
            const first = r.online.find((x) => (pref ? x.lang === pref : true));
            if (first) setSub(first.id);
          }
        }).catch(() => setSubs((x) => ({ ...x, loading: false })));
        if (m.type === 'series') {
          const s = await api(`/series/${encodeURIComponent(m.series_key || m.name)}`);
          const eps = s.seasons.flatMap((x) => x.episodes);
          const idx = eps.findIndex((e) => e.id === m.id);
          setNext(eps[idx + 1] || null);
        }
        if (user) {
          const p = await api(`/me/progress/${id}`).catch(() => null);
          if (p && p.position > 20 && (!p.duration || p.position < p.duration * 0.93)) {
            const v = video.current;
            const seek = () => { v.currentTime = p.position; };
            if (v.readyState >= 1) seek(); else v.addEventListener('loadedmetadata', seek, { once: true });
          }
        }
      } catch (e) {
        setError(e.message);
      }
    })();
  }, [id, user]);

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

  // esconde a barra de topo quando o rato está parado
  useEffect(() => {
    let t;
    const wake = () => { setIdle(false); clearTimeout(t); t = setTimeout(() => setIdle(true), 2800); };
    wake();
    window.addEventListener('mousemove', wake);
    window.addEventListener('touchstart', wake);
    return () => { clearTimeout(t); window.removeEventListener('mousemove', wake); window.removeEventListener('touchstart', wake); };
  }, []);

  // contagem para o próximo episódio
  useEffect(() => {
    if (!showNext) return;
    if (countdown <= 0) { navigate(`/ver/${next.id}`, { replace: true, state: { fromNext: true } }); return; }
    const t = setTimeout(() => setCountdown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [showNext, countdown, next, navigate]);

  const onTime = () => {
    const v = video.current;
    save(false);
    if (next && !dismissed.current && v.duration && v.duration - v.currentTime < 25 && !showNext) { setShowNext(true); setCountdown(10); }
    if (showNext && v.duration - v.currentTime > 30) setShowNext(false);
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
    setSubMenu(false);
    const lang = v === 'off' ? 'off' : v === 'stored' ? null : subs.online.find((x) => x.id === v)?.lang;
    if (lang) localStorage.setItem('movies.subLang', lang); else if (v === 'stored') localStorage.removeItem('movies.subLang');
  }

  // garante que a faixa ativa fica visível (alguns browsers ignoram "default" em faixas trocadas)
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    const t = setTimeout(() => { for (const tr of v.textTracks) tr.mode = sub === 'off' ? 'disabled' : 'showing'; }, 300);
    return () => clearTimeout(t);
  }, [sub]);

  const title = media ? (media.type === 'series' ? `${media.name} · T${media.season}:E${media.episode}` : media.name) : '';
  const back = () => (window.history.length > 1 ? navigate(-1) : navigate('/'));

  const endIntro = () => {
    markIntroSeen(site?.intro, media?.imdbid || media?.name);
    setIntro(false);
    setTimeout(() => video.current?.play().catch(() => {}), 30);
  };

  return (
    <div className={`watch ${idle && !subMenu ? 'idle' : ''}`}>
      {intro === true && <Intro name={site?.siteName || 'MOVIESFLIX'} sound={site?.intro?.sound !== false} onDone={endIntro} />}
      <div className="watch-top">
        <button className="watch-back" onClick={back}><ArrowLeft size={28} /></button>
        <div className="watch-title">{title}</div>
        <button className="watch-cc" onClick={() => { save(true); navigate('/rede'); }} title="O vídeo pára ou demora? Testa a rede"><Activity size={24} /></button>
        <div className="sub-picker">
          <button className={`watch-cc ${sub !== 'off' ? 'on' : ''}`} onClick={() => setSubMenu((v) => !v)} title="Legendas"><Captions size={26} /></button>
          {subMenu && (
            <div className="sub-menu">
              <div className="sub-menu-title">Legendas</div>
              <button className={sub === 'off' ? 'active' : ''} onClick={() => choose('off')}>{sub === 'off' && <Check size={15} />}Desligadas</button>
              {subs.stored && <button className={sub === 'stored' ? 'active' : ''} onClick={() => choose('stored')}>{sub === 'stored' && <Check size={15} />}Legenda da biblioteca</button>}
              {subs.loading && <div className="sub-menu-note">A procurar no OpenSubtitles…</div>}
              {!subs.loading && subs.online.length === 0 && <div className="sub-menu-note">{subs.error || 'Sem legendas online para este título.'}</div>}
              {subs.online.length > 0 && <div className="sub-menu-title small">OpenSubtitles</div>}
              <div className="sub-menu-list">
                {subs.online.map((x) => (
                  <button key={x.id} className={sub === x.id ? 'active' : ''} onClick={() => choose(x.id)} title={x.name}>
                    {sub === x.id && <Check size={15} />}
                    <span className="sub-lang">{x.language}</span>
                    <span className="sub-name">{x.release || x.name}</span>
                    <span className="sub-dl">{x.downloads}↓</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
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
          controls
          // sem o menu dos 3 pontos (transferir, velocidade, transmitir) nem imagem-na-imagem,
          // e sem "Guardar vídeo como…" no clique direito
          controlsList="nodownload noplaybackrate noremoteplayback"
          disablePictureInPicture
          disableRemotePlayback
          onContextMenu={(e) => e.preventDefault()}
          autoPlay={intro === false}
          crossOrigin={API_IS_CROSS_ORIGIN ? 'anonymous' : undefined}
          playsInline
          onTimeUpdate={onTime}
          onPause={() => save(true)}
          onPlay={onPlay}
          onEnded={() => { save(true); if (next) navigate(`/ver/${next.id}`, { replace: true, state: { fromNext: true } }); }}
        >
          {sub !== 'off' && (
            <track
              key={sub}
              kind="subtitles"
              src={sub === 'stored' ? subtitleUrl(id, playQ) : onlineSubtitleUrl(id, sub, playQ)}
              srcLang={sub === 'stored' ? 'pt' : (subs.online.find((x) => x.id === sub)?.iso || 'und')}
              label={sub === 'stored' ? 'Legenda' : (subs.online.find((x) => x.id === sub)?.language || 'Legenda')}
              default
              onLoad={(e) => { if (e.target.track) e.target.track.mode = 'showing'; }}
            />
          )}
        </video>
      )}
      {showNext && next && (
        <div className="next-up">
          <div className="small muted">A seguir</div>
          <div className="next-title">T{next.season}:E{next.episode}</div>
          <div className="next-actions">
            <button className="btn btn-white" onClick={() => navigate(`/ver/${next.id}`, { replace: true, state: { fromNext: true } })}><SkipForward size={18} />Próximo episódio ({countdown})</button>
            <button className="btn btn-glass" onClick={() => { dismissed.current = true; setShowNext(false); }}>Ficar</button>
          </div>
        </div>
      )}
    </div>
  );
}
