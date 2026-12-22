/**
 * Alinhamento automático de legendas (filmes e séries): atraso/adiantamento e velocidade.
 *
 * A legenda diz quando há fala; o som do filme também. Compara-se uma coisa com a outra:
 *   1. som do filme inteiro (só a 1.ª faixa, 8 kHz) → "há voz?" de 0,1 em 0,1 s (detetor simples:
 *      a fala tem pausas curtas entre sílabas e grande variação de energia; a música é mais contínua)
 *   2. legenda → "há fala?" nos mesmos instantes (sem as linhas que não são diálogo: [música], ♪…)
 *   3. correlação cruzada (FFT) → o desvio em que as duas coincidem melhor (até ±10 min)
 *   4. o mesmo com as velocidades típicas (legenda feita para 25 fps num vídeo a 23,976 fps, etc.)
 *   5. o desvio por troços (4 partes do filme): se muda a meio, a legenda é de outra versão (cortes, versão estendida)
 *
 * → { offset, scale, verdict, z, before, after, segments, info }
 *   verdict: 'ok' (já estava certa) · 'fixed' (corrigida) · 'unsure' (sem confiança) · 'mismatch' (outra versão?)
 *            · 'few' (poucas frases — ex.: legenda só das partes noutra língua; não se mexe)
 *
 * Troca (findReplacement): com 'mismatch'/'unsure', procura outra no OpenSubtitles — primeiro as feitas para
 * este ficheiro (hash), depois as do mesmo release — e fica com a primeira que bater certo.
 * Tempo novo de cada frase = tempo × scale + offset.
 *
 * Whisper (opcional, Definições → Legendas): quando a deteção pelo som não tem confiança ('unsure') ou acha
 * que é outra versão ('mismatch'), o filme é ouvido pelo Whisper (palavra a palavra) e compara-se outra vez
 * com esse sinal, que é exato. Também gera legendas novas (generateSubtitle). Desligado = só a deteção pelo som.
 */
import { saveWhisperLang } from './lang.js';
import fsp from 'node:fs/promises';
import { spawnLow, fft } from './detect.js';
import { pool } from '../db.js';
import { S } from '../settings.js';
import { resolveMediaFile, HttpError } from './util.js';
import { dataUriToText, retimeVttDataUri } from './subtitles.js';
import { trackData } from './subtracks.js';
import { searchSubtitles, fetchSubtitle, movieHash, downloadBudget, releaseTokens } from './opensubs.js';
import { updateMedia } from './media.js';
import { startSubsTask, subsBusy } from './jobs.js';
import { whisperOn, whisperHealth, transcribe, translateTranscript, speechFromTranscript, transcriptToVtt, isWhisperVtt, lang3 } from './whisper.js';
import { addTrack, listTracks } from './subtracks.js';
import { toVttDataUri } from './subtitles.js';

const RATE = 8000;
const N = 256;               // janela de 32 ms
const FPS_IN = RATE / N;     // 31,25 janelas por segundo
const HZ = 10;               // sinal final: 10 valores por segundo
const MAX_OFFSET = 600;      // procura até ±10 min
// velocidades: 1 (igual), PAL (25) ↔ NTSC (23,976) ↔ cinema (24)
const SCALES = [1, 25 / 23.976, 23.976 / 25, 24 / 23.976, 23.976 / 24, 25 / 24, 24 / 25];
const Z_OK = 6;              // pico da correlação (em desvios-padrão) a partir do qual se confia (ao acaso: ≈ 4)

/* ------------------------------------------------------------------ legendas */

const toSec = (t) => {
  const p = t.trim().replace(',', '.').split(':');
  const s = Number(p.pop());
  const m = Number(p.pop() || 0);
  const h = Number(p.pop() || 0);
  return h * 3600 + m * 60 + s;
};

/** WebVTT/SRT → frases de diálogo [{ s, e }] (sem [música], ♪, linhas vazias) */
export function parseCues(text) {
  const out = [];
  for (const block of String(text).replace(/\r/g, '').split(/\n{2,}/)) {
    const lines = block.split('\n');
    const i = lines.findIndex((l) => l.includes('-->'));
    if (i < 0) continue;
    const [a, b] = lines[i].split('-->');
    const s = toSec(a), e = toSec(b.trim().split(/\s+/)[0]);
    if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s || e - s > 20) continue;
    const txt = lines.slice(i + 1).join(' ').replace(/<[^>]+>|\{[^}]*\}/g, '').trim();
    // só "efeitos": [música], (risos), ♪ … ♪
    const words = txt.replace(/\[[^\]]*\]|\([^)]*\)|[♪♫#*]/g, '').replace(/[^\p{L}\p{N}]+/gu, '');
    if (!words) continue;
    out.push({ s, e });
  }
  return out.sort((x, y) => x.s - y.s);
}

/* ------------------------------------------------------------------ som → voz */

/** lê o som todo em streaming (o filme inteiro não cabe em memória a 8 kHz) → energia por janela de 32 ms */
function speechEnergies(file, { stopped, timeout = 60 * 60 * 1000 } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawnLow(['ffmpeg', '-v', 'error', '-nostdin', '-i', file, '-map', '0:a:0', '-vn', '-sn', '-dn', '-ac', '1', '-ar', String(RATE), '-f', 's16le', 'pipe:1']);
    const f = fft(N);
    const power = new Float64Array(N / 2);
    const lo = Math.round(300 / (RATE / N)), hi = Math.round(3400 / (RATE / N));
    const frame = new Float32Array(N);
    let fill = 0, rest = null, err = '', killed = null;
    let e = new Float32Array(1 << 16), n = 0;
    const kill = (why) => { if (!killed) { killed = why; try { p.kill('SIGKILL'); } catch { /* já saiu */ } } };
    const t = setTimeout(() => kill('demorou demasiado'), timeout);
    const poll = stopped ? setInterval(() => { if (stopped()) kill('cancelada'); }, 500) : null;
    p.stdout.on('data', (chunk) => {
      let buf = rest ? Buffer.concat([rest, chunk]) : chunk;
      const usable = buf.length & ~1;
      rest = usable < buf.length ? buf.subarray(usable) : null;
      for (let o = 0; o < usable; o += 2) {
        frame[fill++] = buf.readInt16LE(o) / 32768;
        if (fill === N) {
          f(frame, 0, power);
          let s = 0;
          for (let k = lo; k < hi; k++) s += power[k];
          if (n === e.length) { const g = new Float32Array(e.length * 2); g.set(e); e = g; }
          e[n++] = s;
          fill = 0;
        }
      }
    });
    p.stderr.on('data', (d) => { if (err.length < 4000) err += d; });
    const end = () => { clearTimeout(t); if (poll) clearInterval(poll); };
    p.on('error', (x) => { end(); reject(x); });
    p.on('close', (code) => {
      end();
      if (killed === 'cancelada') { const x = new Error('Cancelada'); x.cancelled = true; return reject(x); }
      if (killed) return reject(new Error(`ffmpeg: ${killed}`));
      if (code !== 0 && !n) return reject(new Error(err.trim().split('\n').pop() || 'ffmpeg não conseguiu ler o som'));
      resolve(e.subarray(0, n));
    });
  });
}

/** energias → "há voz" (0..1) a 10 Hz: pausas entre sílabas (janelas fracas) + variação da energia, numa janela de 1 s */
export function speechSignal(e) {
  const secs = e.length / FPS_IN;
  const L = Math.floor(secs * HZ);
  const out = new Float32Array(L);
  const db = new Float32Array(e.length);
  for (let i = 0; i < e.length; i++) db[i] = 10 * Math.log10(e[i] + 1e-9);
  const clamp = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
  for (let k = 0; k < L; k++) {
    const c = (k / HZ) * FPS_IN;
    const a = Math.max(0, Math.floor(c - FPS_IN / 2)), b = Math.min(e.length, Math.floor(c + FPS_IN / 2));
    const n = b - a;
    if (n < 8) continue;
    let mean = 0, sd = 0, sd2 = 0;
    for (let i = a; i < b; i++) { mean += e[i]; sd += db[i]; sd2 += db[i] * db[i]; }
    mean /= n;
    if (mean < 1e-4) continue; // silêncio
    let low = 0;
    for (let i = a; i < b; i++) if (e[i] < 0.35 * mean) low++;
    const std = Math.sqrt(Math.max(0, sd2 / n - (sd / n) ** 2));
    out[k] = clamp((low / n - 0.08) / 0.25) * clamp((std - 3) / 6);
  }
  return out;
}

// o som de um ficheiro não muda: guarda-se o sinal dos últimos títulos (≈ 300 KB por filme de 2 h)
const signalCache = new Map();
export async function audioSignal(file, opts = {}) {
  const st = await fsp.stat(file);
  const key = `${file}:${st.size}:${st.mtimeMs}`;
  if (signalCache.has(key)) return signalCache.get(key);
  const sig = speechSignal(await speechEnergies(file, opts));
  signalCache.set(key, sig);
  if (signalCache.size > 12) signalCache.delete(signalCache.keys().next().value);
  return sig;
}

/* ------------------------------------------------------------------ correlação */

/** FFT complexa (in-place), n potência de 2; inv = inversa (sem dividir por n) */
function cfft(re, im, inv = false) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const ang = ((inv ? 2 : -2) * Math.PI) / size;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    const half = size >> 1;
    for (let s = 0; s < n; s += size) {
      let cr = 1, ci = 0;
      for (let k = 0; k < half; k++) {
        const a = s + k, b = a + half;
        const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
}

/** frases (com escala) → 1 onde há fala, a 10 Hz */
function cueSignal(cues, scale, L) {
  const b = new Float32Array(L);
  for (const c of cues) {
    const a = Math.max(0, Math.round(c.s * scale * HZ)), z = Math.min(L, Math.round(c.e * scale * HZ));
    for (let i = a; i < z; i++) b[i] = 1;
  }
  return b;
}

/**
 * Melhor desvio para uma escala: c[d] = Σ a[t] · b[t − d] (legenda deslocada d/10 s).
 * → { offset (s), peak, z }
 */
function bestOffset(a, b, maxD) {
  const L = Math.max(a.length, b.length);
  let M = 1;
  while (M < L + maxD + 1) M <<= 1;
  const ar = new Float64Array(M), ai = new Float64Array(M), br = new Float64Array(M), bi = new Float64Array(M);
  let ma = 0, mb = 0;
  for (let i = 0; i < a.length; i++) ma += a[i];
  for (let i = 0; i < b.length; i++) mb += b[i];
  ma /= a.length || 1; mb /= b.length || 1;
  for (let i = 0; i < a.length; i++) ar[i] = a[i] - ma;
  for (let i = 0; i < b.length; i++) br[i] = b[i] - mb;
  cfft(ar, ai); cfft(br, bi);
  for (let k = 0; k < M; k++) { // A · conj(B)
    const r = ar[k] * br[k] + ai[k] * bi[k], i = ai[k] * br[k] - ar[k] * bi[k];
    ar[k] = r; ai[k] = i;
  }
  cfft(ar, ai, true);
  const at = (d) => ar[(d + M) % M] / M;
  let best = -Infinity, bd = 0, sum = 0, sum2 = 0, cnt = 0;
  for (let d = -maxD; d <= maxD; d++) {
    const v = at(d);
    sum += v; sum2 += v * v; cnt++;
    if (v > best) { best = v; bd = d; }
  }
  const mean = sum / cnt, sd = Math.sqrt(Math.max(1e-12, sum2 / cnt - mean * mean));
  // afinação abaixo dos 0,1 s (parábola nos 3 pontos à volta do pico)
  const y0 = at(bd - 1), y1 = best, y2 = at(bd + 1);
  const den = y0 - 2 * y1 + y2;
  const frac = den < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (y0 - y2)) / den)) : 0;
  return { offset: (bd + frac) / HZ, peak: best, z: (best - mean) / sd };
}

/** % de frases que caem em sítios com voz */
function matchRate(a, cues, scale, offset) {
  if (!cues.length) return 0;
  let mean = 0;
  for (let i = 0; i < a.length; i++) mean += a[i];
  mean /= a.length || 1;
  let hit = 0, n = 0;
  for (const c of cues) {
    const s = Math.round((c.s * scale + offset) * HZ), e = Math.round((c.e * scale + offset) * HZ);
    if (e <= 0 || s >= a.length) continue;
    let v = 0, k = 0;
    for (let i = Math.max(0, s); i < Math.min(a.length, e); i++) { v += a[i]; k++; }
    n++;
    if (k && v / k > Math.max(0.15, mean * 1.2)) hit++;
  }
  return n ? hit / n : 0;
}

/** desvio em cada quarto da legenda, à volta do desvio global (±20 s) — para ver se muda a meio */
function segmentOffsets(a, cues, scale, offset) {
  const parts = 4;
  const per = Math.floor(cues.length / parts);
  if (per < 25) return [];
  const out = [];
  const W = 20 * HZ;
  for (let p = 0; p < parts; p++) {
    const seg = cues.slice(p * per, p === parts - 1 ? cues.length : (p + 1) * per);
    const t0 = Math.floor(seg[0].s * scale * HZ), t1 = Math.ceil(seg[seg.length - 1].e * scale * HZ);
    const b = new Float32Array(t1 - t0 + 1);
    for (const c of seg) for (let i = Math.round(c.s * scale * HZ); i < Math.round(c.e * scale * HZ); i++) b[i - t0] = 1;
    let mb = 0;
    for (let i = 0; i < b.length; i++) mb += b[i];
    mb /= b.length;
    const base = Math.round(offset * HZ);
    let best = -Infinity, bd = 0, sum = 0, sum2 = 0, cnt = 0;
    for (let d = base - W; d <= base + W; d++) {
      let v = 0;
      for (let i = 0; i < b.length; i++) {
        const j = t0 + i + d;
        if (j >= 0 && j < a.length) v += a[j] * (b[i] - mb);
      }
      sum += v; sum2 += v * v; cnt++;
      if (v > best) { best = v; bd = d; }
    }
    const mean = sum / cnt, sd = Math.sqrt(Math.max(1e-12, sum2 / cnt - mean * mean));
    out.push({ at: Math.round(seg[0].s * scale + offset), offset: bd / HZ, z: (best - mean) / sd });
  }
  return out;
}

const fmt = (x) => `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(x).toFixed(2).replace('.', ',')} s`;
const scaleName = (k) => {
  const names = [[25 / 23.976, '25 → 23,976 fps'], [23.976 / 25, '23,976 → 25 fps'], [24 / 23.976, '24 → 23,976 fps'], [23.976 / 24, '23,976 → 24 fps'], [25 / 24, '25 → 24 fps'], [24 / 25, '24 → 25 fps']];
  return names.find(([v]) => Math.abs(v - k) < 1e-6)?.[1] || `×${k.toFixed(4)}`;
};

/**
 * Alinha as frases com o sinal de voz.
 * → { offset, scale, verdict, z, before, after, segments, info }
 */
export function alignCues(a, cues) {
  if (cues.length < 30) return { verdict: 'few', offset: 0, scale: 1, z: 0, before: 0, after: 0, segments: [], info: `poucas frases (${cues.length}) para comparar — não se mexe` };
  const maxD = Math.min(MAX_OFFSET * HZ, a.length);
  let best = null;
  const tries = [];
  for (const k of SCALES) {
    const lastEnd = cues[cues.length - 1].e * k;
    const b = cueSignal(cues, k, Math.max(a.length, Math.ceil(lastEnd * HZ) + 1));
    const r = { scale: k, ...bestOffset(a, b, maxD) };
    tries.push(r);
    if (!best || r.z > best.z) best = r;
  }
  // a velocidade só muda com um pico claramente melhor do que sem mudar
  const plain = tries[0];
  if (best.scale !== 1 && best.z < plain.z * 1.15) best = plain;
  const { scale, z } = best;
  let offset = Math.round(best.offset * 100) / 100;
  const before = matchRate(a, cues, 1, 0);
  const segments = segmentOffsets(a, cues, scale, offset);
  const good = segments.filter((s) => s.z >= 3.2); // troço com pico claro (ao acaso: ≈ 2–2,6)
  const spread = good.length >= 2 ? Math.max(...good.map((s) => s.offset)) - Math.min(...good.map((s) => s.offset)) : 0;
  let verdict;
  // troços com picos claros mas desvios diferentes → outra versão (mesmo que o pico global seja fraco por isso)
  if (good.length >= 2 && spread > 1.5) verdict = 'mismatch';
  else if (z < Z_OK) verdict = 'unsure';
  else if (scale === 1 && Math.abs(offset) < 0.15) verdict = 'ok';
  else verdict = 'fixed';
  if (verdict !== 'fixed') offset = verdict === 'ok' ? 0 : offset;
  const after = verdict === 'fixed' || verdict === 'ok' ? matchRate(a, cues, scale, verdict === 'ok' ? 0 : offset) : before;
  const pct = (x) => `${Math.round(x * 100)}%`;
  const info = {
    ok: `já estava certa (${pct(before)} das frases com voz)`,
    fixed: `${fmt(offset)}${scale !== 1 ? ` · velocidade ${scaleName(scale)}` : ''} · ${pct(before)} → ${pct(after)} das frases com voz`,
    unsure: `sem confiança (pico ${z.toFixed(1)}; melhor palpite ${fmt(offset)}${scale !== 1 ? `, ${scaleName(scale)}` : ''})`,
    mismatch: `o desvio muda ao longo do filme (${good.map((s) => fmt(s.offset)).join(' / ')}) — parece ser de outra versão`,
  }[verdict];
  return { verdict, offset, scale, z: Math.round(z * 10) / 10, before, after, segments, info };
}

/** som do ficheiro + texto da legenda → resultado do alinhamento */
export async function alignSubtitle(file, text, opts = {}) {
  const cues = parseCues(text);
  const a = await audioSignal(file, opts);
  return whisperCheck(file, cues, alignCues(a, cues), opts);
}

/** sinal "há voz" do Whisper (transcrição em cache no disco; null se desligado ou se falhar) */
async function whisperSignal(file, { stopped, onProgress } = {}) {
  if (!whisperOn()) return null;
  try {
    return speechFromTranscript(await transcribe(file, { stopped, onProgress: (pct, t) => onProgress?.(t) }));
  } catch (e) {
    if (e.whisperOff) return null; // desligado a meio: fica o resultado da deteção pelo som
    if (e.cancelled) throw e;
    console.warn('[subalign] Whisper:', e.message);
    return { error: e.message };
  }
}

/**
 * 2.ª opinião: sem confiança / outra versão pela deteção do som → compara com o sinal do Whisper.
 * Fica com o do Whisper quando é mais seguro (acertou, ou confirmou que é outra versão).
 */
async function whisperCheck(file, cues, r, opts = {}) {
  if (!whisperOn() || (r.verdict !== 'unsure' && r.verdict !== 'mismatch')) return r;
  opts.onProgress?.('o Whisper está a ouvir o filme');
  const w = await whisperSignal(file, opts);
  if (!w || w.error) return { ...r, info: `${r.info} (Whisper indisponível)`.slice(0, 250), whisperError: w?.error };
  const x = alignCues(w, cues);
  x.engine = 'whisper';
  x.info = `${x.info} · Whisper`;
  if (x.verdict === 'ok' || x.verdict === 'fixed' || (x.verdict === 'mismatch' && r.verdict === 'unsure')) return x;
  return { ...r, info: `${r.info} · o Whisper também não acertou`.slice(0, 250), whisper: { verdict: x.verdict, z: x.z } };
}

/* ------------------------------------------------------------------ títulos da biblioteca */

const label = (m) => (m.type === 'series' ? `${m.name} T${m.season}:E${m.episode}` : m.name);

/** texto da legenda: 'main' (padrão) · id de outra língua · { online: id, lang } (OpenSubtitles) */
async function subtitleText(m, source) {
  if (source?.online) {
    const q = { imdbid: m.imdbid, season: m.type === 'series' ? m.season : null, episode: m.type === 'series' ? m.episode : null };
    let list = await searchSubtitles({ ...q, lang: source.lang || null });
    if (!list.some((x) => x.id === source.online) && source.lang) list = await searchSubtitles(q);
    const item = list.find((x) => x.id === source.online);
    if (!item) throw new HttpError(404, 'Legenda do OpenSubtitles não encontrada');
    return dataUriToText((await fetchSubtitle(item)).dataUri);
  }
  const uri = !source || source === 'main' ? m.subtitle : await trackData(m.id, source);
  if (!uri) throw new HttpError(400, 'Este título não tem essa legenda');
  return dataUriToText(uri);
}

/**
 * Alinha a legenda de um título. apply = grava a correção na legenda padrão (só com resultado "fixed")
 * e o estado em media.subtitle_sync. → resultado de alignCues (+ applied)
 */
export async function alignMedia(m, { source = 'main', apply = false, stopped, onProgress } = {}) {
  const file = resolveMediaFile(m);
  if (!file) throw new HttpError(400, 'Sem ficheiro');
  try { await fsp.access(file); } catch { throw new HttpError(404, 'O ficheiro não está no disco'); }
  const text = await subtitleText(m, source);
  if (!text) throw new HttpError(400, 'Não foi possível ler a legenda');
  // legenda gerada pelo próprio Whisper: já sai com os tempos do som
  if (isWhisperVtt(text)) return { verdict: 'ok', offset: 0, scale: 1, z: 0, before: 1, after: 1, segments: [], info: 'gerada pelo Whisper (tempos do próprio som)', applied: false };
  const r = await alignSubtitle(file, text, { stopped, onProgress });
  r.applied = false;
  if (apply && (!source || source === 'main')) {
    if (r.verdict === 'fixed') {
      // relê a legenda: pode ter mudado enquanto se analisava o som
      const [[cur]] = await pool.query('SELECT subtitle FROM media WHERE id = ?', [m.id]);
      if (cur?.subtitle === m.subtitle) {
        await updateMedia(m.id, { subtitle: retimeVttDataUri(m.subtitle, r.offset, r.scale), subtitle_sync: 'auto', subtitle_sync_info: r.info.slice(0, 250) });
        r.applied = true;
      }
    } else {
      await pool.query('UPDATE media SET subtitle_sync = ?, subtitle_sync_info = ? WHERE id = ? AND subtitle <=> ?', [r.verdict, r.info.slice(0, 250), m.id, m.subtitle]);
    }
  }
  return r;
}

/* ------------------------------------------------------------------ trocar por uma que bata certo */

const FIX_RETRY_DAYS = 30;  // uma troca falhada só se volta a tentar passado um mês (sem gastar downloads)
// a troca automática não mexe em legendas escolhidas por ti (enviadas) nem nas que vêm dentro do ficheiro
const AUTO_KEEP = new Set(['upload', 'embedded']);

/**
 * Procura no OpenSubtitles uma legenda (na mesma língua) que bata certo com o som:
 *   1. as feitas para este ficheiro (hash do original, guardado na importação, ou do ficheiro atual)
 *   2. as do mesmo release (nome do ficheiro original), não "para surdos", mais descarregadas
 * Cada candidata custa 1 download (limite diário); as já tentadas não se repetem.
 * → { chosen: { c, r, sub } | null, results, tried, candidates, limitHit }
 */
export async function findReplacement(m, { auto = false, maxTries = auto ? 3 : 6, stopped } = {}) {
  if (!m.imdbid) throw new HttpError(400, 'Sem IMDb ID — não dá para procurar legendas');
  const file = resolveMediaFile(m);
  if (!file) throw new HttpError(400, 'Sem ficheiro');
  try { await fsp.access(file); } catch { throw new HttpError(404, 'O ficheiro não está no disco'); }
  const lang = m.subtitle_lang || S.subtitleLanguages?.[0] || null;
  const q = { imdbid: m.imdbid, season: m.type === 'series' ? m.season : null, episode: m.type === 'series' ? m.episode : null };
  const maxWait = auto ? 10 * 60 * 1000 : 90 * 1000; // as automáticas podem esperar pela vez
  const osh = m.os_hash ? { hash: m.os_hash, size: Number(m.os_size) } : await movieHash(file).catch(() => null);
  const byHash = osh ? await searchSubtitles({ ...q, hash: osh.hash, size: osh.size, lang, maxWait }).catch(() => []) : [];
  const tried = new Set(String(m.subtitle_fix_tried || '').split(',').filter(Boolean));
  const cur = String(m.subtitle_src || '').startsWith('os:') ? m.subtitle_src.slice(3) : null;
  const ref = releaseTokens(m.source_name || '');
  const seen = new Set();
  const score = (x) => {
    let n = 0;
    if (ref.size) for (const w of releaseTokens(x.release || x.name)) if (ref.has(w)) n += 3;
    if (!x.hearingImpaired) n += 2;
    return n + Math.log10(1 + x.downloads) / 3;
  };
  const rank = (items, hash) => items
    .filter((x) => {
      if (seen.has(x.id) || tried.has(x.id) || x.id === cur || (lang && x.lang !== lang)) return false;
      seen.add(x.id);
      return true;
    })
    .map((x) => ({ ...x, byHash: hash }))
    .sort((a, b) => score(b) - score(a));

  const results = [];
  let a = null, chosen = null, limitHit = false, left = maxTries, candidates = 0;
  // 1.º as feitas para este ficheiro (hash); só se nenhuma servir é que se gasta outro pedido na pesquisa por IMDb
  for (const phase of ['hash', 'imdb']) {
    if (chosen && (chosen.c.byHash || chosen.r.after >= 0.75)) break;
    if (!left || limitHit) break;
    const cands = phase === 'hash' ? rank(byHash, true) : rank(await searchSubtitles({ ...q, lang, maxWait }), false);
    candidates += cands.length;
    for (const c of cands) {
      if (!left) break;
      if (stopped?.()) { const e = new Error('Cancelada'); e.cancelled = true; throw e; }
      const budget = await downloadBudget();
      if (!(auto ? budget.autoLeft : budget.left)) { limitHit = true; break; }
      left--;
      let sub;
      try { sub = await fetchSubtitle(c, { auto, maxWait }); } catch (e) {
        if (e.status === 429) { limitHit = true; break; }
        results.push({ id: c.id, release: c.release || c.name, byHash: c.byHash, verdict: 'error', info: e.message });
        continue;
      }
      tried.add(c.id);
      if (!a) { const w = await whisperSignal(file, { stopped }); a = w && !w.error ? w : await audioSignal(file, { stopped }); }
      const r = alignCues(a, parseCues(sub.vtt));
      results.push({ id: c.id, release: c.release || c.name, byHash: c.byHash, verdict: r.verdict, z: r.z, info: r.info });
      if (r.verdict === 'ok' || r.verdict === 'fixed') {
        if (!chosen || r.z > chosen.r.z) chosen = { c, r, sub };
        if (c.byHash || r.after >= 0.75) break; // feita para este ficheiro, ou claramente boa → chega
      }
    }
  }
  return { chosen, results, tried: [...tried], candidates, limitHit };
}

/** procura e, se encontrar, troca a legenda padrão (já acertada) → { replaced, info, ... } */
export async function replaceSubtitle(m, opts = {}) {
  const out = await findReplacement(m, opts);
  const triedStr = out.tried.join(',').slice(-590);
  const n = out.results.filter((x) => x.verdict !== 'error').length;
  if (out.chosen) {
    const { c, r, sub } = out.chosen;
    const data = r.verdict === 'fixed' ? retimeVttDataUri(sub.dataUri, r.offset, r.scale) : sub.dataUri;
    const info = `trocada por «${c.release || c.name || c.id}»${c.byHash ? ' (feita para este ficheiro)' : ''} · ${r.info}`.slice(0, 250);
    await updateMedia(m.id, {
      subtitle: data, subtitle_lang: c.lang || m.subtitle_lang, subtitle_src: `os:${c.id}`,
      subtitle_sync: r.verdict === 'fixed' ? 'auto' : 'ok', subtitle_sync_info: info,
      subtitle_fix_at: new Date(), subtitle_fix_tried: triedStr,
    });
    return { replaced: true, info, tries: n, limitHit: out.limitHit };
  }
  const info = out.limitHit && !n ? 'limite de downloads do OpenSubtitles — tenta mais tarde'
    : !out.candidates ? 'não há outras legendas nesta língua no OpenSubtitles'
      : `nenhuma das ${n} experimentada(s) bate certo${out.limitHit ? ' (parou no limite de downloads)' : ''}`;
  // limite atingido sem experimentar nada → não conta como tentativa (volta a tentar no próximo dia)
  if (!(out.limitHit && !n)) await pool.query('UPDATE media SET subtitle_fix_at = ?, subtitle_fix_tried = ? WHERE id = ?', [new Date(), triedStr, m.id]);
  return { replaced: false, info, tries: n, limitHit: out.limitHit };
}

/**
 * Pode tentar-se a troca? Só com "não bate certo"/"sem confiança", com IMDb ID, nunca nas enviadas por ti
 * nem nas embutidas. Automática: só com a opção ligada e uma vez por mês por título (poupa downloads).
 */
const canReplace = (m, verdict, auto) => m.imdbid && (verdict === 'mismatch' || verdict === 'unsure') && !AUTO_KEEP.has(m.subtitle_src)
  && (!auto || (S.subtitleAutoReplace && (!m.subtitle_fix_at || Date.now() - new Date(m.subtitle_fix_at).getTime() > FIX_RETRY_DAYS * 86400000)));

/** um título: procurar outra legenda (painel) — o resultado fica em job.result */
export function queueReplace(m) {
  return startSubsTask({
    label: `Trocar legenda: ${label(m)}`,
    run: async ({ progress, stopped, done, set }) => {
      progress(5, 'a procurar no OpenSubtitles');
      const r = await replaceSubtitle(await getFull(m.id) || m, { auto: false, stopped });
      set({ result: r });
      done(r.info);
    },
  });
}

/* ------------------------------------------------------------------ gerar com o Whisper */

/**
 * Gera uma legenda com o Whisper: na língua falada (task 'transcribe'), em inglês ('translate') ou em
 * português ('pt': o Whisper escreve na língua falada e o contentor traduz para português de Portugal — uma língua
 * que não o inglês passa pelo inglês; se o tradutor não conhecer a língua, usa-se o inglês do próprio Whisper;
 * um filme já falado em português fica a transcrição).
 * Sem legenda → fica a padrão; com legenda → entra como outra língua. Nunca substitui uma legenda a sério
 * na mesma língua (só uma gerada antes pelo Whisper). → { lang, cues, main, info }
 */
export async function generateSubtitle(m, { task = S.whisper?.task || 'transcribe', stopped, onProgress } = {}) {
  if (!whisperOn()) throw new HttpError(400, 'O Whisper está desligado (Definições → Legendas)');
  const file = resolveMediaFile(m);
  if (!file) throw new HttpError(400, 'Sem ficheiro');
  try { await fsp.access(file); } catch { throw new HttpError(404, 'O ficheiro não está no disco'); }
  const mark = () => pool.query('UPDATE media SET whisper_at = NOW() WHERE id = ?', [m.id]).catch(() => {});
  // para português parte-se do que é dito (o Whisper a traduzir para inglês às vezes deixa a língua original)
  let tr = await transcribe(file, { task: task === 'pt' ? 'transcribe' : task, stopped, onProgress });
  if (tr.segments.length < 5) { await mark(); throw new HttpError(422, `Quase sem fala reconhecida (${tr.segments.length} frase(s)) — não se gerou legenda`); }
  // a língua que o Whisper ouviu fica como língua do título, se ainda não houver (IMDb ou manual ganham)
  await saveWhisperLang(m.id, tr.language);
  let how = task === 'translate' ? ', traduzida para inglês' : '';
  let lang = task === 'translate' ? 'eng' : lang3(tr.language);
  if (task === 'pt') {
    if (tr.language !== 'pt') {
      const spoken = tr.language;
      let out = await translateTranscript(file, tr, { to: 'pt', onProgress });
      if (!out) { // o tradutor não conhece esta língua: o Whisper passa-a para inglês e traduz-se esse inglês
        const en = await transcribe(file, { task: 'translate', stopped, onProgress });
        out = await translateTranscript(file, { ...en, language: 'en' }, { to: 'pt', onProgress });
        if (!out) throw new HttpError(502, 'O tradutor não conseguiu traduzir esta legenda');
      }
      tr = out;
      how = `, traduzida para português${spoken && spoken !== 'en' ? ` (falado em ${spoken})` : ''}`;
    }
    lang = 'por';
  }
  const dataUri = toVttDataUri(Buffer.from(transcriptToVtt(tr), 'utf8'), 'whisper.vtt');
  const cues = parseCues(dataUriToText(dataUri)).length;
  const info = `gerada pelo Whisper (${tr.model}${how}) · ${cues} frases`.slice(0, 250);
  const cur = await getFull(m.id);
  if (!cur) throw new HttpError(404, 'Título não encontrado');
  const keep = () => new HttpError(409, `Já há uma legenda em ${lang} — a gerada pelo Whisper não a substitui (apaga-a primeiro se a quiseres trocar)`);
  let main = false;
  if (cur.subtitle && cur.subtitle_lang === lang) {
    if (!isWhisperVtt(dataUriToText(cur.subtitle))) throw keep();
    await updateMedia(m.id, { subtitle: dataUri, subtitle_src: 'whisper', subtitle_sync: 'ok', subtitle_sync_info: info });
    main = true;
  } else {
    const same = (await listTracks(m.id)).extra.find((t) => t.lang === lang);
    if (same && !isWhisperVtt(dataUriToText(await trackData(m.id, same.id)))) throw keep();
    const t = await addTrack(m.id, dataUri, lang);
    main = !!t.main;
    if (main) await updateMedia(m.id, { subtitle_src: 'whisper', subtitle_sync: 'ok', subtitle_sync_info: info });
  }
  await mark();
  return { lang, cues, main, info, language: tr.language };
}

/** um título: gerar a legenda com o Whisper (painel) — o resultado fica em job.result */
export function queueGenerate(m, { task } = {}) {
  return startSubsTask({
    label: `Whisper · gerar legenda: ${label(m)}`,
    run: async ({ progress, stopped, done, set }) => {
      progress(1, 'a preparar o som');
      const r = await generateSubtitle(await getFull(m.id) || m, { task, stopped, onProgress: (p, t) => progress(p, t) });
      set({ result: r });
      done(`${r.main ? 'legenda padrão' : 'nova língua'} (${r.lang}): ${r.info}`);
    },
  });
}

const getFull = async (id) => { const [[m]] = await pool.query('SELECT * FROM media WHERE id = ?', [id]); return m || null; };

/** um título, na fila das legendas; o resultado fica em job.result (o painel mostra e deixa aplicar) */
export function queueAlign(m, { source = 'main', apply = false } = {}) {
  return startSubsTask({
    label: `Acertar legenda: ${label(m)}`,
    run: async ({ progress, stopped, done, set }) => {
      progress(5, 'a ler o som');
      const r = await alignMedia(await getFull(m.id) || m, { source, apply, stopped, onProgress: (t) => progress(30, t) });
      set({ result: r });
      done(r.applied ? `corrigida: ${r.info}` : r.info);
    },
  });
}

/** vários títulos (ex.: uma temporada): corrige os que tiverem resultado seguro */
export function queueAlignMany(ids, { name = 'vários títulos', auto = false, replace = true } = {}) {
  return startSubsTask({
    label: `${auto ? 'Automático · ' : ''}Acertar legendas: ${name} (${ids.length})`,
    run: async ({ progress, stopped, done }) => {
      const count = { fixed: 0, ok: 0, unsure: 0, mismatch: 0, few: 0, replaced: 0, error: 0 };
      for (let i = 0; i < ids.length && !stopped(); i++) {
        const m = await getFull(ids[i]);
        if (!m?.subtitle) continue;
        progress((i / ids.length) * 100, label(m));
        try {
          const r = await alignMedia(m, { apply: true, stopped, onProgress: (t) => progress((i / ids.length) * 100, `${label(m)}: ${t}`) });
          count[r.verdict]++;
          // não bate certo → outra do OpenSubtitles (respeita o limite diário; as automáticas só usam metade)
          if (replace && canReplace(m, r.verdict, auto)) {
            progress((i / ids.length) * 100, `${label(m)}: a procurar outra legenda`);
            const x = await replaceSubtitle(await getFull(m.id), { auto, maxTries: 3, stopped }).catch((e) => (e.cancelled ? Promise.reject(e) : null));
            if (x?.replaced) { count.replaced++; count[r.verdict]--; }
          }
        } catch (e) {
          if (e.cancelled) throw e;
          count.error++;
          scanner.skip.set(m.id, Date.now());
        }
      }
      done([`${count.fixed} corrigida(s)`, `${count.ok} já certa(s)`, count.replaced && `${count.replaced} trocada(s) por outra`, count.unsure && `${count.unsure} sem confiança`, count.mismatch && `${count.mismatch} de outra versão?`, count.few && `${count.few} com poucas frases`, count.error && `${count.error} sem ficheiro/som`].filter(Boolean).join(' · '));
    },
  });
}

/* ------------------------------------------------------------------ verificação automática */

const scanner = { timer: null, busy: false, skip: new Map() }; // skip: id → quando falhou (disco desligado…)
const RETRY_MS = 6 * 60 * 60 * 1000;

async function scanOnce() {
  if (scanner.busy || subsBusy() || !(S.subtitleAutoSync || (whisperOn() && S.whisper.autoGenerate))) return;
  scanner.busy = true;
  try {
    const now = Date.now();
    for (const [id, t] of scanner.skip) if (now - t > RETRY_MS) scanner.skip.delete(id);
    const skip = [...scanner.skip.keys()].slice(0, 1000);
    if (!S.subtitleAutoSync) { await queueAutoGenerate(skip); return; }
    // legendas por verificar, de títulos já assentes (10 min depois de importados — cópia/conversão a acabar)
    const [rows] = await pool.query(
      `SELECT id FROM media WHERE subtitle IS NOT NULL AND subtitle_sync IS NULL AND creation_date < NOW() - INTERVAL 10 MINUTE
       ${skip.length ? `AND id NOT IN (${skip.map(() => '?').join(',')})` : ''} ORDER BY creation_date DESC LIMIT 10`, skip);
    if (rows.length) { queueAlignMany(rows.map((r) => r.id), { name: 'biblioteca', auto: true }); return; }
    // já verificadas mas sem bater certo (ex.: o limite de downloads acabou nesse dia) → tentar a troca outra vez
    if (S.subtitleAutoReplace && (await downloadBudget()).autoLeft && await queueRetryReplace(skip)) return;
    // títulos sem nenhuma legenda → gerar com o Whisper (se ligado e com o contentor a responder)
    await queueAutoGenerate(skip);
  } catch (e) {
    console.warn('[subalign]', e.message);
  } finally {
    scanner.busy = false;
  }
}

async function queueAutoGenerate(skip) {
  if (!whisperOn() || !S.whisper.autoGenerate) return false;
  if (!(await whisperHealth().catch(() => null))?.ok) return false;
  const [rows] = await pool.query(
    `SELECT id FROM media m WHERE subtitle IS NULL AND whisper_at IS NULL AND file_path IS NOT NULL
        AND creation_date < NOW() - INTERVAL 30 MINUTE
        AND NOT EXISTS (SELECT 1 FROM media_subtitles t WHERE t.media_id = m.id)
     ${skip.length ? `AND id NOT IN (${skip.map(() => '?').join(',')})` : ''} ORDER BY creation_date DESC LIMIT 1`, skip);
  if (!rows.length) return false;
  const m = await getFull(rows[0].id);
  if (!m) return false;
  startSubsTask({
    label: `Automático · Whisper · gerar legenda: ${label(m)}`,
    run: async ({ progress, stopped, done }) => {
      try {
        const r = await generateSubtitle(m, { stopped, onProgress: (p, t) => progress(p, t) });
        done(`${r.lang}: ${r.info}`);
      } catch (e) {
        if (!e.cancelled) scanner.skip.set(m.id, Date.now()); // serviço em baixo, disco desligado… → mais tarde
        throw e;
      }
    },
  });
  return true;
}

async function queueRetryReplace(skip) {
  const [bad] = await pool.query(
    `SELECT id FROM media WHERE subtitle IS NOT NULL AND imdbid IS NOT NULL AND subtitle_sync IN ('mismatch', 'unsure')
        AND (subtitle_src IS NULL OR subtitle_src NOT IN ('upload', 'embedded'))
        AND (subtitle_fix_at IS NULL OR subtitle_fix_at < NOW() - INTERVAL ${FIX_RETRY_DAYS} DAY)
     ${skip.length ? `AND id NOT IN (${skip.map(() => '?').join(',')})` : ''} ORDER BY creation_date DESC LIMIT 3`, skip);
  if (!bad.length) return false;
  startSubsTask({
    label: `Automático · Trocar legendas que não batem certo (${bad.length})`,
    run: async ({ progress, stopped, done }) => {
      let ok = 0;
      for (let i = 0; i < bad.length && !stopped(); i++) {
        progress((i / bad.length) * 100);
        const m = await getFull(bad[i].id);
        if (!m) continue;
        const x = await replaceSubtitle(m, { auto: true, maxTries: 3, stopped }).catch((e) => { if (e.cancelled) throw e; scanner.skip.set(m.id, Date.now()); return null; });
        if (x?.replaced) ok++;
        if (x?.limitHit) break;
      }
      done(`${ok} de ${bad.length} trocada(s)`);
    },
  });
  return true;
}

export function startSubtitleSyncScanner() {
  if (scanner.timer) return;
  scanner.timer = setInterval(() => { scanOnce(); }, 3 * 60 * 1000);
  setTimeout(() => scanOnce(), 60 * 1000);
  console.log('[subalign] verificação automática da sincronização das legendas ligada');
}
