/**
 * Compatibilidade com o browser: cada ficheiro da biblioteca é analisado com o ffprobe e
 * fica guardado na coluna media.compat:
 *   NULL  → ainda não analisado
 *   ''    → toca bem no browser
 *   'audio:ac3,container:mkv' → lista de problemas (tipo:codec)
 *
 * Tipos:
 *   audio     → a 1.ª faixa de áudio não é AAC/MP3 (ex.: AC3, E-AC3, DTS) → o vídeo toca SEM SOM
 *   video     → codec de vídeo que o browser não toca (ex.: MPEG-4/XviD, H.264 10-bit)
 *   container → não é .mp4 (mkv, avi…)
 *   erro      → o ffprobe não conseguiu ler o ficheiro (não se corrige sozinho)
 *
 * Os títulos antigos são analisados em segundo plano, um de cada vez e devagar (startCompatScanner).
 */
import fsp from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { pool } from '../db.js';
import { resolveMediaFile } from './util.js';
import { invalidateCatalog } from './cache.js';
import { normLangList } from './lang.js';
import { bgTask } from './jobs.js';
import { TV_H264_MAX_WIDTH } from './ffmpeg.js';

const AUDIO_OK = new Set(['aac', 'mp3']);
const VIDEO_OK = new Set(['h264', 'vp9', 'av1']);

/**
 * ffprobe só dos cabeçalhos, com limite de tempo: um ficheiro estragado ou um disco USB
 * que não responde não pode prender a análise para sempre.
 */
function quickProbe(file, timeoutMs = 60 * 1000) {
  return new Promise((resolve, reject) => {
    const p = spawn('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_entries', 'stream=index,codec_type,codec_name,codec_tag_string,pix_fmt,channels,width,height:stream_disposition=attached_pic:stream_tags=language', file]);
    let out = '';
    let err = '';
    const t = setTimeout(() => { try { p.kill('SIGKILL'); } catch { /* já saiu */ } reject(new Error('ffprobe demorou demasiado')); }, timeoutMs);
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    p.on('error', (e) => { clearTimeout(t); reject(e); });
    p.on('close', (code) => {
      clearTimeout(t);
      if (code !== 0) return reject(new Error(err.trim().split('\n').pop() || `ffprobe saiu com ${code}`));
      try {
        const streams = JSON.parse(out).streams || [];
        resolve({
          video: streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic),
          audio: streams.filter((s) => s.codec_type === 'audio'),
        });
      } catch (e) { reject(e); }
    });
  });
}

/** problemas a partir do resultado do ffprobe (mesmas regras da conversão em ffmpeg.js) */
export function compatFromInfo(info, ext) {
  const issues = [];
  const e = String(ext || 'mp4').replace(/^\./, '').toLowerCase();
  if (e !== 'mp4') issues.push(`container:${e}`);
  const v = info?.video;
  if (v) {
    const tenBit = /10|12/.test(v.pix_fmt || '');
    const ok = (VIDEO_OK.has(v.codec_name) && !tenBit) || v.codec_name === 'hevc';
    if (!ok) issues.push(`video:${v.codec_name}${tenBit ? '-10bit' : ''}`);
    // HEVC marcado "hev1": o Chrome toca, mas o iPhone/Safari recusa ("formato não suportado").
    // Corrige-se só a mudar a etiqueta para hvc1 (cópia, sem reconverter).
    else if (v.codec_name === 'hevc' && v.codec_tag_string && v.codec_tag_string !== 'hvc1' && e === 'mp4') issues.push('video:hev1');
    // H.264 mais largo que 1920: o PC toca, mas muitas TVs/boxes (descodificadores MStar, Amlogic…) só fazem
    // H.264 até 1920×1088 e dão "DECODING_FAILED". Corrige-se a converter para 1920 de largura.
    else if (v.codec_name === 'h264' && (v.width || 0) > TV_H264_MAX_WIDTH) issues.push('video:h264-wide');
  }
  // o browser toca a primeira faixa de áudio
  const a = info?.audio?.[0];
  if (a && !AUDIO_OK.has(a.codec_name)) issues.push(`audio:${a.codec_name}`);
  return issues.join(',');
}

/** lista legível dos problemas (ex.: para os logs) */
export function parseCompat(s) {
  if (!s) return [];
  return String(s).split(',').filter(Boolean).map((x) => { const [type, codec = ''] = x.split(':'); return { type, codec }; });
}

/** pode ser corrigido pela conversão? */
export const isFixable = (s) => parseCompat(s).some((x) => x.type === 'audio' || x.type === 'video' || x.type === 'container');

/** analisa um título e grava o resultado. Devolve a string (ou null se o ficheiro não está acessível). */
export async function analyzeMedia(m) {
  if (!m) return null;
  const file = resolveMediaFile(m);
  if (!file) return null;
  try { await fsp.access(file); } catch { return null; } // disco desligado / ficheiro em falta → tenta mais tarde
  let compat;
  let audioLangs = ''; // línguas das faixas de áudio (lib/lang.js); "" = o ficheiro não indica
  try {
    const info = await quickProbe(file);
    compat = compatFromInfo(info, m.ext);
    audioLangs = normLangList(info.audio.map((a) => a.tags?.language));
  } catch (e) {
    if (/demorou/.test(e.message)) return null; // disco lento/preso → tenta mais tarde, sem marcar como ilegível
    compat = 'erro:ffprobe';
  }
  await pool.query('UPDATE media SET compat = ?, audio_langs = ? WHERE id = ?', [compat, audioLangs, m.id]);
  invalidateCatalog?.();
  return compat;
}

/** analisa outra vez daqui a pouco (ex.: depois de uma conversão ou de trocar o ficheiro) */
export async function resetCompat(id) {
  await pool.query('UPDATE media SET compat = NULL, audio_langs = NULL WHERE id = ?', [id]);
  kick();
}

/** contagens para o aviso na Biblioteca */
export async function compatSummary() {
  const [[r]] = await pool.query(
    `SELECT COUNT(*) AS total,
            SUM(compat IS NULL) AS pending,
            SUM(compat = '') AS ok,
            SUM(compat LIKE '%audio:%') AS audio,
            SUM(compat LIKE '%video:%') AS video,
            SUM(compat LIKE '%container:%') AS container,
            SUM(compat LIKE '%erro:%') AS errors,
            SUM(compat IS NOT NULL AND compat <> '' AND compat NOT LIKE 'erro:%') AS fixable
       FROM media`
  );
  const n = (x) => Number(x || 0);
  return {
    total: n(r.total), pending: n(r.pending), ok: n(r.ok), audio: n(r.audio), video: n(r.video),
    container: n(r.container), errors: n(r.errors), fixable: n(r.fixable), scanning: scanner.running, skipped: scanner.missing.size,
    pendingList: true, // o painel pode pedir GET /admin/compat/pending
  };
}

/**
 * Títulos ainda por analisar e porquê (aviso da Biblioteca → "Ver quais"):
 * missing = o ficheiro não estava acessível (disco desligado, ficheiro apagado/movido, disco lento)
 * e a análise só volta a tentar daqui a uma hora; queued = ainda na fila.
 */
export async function compatPending(limit = 200) {
  const [rows] = await pool.query(
    'SELECT id, name, type, season, episode, disk, file_path, ext, creation_date FROM media WHERE compat IS NULL ORDER BY creation_date DESC LIMIT ?',
    [Math.min(Number(limit) || 200, 1000)]
  );
  return rows.map((m) => {
    const failedAt = scanner.missing.get(m.id) || null;
    let file = null;
    try { file = resolveMediaFile(m); } catch { /* disco desconhecido */ }
    return {
      ...m,
      file,
      reason: failedAt ? 'missing' : 'queued',
      failed_at: failedAt ? new Date(failedAt).toISOString() : null,
      retry_at: failedAt ? new Date(failedAt + RETRY_MISSING_MS).toISOString() : null,
    };
  });
}

/* ---------------- análise em segundo plano ---------------- */

const scanner = { running: false, busy: false, timer: null, missing: new Map(), done: 0, task: null, pausedUntil: 0, nofile: 0 }; // missing: id → quando falhou (disco desligado)
const PAUSE_MS = 6 * 60 * 60 * 1000; // "Parar" em Tarefas: a análise volta sozinha daqui a 6 h (ou ao pedir "Analisar")
const GAP_MS = 300; // pausa entre ficheiros (o ffprobe só lê os cabeçalhos)
const RETRY_MISSING_MS = 60 * 60 * 1000;

/** um só temporizador de cada vez (nunca há duas voltas em paralelo) */
function schedule(ms) {
  if (scanner.timer) clearTimeout(scanner.timer);
  scanner.timer = setTimeout(scanNext, ms);
}

async function scanNext() {
  scanner.timer = null;
  if (scanner.busy) return; // já há uma volta a correr (ex.: kick() a meio)
  if (scanner.pausedUntil > Date.now()) { schedule(60 * 1000); return; }
  scanner.busy = true;
  try {
    const skip = [...scanner.missing].filter(([, t]) => Date.now() - t < RETRY_MISSING_MS).map(([id]) => id).slice(0, 1000);
    const [rows] = await pool.query(
      `SELECT * FROM media WHERE (compat IS NULL OR audio_langs IS NULL) ${skip.length ? `AND id NOT IN (${skip.map(() => '?').join(',')})` : ''} ORDER BY compat IS NOT NULL, creation_date DESC LIMIT 1`,
      skip
    );
    if (!rows.length) {
      if (scanner.running) console.log(`[compat] análise da biblioteca terminada (${scanner.done} ficheiro(s))`);
      scanner.task?.done([`${scanner.done} ficheiro(s) analisado(s)`, scanner.nofile && `${scanner.nofile} sem ficheiro (tenta de hora a hora)`].filter(Boolean).join(' · '));
      scanner.task = null;
      scanner.running = false;
      scanner.busy = false;
      schedule(60 * 1000); // vê de minuto a minuto se há títulos novos por analisar
      return;
    }
    if (!scanner.running) {
      scanner.done = 0; scanner.nofile = 0;
      console.log('[compat] a analisar a biblioteca (som/vídeo compatíveis com o browser)…');
      // em Tarefas: uma tarefa por volta, com quantos faltam e o título a ser analisado
      const [[{ n }]] = await pool.query(`SELECT COUNT(*) AS n FROM media WHERE (compat IS NULL OR audio_langs IS NULL) ${skip.length ? `AND id NOT IN (${skip.map(() => '?').join(',')})` : ''}`, skip);
      scanner.task = bgTask({
        kind: 'compat', label: 'Automático · Análise da biblioteca (compatibilidade com o browser e línguas do áudio)', total: Number(n),
        stop: () => { scanner.pausedUntil = Date.now() + PAUSE_MS; scanner.running = false; scanner.task = null; },
      });
    }
    scanner.running = true;
    const m = rows[0];
    const res = await analyzeMedia(m);
    if (res === null) { scanner.missing.set(m.id, Date.now()); scanner.nofile++; } else { scanner.missing.delete(m.id); scanner.done++; }
    scanner.task?.step(m.type === 'series' ? `${m.name} T${m.season}E${m.episode}` : m.name);
    if (scanner.done && scanner.done % 100 === 0) console.log(`[compat] ${scanner.done} analisado(s)…`);
  } catch (e) {
    console.warn('[compat]', e.message);
  }
  scanner.busy = false;
  schedule(GAP_MS);
}

/** acorda a análise já (ex.: título novo) */
export function kick() {
  schedule(scanner.busy ? GAP_MS : 200);
}

/** volta a analisar tudo (ex.: depois de mudar as regras) */
export async function rescanAll() {
  scanner.missing.clear();
  scanner.pausedUntil = 0;
  await pool.query('UPDATE media SET compat = NULL');
  kick();
}

// sobe quando as regras mudam: os títulos dados como "ok" voltam a ser analisados uma vez
const RULES_VERSION = '3'; // 2 = HEVC hev1 (iPhone) · 3 = H.264 mais largo que 1920 (TVs)
async function upgradeRules() {
  const [[row]] = await pool.query("SELECT v FROM settings WHERE k = 'compat_rules'");
  if (row?.v === RULES_VERSION) return;
  await pool.query("UPDATE media SET compat = NULL WHERE compat = ''");
  await pool.query("INSERT INTO settings (k, v) VALUES ('compat_rules', ?) ON DUPLICATE KEY UPDATE v = VALUES(v)", [RULES_VERSION]);
  console.log('[compat] regras novas — a rever os títulos já analisados');
}

export function startCompatScanner() {
  if (scanner.timer) return;
  upgradeRules().catch((e) => console.warn('[compat]', e.message));
  schedule(5 * 1000); // logo depois do arranque
  console.log('[compat] análise automática ligada');
}
