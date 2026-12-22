/**
 * Cliente do Whisper (contentor movies-whisper, opcional — Definições → Legendas → Whisper).
 *
 * O som do filme (1.ª faixa, Ogg/Opus 16 kHz mono, ≈ 30 MB por filme de 2 h) é enviado ao serviço, que
 * devolve as frases com o tempo de cada palavra. Serve para:
 *   - speechFromTranscript: o sinal "há voz" exato (lib/subalign.js usa-o quando a deteção pelo som
 *     não tem confiança: música alta, ação, pouco diálogo)
 *   - transcriptToVtt: uma legenda nova, na língua falada, traduzida para inglês ou para português
 *     (o Whisper só traduz para inglês; para português, o contentor traduz a transcrição — translateTranscript)
 *
 * O resultado fica em cache no disco (WHISPER_CACHE, por defeito /cache/whisper): o som de um ficheiro não muda,
 * por isso o filme só é ouvido uma vez por tipo (transcrição / tradução) e modelo.
 * Desligado (ou sem contentor): nada disto corre e tudo funciona como antes, só com a deteção pelo som.
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import crypto from 'node:crypto';
import { S } from '../settings.js';
import { spawnLow } from './detect.js';
import { HttpError } from './util.js';

const HZ = 10; // o mesmo ritmo do sinal de lib/subalign.js
export const WHISPER_CACHE = process.env.WHISPER_CACHE
  || (fs.existsSync('/cache') ? '/cache/whisper' : path.join(os.tmpdir(), 'moviesflix-whisper'));

export const whisperOn = () => !!(S.whisper?.enabled && S.whisper?.url);

/** o interruptor das Definições está desligado: nada usa o Whisper (legendas, acerto pela fala, línguas) */
export function whisperOffError() {
  return Object.assign(new HttpError(400, 'O Whisper está desligado (Definições → Legendas)'), { cancelled: true, whisperOff: true });
}

/* ------------------------------------------------------------------ línguas */

// o Whisper devolve ISO 639-1 ('en'); a biblioteca usa os códigos de 3 letras do OpenSubtitles ('eng')
const LANG3 = {
  pt: 'por', en: 'eng', es: 'spa', fr: 'fre', it: 'ita', de: 'ger', nl: 'dut', ja: 'jpn', ko: 'kor', zh: 'chi',
  ru: 'rus', pl: 'pol', sv: 'swe', da: 'dan', no: 'nor', nn: 'nor', fi: 'fin', tr: 'tur', el: 'gre', cs: 'cze',
  hu: 'hun', ro: 'rum', bg: 'bul', uk: 'ukr', ar: 'ara', he: 'heb', hi: 'hin', th: 'tha', vi: 'vie', id: 'ind',
  ms: 'may', ca: 'cat', hr: 'hrv', sr: 'scc', sk: 'slo', sl: 'slv', et: 'est', lv: 'lav', lt: 'lit', fa: 'per',
  is: 'ice', gl: 'glg', eu: 'baq', ta: 'tam', te: 'tel', bn: 'ben', ur: 'urd', tl: 'tgl',
};
export const lang3 = (code) => LANG3[String(code || '').toLowerCase()] || (code ? String(code).toLowerCase().slice(0, 3) : null);

/* ------------------------------------------------------------------ pedidos ao serviço */

function request(url, { method = 'GET', body = null, timeout = 8000, signal } = {}) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(url); } catch { return reject(new HttpError(400, `URL do Whisper inválido: ${url}`)); }
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.request(u, { method, headers: body ? { 'Content-Type': 'application/octet-stream', 'Transfer-Encoding': 'chunked' } : {}, signal });
    // timeout só até à resposta começar (o reconhecimento de um filme demora minutos)
    const t = timeout ? setTimeout(() => req.destroy(new Error('timeout')), timeout) : null;
    req.on('response', (res) => { if (t) clearTimeout(t); resolve(res); });
    req.on('error', (e) => {
      if (t) clearTimeout(t);
      if (e.name === 'AbortError') { const x = new Error('Cancelada'); x.cancelled = true; return reject(x); }
      const why = e.code === 'ECONNREFUSED' || e.code === 'ENOTFOUND' || e.code === 'EAI_AGAIN' || e.message === 'timeout'
        ? `O Whisper não responde em ${u.origin} — o contentor movies-whisper está a correr? (${e.code || e.message})`
        : `Whisper: ${e.message}`;
      reject(new HttpError(502, why));
    });
    if (body) { body.on('error', (e) => req.destroy(e)); body.pipe(req); } else req.end();
  });
}

const readAll = (res) => new Promise((ok, ko) => { let d = ''; res.setEncoding('utf8'); res.on('data', (c) => { d += c; }); res.on('end', () => ok(d)); res.on('error', ko); });

let healthCache = { at: 0, url: '', value: null };
/** estado do serviço → { ok, device, gpus, model, loaded, busy, note } (cache de 30 s; force = sem cache) */
export async function whisperHealth({ url = S.whisper?.url, force = false } = {}) {
  if (!url) throw new HttpError(400, 'Sem URL do Whisper');
  if (!force && healthCache.url === url && Date.now() - healthCache.at < 30000) return healthCache.value;
  const res = await request(`${url}/health`, { timeout: 5000 });
  const txt = await readAll(res);
  if (res.statusCode !== 200) throw new HttpError(502, `Whisper respondeu ${res.statusCode}`);
  let value;
  try { value = JSON.parse(txt); } catch { throw new HttpError(502, 'O URL do Whisper não parece ser o serviço movies-whisper'); }
  healthCache = { at: Date.now(), url, value };
  return value;
}

/* ------------------------------------------------------------------ reconhecer o som */

async function cacheKey(file, task, model) {
  const st = await fsp.stat(file);
  const h = crypto.createHash('sha1').update(`${file}:${st.size}:${Math.round(st.mtimeMs)}:${task}:${model}`).digest('hex').slice(0, 24);
  return path.join(WHISPER_CACHE, `${h}.json`);
}

/** já há transcrição guardada para este ficheiro? (sem chamar o serviço) */
export async function cachedTranscript(file, { task = 'transcribe', model = S.whisper?.model } = {}) {
  try { return JSON.parse(await fsp.readFile(await cacheKey(file, task, model), 'utf8')); } catch { return null; }
}

/**
 * Som do ficheiro → { language, duration, segments: [{ s, e, text, words: [[s, e], …] }], model, device }
 * task: 'transcribe' (língua falada) · 'translate' (inglês). onProgress(0..100, texto). stopped() → cancela.
 */
export async function transcribe(file, { task = 'transcribe', language = null, stopped, onProgress, model = S.whisper?.model || 'small' } = {}) {
  if (!whisperOn()) throw whisperOffError();
  const key = await cacheKey(file, task, model);
  if (!language) {
    try { return JSON.parse(await fsp.readFile(key, 'utf8')); } catch { /* ainda não */ }
  }
  const ac = new AbortController();
  // pára com o botão Parar e também se o Whisper for desligado nas Definições (o contentor pára quando a ligação cai)
  let off = false;
  const poll = setInterval(() => { if (!whisperOn()) { off = true; ac.abort(); } else if (stopped?.()) ac.abort(); }, 500);
  // ffmpeg: só a 1.ª faixa de som, mono 16 kHz (o que o Whisper usa), Opus 32 kb/s → ≈ 14 MB por hora
  const ff = spawnLow(['ffmpeg', '-v', 'error', '-nostdin', '-i', file, '-map', '0:a:0', '-vn', '-sn', '-dn', '-ac', '1', '-ar', '16000', '-c:a', 'libopus', '-b:a', '32k', '-f', 'ogg', 'pipe:1']);
  let ffErr = '';
  ff.stderr.on('data', (d) => { if (ffErr.length < 2000) ffErr += d; });
  const ffDone = new Promise((ok) => ff.on('close', (code) => ok(code)));
  ff.on('error', () => {});
  const q = new URLSearchParams({ task, model, words: '1', ...(language ? { language } : {}) });
  const out = { language: null, duration: 0, segments: [], model, device: null, task };
  try {
    onProgress?.(1, 'a enviar o som ao Whisper');
    const res = await request(`${S.whisper.url}/transcribe?${q}`, { method: 'POST', body: ff.stdout, timeout: 0, signal: ac.signal });
    if (res.statusCode !== 200) {
      const txt = await readAll(res).catch(() => '');
      let msg = txt;
      try { msg = JSON.parse(txt).error || txt; } catch { /* texto */ }
      const code = await ffDone;
      if (code) throw new HttpError(400, `ffmpeg não conseguiu ler o som: ${ffErr.trim().split('\n').pop() || code}`);
      throw new HttpError(502, `Whisper: ${String(msg).slice(0, 200) || res.statusCode}`);
    }
    onProgress?.(2, 'na vez do Whisper (a carregar o modelo)');
    let buf = '', done = false, error = null;
    res.setEncoding('utf8');
    for await (const chunk of res) {
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        let ev;
        try { ev = JSON.parse(line); } catch { continue; }
        if (ev.type === 'info') {
          out.language = ev.language; out.duration = ev.duration || 0; out.device = ev.device || null;
          onProgress?.(3, `a ouvir (${ev.language}${ev.device ? `, ${ev.device === 'cuda' ? 'gráfica' : 'processador'}` : ''})`);
        } else if (ev.type === 'seg') {
          out.segments.push({ s: ev.s, e: ev.e, text: ev.text, ...(ev.words ? { words: ev.words } : {}) });
          if (out.duration) onProgress?.(3 + 96 * Math.min(1, ev.e / out.duration), `a ouvir: ${fmtClock(ev.e)} de ${fmtClock(out.duration)}`);
        } else if (ev.type === 'done') done = true;
        else if (ev.type === 'error') error = ev.error;
      }
    }
    if (ac.signal.aborted) { const x = new Error('Cancelada'); x.cancelled = true; throw x; }
    if (error) throw new HttpError(502, `Whisper: ${error}`);
    if (!done) throw new HttpError(502, 'O Whisper parou a meio (o contentor reiniciou? falta de memória?)');
  } catch (e) {
    try { ff.kill('SIGKILL'); } catch { /* já saiu */ }
    if (off) throw whisperOffError();
    if (ac.signal.aborted || e.cancelled) { const x = new Error('Cancelada'); x.cancelled = true; throw x; }
    throw e;
  } finally {
    clearInterval(poll);
  }
  if (!language) {
    await fsp.mkdir(WHISPER_CACHE, { recursive: true }).catch(() => {});
    await fsp.writeFile(key, JSON.stringify(out)).catch(() => {});
  }
  return out;
}

/**
 * transcrição (em qualquer língua) → a mesma, com o texto traduzido (to = 'pt': português de Portugal).
 * O contentor passa uma língua que não o inglês primeiro para inglês. → null se o tradutor não conhecer a língua
 * (aí usa-se o inglês do próprio Whisper). Os tempos ficam os do Whisper (sem tempos por palavra). Fica em cache.
 */
export async function translateTranscript(file, tr, { to = 'pt', onProgress } = {}) {
  if (!whisperOn()) throw whisperOffError();
  const from = String(tr.language || 'en').toLowerCase();
  const key = await cacheKey(file, `translate-${tr.task}-${from}-${to}-v2`, tr.model);
  try { return JSON.parse(await fsp.readFile(key, 'utf8')); } catch { /* ainda não */ }
  onProgress?.(99, `a traduzir ${tr.segments.length} frases para português${from !== 'en' ? ` (${from} → inglês → português)` : ''}`);
  const body = Buffer.from(JSON.stringify({ from, to, lines: tr.segments.map((x) => x.text) }), 'utf8');
  const res = await new Promise((resolve, reject) => {
    let u;
    try { u = new URL(`${S.whisper.url}/translate`); } catch { return reject(new HttpError(400, 'URL do Whisper inválido')); }
    const req = (u.protocol === 'https:' ? https : http).request(u, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': body.length } }, resolve);
    req.setTimeout(30 * 60 * 1000, () => req.destroy(new Error('timeout')));
    req.on('error', (e) => reject(new HttpError(502, `Whisper (tradução): ${e.message}`)));
    req.end(body);
  });
  const txt = await readAll(res);
  let data = null;
  try { data = JSON.parse(txt); } catch { /* não é JSON */ }
  if (res.statusCode === 422 && data?.error === 'unsupported') return null;
  if (res.statusCode === 404) throw new HttpError(502, 'Este movies-whisper ainda não traduz para português — atualiza a imagem do contentor');
  if (res.statusCode !== 200) throw new HttpError(502, `Whisper (tradução): ${data?.error || txt.slice(0, 200) || res.statusCode}`);
  const lines = data?.lines;
  if (!Array.isArray(lines) || lines.length !== tr.segments.length) throw new HttpError(502, 'Whisper (tradução): resposta inesperada');
  const out = { ...tr, task: `translate-${to}`, from, segments: tr.segments.map((x, i) => ({ s: x.s, e: x.e, text: lines[i] || x.text })) };
  await fsp.mkdir(WHISPER_CACHE, { recursive: true }).catch(() => {});
  await fsp.writeFile(key, JSON.stringify(out)).catch(() => {});
  return out;
}

const fmtClock = (v) => { const t = Math.round(v); const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60; return `${h ? `${h}:` : ''}${String(m).padStart(h ? 2 : 1, '0')}:${String(s).padStart(2, '0')}`; };

/* ------------------------------------------------------------------ usar o resultado */

/** transcrição → "há voz" (0/1) a 10 Hz, palavra a palavra (o mesmo formato do sinal de lib/subalign.js) */
export function speechFromTranscript(tr, minLength = 0) {
  const end = Math.max(tr.duration || 0, ...tr.segments.map((x) => x.e), minLength / HZ);
  const out = new Float32Array(Math.ceil(end * HZ) + 1);
  const mark = (s, e) => {
    if (!(e > s) || e - s > 15) return; // palavras "esticadas" por uma pausa não contam
    const a = Math.max(0, Math.round(s * HZ)), b = Math.min(out.length, Math.round(e * HZ));
    for (let k = a; k < b; k++) out[k] = 1;
  };
  for (const seg of tr.segments) {
    if (seg.words?.length) for (const [s, e] of seg.words) mark(s, Math.min(e, s + 1.5));
    else mark(seg.s, seg.e);
  }
  return out;
}

const vttTime = (x) => {
  const ms = Math.max(0, Math.round(x * 1000));
  const h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000), s = Math.floor((ms % 60000) / 1000);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`;
};

/** marca nas legendas geradas (bloco NOTE: os leitores ignoram) — para não as confundir com legendas a sério */
export const WHISPER_NOTE = 'NOTE MOVIESFLIX: legenda gerada pelo Whisper';
export const isWhisperVtt = (text) => String(text || '').slice(0, 300).includes(WHISPER_NOTE);

/** quebra o texto em 1–2 linhas de até ~42 caracteres */
function wrap(text, max = 42) {
  if (text.length <= max) return text;
  const words = text.split(/\s+/);
  let best = null;
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(' '), b = words.slice(i).join(' ');
    const d = Math.max(a.length, b.length);
    if (!best || d < best.d) best = { d, t: `${a}\n${b}` };
  }
  return best ? best.t : text;
}

/**
 * transcrição → WebVTT. As frases longas partem-se pelas palavras (máx. ~84 caracteres e 6 s por legenda),
 * com cada legenda no ecrã entre 1 e 7 s e sem sobreposições.
 */
export function transcriptToVtt(tr) {
  const cues = [];
  for (const seg of tr.segments) {
    const text = String(seg.text || '').replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const words = text.split(' ');
    const times = seg.words?.length === words.length ? seg.words : null; // tempos por palavra, se baterem
    if (text.length <= 84 && seg.e - seg.s <= 6) { cues.push({ s: seg.s, e: seg.e, text }); continue; }
    // parte em pedaços de palavras
    const parts = Math.max(Math.ceil(text.length / 80), Math.ceil((seg.e - seg.s) / 6));
    const per = Math.ceil(words.length / parts);
    for (let i = 0; i < words.length; i += per) {
      const j = Math.min(words.length, i + per);
      const s = times ? times[i][0] : seg.s + ((seg.e - seg.s) * i) / words.length;
      const e = times ? times[j - 1][1] : seg.s + ((seg.e - seg.s) * j) / words.length;
      cues.push({ s, e, text: words.slice(i, j).join(' ') });
    }
  }
  cues.sort((a, b) => a.s - b.s);
  for (let i = 0; i < cues.length; i++) {
    const c = cues[i];
    const next = cues[i + 1]?.s ?? Infinity;
    c.e = Math.min(Math.max(c.e, c.s + 1), c.s + 7, next - 0.05);
    if (c.e <= c.s) c.e = c.s + 0.5;
  }
  return `WEBVTT\n\n${WHISPER_NOTE}${tr.model ? ` (${tr.model}${tr.task === 'translate' ? ', traduzida' : tr.task === 'translate-pt' ? ', traduzida para português' : ''})` : ''}\n\n${cues.map((c) => `${vttTime(c.s)} --> ${vttTime(c.e)}\n${wrap(c.text)}`).join('\n\n')}\n`;
}

/* ------------------------------------------------------------------ só a língua falada */

/** duração do ficheiro em segundos (null se o ffprobe não souber) */
export function mediaDuration(file) {
  return new Promise((resolve) => {
    const p = spawnLow(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file]);
    let out = '';
    const t = setTimeout(() => { try { p.kill('SIGKILL'); } catch { /* */ } resolve(null); }, 60000);
    p.stdout.on('data', (d) => { out += d; });
    p.on('error', () => { clearTimeout(t); resolve(null); });
    p.on('close', () => { clearTimeout(t); const n = Number(out.trim()); resolve(Number.isFinite(n) && n > 0 ? n : null); });
  });
}

/**
 * Língua falada num bocado do filme (seconds a partir de start), sem transcrever: POST /detect do movies-whisper.
 * → { language, probability, top } · busy=true no erro se o Whisper estiver ocupado com uma legenda.
 */
export async function detectLanguage(file, { start = 0, seconds = 60, model = S.whisper?.model || 'small' } = {}) {
  if (!whisperOn()) throw whisperOffError();
  // o bocado inteiro em memória (≈ 250 KB por minuto): o /detect quer Content-Length
  const audio = await new Promise((resolve, reject) => {
    const ff = spawnLow(['ffmpeg', '-v', 'error', '-nostdin', '-ss', String(Math.max(0, Math.floor(start))), '-i', file, '-t', String(seconds),
      '-map', '0:a:0', '-vn', '-sn', '-dn', '-ac', '1', '-ar', '16000', '-c:a', 'libopus', '-b:a', '32k', '-f', 'ogg', 'pipe:1']);
    const parts = [];
    let err = '';
    const t = setTimeout(() => { try { ff.kill('SIGKILL'); } catch { /* */ } reject(new Error('ffmpeg demorou demasiado')); }, 120000);
    ff.stdout.on('data', (d) => parts.push(d));
    ff.stderr.on('data', (d) => { if (err.length < 2000) err += d; });
    ff.on('error', (e) => { clearTimeout(t); reject(e); });
    ff.on('close', (code) => {
      clearTimeout(t);
      const buf = Buffer.concat(parts);
      if (code || !buf.length) return reject(new Error(`ffmpeg não conseguiu ler o som: ${err.trim().split('\n').pop() || code}`));
      resolve(buf);
    });
  });
  const u = new URL(`${S.whisper.url}/detect?${new URLSearchParams({ model, windows: String(Math.max(1, Math.ceil(seconds / 30))) })}`);
  const lib = u.protocol === 'https:' ? https : http;
  const { status, txt } = await new Promise((resolve, reject) => {
    const req = lib.request(u, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': audio.length } }, (res) => {
      readAll(res).then((d) => resolve({ status: res.statusCode, txt: d }), reject);
    });
    req.setTimeout(10 * 60 * 1000, () => req.destroy(new Error('timeout'))); // 1.ª vez: o modelo pode estar a descarregar
    req.on('error', (e) => reject(new HttpError(502, `Whisper: ${e.code || e.message}`)));
    req.end(audio);
  });
  let body = {};
  try { body = JSON.parse(txt); } catch { /* texto */ }
  if (status === 409) throw Object.assign(new Error('O Whisper está ocupado'), { busy: true });
  if (status === 404) throw Object.assign(new Error('Este movies-whisper não sabe detetar a língua (imagem antiga — atualiza o contentor)'), { old: true });
  if (status !== 200) throw new HttpError(502, `Whisper: ${body.error || status}`);
  return body;
}
