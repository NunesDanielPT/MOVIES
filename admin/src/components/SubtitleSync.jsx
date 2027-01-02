import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Play, Pause, RotateCcw, Save, ZoomIn, ZoomOut, SkipBack, SkipForward, Headphones, Check, AudioLines, Sparkles, Anchor } from 'lucide-react';
import { api, API_BASE, auth, streamUrl, subtitleUrl, API_IS_CROSS_ORIGIN } from '../api.js';
import { Modal, Spinner } from './ui.jsx';
import { useToast } from '../antd.jsx';

/* ---------- legenda WebVTT → frases ---------- */
function toSec(t) {
  const p = t.trim().split(':');
  const s = Number(p.pop().replace(',', '.'));
  const m = Number(p.pop() || 0);
  const h = Number(p.pop() || 0);
  return h * 3600 + m * 60 + s;
}
function parseVtt(text) {
  const out = [];
  for (const block of text.replace(/\r/g, '').split(/\n{2,}/)) {
    const lines = block.split('\n');
    const i = lines.findIndex((l) => l.includes('-->'));
    if (i < 0) continue;
    const [a, b] = lines[i].split('-->');
    const s = toSec(a), e = toSec(b.trim().split(/\s+/)[0]);
    if (Number.isFinite(s) && Number.isFinite(e)) out.push({ s, e, text: lines.slice(i + 1).join('\n').replace(/<[^>]+>/g, '').trim() });
  }
  return out.sort((x, y) => x.s - y.s);
}

const clock = (sec) => {
  const v = Math.max(0, sec || 0);
  const h = Math.floor(v / 3600), m = Math.floor((v % 3600) / 60), s = Math.floor(v % 60), d = Math.floor((v * 10) % 10);
  return `${h ? `${h}:` : ''}${String(m).padStart(h ? 2 : 1, '0')}:${String(s).padStart(2, '0')}.${d}`;
};
const fmtOff = (o) => `${o > 0 ? '+' : o < 0 ? '−' : ''}${Math.abs(o).toFixed(2).replace('.', ',')} s`;
const VERDICT = { ok: 'Já estava certa', fixed: 'Encontrado', unsure: 'Sem confiança', mismatch: 'Parece ser de outra versão', few: 'Poucas frases para comparar' };

const WAVE_WIN = 60; // a onda do som é pedida em blocos de 60 s
const ZOOMS = [10, 20, 40, 80];

/**
 * Sincronizar legenda com timeline (só no painel).
 * source: { kind: 'stored' } ou { kind: 'online', id, label } (OpenSubtitles — guarda já corrigida).
 */
export default function SubtitleSync({ media, source, onClose, onSaved }) {
  const toast = useToast();
  const video = useRef();
  const lane = useRef();
  const [cues, setCues] = useState(null);
  const [err, setErr] = useState('');
  const [offset, setOffset] = useState(0);
  const [scale, setScale] = useState(1); // velocidade (ex.: 1,0427 = legenda de 25 fps num vídeo a 23,976 fps)
  const [auto, setAuto] = useState(null); // { running, phase } ou o resultado do alinhamento automático
  const [vinfo, setVinfo] = useState(null); // { fps } do vídeo
  // acerto em 2 pontos: 1.º ponto fixado { T: tempo no vídeo, x: tempo original da legenda nesse ponto }
  const [anchor, setAnchor] = useState(null);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  useEffect(() => {
    if (media.remote) return;
    api(`/admin/media/${media.id}/video-info`).then((d) => alive.current && setVinfo(d)).catch(() => {});
  }, [media.id, media.remote]);
  const [t, setT] = useState(0);
  const [dur, setDur] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [zoom, setZoom] = useState(20); // segundos visíveis na timeline
  const [waves, setWaves] = useState({}); // início do bloco → picos
  const [width, setWidth] = useState(800);
  const [saving, setSaving] = useState(false);
  const drag = useRef(null);
  // faixas de áudio do ficheiro (ex.: ITA + ENG): ouvir cada uma com o vídeo, escolher a principal e o que fica
  const [tracks, setTracks] = useState(null);
  const [listen, setListen] = useState(null); // faixa que se ouve agora
  const [main, setMain] = useState(null);     // faixa que vai ficar em 1.º (a que toca no site/apps)
  const [keep, setKeep] = useState(() => new Set()); // faixas que ficam no ficheiro
  const [scope, setScope] = useState('episode');
  const [applying, setApplying] = useState(false);
  const aud = useRef();
  const audStart = useRef(0);
  const multi = tracks?.length > 1;
  const firstIdx = tracks?.[0]?.index;
  const external = multi && listen != null && listen !== firstIdx; // a ouvir uma faixa que não é a 1.ª → áudio à parte

  useEffect(() => {
    if (media.remote) return;
    api(`/admin/media/${media.id}/audio`).then((d) => {
      setTracks(d.tracks);
      const f = d.tracks[0]?.index ?? null;
      setListen(f); setMain(f); setKeep(new Set(d.tracks.map((x) => x.index)));
    }).catch(() => setTracks([]));
  }, [media.id, media.remote]);

  // a faixa escolhida toca num <audio> ao lado, acertado com o vídeo (o browser só toca a 1.ª faixa do vídeo)
  const startAud = useCallback(() => {
    const v = video.current, a = aud.current;
    if (!v || !a || listen == null) return;
    const at = Math.max(0, v.currentTime);
    audStart.current = at;
    a.src = `${API_BASE}/admin/media/${media.id}/audio/${listen}/preview.mp3?at=${at.toFixed(2)}&dur=1800&t=${encodeURIComponent(auth.token || '')}`;
    if (!v.paused) a.play().catch(() => {});
  }, [listen, media.id]);
  useEffect(() => {
    const v = video.current, a = aud.current;
    if (!v || !a) return undefined;
    v.muted = !!external;
    if (!external) { a.pause(); a.removeAttribute('src'); return undefined; }
    const onPlay = () => startAud();
    const onPause = () => a.pause();
    const onSeek = () => { if (!v.paused) startAud(); };
    v.addEventListener('play', onPlay); v.addEventListener('pause', onPause); v.addEventListener('seeked', onSeek);
    if (!v.paused) startAud();
    const drift = setInterval(() => {
      if (!v.paused && a.readyState >= 2 && Math.abs(audStart.current + a.currentTime - v.currentTime) > 0.35) startAud();
    }, 1000);
    return () => { clearInterval(drift); v.removeEventListener('play', onPlay); v.removeEventListener('pause', onPause); v.removeEventListener('seeked', onSeek); };
  }, [external, startAud, cues]);

  const audioOnly = source.kind === 'none'; // aberto em "Faixas de áudio": só a timeline do som
  // carrega a legenda
  useEffect(() => {
    if (audioOnly) { setCues([]); return; }
    const url = source.kind === 'stored'
      ? subtitleUrl(media.id)
      : `${API_BASE}/media/${media.id}/subtitles/${encodeURIComponent(source.id)}.vtt?t=${encodeURIComponent(auth.token || '')}${source.lang ? `&lang=${source.lang}` : ''}`;
    fetch(url).then((r) => (r.ok ? r.text() : Promise.reject(new Error(`Erro ${r.status} ao carregar a legenda`))))
      .then((txt) => { const c = parseVtt(txt); if (!c.length) throw new Error('A legenda está vazia ou num formato desconhecido'); setCues(c); })
      .catch((e) => setErr(e.message));
  }, [media.id, source]);

  // largura da timeline
  useEffect(() => {
    const el = lane.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth || 800));
    ro.observe(el);
    return () => ro.disconnect();
  }, [cues]);

  // tempo do vídeo (suave enquanto toca)
  useEffect(() => {
    let raf;
    const loop = () => { if (video.current) setT(video.current.currentTime); raf = requestAnimationFrame(loop); };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  const view0 = Math.max(0, t - zoom / 2); // início da janela visível
  const pps = width / zoom;                 // píxeis por segundo

  // onda do som dos blocos visíveis (por faixa: chave "faixa:início"; "" = a 1.ª faixa)
  const waveTracks = multi ? tracks.map((x) => x.index) : [''];
  useEffect(() => {
    if (!dur || tracks === null) return;
    const first = Math.floor(view0 / WAVE_WIN) * WAVE_WIN;
    for (const trk of waveTracks) {
      for (let w = first; w < view0 + zoom && w < dur; w += WAVE_WIN) {
        const k = `${trk}:${w}`;
        if (waves[k] !== undefined) continue;
        setWaves((x) => ({ ...x, [k]: null }));
        api(`/admin/media/${media.id}/waveform?from=${w}&dur=${WAVE_WIN}&bins=1200${trk !== '' ? `&track=${trk}` : ''}`)
          .then((r) => setWaves((x) => ({ ...x, [k]: r.peaks })))
          .catch(() => setWaves((x) => ({ ...x, [k]: [] })));
      }
    }
    // eslint-disable-next-line
  }, [Math.floor(view0 / 5), zoom, dur, media.id, tracks]);

  // desenha uma onda num canvas
  const draw = (c, trk, h, color) => {
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(width * dpr); c.height = h * dpr;
    const g = c.getContext('2d');
    g.scale(dpr, dpr);
    g.clearRect(0, 0, width, h);
    g.fillStyle = color;
    for (let x = 0; x < width; x += 2) {
      const sec = view0 + x / pps;
      const w = Math.floor(sec / WAVE_WIN) * WAVE_WIN;
      const pk = waves[`${trk}:${w}`];
      if (!pk || !pk.length) continue;
      const v = pk[Math.min(pk.length - 1, Math.floor(((sec - w) / WAVE_WIN) * pk.length))] || 0;
      const bh = Math.max(1, v * (h - 6));
      g.fillRect(x, (h - bh) / 2, 1.5, bh);
    }
  };
  const canvas = useRef();
  const trackCanvas = useRef({});
  useEffect(() => {
    // na faixa das legendas mostra a onda da faixa que se está a ouvir
    draw(canvas.current, multi ? listen : '', 70, 'rgba(96, 165, 250, 0.55)');
    if (multi) for (const x of tracks) draw(trackCanvas.current[x.index], x.index, 44, x.index === listen ? 'rgba(52, 211, 153, 0.75)' : keep.has(x.index) ? 'rgba(148, 163, 184, 0.55)' : 'rgba(239, 68, 68, 0.35)');
    // eslint-disable-next-line
  }, [waves, view0, pps, width, listen, keep, tracks]);

  const trackName = (x) => x.languageName || (x.language && x.language !== 'und' ? x.language : `Faixa ${x.n}`);
  const chosenMain = tracks?.find((x) => x.index === main);
  const drops = multi ? tracks.filter((x) => x.index !== main && !keep.has(x.index)) : [];
  const audioChanged = multi && (main !== firstIdx || drops.length > 0);
  async function applyAudio() {
    if (!audioChanged) return;
    setApplying(true);
    try {
      const r = await api(`/admin/media/${media.id}/audio`, { method: 'POST', body: { index: main, keep: [...keep].filter((i) => i !== main), scope } });
      toast(`Áudio: ${trackName(chosenMain)} em 1.º${drops.length ? `, ${drops.map(trackName).join(', ')} apagado(s)` : ''} — ${r.queued} ficheiro(s) na fila (Tarefas)`);
      if (r.skipped?.length) toast(r.skipped.slice(0, 5).join(' · '), 'info');
    } catch (e) { toast(e.message, 'error'); } finally { setApplying(false); }
  }

  const seek = (sec) => { if (video.current) video.current.currentTime = Math.max(0, Math.min(dur || sec, sec)); };
  const toggle = () => { const v = video.current; if (!v) return; if (v.paused) v.play().catch(() => {}); else v.pause(); };
  const nudge = useCallback((d) => setOffset((o) => Math.round((o + d) * 100) / 100), []);

  // teclado: espaço = play/pausa, G/H = legenda mais cedo/mais tarde (Shift = 0,5 s), ←/→ = 2 s
  useEffect(() => {
    const onKey = (e) => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
      const k = e.key.toLowerCase();
      if (k === ' ') { e.preventDefault(); toggle(); }
      if (k === 'g') nudge(e.shiftKey ? -0.5 : -0.1);
      if (k === 'h') nudge(e.shiftKey ? 0.5 : 0.1);
      if (k === 'arrowleft') seek((video.current?.currentTime || 0) - 2);
      if (k === 'arrowright') seek((video.current?.currentTime || 0) + 2);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line
  }, [nudge, dur]);

  // arrastar as frases = mudar o desvio; clicar na régua/onda = saltar para esse ponto
  const onLaneDown = (e) => {
    if (e.button !== 0) return;
    drag.current = { x: e.clientX, off: offset, moved: false };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const onLaneMove = (e) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    if (Math.abs(dx) > 2) d.moved = true;
    if (d.moved) setOffset(Math.round((d.off + dx / pps) * 100) / 100);
  };
  const onLaneUp = (e) => {
    const d = drag.current;
    drag.current = null;
    if (d && !d.moved) {
      const r = lane.current.getBoundingClientRect();
      seek(view0 + (e.clientX - r.left) / pps);
    }
  };
  const onScrub = (e) => {
    const r = lane.current.getBoundingClientRect();
    seek(view0 + (e.clientX - r.left) / pps);
  };

  const at = (x) => x * scale + offset; // tempo da frase depois de corrigida
  const visible = useMemo(() => (cues || []).filter((c) => at(c.e) > view0 - 1 && at(c.s) < view0 + zoom + 1), [cues, offset, scale, view0, zoom]); // eslint-disable-line
  const current = (cues || []).find((c) => t >= at(c.s) && t <= at(c.e));
  const nextCue = (cues || []).find((c) => at(c.s) > t);
  const prevCue = [...(cues || [])].reverse().find((c) => at(c.e) < t);

  // marcas da régua
  const step = zoom <= 10 ? 1 : zoom <= 20 ? 2 : zoom <= 40 ? 5 : 10;
  const ticks = [];
  for (let s = Math.ceil(view0 / step) * step; s < view0 + zoom; s += step) ticks.push(s);

  async function save() {
    if (!offset && scale === 1 && source.kind === 'stored') return;
    setSaving(true);
    const sc = scale !== 1 ? ` · velocidade ×${scale.toFixed(4).replace('.', ',')}` : '';
    try {
      if (source.kind === 'stored') await api(`/admin/media/${media.id}/subtitle/shift`, { method: 'POST', body: { seconds: offset, scale } });
      else await api(`/admin/media/${media.id}/opensubtitles/${source.id}`, { method: 'POST', body: { shift: offset, scale, lang: source.lang || undefined, as: source.as || undefined } });
      toast(source.kind === 'stored' ? `Legenda corrigida (${fmtOff(offset)}${sc}) para toda a gente` : `Legenda guardada${offset || scale !== 1 ? ` com ${fmtOff(offset)}${sc}` : ''}`);
      onSaved?.();
      onClose();
    } catch (e) { toast(e.message, 'error'); } finally { setSaving(false); }
  }

  // acertar automaticamente: o servidor compara as frases com a voz do filme (fila das legendas, em Tarefas)
  async function autoAlign() {
    setAuto({ running: true, phase: 'na fila' });
    try {
      const body = { source: source.kind === 'stored' ? 'main' : { online: source.id, lang: source.lang || null } };
      const { job } = await api(`/admin/media/${media.id}/subtitle/align`, { method: 'POST', body });
      for (;;) {
        await new Promise((ok) => setTimeout(ok, 1500));
        if (!alive.current) return;
        const j = (await api('/admin/jobs').catch(() => [])).find((x) => x.id === job);
        if (!j) throw new Error('A tarefa desapareceu');
        if (j.state === 'queued' || j.state === 'running') { setAuto({ running: true, phase: j.state === 'queued' ? 'na fila (há outras legendas antes)' : 'a ouvir o filme…' }); continue; }
        if (j.state === 'error') throw new Error(j.error || 'Falhou');
        if (j.state === 'cancelled') { setAuto(null); return; }
        const r = j.result;
        setAuto(r);
        if (r.verdict === 'fixed' || r.verdict === 'ok') { setOffset(r.offset); setScale(r.scale); }
        return;
      }
    } catch (e) { if (alive.current) { toast(e.message, 'error'); setAuto(null); } }
  }
  const useGuess = () => { setOffset(auto.offset); setScale(auto.scale); };

  /** muda a velocidade sem perder o acerto no ponto onde se está a ver */
  const setSpeed = (s) => {
    const T = video.current?.currentTime || 0;
    const x = (T - offset) / scale;
    setScale(s);
    setOffset(Math.round((T - x * s) * 100) / 100);
  };
  const fixFirst = () => {
    const T = video.current?.currentTime || 0;
    setAnchor({ T, x: (T - offset) / scale });
    toast('1.º ponto fixado. Agora vai a uma fala perto do fim e acerta o desvio aí.', 'info');
  };
  const fixSecond = () => {
    const T1 = video.current?.currentTime || 0;
    const x1 = (T1 - offset) / scale;
    if (!anchor || Math.abs(T1 - anchor.T) < 120 || Math.abs(x1 - anchor.x) < 60) {
      toast('O 2.º ponto tem de estar bem longe do 1.º (pelo menos 2 minutos — de preferência perto do fim)', 'warning');
      return;
    }
    const s = (T1 - anchor.T) / (x1 - anchor.x);
    if (!(s > 0.8 && s < 1.25)) { toast(`Velocidade calculada estranha (×${s.toFixed(3)}) — confirma as duas falas`, 'warning'); return; }
    setScale(Math.round(s * 100000) / 100000);
    setOffset(Math.round((anchor.T - anchor.x * s) * 100) / 100);
    setAnchor(null);
    toast(`Velocidade ×${s.toFixed(4).replace('.', ',')} — confirma numa fala do meio e guarda`, 'success');
  };

  return (
    <Modal open size="lg" onClose={onClose} title={`${audioOnly ? 'Faixas de áudio' : 'Sincronizar legenda'} — ${media.name}${media.season != null ? ` T${media.season}E${media.episode}` : ''}`}
      subtitle={audioOnly ? 'Ouve cada língua com o vídeo, escolhe a principal (a que toca no site e nas apps) e as que ficam no ficheiro' : source.kind === 'stored' ? 'Legenda da biblioteca · arrasta os blocos na timeline até baterem com a fala' : `OpenSubtitles: ${source.label} · ajusta e guarda na biblioteca`}>
      {err ? <div className="alert alert-error">{err}</div> : !cues ? <div className="loading-block"><Spinner size={22} /></div> : (
        <div className="subsync">
          <div className="subsync-video">
            <video
              ref={video}
              src={streamUrl(media.id)}
              crossOrigin={API_IS_CROSS_ORIGIN ? 'anonymous' : undefined}
              onLoadedMetadata={(e) => setDur(e.currentTarget.duration || 0)}
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
              onClick={toggle}
              playsInline
            />
            {current && <div className="subsync-caption">{current.text.split('\n').map((l, i) => <span key={i}>{l}</span>)}</div>}
          </div>

          <div className="subsync-bar">
            <button className="btn btn-sm btn-ghost" onClick={() => seek(t - 5)} title="−5 s"><SkipBack size={14} /></button>
            <button className="btn btn-sm btn-primary" onClick={toggle} title="Espaço">{playing ? <Pause size={14} /> : <Play size={14} />}</button>
            <button className="btn btn-sm btn-ghost" onClick={() => seek(t + 5)} title="+5 s"><SkipForward size={14} /></button>
            <span className="mono small">{clock(t)} / {clock(dur)}</span>
            <span className="grow" />
            {!audioOnly && <button className="btn btn-sm btn-ghost" onClick={() => prevCue && seek(at(prevCue.s) - 0.3)} disabled={!prevCue}>‹ frase anterior</button>}
            {!audioOnly && <button className="btn btn-sm btn-ghost" onClick={() => nextCue && seek(at(nextCue.s) - 0.3)} disabled={!nextCue}>próxima frase ›</button>}
            <button className="btn btn-sm btn-ghost" onClick={() => setZoom(ZOOMS[Math.max(0, ZOOMS.indexOf(zoom) - 1)])} disabled={zoom === ZOOMS[0]} title="Aproximar"><ZoomIn size={14} /></button>
            <button className="btn btn-sm btn-ghost" onClick={() => setZoom(ZOOMS[Math.min(ZOOMS.length - 1, ZOOMS.indexOf(zoom) + 1)])} disabled={zoom === ZOOMS[ZOOMS.length - 1]} title="Afastar"><ZoomOut size={14} /></button>
          </div>

          <div className="subsync-timeline">
            <div className="subsync-ruler" onPointerDown={onScrub}>
              {ticks.map((s) => <span key={s} style={{ left: (s - view0) * pps }}>{clock(s).replace(/\.\d$/, '')}</span>)}
            </div>
            <div ref={lane} className="subsync-lane" onPointerDown={onLaneDown} onPointerMove={onLaneMove} onPointerUp={onLaneUp}>
              <canvas ref={canvas} className="subsync-wave" style={{ width: '100%', height: 70 }} />
              {(offset !== 0 || scale !== 1) && visible.map((c, i) => (
                <div key={`g${i}`} className="subsync-ghost" style={{ left: (c.s - view0) * pps, width: Math.max(3, (c.e - c.s) * pps) }} />
              ))}
              {visible.map((c, i) => (
                <div key={i} className={`subsync-cue ${current === c ? 'on' : ''}`} style={{ left: (at(c.s) - view0) * pps, width: Math.max(3, (c.e - c.s) * scale * pps) }} title={c.text}>
                  <span>{c.text.replace(/\n/g, ' ')}</span>
                </div>
              ))}
              <div className="subsync-playhead" style={{ left: (t - view0) * pps }} />
            </div>
            {multi && tracks.map((x) => (
              <div key={x.index} className={`ss-track ${listen === x.index ? 'listening' : ''} ${!keep.has(x.index) && x.index !== main ? 'dropped' : ''}`}>
                <div className="ss-track-head">
                  <button className={`btn btn-sm ${listen === x.index ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setListen(x.index)} title="Ouvir esta faixa com o vídeo">
                    <Headphones size={13} />{listen === x.index ? 'A ouvir' : 'Ouvir'}
                  </button>
                  <b>{trackName(x)}</b>
                  <span className="small muted mono">{[x.codec?.toUpperCase(), x.channels === 6 ? '5.1' : x.channels === 8 ? '7.1' : x.channels === 2 ? 'estéreo' : x.channels === 1 ? 'mono' : null, x.title].filter(Boolean).join(' · ')}</span>
                  {x.index === firstIdx && <span className="tag">toca agora</span>}
                  <span className="grow" />
                  <label className="ss-opt" title="Fica em 1.º: é a que toca no site e nas apps">
                    <input type="radio" name="ss-main" checked={main === x.index} onChange={() => { setMain(x.index); setKeep((k) => new Set([...k, x.index])); }} />principal
                  </label>
                  <label className="ss-opt" title="Desmarca para apagar esta faixa do ficheiro">
                    <input type="checkbox" checked={keep.has(x.index) || main === x.index} disabled={main === x.index} onChange={(e) => setKeep((k) => { const n = new Set(k); if (e.target.checked) n.add(x.index); else n.delete(x.index); return n; })} />manter
                  </label>
                </div>
                <div className="ss-track-lane" onPointerDown={onScrub}>
                  <canvas ref={(el) => { trackCanvas.current[x.index] = el; }} style={{ width: '100%', height: 44 }} />
                  <div className="subsync-playhead" style={{ left: (t - view0) * pps }} />
                  {!keep.has(x.index) && x.index !== main && <span className="ss-drop-label">vai ser apagada</span>}
                </div>
              </div>
            ))}
          </div>
          <audio ref={aud} hidden preload="auto" />
          {multi && (
            <div className="ss-audio-actions">
              <AudioLines size={15} />
              <span className="small">
                {audioChanged
                  ? <><b>{trackName(chosenMain)}</b> fica a tocar{drops.length ? <> · apagar: <b className="err">{drops.map(trackName).join(', ')}</b></> : ''}</>
                  : <span className="muted">Escolhe a faixa <b>principal</b> e desmarca <b>manter</b> nas que queres apagar.</span>}
              </span>
              <span className="grow" />
              {media.type === 'series' && (
                <select className="input input-sm" value={scope} onChange={(e) => setScope(e.target.value)} title="Nos outros episódios procura as mesmas línguas">
                  <option value="episode">Este episódio</option>
                  <option value="season">Temporada {media.season}</option>
                  <option value="series">Série toda</option>
                </select>
              )}
              <button className="btn btn-sm btn-primary" onClick={applyAudio} disabled={!audioChanged || applying}>
                {applying ? <Spinner size={13} /> : <Check size={14} />}Aplicar áudio
              </button>
            </div>
          )}
          {audioOnly && tracks && tracks.length <= 1 && (
            <div className="alert alert-warn small">
              Este ficheiro só tem {tracks.length ? 'uma faixa' : 'nenhuma faixa'} de áudio. Se o original tinha mais (ex.: “ENG.ITA” no nome), a conversão para MP4 ficou só com uma — volta a descarregar e, antes, em <b>Definições → Conversões</b> escolhe “Faixas de áudio a guardar: Todas” ou a língua preferida.
            </div>
          )}
          {!audioOnly && <p className="small muted">
            <b>Como acertar:</b> encontra uma fala (vê a onda do som a azul), e <b>arrasta os blocos das legendas</b> até começarem onde a fala começa.
            Também podes usar os botões abaixo ou as teclas <b>G</b> (mais cedo) e <b>H</b> (mais tarde); <b>espaço</b> põe a tocar ou em pausa.
            Clicar na régua ou na onda salta para esse ponto.
          </p>}

          {!audioOnly && !media.remote && (
            <div className={`subsync-auto ${auto && !auto.running ? `v-${auto.verdict}` : ''}`}>
              <Sparkles size={15} />
              <span className="small grow">
                {!auto ? <>Compara as frases da legenda com a voz do filme e encontra o atraso (e a velocidade, ex.: legenda de 25 fps).</>
                  : auto.running ? <span className="muted">{auto.phase}</span>
                    : <><b>{VERDICT[auto.verdict]}</b> — {auto.info}{auto.verdict === 'fixed' ? '. Confirma numa fala e guarda.' : ''}</>}
              </span>
              {auto && !auto.running && (auto.verdict === 'unsure' || auto.verdict === 'mismatch') && (auto.offset || auto.scale !== 1) && (
                <button className="btn btn-sm btn-ghost" onClick={useGuess} title="Aplica o melhor palpite na timeline (confirma antes de guardar)">Experimentar o palpite</button>
              )}
              <button className="btn btn-sm btn-primary" onClick={autoAlign} disabled={auto?.running}>{auto?.running ? <Spinner size={13} /> : <Sparkles size={13} />}Acertar automaticamente</button>
            </div>
          )}

          {!audioOnly && <div className="subsync-offset">
            <span className="small muted">Desvio</span>
            <button className="btn btn-sm btn-ghost" onClick={() => nudge(-1)}>−1 s</button>
            <button className="btn btn-sm btn-ghost" onClick={() => nudge(-0.1)}>−0,1</button>
            <input className="input input-sm mono" value={String(offset).replace('.', ',')} onChange={(e) => { const v = Number(e.target.value.replace(',', '.')); if (Number.isFinite(v)) setOffset(v); }} />
            <button className="btn btn-sm btn-ghost" onClick={() => nudge(0.1)}>+0,1</button>
            <button className="btn btn-sm btn-ghost" onClick={() => nudge(1)}>+1 s</button>
            <button className="btn btn-sm btn-ghost" onClick={() => { setOffset(0); setScale(1); }} disabled={!offset && scale === 1} title="Repor"><RotateCcw size={14} /></button>
            <span className={`subsync-offval ${offset || scale !== 1 ? 'on' : ''}`}>
              {offset ? `legendas ${offset > 0 ? 'mais tarde' : 'mais cedo'} ${fmtOff(offset)}` : 'sem desvio'}
              {scale !== 1 && <> · velocidade ×{scale.toFixed(4).replace('.', ',')} <button className="link-btn" onClick={() => setScale(1)} title="Sem correção de velocidade">×</button></>}
            </span>
            <span className="grow" />
            <button className="btn btn-primary" onClick={save} disabled={saving || (source.kind === 'stored' && !offset && scale === 1)}>
              {saving ? <Spinner size={14} /> : <Save size={15} />}{source.kind === 'stored' ? 'Guardar para todos' : 'Guardar na biblioteca'}
            </button>
          </div>}

          {!audioOnly && <div className="subsync-speed">
            <span className="small muted" title="Legendas feitas para outra velocidade de imagem vão-se afastando ao longo do filme (ex.: DVD europeu a 25 fps num vídeo a 23,976)">
              Velocidade{vinfo?.fps ? <> · vídeo a <b>{fmtFps(vinfo.fps)} fps</b></> : ''}
            </span>
            {SPEEDS.map((sp) => (
              <button key={sp.label} className={`btn btn-sm ${Math.abs(scale - sp.scale) < 0.0005 ? 'btn-primary' : 'btn-ghost'}`}
                onClick={() => setSpeed(sp.scale)} title={sp.title}>{sp.label}</button>
            ))}
            <span className="grow" />
            {!anchor ? (
              <button className="btn btn-sm btn-ghost" onClick={fixFirst} title="Acerta o desvio numa fala do início e fixa aqui o 1.º ponto; depois acerta numa fala perto do fim e fixa o 2.º — a velocidade fica calculada">
                <Anchor size={14} />Fixar 1.º ponto
              </button>
            ) : (
              <>
                <span className="small">1.º ponto em <b>{fmtClock(anchor.T)}</b> — vai a uma fala perto do fim, acerta com o <b>Desvio</b> e fixa o 2.º</span>
                <button className="btn btn-sm btn-primary" onClick={fixSecond}><Anchor size={14} />Fixar 2.º ponto</button>
                <button className="link-btn" onClick={() => setAnchor(null)} title="Cancelar">×</button>
              </>
            )}
          </div>}
        </div>
      )}
    </Modal>
  );
}

/** velocidades típicas: legenda feita para um fps, vídeo noutro (novo tempo = tempo × fator) */
const SPEEDS = [
  { label: '×1', scale: 1, title: 'Sem correção de velocidade' },
  { label: '25 → 23,976', scale: 25 / 23.976, title: 'Legenda de DVD/TV europeia (25 fps) num vídeo de cinema (23,976 fps)' },
  { label: '23,976 → 25', scale: 23.976 / 25, title: 'Legenda de cinema (23,976 fps) num vídeo europeu (25 fps)' },
  { label: '24 → 23,976', scale: 24 / 23.976, title: 'Legenda a 24 fps num vídeo a 23,976 fps' },
  { label: '25 → 24', scale: 25 / 24, title: 'Legenda a 25 fps num vídeo a 24 fps' },
];

const fmtFps = (f) => (Math.abs(f - 23.976) < 0.01 ? '23,976' : String(Math.round(f * 1000) / 1000).replace('.', ','));
const fmtClock = (sec) => { const s = Math.max(0, Math.round(sec)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60; return `${h ? `${h}:` : ''}${String(m).padStart(h ? 2 : 1, '0')}:${String(ss).padStart(2, '0')}`; };
