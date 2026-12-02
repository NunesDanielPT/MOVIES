/** Tarefas em segundo plano (cópia/ligação de ficheiros do torrent para a biblioteca) */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

const jobs = new Map();

export function listJobs() {
  return [...jobs.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 50);
}

function update(job, patch) {
  Object.assign(job, patch, { updatedAt: new Date().toISOString() });
}

/**
 * mode: 'hardlink' (mantém o seed sem ocupar espaço; cai para cópia se estiver noutro disco),
 *       'copy', 'move'
 */
export function startFileJob({ src, dest, mode = 'hardlink', label }) {
  const job = {
    id: crypto.randomUUID(),
    label,
    src,
    dest,
    mode,
    state: 'running',
    progress: 0,
    error: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  jobs.set(job.id, job);

  (async () => {
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    try { await fsp.access(dest); throw new Error('O ficheiro de destino já existe'); } catch (e) { if (e.code !== 'ENOENT') throw e; }

    if (mode === 'move') {
      try {
        await fsp.rename(src, dest);
        return update(job, { state: 'done', progress: 100, method: 'rename' });
      } catch (e) { if (e.code !== 'EXDEV') throw e; }
    }
    if (mode === 'hardlink') {
      try {
        await fsp.link(src, dest);
        return update(job, { state: 'done', progress: 100, method: 'hardlink' });
      } catch (e) { if (!['EXDEV', 'EPERM', 'ENOTSUP'].includes(e.code)) throw e; }
    }

    const { size } = await fsp.stat(src);
    let copied = 0;
    await new Promise((resolve, reject) => {
      const rs = fs.createReadStream(src);
      const ws = fs.createWriteStream(dest);
      rs.on('data', (chunk) => {
        copied += chunk.length;
        job.progress = size ? Math.round((copied / size) * 1000) / 10 : 100;
      });
      rs.on('error', reject);
      ws.on('error', reject);
      ws.on('finish', resolve);
      rs.pipe(ws);
    });
    if (mode === 'move') await fsp.unlink(src);
    update(job, { state: 'done', progress: 100, method: 'copy' });
  })().catch((err) => update(job, { state: 'error', error: err.message }));

  return job;
}

/* ------------------------------------------------------------------ */
/* Conversão para MP4 (ffmpeg) — todos os vídeos da biblioteca são .mp4 */
/* ------------------------------------------------------------------ */
import { spawn } from 'node:child_process';
import { S } from '../settings.js';

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args);
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    p.on('error', (e) => reject(e.code === 'ENOENT' ? new Error(`${cmd} não está instalado`) : e));
    p.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(err.split('\n').filter(Boolean).slice(-2).join(' ') || `${cmd} saiu com ${code}`))));
  });
}

export async function probe(file) {
  const out = await run('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file]);
  const j = JSON.parse(out);
  return {
    duration: Number(j.format?.duration) || 0,
    video: j.streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic),
    audio: j.streams.filter((s) => s.codec_type === 'audio'),
    subs: j.streams.filter((s) => s.codec_type === 'subtitle'),
  };
}

const BROWSER_VIDEO = new Set(['h264', 'hevc', 'vp9', 'av1']);
const TEXT_SUBS = new Set(['subrip', 'ass', 'ssa', 'mov_text', 'webvtt', 'text']);

/**
 * Converte/remuxa qualquer vídeo para MP4 (H.264/HEVC + AAC, faststart).
 * O vídeo só é recodificado se o codec não tocar no browser (ex.: XviD/MPEG-4 em .avi).
 * onDone({ subtitleVtt }) recebe a 1.ª legenda de texto embutida, se existir.
 */
export function startConvertJob({ src, dest, mode = 'copy', label, onDone }) {
  const job = {
    id: crypto.randomUUID(), label, src, dest, mode: 'convert', state: 'running', progress: 0, error: null,
    method: 'ffmpeg', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  };
  jobs.set(job.id, job);

  (async () => {
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    try { await fsp.access(dest); throw new Error('O ficheiro de destino já existe'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    const info = await probe(src);
    if (!info.video) throw new Error('Sem faixa de vídeo');
    const vcodec = info.video.codec_name;
    const copyVideo = BROWSER_VIDEO.has(vcodec) && !(info.video.pix_fmt || '').includes('10') || vcodec === 'hevc';
    const a0 = info.audio[0];
    const copyAudio = a0 && a0.codec_name === 'aac';

    const tmp = `${dest}.part.mp4`;
    const args = ['-y', '-hide_banner', '-nostats', '-progress', 'pipe:1', '-i', src, '-map', '0:v:0'];
    if (a0) args.push('-map', '0:a:0');
    args.push(...(copyVideo ? ['-c:v', 'copy'] : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(S.ffmpegCrf || 21), '-pix_fmt', 'yuv420p']));
    if (vcodec === 'hevc' && copyVideo) args.push('-tag:v', 'hvc1');
    if (a0) args.push(...(copyAudio ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-b:a', (a0.channels || 2) > 2 ? '384k' : '192k']));
    args.push('-sn', '-movflags', '+faststart', tmp);
    job.method = `ffmpeg (${copyVideo ? `vídeo copiado ${vcodec}` : `vídeo ${vcodec}→h264`}, ${copyAudio ? 'áudio copiado' : 'áudio→aac'})`;

    await new Promise((resolve, reject) => {
      const p = spawn('ffmpeg', args);
      let err = '';
      p.stdout.on('data', (d) => {
        const m = /out_time_(?:us|ms)=(\d+)/.exec(String(d));
        if (m && info.duration) job.progress = Math.min(99.9, Math.round((Number(m[1]) / 1e6 / info.duration) * 1000) / 10);
      });
      p.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
      p.on('error', (e) => reject(e.code === 'ENOENT' ? new Error('ffmpeg não está instalado') : e));
      p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(err.split('\n').filter(Boolean).slice(-2).join(' ')))));
    }).catch(async (e) => { await fsp.unlink(tmp).catch(() => {}); throw e; });
    await fsp.rename(tmp, dest);

    // legenda de texto embutida (mkv) → WebVTT
    let subtitleVtt = null;
    const sub = info.subs.find((x) => TEXT_SUBS.has(x.codec_name) && /^(por|pt)/i.test(x.tags?.language || ''))
      || info.subs.find((x) => TEXT_SUBS.has(x.codec_name));
    if (sub) {
      subtitleVtt = await run('ffmpeg', ['-v', 'error', '-i', src, '-map', `0:${sub.index}`, '-f', 'webvtt', 'pipe:1']).catch(() => null);
    }
    if (mode === 'move') await fsp.unlink(src).catch(() => {});
    update(job, { state: 'done', progress: 100 });
    if (onDone) await onDone({ subtitleVtt }).catch(() => {});
  })().catch((err) => update(job, { state: 'error', error: err.message }));

  return job;
}
