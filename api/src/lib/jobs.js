/** Tarefas em segundo plano (cópia/ligação de ficheiros do torrent para a biblioteca) */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

const jobs = new Map();
// o que é preciso para parar cada tarefa (fora do objeto job, que é enviado em JSON)
const stoppers = new Map(); // job.id → () => void

class Cancelled extends Error { constructor() { super('Cancelado'); this.cancelled = true; } }

export function listJobs() {
  return [...jobs.values()]
    .map((j) => ({ ...j, cancellable: j.state === 'queued' || (j.state === 'running' && stoppers.has(j.id)) }))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 50);
}

/** conversão ativa ou em fila para este título (para não converter duas vezes) */
export function activeJobFor(mediaId) {
  return [...jobs.values()].find((j) => j.mediaId === mediaId && (j.state === 'queued' || j.state === 'running')) || null;
}

/** pára uma tarefa: em fila sai da fila; a correr é interrompida e o ficheiro incompleto apagado */
export function cancelJob(id) {
  const job = jobs.get(id);
  if (!job) return { ok: false, error: 'Tarefa não encontrada' };
  if (job.state === 'queued') {
    const i = queue.findIndex((q) => q.job.id === id);
    if (i >= 0) queue.splice(i, 1);
    update(job, { state: 'cancelled', error: null });
    return { ok: true };
  }
  if (job.state !== 'running') return { ok: false, error: 'Esta tarefa já terminou' };
  const stop = stoppers.get(id);
  if (!stop) return { ok: false, error: 'Esta tarefa não pode ser parada (é instantânea)' };
  job.cancelRequested = true;
  stop();
  return { ok: true };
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
    if (!inPlace) {
      try { await fsp.access(dest); throw new Error('O ficheiro de destino já existe'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    }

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
      stoppers.set(job.id, () => { rs.destroy(); ws.destroy(); reject(new Cancelled()); });
      rs.on('data', (chunk) => {
        copied += chunk.length;
        job.progress = size ? Math.round((copied / size) * 1000) / 10 : 100;
      });
      rs.on('error', reject);
      ws.on('error', reject);
      ws.on('finish', resolve);
      rs.pipe(ws);
    });
    stoppers.delete(job.id);
    if (mode === 'move') await fsp.unlink(src);
    update(job, { state: 'done', progress: 100, method: 'copy' });
  })().catch(async (err) => {
    stoppers.delete(job.id);
    if (err.cancelled) {
      await fsp.unlink(dest).catch(() => {});
      return update(job, { state: 'cancelled', error: null });
    }
    update(job, { state: 'error', error: err.message });
  });

  return job;
}

/* ------------------------------------------------------------------ */
/* Conversão para MP4 (ffmpeg) — feita na biblioteca, uma de cada vez   */
/* ------------------------------------------------------------------ */
import { spawn } from 'node:child_process';
import { S } from '../settings.js';
import { buildArgs, pickBackend } from './ffmpeg.js';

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

const TEXT_SUBS = new Set(['subrip', 'ass', 'ssa', 'mov_text', 'webvtt', 'text']);

/** legenda de texto embutida (ex.: .mkv) → WebVTT, sem mexer no vídeo (null se não houver) */
export async function extractEmbeddedSubtitle(src, info = null) {
  try {
    info = info || (await probe(src));
    const sub = info.subs.find((x) => TEXT_SUBS.has(x.codec_name) && /^(por|pt)/i.test(x.tags?.language || ''))
      || info.subs.find((x) => TEXT_SUBS.has(x.codec_name));
    if (!sub) return null;
    const vtt = await run('ffmpeg', ['-v', 'error', '-i', src, '-map', `0:${sub.index}`, '-f', 'webvtt', 'pipe:1']);
    return vtt && vtt.includes('-->') ? vtt : null;
  } catch { return null; }
}

/* ---- fila: as conversões correm uma de cada vez (o ffmpeg usa o CPU/GPU todo) ---- */
const queue = []; // { job, work }
let converting = false;

function pump() {
  if (converting) return;
  const next = queue.shift();
  if (!next) return;
  converting = true;
  update(next.job, { state: 'running', startedAt: new Date().toISOString() });
  next.work()
    .catch(async (err) => {
      stoppers.delete(next.job.id);
      if (err?.cancelled || next.job.cancelRequested) return update(next.job, { state: 'cancelled', error: null });
      update(next.job, { state: 'error', error: err.message });
    })
    .finally(() => { converting = false; pump(); });
}

/**
 * Converte/remuxa qualquer vídeo para MP4 (H.264/HEVC + AAC, faststart). Entra na fila.
 * O vídeo só é recodificado se o codec não tocar no browser (ex.: XviD/MPEG-4 em .avi).
 * onDone({ subtitleVtt }) recebe a 1.ª legenda de texto embutida, se existir.
 * mediaId (opcional) liga a tarefa a um título da biblioteca.
 */
export function startConvertJob({ src, dest, mode = 'copy', label, onDone, mediaId = null, force = false }) {
  // reconversão do próprio ficheiro (.mp4 → .mp4): escreve ao lado e só substitui no fim
  const inPlace = path.resolve(src) === path.resolve(dest);
  const job = {
    id: crypto.randomUUID(), label, src, dest, mode: 'convert', state: 'queued', progress: 0, error: null, mediaId, force: !!force,
    method: 'ffmpeg', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  };
  jobs.set(job.id, job);

  const work = async () => {
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    if (!inPlace) {
      try { await fsp.access(dest); throw new Error('O ficheiro de destino já existe'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    }
    const info = await probe(src);
    if (!info.video) throw new Error('Sem faixa de vídeo');
    const tmp = `${dest}.part.mp4`;

    const encode = (backend) => {
      const { args, label: how } = buildArgs({ src, out: tmp, info, backend, force });
      job.method = `ffmpeg: ${how}`;
      job.backend = backend;
      job.command = `ffmpeg ${args.join(' ')}`;
      return new Promise((resolve, reject) => {
        const p = spawn('ffmpeg', args);
        job.pid = p.pid;
        let stopped = false;
        stoppers.set(job.id, () => { stopped = true; try { p.kill('SIGKILL'); } catch { /* já saiu */ } });
        let err = '';
        p.stdout.on('data', (d) => {
          const m = /out_time_(?:us|ms)=(\d+)/.exec(String(d));
          if (m && info.duration) job.progress = Math.min(99.9, Math.round((Number(m[1]) / 1e6 / info.duration) * 1000) / 10);
          const sp = /speed=\s*([\d.]+)x/.exec(String(d));
          if (sp && Number(sp[1]) > 0 && Number(sp[1]) < 500) job.speed = Math.round(Number(sp[1]) * 10) / 10;
          job.updatedAt = new Date().toISOString();
        });
        p.stderr.on('data', (d) => { err = (err + d).slice(-3000); });
        p.on('error', (e) => reject(e.code === 'ENOENT' ? new Error('ffmpeg não está instalado') : e));
        p.on('close', (code) => {
          if (stopped) return reject(new Cancelled());
          return code === 0 ? resolve() : reject(new Error(err.split('\n').filter(Boolean).slice(-3).join(' ') || `ffmpeg terminou com o código ${code}`));
        });
      });
    };

    const backend = await pickBackend();
    try {
      await encode(backend);
    } catch (e) {
      await fsp.unlink(tmp).catch(() => {});
      if (e.cancelled) throw e;
      // a GPU falhou (driver, formato não suportado…) → tenta no CPU
      if (backend === 'cpu' || !S.ffmpeg?.hwFallback) throw e;
      job.warning = `A ${backend === 'nvidia' ? 'NVIDIA' : 'gráfica Intel/AMD'} falhou (${e.message.slice(0, 200)}) — convertido no CPU`;
      job.progress = 0;
      await encode('cpu').catch(async (e2) => { await fsp.unlink(tmp).catch(() => {}); throw e2; });
    }
    stoppers.delete(job.id);
    // legenda de texto embutida (mkv) → WebVTT (lida antes de substituir o original)
    const subtitleVtt = S.ffmpeg?.extractSubs !== false ? await extractEmbeddedSubtitle(src, info) : null;
    await fsp.rename(tmp, dest);
    if (mode === 'move' && !inPlace) await fsp.unlink(src).catch(() => {});
    update(job, { state: 'done', progress: 100 });
    if (onDone) await onDone({ subtitleVtt }).catch(() => {});
  };

  queue.push({ job, work });
  pump();
  return job;
}
