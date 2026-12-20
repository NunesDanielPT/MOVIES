/**
 * Deteção automática da intro e dos créditos das séries (sem GPU e sem modelos externos: só ffmpeg + contas).
 *
 * Intro — impressão digital do som:
 *   a intro repete-se de episódio para episódio. Tira-se o som dos primeiros minutos de cada episódio,
 *   calcula-se uma impressão digital (32 bits, 10 por segundo, à maneira de Haitsma & Kalker) e procura-se,
 *   entre pares de episódios, o maior troço em comum (12 s a 3 min). Mesmo que a intro comece em minutos
 *   diferentes (cena antes da intro), o alinhamento encontra-a.
 *
 * Créditos — vários sinais, porque a música pode mudar:
 *   1. o som do fim repete-se noutros episódios (mesma música dos créditos)
 *   2. a imagem: fundo escuro com texto, texto a rolar na vertical, ecrã preto
 *   3. as mesmas imagens no fim de vários episódios (logótipos do estúdio/produtora)
 *   4. deixa de haver diálogo (detetor de voz simples: variação da energia e pausas típicas da fala)
 *   5. sem nada fiável: a duração típica dos créditos na temporada (mediana), se o fim "sem voz" bater certo
 *   Se há voz/cena depois dos créditos → post_credits = 1 (o leitor mostra o botão, mas não passa sozinho).
 *
 * As marcas feitas à mão nunca são substituídas (a não ser com "force").
 */
import fsp from 'node:fs/promises';
import { spawn, spawnSync } from 'node:child_process';
import { pool } from '../db.js';
import { S } from '../settings.js';
import { resolveMediaFile } from './util.js';
import { invalidateCatalog } from './cache.js';
import { startMarkersTask, markersBusy, listJobs } from './jobs.js';

const RATE = 8000;              // som a 8 kHz, mono
const FP_FRAME = 2048;          // janela da impressão digital (0,256 s)
const FP_HOP = 800;             // 10 impressões por segundo
const FPS = RATE / FP_HOP;
const INTRO_WIN = 12 * 60;      // a intro procura-se nos primeiros 12 min (no máximo 40 % do episódio)
const TAIL_WIN = 5 * 60;        // os créditos nos últimos 5 min (no máximo 30 %)
const VW = 240, VH = 136;       // imagens pequenas, em tons de cinzento, 1 por segundo
const MAX_PAIRS = 3;            // cada episódio compara-se com até 3 outros

export const SAVE_MIN_CONF = 0.5; // abaixo disto não se grava (melhor sem botão do que um botão no sítio errado)

/* ------------------------------------------------------------------ ffmpeg */

/** ffmpeg/ffprobe com prioridade baixa de CPU (nice) e de disco (ionice, se existir) — o servidor não fica lento */
let IONICE = null;
export function spawnLow(args) {
  if (S.ffmpeg?.lowPriority === false) return spawn(args[0], args.slice(1));
  if (IONICE === null) { try { IONICE = spawnSync('ionice', ['-c3', 'true']).status === 0; } catch { IONICE = false; } }
  return spawn('nice', ['-n', '15', ...(IONICE ? ['ionice', '-c3'] : []), ...args]);
}

function run(args, { timeout = 10 * 60 * 1000, stopped, maxBytes = 512 * 1024 * 1024 } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawnLow(args);
    const chunks = [];
    let size = 0, err = '', killed = null;
    const kill = (why) => { if (!killed) { killed = why; try { p.kill('SIGKILL'); } catch { /* já saiu */ } } };
    const t = setTimeout(() => kill('demorou demasiado'), timeout);
    const poll = stopped ? setInterval(() => { if (stopped()) kill('cancelada'); }, 500) : null;
    p.stdout.on('data', (d) => { chunks.push(d); size += d.length; if (size > maxBytes) kill('saída demasiado grande'); });
    p.stderr.on('data', (d) => { if (err.length < 4000) err += d; });
    const end = () => { clearTimeout(t); if (poll) clearInterval(poll); };
    p.on('error', (e) => { end(); reject(e); });
    p.on('close', (code) => {
      end();
      if (killed === 'cancelada') { const e = new Error('Cancelada'); e.cancelled = true; return reject(e); }
      if (code === 0 && !killed) return resolve(Buffer.concat(chunks));
      reject(new Error(killed ? `${args[0]}: ${killed}` : (err.trim().split('\n').pop() || `${args[0]} saiu com ${code}`)));
    });
  });
}

export async function mediaDuration(file) {
  const out = await run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { timeout: 60 * 1000 });
  return Number(String(out).trim()) || 0;
}

/** som (1.ª faixa) de [from, from+dur) → Float32Array a 8 kHz */
async function readAudio(file, from, dur, stopped) {
  const buf = await run(['ffmpeg', '-v', 'error', '-nostdin', '-ss', from.toFixed(2), '-t', dur.toFixed(2), '-i', file,
    '-map', '0:a:0', '-vn', '-sn', '-dn', '-ac', '1', '-ar', String(RATE), '-f', 's16le', 'pipe:1'], { stopped });
  const n = buf.length >> 1;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = buf.readInt16LE(i * 2) / 32768;
  return out;
}

/** imagens de [from, from+dur), 1 por segundo, VW×VH em cinzento → array de Uint8Array */
async function readFrames(file, from, dur, stopped) {
  const buf = await run(['ffmpeg', '-v', 'error', '-nostdin', '-ss', from.toFixed(2), '-t', dur.toFixed(2), '-i', file,
    '-map', '0:v:0', '-an', '-sn', '-dn', '-vf', `fps=1,scale=${VW}:${VH}:flags=area,format=gray`, '-f', 'rawvideo', 'pipe:1'],
  { stopped, timeout: 30 * 60 * 1000 });
  const size = VW * VH;
  const frames = [];
  for (let o = 0; o + size <= buf.length; o += size) frames.push(buf.subarray(o, o + size));
  return frames;
}

/* ------------------------------------------------------------------ FFT */

const fftCache = new Map();
export function fft(n) {
  if (fftCache.has(n)) return fftCache.get(n);
  const bits = Math.log2(n);
  const rev = new Uint32Array(n);
  for (let i = 0; i < n; i++) { let r = 0; for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b); rev[i] = r; }
  const cos = new Float64Array(n / 2), sin = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos((2 * Math.PI * i) / n); sin[i] = -Math.sin((2 * Math.PI * i) / n); }
  const win = new Float64Array(n);
  for (let i = 0; i < n; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
  const re = new Float64Array(n), im = new Float64Array(n);
  /** potência |X|² de x[off..off+n) (com janela de Hann) → em `power` (n/2) */
  const f = (x, off, power) => {
    for (let i = 0; i < n; i++) { const v = (x[off + i] || 0) * win[i]; re[rev[i]] = v; im[rev[i]] = 0; }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1, step = n / size;
      for (let s = 0; s < n; s += size) {
        for (let k = 0; k < half; k++) {
          const c = cos[k * step], si = sin[k * step];
          const a = s + k, b = a + half;
          const tr = re[b] * c - im[b] * si, ti = re[b] * si + im[b] * c;
          re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        }
      }
    }
    for (let k = 0; k < n / 2; k++) power[k] = re[k] * re[k] + im[k] * im[k];
  };
  fftCache.set(n, f);
  return f;
}

/* ------------------------------------------------------------------ impressão digital do som */

const BANDS = 33;
const bandEdges = (() => {
  const lo = 300, hi = 2000, e = [];
  for (let i = 0; i <= BANDS; i++) e.push(Math.round((lo * (hi / lo) ** (i / BANDS)) / (RATE / FP_FRAME)));
  return e;
})();

/** → { hash: Uint32Array, silent: Uint8Array } (10 por segundo) */
export function fingerprint(pcm) {
  const n = Math.max(0, Math.floor((pcm.length - FP_FRAME) / FP_HOP) + 1);
  const hash = new Uint32Array(n);
  const silent = new Uint8Array(n);
  const f = fft(FP_FRAME);
  const power = new Float64Array(FP_FRAME / 2);
  let prev = null;
  const cur = new Float64Array(BANDS);
  for (let i = 0; i < n; i++) {
    const off = i * FP_HOP;
    let rms = 0;
    for (let k = 0; k < FP_FRAME; k += 4) rms += pcm[off + k] * pcm[off + k];
    rms = Math.sqrt(rms / (FP_FRAME / 4));
    silent[i] = rms < 0.0015 ? 1 : 0; // silêncio (≈ -56 dBFS) nunca conta como "igual"
    f(pcm, off, power);
    for (let b = 0; b < BANDS; b++) { let s = 0; for (let k = bandEdges[b]; k < bandEdges[b + 1]; k++) s += power[k]; cur[b] = s; }
    if (prev) {
      let h = 0;
      for (let m = 0; m < 32; m++) if ((cur[m] - cur[m + 1]) - (prev[m] - prev[m + 1]) > 0) h |= 1 << m;
      hash[i] = h >>> 0;
    } else silent[i] = 1;
    prev = Float64Array.from(cur);
  }
  return { hash, silent };
}

const pop = (x) => {
  x -= (x >>> 1) & 0x55555555;
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
};

/**
 * Maior troço de som em comum entre A e B (impressões digitais).
 * → { a0, a1, b0, b1, ber } em segundos desde o início de cada troço analisado, ou null
 */
export function commonSegment(A, B, { minSec = 12, maxSec = 180, thr = 0.35, win = 3 } = {}) {
  const na = A.hash.length, nb = B.hash.length;
  const minLen = Math.round(minSec * FPS), maxLen = Math.round(maxSec * FPS), W = Math.max(3, Math.round(win * FPS));
  if (na < minLen || nb < minLen) return null;
  const d = new Float32Array(Math.max(na, nb));
  const pre = new Float64Array(Math.max(na, nb) + 1);
  let best = null;
  for (let off = -(nb - minLen); off <= na - minLen; off++) { // A[i] ↔ B[i - off]
    const i0 = Math.max(0, off), i1 = Math.min(na, nb + off), len = i1 - i0;
    if (len < minLen) continue;
    // corte rápido: amostra de 1 em cada 8 — se nem metade parece igual, este desvio não tem nada
    let quick = 0, qn = 0;
    for (let i = i0; i < i1; i += 8) { const j = i - off; if (!A.silent[i] && !B.silent[j] && pop(A.hash[i] ^ B.hash[j]) <= 10) quick++; qn++; }
    if (quick < (minLen / 8) * 0.5) continue;
    for (let i = i0; i < i1; i++) { const j = i - off; d[i - i0] = A.silent[i] || B.silent[j] ? 1 : pop(A.hash[i] ^ B.hash[j]) / 32; }
    pre[0] = 0;
    for (let k = 0; k < len; k++) pre[k + 1] = pre[k] + d[k];
    const h = W >> 1;
    let runStart = -1;
    for (let k = 0; k <= len; k++) {
      let good = false;
      if (k < len) {
        const lo = Math.max(0, k - h), hi = Math.min(len, k + h + 1);
        good = (pre[hi] - pre[lo]) / (hi - lo) < thr;
      }
      if (good && runStart < 0) runStart = k;
      if (!good && runStart >= 0) {
        const L = k - runStart;
        if (L >= minLen && L <= maxLen && (!best || L > best.len)) {
          const ber = (pre[k] - pre[runStart]) / L;
          best = { len: L, a0: i0 + runStart, b0: i0 + runStart - off, ber };
        }
        runStart = -1;
      }
    }
  }
  if (!best) return null;
  const c = FP_FRAME / 2 / RATE; // centro da janela
  return {
    a0: best.a0 / FPS + c, a1: (best.a0 + best.len) / FPS + c,
    b0: best.b0 / FPS + c, b1: (best.b0 + best.len) / FPS + c,
    ber: best.ber,
  };
}

/* ------------------------------------------------------------------ voz */

/**
 * Detetor de voz simples, por segundo: a fala tem pausas curtas entre sílabas/palavras (muitas janelas
 * com pouca energia) e grande variação de energia; a música é mais "contínua".
 * → Float32Array (0..1 por segundo)
 */
export function speechPerSecond(pcm) {
  const N = 256; // 32 ms
  const f = fft(N);
  const power = new Float64Array(N / 2);
  const lo = Math.round(300 / (RATE / N)), hi = Math.round(3400 / (RATE / N));
  const nf = Math.floor(pcm.length / N);
  const e = new Float64Array(nf);
  for (let i = 0; i < nf; i++) {
    f(pcm, i * N, power);
    let s = 0;
    for (let k = lo; k < hi; k++) s += power[k];
    e[i] = s;
  }
  const perSec = RATE / N; // 31,25 janelas por segundo
  const secs = Math.floor(pcm.length / RATE);
  const out = new Float32Array(secs);
  for (let s = 0; s < secs; s++) {
    const a = Math.max(0, Math.floor((s - 0.5) * perSec)), b = Math.min(nf, Math.floor((s + 1.5) * perSec));
    if (b - a < 10) continue;
    let mean = 0;
    for (let i = a; i < b; i++) mean += e[i];
    mean /= b - a;
    if (mean < 1e-4) continue; // praticamente silêncio
    let low = 0, sdb = 0, sdb2 = 0;
    for (let i = a; i < b; i++) {
      if (e[i] < 0.35 * mean) low++;
      const db = 10 * Math.log10(e[i] + 1e-9);
      sdb += db; sdb2 += db * db;
    }
    const n = b - a;
    const lef = low / n;
    const std = Math.sqrt(Math.max(0, sdb2 / n - (sdb / n) ** 2));
    const clamp = (x) => Math.max(0, Math.min(1, x));
    out[s] = clamp((lef - 0.12) / 0.25) * clamp((std - 4) / 6);
  }
  return out;
}

/* ------------------------------------------------------------------ imagem */

/** características de cada imagem (1 por segundo) */
export function frameFeatures(frames) {
  const out = [];
  for (let f = 0; f < frames.length; f++) {
    const p = frames[f];
    let sum = 0, dark = 0, bright = 0, edges = 0;
    for (let y = 0; y < VH; y++) {
      const row = y * VW;
      for (let x = 0; x < VW; x++) {
        const v = p[row + x];
        sum += v;
        if (v < 40) dark++;
        else if (v > 170) bright++;
        if (x < VW - 1 && Math.abs(v - p[row + x + 1]) > 50) edges++;
      }
    }
    const n = VW * VH;
    const mean = sum / n, darkF = dark / n, brightF = bright / n, edgeF = edges / n;
    const black = mean < 18 && edgeF < 0.0015;
    const text = darkF > 0.7 && edgeF > 0.004 && edgeF < 0.2 && brightF < 0.25;
    out.push({ mean, dark: darkF, edges: edgeF, black, text, scroll: false, hash: black ? null : dHash(p) });
  }
  // texto a rolar: a imagem de agora é a anterior deslocada na vertical
  for (let f = 1; f < frames.length; f++) {
    const a = out[f - 1], b = out[f];
    if (a.dark < 0.6 || b.dark < 0.6 || (a.edges < 0.002 && b.edges < 0.002)) continue;
    const s = verticalShift(frames[f - 1], frames[f]);
    b.scroll = s.shift !== 0 && Math.abs(s.shift) >= 2 && s.best < 0.6 * s.zero && s.best < 12;
  }
  return out;
}

function verticalShift(prev, cur) {
  const MAXS = 50;
  let best = Infinity, shift = 0, zero = 0;
  for (let s = -MAXS; s <= MAXS; s++) {
    const r0 = Math.max(0, -s), r1 = Math.min(VH, VH - s);
    if (r1 - r0 < VH / 3) continue;
    let d = 0, n = 0;
    for (let y = r0; y < r1; y += 1) {
      const ra = y * VW, rb = (y + s) * VW;
      for (let x = 0; x < VW; x += 2) { d += Math.abs(cur[ra + x] - prev[rb + x]); n++; }
    }
    d /= n;
    if (s === 0) zero = d;
    if (d < best) { best = d; shift = s; }
  }
  return { shift, best, zero };
}

/** 64 bits (dois números de 32) — imagens "iguais" têm poucos bits diferentes */
function dHash(p) {
  const bw = VW / 9, bh = VH / 8;
  const g = new Float64Array(72);
  for (let by = 0; by < 8; by++) {
    for (let bx = 0; bx < 9; bx++) {
      let s = 0, n = 0;
      const x0 = Math.floor(bx * bw), x1 = Math.floor((bx + 1) * bw), y0 = Math.floor(by * bh), y1 = Math.floor((by + 1) * bh);
      for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) { s += p[y * VW + x]; n++; }
      g[by * 9 + bx] = s / n;
    }
  }
  let hi = 0, lo = 0;
  for (let by = 0; by < 8; by++) {
    for (let bx = 0; bx < 8; bx++) {
      const bit = g[by * 9 + bx] > g[by * 9 + bx + 1] ? 1 : 0;
      const k = by * 8 + bx;
      if (k < 32) lo |= bit << k; else hi |= bit << (k - 32);
    }
  }
  return [hi >>> 0, lo >>> 0];
}
const hashDist = (a, b) => pop(a[0] ^ b[0]) + pop(a[1] ^ b[1]);

/* ------------------------------------------------------------------ análise de um episódio */

async function analyzeEpisode(ep, { stopped, onStep }) {
  const file = resolveMediaFile(ep);
  if (!file) return { ep, error: 'sem ficheiro' };
  try { await fsp.access(file); } catch { return { ep, error: 'ficheiro em falta', missing: true }; }
  const dur = await mediaDuration(file);
  if (dur < 120) return { ep, error: 'vídeo demasiado curto' };
  const introLen = Math.min(INTRO_WIN, dur * 0.4);
  const tailLen = Math.min(TAIL_WIN, dur * 0.3);
  const tailFrom = dur - tailLen;
  let head = null, tail = null, speech = null, vis = null;
  try {
    head = fingerprint(await readAudio(file, 0, introLen, stopped));
    onStep?.();
    const tailPcm = await readAudio(file, tailFrom, tailLen, stopped);
    tail = fingerprint(tailPcm);
    speech = speechPerSecond(tailPcm);
  } catch (e) {
    if (e.cancelled) throw e;
    if (!head) return { ep, error: `sem som (${e.message})` };
  }
  onStep?.();
  try { vis = frameFeatures(await readFrames(file, tailFrom, tailLen, stopped)); } catch (e) { if (e.cancelled) throw e; }
  onStep?.();
  return { ep, file, dur, introLen, tailFrom, tailLen, head, tail, speech, vis };
}

/** grupos de segmentos que se sobrepõem (≥ 50 %) → o grupo maior, com a mediana do início e do fim */
function consensus(segs) {
  if (!segs.length) return null;
  const overlap = (a, b) => Math.max(0, Math.min(a.e, b.e) - Math.max(a.s, b.s)) / Math.min(a.e - a.s, b.e - b.s);
  let best = null;
  for (const a of segs) {
    const group = segs.filter((b) => overlap(a, b) >= 0.5);
    if (!best || group.length > best.length || (group.length === best.length && a.e - a.s > best.seed.e - best.seed.s)) best = Object.assign(group, { seed: a });
  }
  const med = (xs) => { const v = [...xs].sort((x, y) => x - y); return v[Math.floor((v.length - 1) / 2)]; };
  return { s: med(best.map((x) => x.s)), e: med(best.map((x) => x.e)), support: best.length, ber: best.reduce((t, x) => t + x.ber, 0) / best.length };
}

/** segmento de créditos pela imagem (e voz) dentro do troço final → { s, e, scroll } em segundos do troço, ou null */
function visualCredits(a, matched) {
  const v = a.vis;
  if (!v?.length) return null;
  const n = v.length;
  const c = new Float32Array(n);
  for (let s = 0; s < n; s++) {
    let x = v[s].scroll ? 1 : v[s].text ? 0.8 : v[s].black ? 0.4 : 0;
    if (matched?.[s]) x = Math.max(x, 0.7);
    if (a.speech?.[s] > 0.5) x -= 0.5;
    c[s] = x;
  }
  // média de 5 s, e troços acima de 0,5 (buracos até 5 s juntam-se)
  const cs = new Float32Array(n);
  for (let s = 0; s < n; s++) {
    let t = 0, k = 0;
    for (let j = Math.max(0, s - 2); j <= Math.min(n - 1, s + 2); j++) { t += c[j]; k++; }
    cs[s] = t / k;
  }
  const runs = [];
  let start = -1, lastGood = -1;
  for (let s = 0; s <= n; s++) {
    const good = s < n && cs[s] >= 0.5;
    if (good) { if (start < 0) start = s; lastGood = s; }
    else if (start >= 0 && (s === n || s - lastGood > 5)) { runs.push({ s: start, e: lastGood + 1 }); start = -1; }
  }
  const ok = runs.filter((r) => {
    if (r.e - r.s < 12) return false;
    let txt = 0;
    for (let s = r.s; s < r.e; s++) if (v[s].text || v[s].scroll) txt++;
    return txt >= 3;
  });
  if (!ok.length) return null;
  const r = ok[ok.length - 1]; // os créditos são o último troço longo
  let scroll = 0;
  for (let s = r.s; s < r.e; s++) if (v[s].scroll) scroll++;
  return { s: r.s, e: r.e, scroll: scroll >= 4 };
}

/** início do fim "sem voz" (segundos do troço), ou null */
function silentTail(a) {
  const sp = a.speech;
  if (!sp?.length) return null;
  let t = sp.length, talk = 0;
  for (let s = sp.length - 1; s >= 0; s--) {
    if (sp[s] > 0.5) talk++;
    if (talk > Math.max(2, (sp.length - s) * 0.08)) break;
    t = s;
  }
  return sp.length - t >= 25 ? t : null;
}

/** há conteúdo (voz ou imagem que não é de créditos) depois de `from` (segundos do troço)? */
function hasPostCredits(a, from) {
  const n = a.vis?.length || a.speech?.length || 0;
  if (n - from < 12) return false;
  let talk = 0, scene = 0;
  for (let s = Math.ceil(from); s < n; s++) {
    if (a.speech?.[s] > 0.5) talk++;
    const v = a.vis?.[s];
    if (v && !v.text && !v.scroll && !v.black && v.mean > 30) scene++;
  }
  return talk >= 5 || scene >= 10;
}

/* ------------------------------------------------------------------ deteção num grupo de episódios */

/**
 * Analisa os episódios (normalmente uma temporada) e calcula as marcas.
 * eps: linhas da tabela media · pool: outros episódios da série, para comparar quando a temporada tem só 1
 * → { results: [{ ep, intro, credits, post, conf, why }], skipped: [...] }
 */
export async function detectGroup(eps, { extra = [], stopped = () => false, progress = () => {} } = {}) {
  const all = [...eps, ...extra.filter((x) => !eps.some((e) => e.id === x.id))];
  const steps = all.length * 3 + eps.length;
  let done = 0;
  const step = () => progress((++done / steps) * 100);
  const an = [];
  for (const ep of all) {
    if (stopped()) { const e = new Error('Cancelada'); e.cancelled = true; throw e; }
    const before = done;
    const a = await analyzeEpisode(ep, { stopped, onStep: step });
    done = before + 3; // um episódio sem ficheiro conta como analisado
    progress((done / steps) * 100);
    an.push(a);
  }
  const ok = an.filter((a) => !a.error);
  const byId = new Map(ok.map((a) => [a.ep.id, a]));

  // pares: vizinhos na lista (episódios seguidos parecem-se mais)
  const partners = (i) => {
    const out = [];
    for (const d of [1, -1, 2, -2, 3, -3, 4]) {
      const j = i + d;
      if (j >= 0 && j < ok.length && j !== i && !out.includes(j)) out.push(j);
      if (out.length >= MAX_PAIRS) break;
    }
    return out;
  };
  const pairCache = new Map();
  const pair = (i, j, kind) => {
    const key = `${kind}:${Math.min(i, j)}:${Math.max(i, j)}`;
    if (!pairCache.has(key)) {
      const A = kind === 'head' ? ok[Math.min(i, j)].head : ok[Math.min(i, j)].tail;
      const B = kind === 'head' ? ok[Math.max(i, j)].head : ok[Math.max(i, j)].tail;
      pairCache.set(key, A && B ? commonSegment(A, B, kind === 'head' ? { minSec: 12, maxSec: 180 } : { minSec: 15, maxSec: 240 }) : null);
    }
    const r = pairCache.get(key);
    if (!r) return null;
    return i < j ? { s: r.a0, e: r.a1, ber: r.ber } : { s: r.b0, e: r.b1, ber: r.ber };
  };

  // imagens iguais no fim de outros episódios (logótipos)
  const visMatch = (i) => {
    const me = ok[i].vis;
    if (!me) return null;
    const out = new Uint8Array(me.length);
    for (const j of partners(i)) {
      const other = ok[j].vis;
      if (!other) continue;
      for (let s = 0; s < me.length; s++) {
        if (!me[s].hash || me[s].mean < 25) continue;
        for (let t = 0; t < other.length; t++) if (other[t].hash && hashDist(me[s].hash, other[t].hash) <= 5) { out[s] = 1; break; }
      }
    }
    return out;
  };

  const results = [];
  for (let i = 0; i < ok.length; i++) {
    const a = ok[i];
    if (!eps.some((e) => e.id === a.ep.id)) continue; // só para comparar
    const ps = partners(i);
    const r = { ep: a.ep, dur: a.dur, intro: null, credits: null, post: false, conf: { intro: 0, credits: 0 }, why: [] };

    // intro
    const heads = ps.map((j) => pair(i, j, 'head')).filter(Boolean);
    const ic = consensus(heads.map((x) => ({ ...x })));
    if (ic) {
      const frac = ic.support / Math.max(1, ps.length);
      const conf = Math.min(0.95, 0.45 + 0.5 * frac + (ic.ber < 0.25 ? 0.05 : 0));
      if (ic.e - ic.s >= 10 && ic.e <= a.dur * 0.4) {
        r.intro = { s: Math.max(0, ic.s), e: ic.e };
        r.conf.intro = conf;
        r.why.push(`intro igual em ${ic.support}/${ps.length} episódio(s)`);
      }
    }

    // créditos
    const tails = ps.map((j) => pair(i, j, 'tail')).filter(Boolean);
    const ac = consensus(tails.map((x) => ({ ...x })));
    const vc = visualCredits(a, visMatch(i));
    const cand = [];
    if (vc) cand.push({ s: vc.s, e: vc.e, conf: vc.scroll ? 0.9 : 0.75, why: vc.scroll ? 'texto a rolar' : 'ecrã de créditos' });
    if (ac && ac.e - ac.s >= 15) cand.push({ s: ac.s, e: ac.e, conf: Math.min(0.9, 0.6 + 0.3 * (ac.support / Math.max(1, ps.length))), why: `música do fim igual em ${ac.support}/${ps.length}` });
    let pick = null;
    if (cand.length === 2 && Math.abs(cand[0].s - cand[1].s) <= 25) {
      pick = { s: Math.min(cand[0].s, cand[1].s), e: Math.max(cand[0].e, cand[1].e), conf: 0.95, why: `${cand[0].why} + ${cand[1].why}` };
    } else if (cand.length) pick = cand.sort((x, y) => y.conf - x.conf)[0];
    if (pick) {
      r.credits = { s: pick.s, e: pick.e, fromTail: true };
      r.conf.credits = pick.conf;
      r.why.push(pick.why);
    }
    r.silentFrom = silentTail(a);
    results.push(r);
    step();
  }

  // créditos sem nada fiável: duração típica da temporada (só se o fim "sem voz" bater certo, ou durações parecidas)
  const sure = results.filter((r) => r.credits && r.conf.credits >= 0.6);
  if (sure.length >= 2) {
    const med = (xs) => { const v = [...xs].sort((x, y) => x - y); return v[Math.floor((v.length - 1) / 2)]; };
    const lens = sure.map((r) => r.dur - (byId.get(r.ep.id).tailFrom + r.credits.s));
    const medLen = med(lens);
    const medDur = med(sure.map((r) => r.dur));
    for (const r of results) {
      if (r.credits && r.conf.credits >= SAVE_MIN_CONF) continue;
      const a = byId.get(r.ep.id);
      const guess = a.tailLen - medLen; // segundos do troço
      if (guess < 0) continue;
      if (r.silentFrom != null && Math.abs(r.silentFrom - guess) <= 30) {
        r.credits = { s: r.silentFrom, e: a.tailLen, fromTail: true };
        r.conf.credits = 0.6;
        r.why.push('fim sem voz + duração típica da temporada');
      } else if (Math.abs(r.dur - medDur) <= medDur * 0.1) {
        r.credits = { s: guess, e: a.tailLen, fromTail: true };
        r.conf.credits = 0.5;
        r.why.push('duração típica dos créditos na temporada');
      }
    }
  }

  // tempo absoluto + cena depois dos créditos
  for (const r of results) {
    const a = byId.get(r.ep.id);
    if (r.credits) {
      r.post = hasPostCredits(a, r.credits.e);
      const len = a.tailLen - r.credits.s;
      r.creditsLen = Math.round(len * 10) / 10;
      if (r.creditsLen < 5) { r.credits = null; r.creditsLen = null; r.conf.credits = 0; }
    }
    if (r.intro) r.intro = { s: Math.round(r.intro.s * 10) / 10, e: Math.round(r.intro.e * 10) / 10 };
  }
  return { results, skipped: an.filter((a) => a.error).map((a) => ({ ep: a.ep, error: a.error, missing: !!a.missing })) };
}

/* ------------------------------------------------------------------ gravar */

// (COALESCE: com markers_src NULL, "markers_src = 'manual'" dá NULL e o NOT deixaria a linha de fora)
const MANUAL_SQL = "(COALESCE(markers_src, '') = 'manual' OR (markers_src IS NULL AND (intro_start IS NOT NULL OR credits_len IS NOT NULL)))";

/** grava os resultados (nunca por cima das marcas feitas à mão, a não ser com force) → contagens */
export async function saveDetected(results, { force = false } = {}) {
  let intros = 0, credits = 0, kept = 0;
  for (const r of results) {
    const introOk = r.intro && r.conf.intro >= SAVE_MIN_CONF;
    const creditsOk = r.credits && r.conf.credits >= SAVE_MIN_CONF;
    const conf = Math.max(introOk ? r.conf.intro : 0, creditsOk ? r.conf.credits : 0);
    const set = {
      intro_start: introOk ? r.intro.s : null,
      intro_end: introOk ? r.intro.e : null,
      credits_len: creditsOk ? r.creditsLen : null,
      post_credits: creditsOk ? (r.post ? 1 : 0) : null,
      markers_src: introOk || creditsOk ? 'auto' : 'none',
      markers_conf: introOk || creditsOk ? Math.round(conf * 100) / 100 : null,
      markers_at: new Date(),
    };
    const [res] = await pool.query(`UPDATE media SET ? WHERE id = ?${force ? '' : ` AND NOT ${MANUAL_SQL}`}`, [set, r.ep.id]);
    if (!res.affectedRows) { kept++; continue; }
    if (introOk) intros++;
    if (creditsOk) credits++;
  }
  invalidateCatalog?.();
  return { intros, credits, kept };
}

/* ------------------------------------------------------------------ que episódios */

const seriesKey = (m) => (m.imdbid ? ['imdbid = ?', m.imdbid] : ['name = ?', m.name]);

/** temporadas a analisar para este episódio: [{ season, eps, extra }] */
export async function groupsFor(m, scope = 'season') {
  const key = seriesKey(m);
  const [rows] = await pool.query(`SELECT * FROM media WHERE type = 'series' AND ${key[0]} ORDER BY season, episode`, [key[1]]);
  const bySeason = new Map();
  for (const r of rows) { const s = r.season ?? 0; if (!bySeason.has(s)) bySeason.set(s, []); bySeason.get(s).push(r); }
  const seasons = scope === 'series' ? [...bySeason.keys()] : [m.season ?? 0];
  return seasons.map((s) => {
    const eps = bySeason.get(s) || [];
    // temporada com 1 só episódio: compara com episódios de outras temporadas (a intro costuma ser a mesma)
    const extra = eps.length >= 2 ? [] : rows.filter((r) => (r.season ?? 0) !== s).slice(-MAX_PAIRS);
    return { season: s, eps, extra };
  }).filter((g) => g.eps.length);
}

/** só para o painel: texto curto com o resultado */
export function summarize({ intros, credits, kept }, total, skipped = []) {
  const parts = [`${intros}/${total} intro(s)`, `${credits}/${total} créditos`];
  if (kept) parts.push(`${kept} marcado(s) à mão mantido(s)`);
  if (skipped.length) parts.push(`${skipped.length} sem ficheiro/som`);
  return parts.join(' · ');
}

/* ------------------------------------------------------------------ tarefas */

const epLabel = (m, season) => `${m.name} T${season}`;

/**
 * Põe na fila a deteção para a temporada deste episódio (ou para a série toda, uma tarefa por temporada).
 * → { jobs: [id], episodes }
 */
export async function queueDetect(m, { scope = 'season', force = false, auto = false } = {}) {
  const groups = await groupsFor(m, scope === 'series' ? 'series' : 'season');
  const busy = new Set(listJobs().filter((j) => j.kind === 'markers' && (j.state === 'queued' || j.state === 'running')).flatMap((j) => j.mediaIds || []));
  const ids = [];
  let episodes = 0;
  for (const g of groups) {
    if (g.eps.some((e) => busy.has(e.id))) continue; // esta temporada já está na fila
    episodes += g.eps.length;
    const job = startMarkersTask({
      label: `${auto ? 'Automático · ' : ''}Intro e créditos: ${epLabel(m, g.season)} (${g.eps.length} ep.)`,
      mediaIds: g.eps.map((e) => e.id),
      run: async ({ progress, stopped, done }) => {
        const out = await detectGroup(g.eps, { extra: g.extra, stopped, progress: (p) => progress(Math.min(99, p)) });
        const saved = await saveDetected(out.results, { force });
        // sem ficheiro: fica por analisar (o disco pode estar desligado); o resto fica marcado como analisado
        done(summarize(saved, g.eps.length, out.skipped));
        console.log(`[detect] ${epLabel(m, g.season)}: ${summarize(saved, g.eps.length, out.skipped)}`);
      },
    });
    ids.push(job.id);
  }
  return { jobs: ids, episodes };
}

/* ------------------------------------------------------------------ análise automática (temporadas novas) */

const scanner = { timer: null, busy: false, skip: new Map() }; // skip: chave → quando foi tentada
const SCAN_EVERY = 2 * 60 * 1000;
const RETRY_MS = 6 * 60 * 60 * 1000;

async function scanOnce() {
  if (scanner.busy || !S.markersAuto || markersBusy()) return;
  scanner.busy = true;
  try {
    // temporadas com episódios nunca analisados (e sem marcas), já paradas há 10 min (a importação acabou)
    const [rows] = await pool.query(
      `SELECT k, MAX(name) AS name, MAX(imdbid) AS imdbid, season, COUNT(*) AS n
         FROM (SELECT COALESCE(NULLIF(imdbid, ''), name) AS k, name, imdbid, season, markers_src, intro_start, credits_len, creation_date
                 FROM media WHERE type = 'series') t
        GROUP BY k, season
       HAVING SUM(markers_src IS NULL AND intro_start IS NULL AND credits_len IS NULL) > 0
          AND COUNT(*) >= 2 AND MAX(creation_date) < NOW() - INTERVAL 10 MINUTE
        ORDER BY MAX(creation_date) DESC LIMIT 50`
    );
    const now = Date.now();
    const g = rows.find((r) => now - (scanner.skip.get(`${r.k}|${r.season}`) || 0) > RETRY_MS);
    if (!g) return;
    scanner.skip.set(`${g.k}|${g.season}`, now);
    await queueDetect({ name: g.name, imdbid: g.imdbid || null, season: g.season, type: 'series' }, { scope: 'season', auto: true });
  } catch (e) {
    console.warn('[detect]', e.message);
  } finally {
    scanner.busy = false;
  }
}

export function startMarkersScanner() {
  if (scanner.timer) return;
  scanner.timer = setInterval(() => { scanOnce(); }, SCAN_EVERY);
  setTimeout(() => scanOnce(), 30 * 1000);
  console.log('[detect] deteção automática de intro/créditos ligada (temporadas novas)');
}
