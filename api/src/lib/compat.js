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
import { pool } from '../db.js';
import { probe } from './jobs.js';
import { resolveMediaFile } from './util.js';
import { invalidateCatalog } from './cache.js';

const AUDIO_OK = new Set(['aac', 'mp3']);
const VIDEO_OK = new Set(['h264', 'vp9', 'av1']);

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
  try { compat = compatFromInfo(await probe(file), m.ext); } catch { compat = 'erro:ffprobe'; }
  await pool.query('UPDATE media SET compat = ? WHERE id = ?', [compat, m.id]);
  invalidateCatalog?.();
  return compat;
}

/** analisa outra vez daqui a pouco (ex.: depois de uma conversão ou de trocar o ficheiro) */
export async function resetCompat(id) {
  await pool.query('UPDATE media SET compat = NULL WHERE id = ?', [id]);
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
    container: n(r.container), errors: n(r.errors), fixable: n(r.fixable), scanning: scanner.running,
  };
}

/* ---------------- análise em segundo plano ---------------- */

const scanner = { running: false, timer: null, missing: new Map() }; // missing: id → quando falhou (disco desligado)
const GAP_MS = 1500; // pausa entre ficheiros (o ffprobe só lê o início, mas não vale a pena pressa)
const RETRY_MISSING_MS = 60 * 60 * 1000;

async function scanNext() {
  scanner.timer = null;
  try {
    const skip = [...scanner.missing].filter(([, t]) => Date.now() - t < RETRY_MISSING_MS).map(([id]) => id).slice(0, 1000);
    const [rows] = await pool.query(
      `SELECT * FROM media WHERE compat IS NULL ${skip.length ? `AND id NOT IN (${skip.map(() => '?').join(',')})` : ''} ORDER BY creation_date DESC LIMIT 1`,
      skip
    );
    if (!rows.length) { scanner.running = false; scanner.timer = setTimeout(scanNext, 5 * 60 * 1000); return; }
    scanner.running = true;
    const res = await analyzeMedia(rows[0]);
    if (res === null) scanner.missing.set(rows[0].id, Date.now());
    else scanner.missing.delete(rows[0].id);
  } catch (e) {
    console.warn('[compat]', e.message);
  }
  scanner.timer = setTimeout(scanNext, GAP_MS);
}

/** acorda a análise já (ex.: título novo) */
export function kick() {
  if (scanner.timer) clearTimeout(scanner.timer);
  scanner.timer = setTimeout(scanNext, 200);
}

/** volta a analisar tudo (ex.: depois de mudar as regras) */
export async function rescanAll() {
  scanner.missing.clear();
  await pool.query('UPDATE media SET compat = NULL');
  kick();
}

export function startCompatScanner() {
  if (scanner.timer) return;
  scanner.timer = setTimeout(scanNext, 20 * 1000); // depois do arranque
}
