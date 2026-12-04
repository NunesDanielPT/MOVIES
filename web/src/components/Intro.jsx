import { useEffect, useRef } from 'react';

/**
 * Introdução MOVIESFLIX (≈4 s) antes de um filme/episódio.
 * Animação em CSS + som sintetizado com Web Audio (sem ficheiros).
 * Salta-se com o botão, Esc, Espaço ou Enter.
 */
const DURATION = 4300;
const STREAKS = 46;

export default function Intro({ name = 'MOVIESFLIX', sound = true, onDone }) {
  const done = useRef(false);
  const audio = useRef(null);

  const stopAudio = () => {
    const a = audio.current;
    audio.current = null;
    if (a && a.state !== 'closed') a.close().catch(() => {});
  };
  const finish = () => {
    if (done.current) return;
    done.current = true;
    stopAudio();
    onDone?.();
  };

  useEffect(() => {
    const t = setTimeout(finish, DURATION);
    const key = (e) => { if (['Escape', ' ', 'Enter'].includes(e.key)) { e.preventDefault(); finish(); } };
    window.addEventListener('keydown', key);
    if (sound) audio.current = playSound();
    return () => { clearTimeout(t); window.removeEventListener('keydown', key); stopAudio(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // feixes de luz com cores/posições estáveis
  const streaks = useRef(Array.from({ length: STREAKS }, (_, i) => {
    const hue = [356, 350, 2, 340, 330, 10, 300, 355][i % 8];
    return {
      left: `${(i / STREAKS) * 100 + (Math.sin(i * 12.9898) * 43758.5453 % 1) * 1.6}%`,
      width: `${0.35 + ((i * 7) % 5) * 0.28}%`,
      delay: `${((i * 37) % 23) * 9}ms`,
      color: `hsl(${hue} ${85 + (i % 3) * 5}% ${42 + (i % 5) * 7}%)`,
    };
  })).current;

  // feixes largos que se mexem por trás do nome desde o início
  const beams = useRef(Array.from({ length: 16 }, (_, i) => {
    const hue = [356, 345, 0, 330, 350, 8, 320, 352][i % 8];
    const c = `hsla(${hue}, 95%, ${48 + (i % 4) * 6}%, .85)`;
    return {
      left: `${18 + (i / 16) * 64}%`,
      width: `${1.2 + (i % 4) * 0.9}%`,
      delay: `${-((i * 173) % 1400)}ms`,
      dur: `${1100 + ((i * 97) % 900)}ms`,
      bg: `linear-gradient(180deg, transparent 0%, ${c} 35%, ${c} 65%, transparent 100%)`,
    };
  })).current;

  return (
    <div className="intro" onClick={(e) => e.stopPropagation()}>
      <div className="intro-stage">
        <div className="intro-beams">
          {beams.map((b, i) => <span key={i} style={{ left: b.left, width: b.width, animationDelay: b.delay, animationDuration: b.dur, background: b.bg }} />)}
        </div>
        <div className="intro-streaks">
          {streaks.map((s, i) => <span key={i} style={{ left: s.left, width: s.width, animationDelay: s.delay, background: `linear-gradient(180deg, transparent, ${s.color} 30%, ${s.color} 70%, transparent)` }} />)}
        </div>
        <div className="intro-glow" />
        <div className="intro-word" data-text={name}>{name}</div>
      </div>
      <button className="intro-skip" onClick={finish}>Saltar introdução</button>
    </div>
  );
}

/** crescendo + impacto grave, sintetizados (original, não é o som da Netflix) */
function playSound() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  const ctx = new AC();
  ctx.resume?.();
  const t0 = ctx.currentTime + 0.05;
  const master = ctx.createGain();
  master.gain.value = 0.8;
  const comp = ctx.createDynamicsCompressor();
  master.connect(comp).connect(ctx.destination);

  // reverb simples (ruído com decaimento)
  const rev = ctx.createConvolver();
  const len = ctx.sampleRate * 2.2;
  const ir = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = ir.getChannelData(c);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3;
  }
  rev.buffer = ir;
  const wet = ctx.createGain();
  wet.gain.value = 0.35;
  rev.connect(wet).connect(master);

  // 1) sopro a subir (ruído filtrado)
  const noise = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate);
  const nd = noise.getChannelData(0);
  for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
  const ns = ctx.createBufferSource();
  ns.buffer = noise;
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.Q.value = 1.2;
  bp.frequency.setValueAtTime(300, t0);
  bp.frequency.exponentialRampToValueAtTime(5200, t0 + 2.1);
  const ng = ctx.createGain();
  ng.gain.setValueAtTime(0.0001, t0);
  ng.gain.exponentialRampToValueAtTime(0.22, t0 + 2.0);
  ng.gain.exponentialRampToValueAtTime(0.0001, t0 + 2.4);
  ns.connect(bp).connect(ng);
  ng.connect(master);
  ng.connect(rev);
  ns.start(t0);
  ns.stop(t0 + 2.6);

  // 2) acorde a crescer (Ré menor com 9ª), osciladores ligeiramente desafinados
  [146.83, 174.61, 220.0, 329.63, 293.66 * 2].forEach((f, i) => {
    [-6, 6].forEach((det) => {
      const o = ctx.createOscillator();
      o.type = i < 2 ? 'sawtooth' : 'triangle';
      o.frequency.value = f;
      o.detune.value = det;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(400, t0);
      lp.frequency.exponentialRampToValueAtTime(4000, t0 + 2.2);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(0.045, t0 + 2.1);
      g.gain.exponentialRampToValueAtTime(0.03, t0 + 2.6);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 4.1);
      o.connect(lp).connect(g);
      g.connect(master);
      g.connect(rev);
      o.start(t0);
      o.stop(t0 + 4.2);
    });
  });

  // 3) impacto grave quando o logotipo avança
  const hit = t0 + 2.15;
  const sub = ctx.createOscillator();
  sub.type = 'sine';
  sub.frequency.setValueAtTime(110, hit);
  sub.frequency.exponentialRampToValueAtTime(38, hit + 0.9);
  const sg = ctx.createGain();
  sg.gain.setValueAtTime(0.0001, hit);
  sg.gain.exponentialRampToValueAtTime(0.9, hit + 0.02);
  sg.gain.exponentialRampToValueAtTime(0.0001, hit + 1.6);
  sub.connect(sg).connect(master);
  sg.connect(rev);
  sub.start(hit);
  sub.stop(hit + 1.7);

  // brilho metálico no impacto
  const ping = ctx.createOscillator();
  ping.type = 'square';
  ping.frequency.value = 1174.66;
  const pf = ctx.createBiquadFilter();
  pf.type = 'highpass';
  pf.frequency.value = 900;
  const pg = ctx.createGain();
  pg.gain.setValueAtTime(0.0001, hit);
  pg.gain.exponentialRampToValueAtTime(0.05, hit + 0.01);
  pg.gain.exponentialRampToValueAtTime(0.0001, hit + 1.2);
  ping.connect(pf).connect(pg).connect(rev);
  ping.start(hit);
  ping.stop(hit + 1.3);

  return ctx;
}

/** decide se mostra a intro, conforme a frequência escolhida no painel */
export function shouldShowIntro(cfg, titleKey) {
  if (!cfg?.enabled) return false;
  try {
    if (cfg.frequency === 'session') return !sessionStorage.getItem('movies.introSeen');
    if (cfg.frequency === 'title') {
      const seen = JSON.parse(localStorage.getItem('movies.introTitles') || '[]');
      return !seen.includes(titleKey);
    }
  } catch { /* storage indisponível */ }
  return true;
}

export function markIntroSeen(cfg, titleKey) {
  try {
    sessionStorage.setItem('movies.introSeen', '1');
    if (cfg?.frequency === 'title' && titleKey) {
      const seen = JSON.parse(localStorage.getItem('movies.introTitles') || '[]');
      if (!seen.includes(titleKey)) localStorage.setItem('movies.introTitles', JSON.stringify([...seen, titleKey].slice(-500)));
    }
  } catch { /* */ }
}
