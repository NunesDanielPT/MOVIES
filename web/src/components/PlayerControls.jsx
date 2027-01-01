/**
 * Controlos próprios do leitor do site (iguais em todos os browsers):
 * barra de tempo com miniaturas, ±10 s, volume, legendas com estilo, ecrã inteiro,
 * atalhos de teclado e duplo clique (esquerda −10 s · direita +10 s · meio ecrã inteiro).
 * As legendas são desenhadas aqui (a faixa fica "hidden"), para o estilo ser o mesmo em todo o lado.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Play, Pause, RotateCcw, RotateCw, Volume2, Volume1, VolumeX, Maximize, Minimize, Captions, Check, SkipForward, Loader2,
} from 'lucide-react';

const clock = (s) => {
  s = Math.max(0, Math.floor(s || 0));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`;
};

export const SUB_SIZES = [{ v: 's', label: 'Pequeno' }, { v: 'm', label: 'Médio' }, { v: 'l', label: 'Grande' }, { v: 'xl', label: 'Muito grande' }];
export const SUB_LOOKS = [{ v: 'shadow', label: 'Contorno' }, { v: 'box', label: 'Fundo escuro' }, { v: 'yellow', label: 'Amarelo' }];

function loadSubStyle() {
  try { return { size: 'm', look: 'shadow', ...JSON.parse(localStorage.getItem('movies.subStyle') || '{}') }; } catch { return { size: 'm', look: 'shadow' }; }
}

/** texto da legenda → HTML seguro (só itálico/negrito/sublinhado e quebras de linha) */
function cueHtml(text) {
  const esc = String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return esc
    .replace(/&lt;(\/?)(i|b|u)&gt;/gi, '<$1$2>')
    .replace(/&lt;[^&]*?&gt;/g, '') // <c.x>, <v Nome>, <00:01.000>…
    .replace(/\n/g, '<br>');
}

export default function PlayerControls({
  video, root, idle, wake, title, next, onNext, subs, sub, onChooseSub, thumbs, thumbsUrl, onBack, startAt = 0,
}) {
  const minT = startAt > 0 ? startAt : 0; // o vídeo "começa" aqui (início cortado no painel, ex.: publicidade)
  const [playing, setPlaying] = useState(false);
  const [cur, setCur] = useState(0);
  const [dur, setDur] = useState(0);
  const [buf, setBuf] = useState(0);
  const [vol, setVol] = useState(() => Number(localStorage.getItem('movies.volume') ?? 1));
  const [muted, setMuted] = useState(false);
  const [full, setFull] = useState(false);
  const [waiting, setWaiting] = useState(true);
  const [hover, setHover] = useState(null); // { x, t } na barra
  const [dragging, setDragging] = useState(false);
  const [menu, setMenu] = useState(null); // 'subs' | null
  const [cue, setCue] = useState('');
  const [subStyle, setSubStyle] = useState(loadSubStyle);
  const [flash, setFlash] = useState(null); // { kind, side, n }
  const bar = useRef();
  const clickTimer = useRef();
  const flashTimer = useRef();

  const v = () => video.current;

  /* ---- estado do vídeo ---- */
  useEffect(() => {
    const el = v();
    if (!el) return;
    el.volume = Math.min(1, Math.max(0, vol));
    const on = {
      play: () => setPlaying(true),
      pause: () => setPlaying(false),
      timeupdate: () => { if (!dragging) setCur(el.currentTime); },
      durationchange: () => setDur(isFinite(el.duration) ? el.duration : 0),
      loadedmetadata: () => setDur(isFinite(el.duration) ? el.duration : 0),
      progress: () => { try { const b = el.buffered; setBuf(b.length ? b.end(b.length - 1) : 0); } catch { /* */ } },
      waiting: () => setWaiting(true),
      playing: () => setWaiting(false),
      canplay: () => setWaiting(false),
      volumechange: () => setMuted(el.muted || el.volume === 0),
    };
    Object.entries(on).forEach(([k, f]) => el.addEventListener(k, f));
    // os controlos podem aparecer depois de o vídeo já ter carregado (ex.: a seguir à intro)
    if (isFinite(el.duration) && el.duration > 0) setDur(el.duration);
    setCur(el.currentTime || 0);
    setPlaying(!el.paused);
    if (el.readyState >= 3) setWaiting(false);
    on.progress();
    return () => Object.entries(on).forEach(([k, f]) => el.removeEventListener(k, f));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [video.current, dragging]);

  /* ---- legendas desenhadas por nós ---- */
  useEffect(() => {
    const el = v();
    if (!el) return;
    setCue('');
    let tr = null;
    const onCue = () => {
      const a = tr?.activeCues;
      setCue(a && a.length ? [...a].map((c) => c.text).join('\n') : '');
    };
    // só a NOSSA legenda (o <track> da página). O Safari/iPhone também mostra as faixas de texto que vêm
    // dentro do MP4 (ex.: capítulos "Capítulo 2") — antes apanhávamos essa e aparecia em vez da legenda.
    const ours = () => el.querySelector('track')?.track || null;
    const attach = () => {
      const mine = ours();
      for (const t of el.textTracks) {
        if (sub === 'off' || t !== mine) { t.mode = 'disabled'; continue; }
        // ecrã inteiro do iPhone (leitor do sistema): só mostra faixas "showing"; fora dele desenhamos nós
        t.mode = el.webkitDisplayingFullscreen ? 'showing' : 'hidden';
        if (tr !== t) { tr?.removeEventListener('cuechange', onCue); tr = t; t.addEventListener('cuechange', onCue); }
      }
      onCue(); // a frase que já está a ser mostrada (o cuechange só vem na próxima)
    };
    attach();
    const t1 = setTimeout(attach, 300);
    const t2 = setTimeout(attach, 1500); // a faixa pode acabar de carregar depois
    el.textTracks.addEventListener?.('addtrack', attach);
    el.addEventListener('webkitbeginfullscreen', attach);
    el.addEventListener('webkitendfullscreen', attach);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      el.textTracks.removeEventListener?.('addtrack', attach);
      el.removeEventListener('webkitbeginfullscreen', attach);
      el.removeEventListener('webkitendfullscreen', attach);
      tr?.removeEventListener('cuechange', onCue);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sub, video.current]);

  /* ---- ecrã inteiro ---- */
  useEffect(() => {
    const f = () => setFull(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', f);
    return () => document.removeEventListener('fullscreenchange', f);
  }, []);
  const toggleFull = useCallback(() => {
    const el = v();
    if (document.fullscreenElement) document.exitFullscreen?.();
    else if (root.current?.requestFullscreen) root.current.requestFullscreen().catch(() => {});
    else el?.webkitEnterFullscreen?.(); // iPhone: só o leitor do sistema faz ecrã inteiro
  }, [root, video]);

  /* ---- ações ---- */
  const showFlash = (kind, side) => {
    clearTimeout(flashTimer.current);
    setFlash((f) => ({ kind, side, n: f?.kind === kind && f?.side === side ? f.n + 1 : 1, k: Date.now() }));
    flashTimer.current = setTimeout(() => setFlash(null), 650);
  };
  const togglePlay = useCallback(() => {
    const el = v();
    if (!el) return;
    if (el.paused) { el.play().catch(() => {}); showFlash('play'); } else { el.pause(); showFlash('pause'); }
  }, [video]);
  const seekBy = useCallback((s) => {
    const el = v();
    if (!el || !isFinite(el.duration)) return;
    el.currentTime = Math.min(el.duration - 0.5, Math.max(minT, el.currentTime + s));
    setCur(el.currentTime);
    showFlash('seek', s < 0 ? 'left' : 'right');
  }, [video]);
  const setVolume = useCallback((x) => {
    const el = v();
    const n = Math.min(1, Math.max(0, x));
    setVol(n);
    localStorage.setItem('movies.volume', String(n));
    if (el) { el.volume = n; el.muted = n === 0; }
  }, [video]);
  const toggleMute = () => { const el = v(); if (el) { el.muted = !el.muted; if (!el.muted && el.volume === 0) setVolume(0.5); } };
  const toggleSubs = () => {
    if (sub !== 'off') onChooseSub('off');
    else {
      const t = (subs.tracks || [])[0];
      onChooseSub(t ? (t.id === 'main' ? 'stored' : `x:${t.id}`) : subs.online?.[0]?.id || 'off');
    }
  };

  /* ---- teclado ---- */
  useEffect(() => {
    const onKey = (e) => {
      if (e.target.closest?.('input, textarea, select') || e.ctrlKey || e.metaKey || e.altKey) return;
      const el = v();
      if (!el) return;
      const k = e.key.toLowerCase();
      let done = true;
      if (k === ' ' || k === 'k') togglePlay();
      else if (k === 'arrowleft' || k === 'j') seekBy(-10);
      else if (k === 'arrowright' || k === 'l') seekBy(10);
      else if (k === 'arrowup') { setVolume(el.volume + 0.1); showFlash('vol'); }
      else if (k === 'arrowdown') { setVolume(el.volume - 0.1); showFlash('vol'); }
      else if (k === 'm') toggleMute();
      else if (k === 'f') toggleFull();
      else if (k === 'c') toggleSubs();
      else if (k === 'n' && next) onNext();
      else if (/^[0-9]$/.test(k) && isFinite(el.duration)) el.currentTime = minT + (Number(k) / 10) * (el.duration - minT);
      else if (k === 'escape' && !document.fullscreenElement && !menu) onBack();
      else if (k === 'escape' && menu) setMenu(null);
      else done = false;
      if (done) { e.preventDefault(); wake(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  /* ---- clique / duplo clique no vídeo ---- */
  const onSurface = (e) => {
    if (menu) { setMenu(null); return; }
    const touch = e.pointerType === 'touch' || e.nativeEvent?.pointerType === 'touch';
    const r = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    if (clickTimer.current) {
      // segundo clique: duplo
      clearTimeout(clickTimer.current);
      clickTimer.current = null;
      if (x < 0.4) seekBy(-10);
      else if (x > 0.6) seekBy(10);
      else if (!touch) toggleFull();
      return;
    }
    clickTimer.current = setTimeout(() => {
      clickTimer.current = null;
      if (touch) { if (idle) wake(); else togglePlay(); } else togglePlay();
    }, 260);
  };

  /* ---- barra de tempo ---- */
  const timeAt = (clientX) => {
    const r = bar.current.getBoundingClientRect();
    const p = Math.min(1, Math.max(0, (clientX - r.left) / r.width));
    return { p, t: Math.max(minT, p * (dur || 0)), x: clientX - r.left, w: r.width };
  };
  const onBarDown = (e) => {
    if (!dur) return;
    e.preventDefault();
    bar.current.setPointerCapture?.(e.pointerId);
    setDragging(true);
    const a = timeAt(e.clientX);
    setCur(a.t);
    setHover(a);
  };
  const onBarMove = (e) => {
    if (!dur) return;
    const a = timeAt(e.clientX);
    setHover(a);
    if (dragging) setCur(a.t);
  };
  const onBarUp = (e) => {
    if (!dragging) return;
    setDragging(false);
    const a = timeAt(e.clientX);
    const el = v();
    if (el) el.currentTime = a.t;
    if (e.pointerType === 'touch') setHover(null);
  };

  const chooseStyle = (patch) => {
    const n = { ...subStyle, ...patch };
    setSubStyle(n);
    localStorage.setItem('movies.subStyle', JSON.stringify(n));
  };

  const thumb = hover && thumbs?.ready ? (() => {
    const i = Math.min(thumbs.count - 1, Math.floor(hover.t / thumbs.interval));
    return { col: i % thumbs.cols, row: Math.floor(i / thumbs.cols) };
  })() : null;
  const previewLeft = hover ? Math.min(Math.max(hover.x, (thumbs?.w || 60) / 2 + 4), hover.w - (thumbs?.w || 60) / 2 - 4) : 0;
  const pct = dur ? (cur / dur) * 100 : 0;
  const VolIcon = muted ? VolumeX : vol < 0.5 ? Volume1 : Volume2;

  return (
    <>
      {/* legendas */}
      {cue && (
        <div className={`pc-subs size-${subStyle.size} look-${subStyle.look} ${idle ? '' : 'raised'}`}>
          <span dangerouslySetInnerHTML={{ __html: cueHtml(cue) }} />
        </div>
      )}

      {/* superfície para cliques (por cima do vídeo, por baixo dos controlos) */}
      <div className="pc-surface" onPointerUp={onSurface} onDoubleClick={(e) => e.preventDefault()} />

      {waiting && <div className="pc-wait"><Loader2 size={54} className="spin" /></div>}

      {flash && (
        <div key={flash.k} className={`pc-flash ${flash.side || 'center'}`}>
          {flash.kind === 'seek' && <><span className="pc-flash-icon">{flash.side === 'left' ? <RotateCcw size={30} /> : <RotateCw size={30} />}</span><b>{flash.side === 'left' ? '−' : '+'}{10 * flash.n} s</b></>}
          {flash.kind === 'play' && <span className="pc-flash-icon"><Play size={34} fill="currentColor" /></span>}
          {flash.kind === 'pause' && <span className="pc-flash-icon"><Pause size={34} fill="currentColor" /></span>}
          {flash.kind === 'vol' && <><span className="pc-flash-icon"><VolIcon size={30} /></span><b>{Math.round((muted ? 0 : vol) * 100)}%</b></>}
        </div>
      )}

      <div className={`pc-bottom ${idle && !menu && !dragging ? 'hide' : ''}`} onPointerDown={wake}>
        <div
          ref={bar}
          className={`pc-bar ${dragging ? 'drag' : ''}`}
          onPointerDown={onBarDown}
          onPointerMove={onBarMove}
          onPointerUp={onBarUp}
          onPointerLeave={() => !dragging && setHover(null)}
        >
          <div className="pc-track">
            {minT > 0 && dur > 0 && <div className="pc-cut" style={{ width: `${(minT / dur) * 100}%` }} title="Cortado no painel" />}
            <div className="pc-buf" style={{ width: `${dur ? Math.min(100, (buf / dur) * 100) : 0}%` }} />
            <div className="pc-played" style={{ width: `${pct}%` }} />
            {hover && <div className="pc-hoverfill" style={{ width: `${(hover.t / (dur || 1)) * 100}%` }} />}
          </div>
          <div className="pc-knob" style={{ left: `${pct}%` }} />
          {hover && (
            <div className="pc-preview" style={{ left: previewLeft }}>
              {thumb && (
                <div
                  className="pc-thumb"
                  style={{
                    width: thumbs.w * 1.25, height: thumbs.h * 1.25,
                    backgroundImage: `url(${thumbsUrl})`,
                    backgroundSize: `${thumbs.cols * thumbs.w * 1.25}px ${thumbs.rows * thumbs.h * 1.25}px`,
                    backgroundPosition: `-${thumb.col * thumbs.w * 1.25}px -${thumb.row * thumbs.h * 1.25}px`,
                  }}
                />
              )}
              <span className="pc-preview-time">{clock(hover.t)}</span>
            </div>
          )}
        </div>

        <div className="pc-row">
          <button className="pc-btn" onClick={togglePlay} title={playing ? 'Pausa (espaço)' : 'Ver (espaço)'}>
            {playing ? <Pause size={30} fill="currentColor" /> : <Play size={30} fill="currentColor" />}
          </button>
          <button className="pc-btn" onClick={() => seekBy(-10)} title="Recuar 10 s (←)"><RotateCcw size={26} /><span className="pc-ten">10</span></button>
          <button className="pc-btn" onClick={() => seekBy(10)} title="Avançar 10 s (→)"><RotateCw size={26} /><span className="pc-ten">10</span></button>
          <div className="pc-vol">
            <button className="pc-btn" onClick={toggleMute} title="Som (M)"><VolIcon size={26} /></button>
            <input
              type="range" min="0" max="1" step="0.02" value={muted ? 0 : vol}
              onChange={(e) => setVolume(Number(e.target.value))}
              style={{ '--v': `${(muted ? 0 : vol) * 100}%` }}
              aria-label="Volume"
            />
          </div>
          <span className="pc-time">{clock(cur)} <span className="muted">/ {clock(dur)}</span></span>
          <div className="pc-title">{title}</div>
          {next && <button className="pc-btn" onClick={onNext} title={`Próximo episódio: T${next.season}:E${next.episode} (N)`}><SkipForward size={26} /></button>}
          <div className="pc-menu-wrap">
            <button className={`pc-btn ${sub !== 'off' ? 'on' : ''}`} onClick={() => setMenu((m) => (m === 'subs' ? null : 'subs'))} title="Legendas (C)"><Captions size={28} /></button>
            {menu === 'subs' && (
              <div className={`pc-menu ${subs.online.length ? "" : "compact"}`} onPointerDown={(e) => e.stopPropagation()}>
                <div className="pc-menu-cols">
                  <div className="pc-menu-col">
                    <div className="sub-menu-title">Legendas</div>
                    <button className={sub === 'off' ? 'active' : ''} onClick={() => onChooseSub('off')}>{sub === 'off' && <Check size={15} />}Desligadas</button>
                    {(subs.tracks || []).map((t) => {
                      const v = t.id === 'main' ? 'stored' : `x:${t.id}`;
                      const many = (subs.tracks || []).length > 1;
                      return (
                        <button key={t.id} className={sub === v ? 'active' : ''} onClick={() => onChooseSub(v)}>
                          {sub === v && <Check size={15} />}{many || t.lang ? (t.name || 'Legenda') : 'Legenda da biblioteca'}
                        </button>
                      );
                    })}
                    {subs.loading && <div className="sub-menu-note">A procurar no OpenSubtitles…</div>}
                    {!subs.loading && subs.clientOnly && !(subs.tracks || []).length && <div className="sub-menu-note">Este título ainda não tem legenda.</div>}
                    {!subs.loading && !subs.clientOnly && subs.online.length === 0 && <div className="sub-menu-note">{subs.error || 'Sem legendas online para este título.'}</div>}
                    {subs.online.length > 0 && <div className="sub-menu-title small">OpenSubtitles (só o administrador vê)</div>}
                    <div className="sub-menu-list">
                      {subs.online.map((x) => (
                        <button key={x.id} className={sub === x.id ? 'active' : ''} onClick={() => onChooseSub(x.id)} title={x.name}>
                          {sub === x.id && <Check size={15} />}
                          <span className="sub-lang">{x.language}</span>
                          <span className="sub-name">{x.release || x.name}</span>
                          <span className="sub-dl">{x.downloads}↓</span>
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="pc-menu-col narrow">
                    <div className="sub-menu-title">Tamanho</div>
                    {SUB_SIZES.map((o) => <button key={o.v} className={subStyle.size === o.v ? 'active' : ''} onClick={() => chooseStyle({ size: o.v })}>{subStyle.size === o.v && <Check size={15} />}{o.label}</button>)}
                    <div className="sub-menu-title">Aspeto</div>
                    {SUB_LOOKS.map((o) => <button key={o.v} className={subStyle.look === o.v ? 'active' : ''} onClick={() => chooseStyle({ look: o.v })}>{subStyle.look === o.v && <Check size={15} />}{o.label}</button>)}
                  </div>
                </div>
              </div>
            )}
          </div>
          <button className="pc-btn" onClick={toggleFull} title="Ecrã inteiro (F)">{full ? <Minimize size={28} /> : <Maximize size={28} />}</button>
        </div>
      </div>
    </>
  );
}
