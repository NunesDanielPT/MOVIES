import { useEffect, useMemo, useRef, useState } from 'react';
import { Play, Pause, SkipBack, SkipForward, Save, Trash2, ZoomIn, ZoomOut, Copy, Eye, Flag, Sparkles } from 'lucide-react';
import { api, streamUrl, epCode } from '../api.js';
import { Modal, Segmented, Spinner } from './ui.jsx';
import { useToast } from '../antd.jsx';

/*
 * Intro e créditos de um episódio, numa timeline (só no painel).
 *  - intro: início e fim (segundos desde o início do episódio)
 *  - créditos: guardados como "segundos antes do fim", para servirem em episódios de duração diferente
 * Guarda neste episódio, na temporada ou na série toda.
 * "Detetar automaticamente" (séries) põe na fila de Tarefas a deteção da temporada (api/src/lib/detect.js)
 * e, quando acaba, mostra aqui as marcas encontradas.
 */

const WAVE_WIN = 60;
const ZOOMS = [30, 60, 120, 300];
const clock = (sec, dec = true) => {
  if (sec == null || !Number.isFinite(sec)) return '—';
  const v = Math.max(0, sec);
  const h = Math.floor(v / 3600), m = Math.floor((v % 3600) / 60), s = Math.floor(v % 60), d = Math.floor((v * 10) % 10);
  return `${h ? `${h}:` : ''}${String(m).padStart(h ? 2 : 1, '0')}:${String(s).padStart(2, '0')}${dec ? `.${d}` : ''}`;
};
const parseClock = (txt) => {
  const p = String(txt).trim().replace(',', '.').split(':').map(Number);
  if (!p.length || p.some((x) => !Number.isFinite(x))) return null;
  return p.reduce((a, x) => a * 60 + x, 0);
};
const r1 = (x) => Math.round(x * 10) / 10;

export default function MarkersEditor({ media, siblings = [], remote = false, onClose, onSaved }) {
  const toast = useToast();
  const video = useRef();
  const [t, setT] = useState(0);
  const [dur, setDur] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [intro, setIntro] = useState(media.intro_start != null ? { s: media.intro_start, e: media.intro_end } : null);
  const [creditsLen, setCreditsLen] = useState(media.credits_len ?? null);
  const [postCredits, setPostCredits] = useState(!!media.post_credits); // cena depois dos créditos → não passa sozinho
  const [auto, setAuto] = useState(media.markers_src === 'auto' ? { conf: media.markers_conf } : null); // marcas vindas da deteção
  const [detect, setDetect] = useState(null); // { jobs, progress, phase } enquanto corre
  const [detectScope, setDetectScope] = useState('season');
  const [detectForce, setDetectForce] = useState(false);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const [startAt, setStartAt] = useState(media.start_at || null); // o vídeo começa aqui (corta publicidade do início)
  const [startScope, setStartScope] = useState('episode');
  const [savingStart, setSavingStart] = useState(false);
  const [startSaved, setStartSaved] = useState(media.start_at || null);
  const isSeries = media.type === 'series';
  const code = isSeries ? ` ${epCode(media.season, media.episode)}` : '';
  const [zoom, setZoom] = useState(60);
  const [scope, setScope] = useState('episode');
  const [saving, setSaving] = useState(false);
  const [waves, setWaves] = useState({});
  const [w, setW] = useState({ over: 800, zoom: 800 });
  const overRef = useRef();
  const zoomRef = useRef();
  const drag = useRef(null);

  const credits = dur && creditsLen != null ? Math.max(0, dur - creditsLen) : null; // início absoluto dos créditos
  const season = siblings.filter((x) => x.season === media.season);
  const marked = siblings.filter((x) => x.id !== media.id && (x.intro_start != null || x.credits_len != null));

  // tempo do vídeo
  useEffect(() => {
    let raf;
    const loop = () => { if (video.current) setT(video.current.currentTime); raf = requestAnimationFrame(loop); };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  // larguras
  useEffect(() => {
    const ro = new ResizeObserver(() => setW({ over: overRef.current?.clientWidth || 800, zoom: zoomRef.current?.clientWidth || 800 }));
    if (overRef.current) ro.observe(overRef.current);
    if (zoomRef.current) ro.observe(zoomRef.current);
    return () => ro.disconnect();
  }, [dur]); // as faixas só existem depois de o vídeo carregar

  const view0 = Math.max(0, Math.min(Math.max(0, dur - zoom), t - zoom / 2));
  const ppsZ = w.zoom / zoom;
  const ppsO = dur ? w.over / dur : 0;

  // onda do som (vista aproximada)
  useEffect(() => {
    if (!dur) return;
    const first = Math.floor(view0 / WAVE_WIN) * WAVE_WIN;
    for (let s = first; s < view0 + zoom && s < dur; s += WAVE_WIN) {
      if (waves[s] !== undefined) continue;
      setWaves((x) => ({ ...x, [s]: null }));
      api(`/admin/media/${media.id}/waveform?from=${s}&dur=${WAVE_WIN}&bins=600`)
        .then((r) => setWaves((x) => ({ ...x, [s]: r.peaks })))
        .catch(() => setWaves((x) => ({ ...x, [s]: [] })));
    }
    // eslint-disable-next-line
  }, [Math.floor(view0 / 10), zoom, dur]);

  const canvas = useRef();
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    const h = 60;
    c.width = Math.round(w.zoom * dpr); c.height = h * dpr;
    const g = c.getContext('2d');
    g.scale(dpr, dpr);
    g.clearRect(0, 0, w.zoom, h);
    g.fillStyle = 'rgba(148, 163, 184, 0.55)';
    for (let x = 0; x < w.zoom; x += 2) {
      const sec = view0 + x / ppsZ;
      const b = Math.floor(sec / WAVE_WIN) * WAVE_WIN;
      const pk = waves[b];
      if (!pk || !pk.length) continue;
      const v = pk[Math.min(pk.length - 1, Math.floor(((sec - b) / WAVE_WIN) * pk.length))] || 0;
      const bh = Math.max(1, v * (h - 4));
      g.fillRect(x, (h - bh) / 2, 1.5, bh);
    }
  }, [waves, view0, ppsZ, w.zoom]);

  const seek = (sec) => { const v = video.current; if (v) v.currentTime = Math.max(0, Math.min(dur || sec, sec)); };
  const toggle = () => { const v = video.current; if (!v) return; if (v.paused) v.play().catch(() => {}); else v.pause(); };

  // marcar no ponto atual
  const now = () => r1(video.current?.currentTime || 0);
  const markIntroStart = () => setIntro((x) => ({ s: now(), e: x && x.e > now() + 2 ? x.e : Math.min(dur, now() + 60) }));
  const markIntroEnd = () => setIntro((x) => (x ? { s: Math.min(x.s, now() - 2), e: now() } : { s: Math.max(0, now() - 60), e: now() }));
  const markCredits = () => setCreditsLen(r1(Math.max(1, dur - now())));
  const markStart = () => setStartAt(now() > 0.5 ? now() : null);

  // arrastar marcas: kind = 'is' | 'ie' | 'c' (bordas) ou 'i' (intro inteira)
  const startDrag = (e, kind, pps) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    drag.current = { kind, x: e.clientX, pps, intro, creditsLen };
  };
  const onMove = (e) => {
    const d = drag.current;
    if (!d) return;
    const ds = (e.clientX - d.x) / d.pps;
    if (d.kind === 'c') setCreditsLen(r1(Math.max(1, Math.min(dur, (d.creditsLen ?? 0) - ds))));
    else if (d.kind === 'i') { const len = d.intro.e - d.intro.s; const s = Math.max(0, Math.min(dur - len, d.intro.s + ds)); setIntro({ s: r1(s), e: r1(s + len) }); }
    else if (d.kind === 'is') setIntro({ s: r1(Math.max(0, Math.min(d.intro.e - 2, d.intro.s + ds))), e: d.intro.e });
    else if (d.kind === 'ie') setIntro({ s: d.intro.s, e: r1(Math.min(dur, Math.max(d.intro.s + 2, d.intro.e + ds))) });
  };
  const endDrag = () => { drag.current = null; };
  const clickSeek = (e, ref, start, pps) => {
    if (drag.current) return;
    const r = ref.current.getBoundingClientRect();
    seek(start + (e.clientX - r.left) / pps);
  };

  // teclado: espaço, ←/→ 5 s (Shift 1 s), I/O = início/fim da intro, C = créditos
  useEffect(() => {
    const onKey = (e) => {
      if (['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName)) return;
      const k = e.key.toLowerCase();
      if (k === ' ') { e.preventDefault(); toggle(); }
      if (k === 'arrowleft') seek((video.current?.currentTime || 0) - (e.shiftKey ? 1 : 5));
      if (k === 'arrowright') seek((video.current?.currentTime || 0) + (e.shiftKey ? 1 : 5));
      if (k === 'i') markIntroStart();
      if (k === 'o') markIntroEnd();
      if (k === 'c') markCredits();
      if (k === 's') markStart();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line
  }, [dur]);

  function copyFrom(x) {
    setIntro(x.intro_start != null ? { s: x.intro_start, e: x.intro_end } : null);
    setCreditsLen(x.credits_len ?? null);
    setPostCredits(!!x.post_credits);
    setAuto(null);
    toast(`Marcas copiadas de ${epCode(x.season, x.episode)} — confirma e guarda`, 'info');
  }

  async function save() {
    setSaving(true);
    try {
      const r = await api(`/admin/media/${media.id}/markers`, {
        method: 'PUT',
        body: { intro_start: intro?.s ?? null, intro_end: intro?.e ?? null, credits_len: creditsLen ?? null, post_credits: creditsLen != null && postCredits, scope: isSeries ? scope : 'episode' },
      });
      toast(isSeries ? `Guardado em ${r.updated} episódio(s)` : 'Guardado');
      if (startAt !== startSaved) toast('O início do vídeo não foi guardado (tem o seu botão “Guardar início”)', 'info');
      onSaved?.();
      onClose();
    } catch (e) { toast(e.message, 'error'); } finally { setSaving(false); }
  }

  // deteção automática: corre em Tarefas; aqui acompanha-se o progresso e, no fim, carregam-se as marcas novas
  async function runDetect() {
    try {
      const r = await api(`/admin/media/${media.id}/markers/detect`, { method: 'POST', body: { scope: detectScope, force: detectForce } });
      setDetect({ jobs: r.jobs, progress: 0, phase: 'na fila' });
      toast(`Deteção na fila (${r.episodes} episódio(s)) — podes fechar esta janela, continua em Tarefas`, 'info');
      const ids = new Set(r.jobs);
      for (;;) {
        await new Promise((ok) => setTimeout(ok, 2000));
        if (!alive.current) return;
        const jobs = (await api('/admin/jobs').catch(() => [])).filter((j) => ids.has(j.id));
        const active = jobs.filter((j) => j.state === 'queued' || j.state === 'running');
        const run = jobs.find((j) => j.state === 'running');
        setDetect({ jobs: r.jobs, progress: run?.progress || 0, phase: run ? `a analisar · ${Math.round(run.progress || 0)}%` : 'na fila' });
        if (active.length && jobs.length) continue;
        const failed = jobs.find((j) => j.state === 'error');
        if (failed) toast(failed.error || 'A deteção falhou', 'error');
        else if (jobs.length) toast(`Deteção terminada: ${jobs.map((j) => j.method).filter(Boolean).join(' | ')}`);
        const m = await api(`/admin/media/${media.id}`);
        if (!alive.current) return;
        setIntro(m.intro_start != null ? { s: m.intro_start, e: m.intro_end } : null);
        setCreditsLen(m.credits_len ?? null);
        setPostCredits(!!m.post_credits);
        setAuto(m.markers_src === 'auto' ? { conf: m.markers_conf } : m.markers_src === 'none' ? { none: true } : null);
        onSaved?.();
        break;
      }
    } catch (e) { toast(e.message, 'error'); }
    if (alive.current) setDetect(null);
  }

  // o início guarda-se à parte (com o seu âmbito), sem mexer na intro/créditos
  async function saveStart() {
    setSavingStart(true);
    try {
      const r = await api(`/admin/media/${media.id}/start`, { method: 'PUT', body: { start_at: startAt ?? null, scope: isSeries ? startScope : 'episode' } });
      setStartSaved(r.start_at);
      toast(r.start_at ? `Início guardado (${r.where}${isSeries ? `, ${r.updated} episódio(s)` : ''})` : `Sem corte no início (${r.where})`);
      onSaved?.();
    } catch (e) { toast(e.message, 'error'); } finally { setSavingStart(false); }
  }

  const ticks = useMemo(() => {
    const step = zoom <= 30 ? 5 : zoom <= 60 ? 10 : zoom <= 120 ? 20 : 60;
    const out = [];
    for (let s = Math.ceil(view0 / step) * step; s < view0 + zoom; s += step) out.push(s);
    return out;
  }, [view0, zoom]);

  // regiões numa faixa (vista geral ou aproximada)
  const regions = (start, pps, total) => (
    <>
      {startAt != null && startAt > start && (
        <div className="mk-cut" style={{ left: 0, width: Math.max(2, (startAt - start) * pps) }} title={`Cortado: o vídeo começa em ${clock(startAt)}`}>
          <span className="mk-label">Cortado</span>
        </div>
      )}
      {intro && (
        <div className="mk-intro" style={{ left: (intro.s - start) * pps, width: Math.max(4, (intro.e - intro.s) * pps) }} onPointerDown={(e) => startDrag(e, 'i', pps)} title={`Intro ${clock(intro.s)} → ${clock(intro.e)}`}>
          <span className="mk-handle l" onPointerDown={(e) => startDrag(e, 'is', pps)} />
          <span className="mk-label">Intro</span>
          <span className="mk-handle r" onPointerDown={(e) => startDrag(e, 'ie', pps)} />
        </div>
      )}
      {credits != null && (
        <div className="mk-credits" style={{ left: (credits - start) * pps, width: Math.max(4, (dur - credits) * pps + 2) }} title={`Créditos a partir de ${clock(credits)}`}>
          <span className="mk-handle l" onPointerDown={(e) => startDrag(e, 'c', pps)} />
          <span className="mk-label">Créditos</span>
        </div>
      )}
      <div className="mk-playhead" style={{ left: (t - start) * pps }} />
    </>
  );

  return (
    <Modal open size="lg" onClose={onClose} title={`${isSeries ? 'Início, intro e créditos' : 'Início e créditos'} — ${media.name}${code}`}
      subtitle={isSeries ? 'Marca onde o vídeo começa (salta publicidade), a intro e os créditos. No leitor aparece “Saltar intro” e “Próximo episódio”.' : 'Marca onde o filme começa a sério: o que está antes (publicidade, avisos) é saltado no site e nas apps. O ficheiro não é alterado.'}>
      <div className="mk">
        <div className="subsync-video">
          <video ref={video} src={streamUrl(media.id)} onLoadedMetadata={(e) => setDur(e.currentTarget.duration || 0)} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onClick={toggle} playsInline />
          {intro && t >= intro.s && t < intro.e && <div className="mk-preview-btn">Saltar intro</div>}
          {credits != null && t >= credits && <div className="mk-preview-btn next">Próximo episódio ›</div>}
        </div>

        <div className="subsync-bar">
          <button className="btn btn-sm btn-ghost" onClick={() => seek(t - 5)} title="−5 s (←)"><SkipBack size={14} /></button>
          <button className="btn btn-sm btn-primary" onClick={toggle} title="Espaço">{playing ? <Pause size={14} /> : <Play size={14} />}</button>
          <button className="btn btn-sm btn-ghost" onClick={() => seek(t + 5)} title="+5 s (→)"><SkipForward size={14} /></button>
          <span className="mono small">{clock(t)} / {clock(dur)}</span>
          <span className="grow" />
          <button className="btn btn-sm btn-ghost" onClick={() => setZoom(ZOOMS[Math.max(0, ZOOMS.indexOf(zoom) - 1)])} disabled={zoom === ZOOMS[0]} title="Aproximar"><ZoomIn size={14} /></button>
          <button className="btn btn-sm btn-ghost" onClick={() => setZoom(ZOOMS[Math.min(ZOOMS.length - 1, ZOOMS.indexOf(zoom) + 1)])} disabled={zoom === ZOOMS[ZOOMS.length - 1]} title="Afastar"><ZoomOut size={14} /></button>
        </div>

        {!dur ? <div className="loading-block"><Spinner /></div> : (
          <>
            <div className="small muted">Episódio inteiro</div>
            <div ref={overRef} className="mk-lane mk-over" onPointerMove={onMove} onPointerUp={endDrag} onPointerDown={(e) => clickSeek(e, overRef, 0, ppsO)}>
              {regions(0, ppsO, dur)}
              <div className="mk-window" style={{ left: view0 * ppsO, width: zoom * ppsO }} />
            </div>
            <div className="small muted">Aproximado ({zoom} s à volta do ponto atual) · com o som</div>
            <div className="subsync-timeline">
              <div className="subsync-ruler" onPointerDown={(e) => clickSeek(e, zoomRef, view0, ppsZ)}>
                {ticks.map((s) => <span key={s} style={{ left: (s - view0) * ppsZ }}>{clock(s, false)}</span>)}
              </div>
              <div ref={zoomRef} className="mk-lane mk-zoom" onPointerMove={onMove} onPointerUp={endDrag} onPointerDown={(e) => clickSeek(e, zoomRef, view0, ppsZ)}>
                <canvas ref={canvas} className="subsync-wave" style={{ width: '100%', height: 60 }} />
                {regions(view0, ppsZ, view0 + zoom)}
              </div>
            </div>
          </>
        )}

        {isSeries && !remote && !media.remote && (
          <div className="mk-detect">
            <Sparkles size={15} className="mk-detect-icon" />
            <div className="grow">
              <div className="small"><b>Detetar automaticamente</b> — compara o som dos episódios (intro e música do fim) e vê a imagem (texto a rolar, ecrã preto) e quando deixa de haver diálogo.</div>
              {auto?.conf != null && <div className="small muted">As marcas deste episódio foram detetadas automaticamente (confiança {Math.round(auto.conf * 100)}%). Confirma com “Ver” e guarda para ficarem como tuas.</div>}
              {auto?.none && <div className="small muted">A deteção não encontrou nada fiável neste episódio — marca à mão.</div>}
              {detect && <div className="small mono muted">{detect.phase}</div>}
            </div>
            <select className="input input-sm" value={detectScope} onChange={(e) => setDetectScope(e.target.value)} disabled={!!detect} title="Onde detetar">
              <option value="season">Temporada {media.season}{season.length ? ` (${season.length})` : ''}</option>
              <option value="series">Série toda{siblings.length ? ` (${siblings.length})` : ''}</option>
            </select>
            <label className="small nowrap" title="Sem isto, os episódios marcados à mão ficam como estão">
              <input type="checkbox" checked={detectForce} onChange={(e) => setDetectForce(e.target.checked)} disabled={!!detect} /> substituir as feitas à mão
            </label>
            <button className="btn btn-sm btn-primary" onClick={runDetect} disabled={!!detect}>{detect ? <Spinner size={13} /> : <Sparkles size={13} />}Detetar</button>
          </div>
        )}

        <div className="mk-marks">
          <div className="mk-mark">
            <div className="mk-mark-title"><span className="mk-dot cut" />Início do vídeo (cortar o que vem antes)</div>
            <div className="mk-row">
              <TimeInput label="começa em" value={startAt} onChange={(v) => setStartAt(v > 0.5 ? v : null)} />
              <span className="small muted">{startAt ? `salta ${clock(startAt, false)} do início` : 'começa no 0:00'}</span>
            </div>
            <div className="mk-row">
              <button className="btn btn-sm btn-ghost" onClick={markStart} title="Tecla S"><Flag size={13} />Começa aqui</button>
              {startAt != null && <button className="btn btn-sm btn-ghost" onClick={() => { seek(startAt); video.current?.play().catch(() => {}); }}><Eye size={13} />Ver</button>}
              {startAt != null && <button className="icon-btn" onClick={() => setStartAt(null)} title="Sem corte"><Trash2 size={14} /></button>}
            </div>
            <div className="mk-row mk-start-save">
              {isSeries && (
                <select className="input input-sm" value={startScope} onChange={(e) => setStartScope(e.target.value)} title="Onde aplicar o início">
                  <option value="episode">Este episódio</option>
                  <option value="season">Temporada {media.season}{season.length ? ` (${season.length})` : ''}</option>
                  <option value="series">Série toda{siblings.length ? ` (${siblings.length})` : ''}</option>
                </select>
              )}
              <button className={`btn btn-sm ${startAt !== startSaved || startScope !== 'episode' ? 'btn-primary' : 'btn-ghost'}`} onClick={saveStart} disabled={savingStart || !dur}>
                {savingStart ? <Spinner size={13} /> : <Save size={13} />}Guardar início
              </button>
            </div>
          </div>
          {isSeries && <div className="mk-mark">
            <div className="mk-mark-title"><span className="mk-dot intro" />Intro</div>
            <div className="mk-row">
              <TimeInput label="começa" value={intro?.s} onChange={(v) => setIntro((x) => ({ s: v, e: Math.max(v + 2, x?.e ?? v + 60) }))} />
              <TimeInput label="acaba" value={intro?.e} onChange={(v) => setIntro((x) => ({ s: Math.min(x?.s ?? Math.max(0, v - 60), v - 2), e: v }))} />
              <span className="small muted">{intro ? `${Math.round(intro.e - intro.s)} s` : 'sem intro marcada'}</span>
            </div>
            <div className="mk-row">
              <button className="btn btn-sm btn-ghost" onClick={markIntroStart} title="Tecla I"><Flag size={13} />Começa aqui</button>
              <button className="btn btn-sm btn-ghost" onClick={markIntroEnd} title="Tecla O"><Flag size={13} />Acaba aqui</button>
              {intro && <button className="btn btn-sm btn-ghost" onClick={() => { seek(intro.s - 3); video.current?.play().catch(() => {}); }}><Eye size={13} />Ver</button>}
              {intro && <button className="icon-btn" onClick={() => setIntro(null)} title="Tirar a intro"><Trash2 size={14} /></button>}
            </div>
          </div>}
          <div className="mk-mark">
            <div className="mk-mark-title"><span className="mk-dot credits" />{isSeries ? 'Créditos (aparece “Próximo episódio”)' : 'Créditos (conta como visto a partir daqui)'}</div>
            <div className="mk-row">
              <TimeInput label="começam" value={credits} onChange={(v) => setCreditsLen(r1(Math.max(1, dur - v)))} />
              <span className="small muted">{creditsLen != null ? `${clock(creditsLen, false)} antes do fim` : 'sem marca: aparece nos últimos 25 s'}</span>
            </div>
            <div className="mk-row">
              <button className="btn btn-sm btn-ghost" onClick={markCredits} title="Tecla C"><Flag size={13} />Começam aqui</button>
              {credits != null && <button className="btn btn-sm btn-ghost" onClick={() => { seek(credits - 3); video.current?.play().catch(() => {}); }}><Eye size={13} />Ver</button>}
              {credits != null && <button className="icon-btn" onClick={() => setCreditsLen(null)} title="Tirar os créditos"><Trash2 size={14} /></button>}
            </div>
            {isSeries && credits != null && (
              <label className="mk-row small" title="O leitor mostra “Próximo episódio”, mas não passa sozinho (para não cortar a cena)">
                <input type="checkbox" checked={postCredits} onChange={(e) => setPostCredits(e.target.checked)} /> Há uma cena depois dos créditos (não passa sozinho)
              </label>
            )}
          </div>
        </div>

        {marked.length > 0 && (
          <div className="mk-copy small">
            <Copy size={13} /> Copiar de:
            {marked.slice(0, 12).map((x) => <button key={x.id} className="btn btn-sm btn-ghost" onClick={() => copyFrom(x)}>{epCode(x.season, x.episode)}</button>)}
          </div>
        )}

        <p className="small muted">
          Arrasta as caixas na timeline (ou as bordas) para acertar. Teclas: <b>espaço</b> tocar/pausa · <b>←/→</b> 5 s (Shift = 1 s) · <b>S</b> início do vídeo{isSeries && <> · <b>I</b>/<b>O</b> início/fim da intro</>} · <b>C</b> créditos.
          {isSeries && ' Os créditos guardam-se como “tempo antes do fim”, por isso servem para episódios com durações um pouco diferentes.'} O início do vídeo tem o seu próprio “Guardar início”{isSeries ? ' (neste episódio, na temporada ou na série)' : ''}.
        </p>

        <div className="mk-save">
          {isSeries && <span className="small muted">Intro e créditos em</span>}
          {isSeries && <Segmented
            value={scope}
            onChange={setScope}
            options={[
              { value: 'episode', label: 'Este episódio' },
              { value: 'season', label: `Temporada ${media.season} (${season.length || '?'})` },
              { value: 'series', label: `Série toda (${siblings.length || '?'})` },
            ]}
          />}
          <span className="grow" />
          <button className="btn btn-primary" onClick={save} disabled={saving || !dur}>{saving ? <Spinner size={14} /> : <Save size={15} />}Guardar</button>
        </div>
      </div>
    </Modal>
  );
}

function TimeInput({ label, value, onChange }) {
  const [txt, setTxt] = useState(clock(value));
  useEffect(() => { setTxt(value == null ? '' : clock(value)); }, [value]);
  return (
    <label className="mk-time">
      <span className="small muted">{label}</span>
      <input
        className="input input-sm mono"
        value={txt}
        placeholder="m:ss"
        onChange={(e) => setTxt(e.target.value)}
        onBlur={() => { const v = parseClock(txt); if (v != null) onChange(r1(v)); else setTxt(value == null ? '' : clock(value)); }}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
      />
    </label>
  );
}
