import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Play, Pause, RotateCcw, Save, ZoomIn, ZoomOut, SkipBack, SkipForward } from 'lucide-react';
import { api, API_BASE, auth, streamUrl, subtitleUrl, API_IS_CROSS_ORIGIN } from '../api.js';
import { Modal, Spinner, useToast } from './ui.jsx';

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
  const [t, setT] = useState(0);
  const [dur, setDur] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [zoom, setZoom] = useState(20); // segundos visíveis na timeline
  const [waves, setWaves] = useState({}); // início do bloco → picos
  const [width, setWidth] = useState(800);
  const [saving, setSaving] = useState(false);
  const drag = useRef(null);

  // carrega a legenda
  useEffect(() => {
    const url = source.kind === 'stored'
      ? subtitleUrl(media.id)
      : `${API_BASE}/media/${media.id}/subtitles/${encodeURIComponent(source.id)}.vtt?t=${encodeURIComponent(auth.token || '')}`;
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

  // onda do som dos blocos visíveis
  useEffect(() => {
    if (!dur) return;
    const first = Math.floor(view0 / WAVE_WIN) * WAVE_WIN;
    for (let w = first; w < view0 + zoom && w < dur; w += WAVE_WIN) {
      if (waves[w] !== undefined) continue;
      setWaves((x) => ({ ...x, [w]: null }));
      api(`/admin/media/${media.id}/waveform?from=${w}&dur=${WAVE_WIN}&bins=1200`)
        .then((r) => setWaves((x) => ({ ...x, [w]: r.peaks })))
        .catch(() => setWaves((x) => ({ ...x, [w]: [] })));
    }
    // eslint-disable-next-line
  }, [Math.floor(view0 / 5), zoom, dur, media.id]);

  // desenha a onda
  const canvas = useRef();
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    const h = 70;
    c.width = Math.round(width * dpr); c.height = h * dpr;
    const g = c.getContext('2d');
    g.scale(dpr, dpr);
    g.clearRect(0, 0, width, h);
    g.fillStyle = 'rgba(96, 165, 250, 0.55)';
    for (let x = 0; x < width; x += 2) {
      const sec = view0 + x / pps;
      const w = Math.floor(sec / WAVE_WIN) * WAVE_WIN;
      const pk = waves[w];
      if (!pk || !pk.length) continue;
      const v = pk[Math.min(pk.length - 1, Math.floor(((sec - w) / WAVE_WIN) * pk.length))] || 0;
      const bh = Math.max(1, v * (h - 6));
      g.fillRect(x, (h - bh) / 2, 1.5, bh);
    }
  }, [waves, view0, pps, width]);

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

  const visible = useMemo(() => (cues || []).filter((c) => c.e + offset > view0 - 1 && c.s + offset < view0 + zoom + 1), [cues, offset, view0, zoom]);
  const current = (cues || []).find((c) => t >= c.s + offset && t <= c.e + offset);
  const nextCue = (cues || []).find((c) => c.s + offset > t);
  const prevCue = [...(cues || [])].reverse().find((c) => c.e + offset < t);

  // marcas da régua
  const step = zoom <= 10 ? 1 : zoom <= 20 ? 2 : zoom <= 40 ? 5 : 10;
  const ticks = [];
  for (let s = Math.ceil(view0 / step) * step; s < view0 + zoom; s += step) ticks.push(s);

  async function save() {
    if (!offset && source.kind === 'stored') return;
    setSaving(true);
    try {
      if (source.kind === 'stored') await api(`/admin/media/${media.id}/subtitle/shift`, { method: 'POST', body: { seconds: offset } });
      else await api(`/admin/media/${media.id}/opensubtitles/${source.id}`, { method: 'POST', body: { shift: offset } });
      toast(source.kind === 'stored' ? `Legenda corrigida (${fmtOff(offset)}) para toda a gente` : `Legenda guardada${offset ? ` com ${fmtOff(offset)}` : ''}`);
      onSaved?.();
      onClose();
    } catch (e) { toast(e.message, 'error'); } finally { setSaving(false); }
  }

  return (
    <Modal open size="lg" onClose={onClose} title={`Sincronizar legenda — ${media.name}${media.season != null ? ` T${media.season}E${media.episode}` : ''}`}
      subtitle={source.kind === 'stored' ? 'Legenda da biblioteca · arrasta os blocos na timeline até baterem com a fala' : `OpenSubtitles: ${source.label} · ajusta e guarda na biblioteca`}>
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
            <button className="btn btn-sm btn-ghost" onClick={() => prevCue && seek(prevCue.s + offset - 0.3)} disabled={!prevCue}>‹ frase anterior</button>
            <button className="btn btn-sm btn-ghost" onClick={() => nextCue && seek(nextCue.s + offset - 0.3)} disabled={!nextCue}>próxima frase ›</button>
            <button className="btn btn-sm btn-ghost" onClick={() => setZoom(ZOOMS[Math.max(0, ZOOMS.indexOf(zoom) - 1)])} disabled={zoom === ZOOMS[0]} title="Aproximar"><ZoomIn size={14} /></button>
            <button className="btn btn-sm btn-ghost" onClick={() => setZoom(ZOOMS[Math.min(ZOOMS.length - 1, ZOOMS.indexOf(zoom) + 1)])} disabled={zoom === ZOOMS[ZOOMS.length - 1]} title="Afastar"><ZoomOut size={14} /></button>
          </div>

          <div className="subsync-timeline">
            <div className="subsync-ruler" onPointerDown={onScrub}>
              {ticks.map((s) => <span key={s} style={{ left: (s - view0) * pps }}>{clock(s).replace(/\.\d$/, '')}</span>)}
            </div>
            <div ref={lane} className="subsync-lane" onPointerDown={onLaneDown} onPointerMove={onLaneMove} onPointerUp={onLaneUp}>
              <canvas ref={canvas} className="subsync-wave" style={{ width: '100%', height: 70 }} />
              {offset !== 0 && visible.map((c, i) => (
                <div key={`g${i}`} className="subsync-ghost" style={{ left: (c.s - view0) * pps, width: Math.max(3, (c.e - c.s) * pps) }} />
              ))}
              {visible.map((c, i) => (
                <div key={i} className={`subsync-cue ${current === c ? 'on' : ''}`} style={{ left: (c.s + offset - view0) * pps, width: Math.max(3, (c.e - c.s) * pps) }} title={c.text}>
                  <span>{c.text.replace(/\n/g, ' ')}</span>
                </div>
              ))}
              <div className="subsync-playhead" style={{ left: (t - view0) * pps }} />
            </div>
          </div>
          <p className="small muted">
            <b>Como acertar:</b> encontra uma fala (vê a onda do som a azul), e <b>arrasta os blocos das legendas</b> até começarem onde a fala começa.
            Também podes usar os botões abaixo ou as teclas <b>G</b> (mais cedo) e <b>H</b> (mais tarde); <b>espaço</b> põe a tocar ou em pausa.
            Clicar na régua ou na onda salta para esse ponto.
          </p>

          <div className="subsync-offset">
            <span className="small muted">Desvio</span>
            <button className="btn btn-sm btn-ghost" onClick={() => nudge(-1)}>−1 s</button>
            <button className="btn btn-sm btn-ghost" onClick={() => nudge(-0.1)}>−0,1</button>
            <input className="input input-sm mono" value={String(offset).replace('.', ',')} onChange={(e) => { const v = Number(e.target.value.replace(',', '.')); if (Number.isFinite(v)) setOffset(v); }} />
            <button className="btn btn-sm btn-ghost" onClick={() => nudge(0.1)}>+0,1</button>
            <button className="btn btn-sm btn-ghost" onClick={() => nudge(1)}>+1 s</button>
            <button className="btn btn-sm btn-ghost" onClick={() => setOffset(0)} disabled={!offset} title="Repor"><RotateCcw size={14} /></button>
            <span className={`subsync-offval ${offset ? 'on' : ''}`}>{offset ? `legendas ${offset > 0 ? 'mais tarde' : 'mais cedo'} ${fmtOff(offset)}` : 'sem desvio'}</span>
            <span className="grow" />
            <button className="btn btn-primary" onClick={save} disabled={saving || (source.kind === 'stored' && !offset)}>
              {saving ? <Spinner size={14} /> : <Save size={15} />}{source.kind === 'stored' ? 'Guardar para todos' : 'Guardar na biblioteca'}
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
