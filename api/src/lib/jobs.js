/** Tarefas em segundo plano (cópia/ligação de ficheiros do torrent para a biblioteca) */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { countIo } from './disks.js';
import { forgetThumbs } from './thumbs.js';

const jobs = new Map();
// o que é preciso para parar cada tarefa (fora do objeto job, que é enviado em JSON)
const stoppers = new Map(); // job.id → () => void

/** 2534.2 → "42:14" (ou "1:02:14") */
function fmtDur(sec) {
  const t = Math.round(Number(sec) || 0);
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), x = t % 60;
  return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(x).padStart(2, '0')}`;
}

class Cancelled extends Error { constructor() { super('Cancelado'); this.cancelled = true; } }

const RETRY_CODES = new Set(['EIO', 'ETIMEDOUT', 'ECONNRESET', 'ESTALE', 'EAGAIN', 'EHOSTUNREACH', 'ENOTCONN', 'EPIPE', 'ECONNABORTED']);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Copia src → dest com retoma: se a leitura/escrita falhar a meio (disco de rede/SSH),
 * espera e continua a partir de onde ficou. No fim confirma o tamanho.
 * onProgress(bytes, total); setStop(fn) regista a função que interrompe a cópia.
 */
export async function resilientCopy(src, dest, { onProgress, setStop, tries = 6 } = {}) {
  const { size } = await fsp.stat(src);
  await fsp.unlink(dest).catch(() => {});
  let done = 0;
  let lastErr = null;
  for (let attempt = 0; attempt < tries; attempt++) {
    if (attempt) await sleep(Math.min(30000, 2000 * 2 ** (attempt - 1)));
    try {
      done = (await fsp.stat(dest).catch(() => null))?.size || 0;
      if (done > size) { await fsp.unlink(dest); done = 0; }
      if (done === size) break;
      await new Promise((resolve, reject) => {
        const rs = fs.createReadStream(src, { start: done, highWaterMark: 4 << 20 });
        const ws = fs.createWriteStream(dest, { flags: done ? 'r+' : 'w', start: done });
        setStop?.(() => { rs.destroy(); ws.destroy(); reject(new Cancelled()); });
        rs.on('data', (c) => { done += c.length; onProgress?.(done, size); countIo(src, 'read', c.length); countIo(dest, 'write', c.length); });
        rs.on('error', reject);
        ws.on('error', reject);
        ws.on('finish', resolve);
        rs.pipe(ws);
      });
      lastErr = null;
      break;
    } catch (e) {
      if (e.cancelled) throw e;
      lastErr = e;
      if (e.code && !RETRY_CODES.has(e.code)) throw e;
    }
  }
  if (lastErr) throw new Error(`A cópia falhou depois de ${tries} tentativas: ${lastErr.message}`);
  const got = (await fsp.stat(dest)).size;
  if (got !== size) throw new Error(`A cópia ficou incompleta (${got} de ${size} bytes)`);
  return size;
}

export function listJobs() {
  // as que estão a correr e em fila aparecem sempre (antes, com mais de 50 em fila, a que corria — a mais antiga — ficava de fora)
  const all = [...jobs.values()].map((j) => ({ ...j, cancellable: j.state === 'queued' || (j.state === 'running' && stoppers.has(j.id)) }));
  const running = all.filter((j) => j.state === 'running').sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const queued = all.filter((j) => j.state === 'queued').sort((a, b) => a.createdAt.localeCompare(b.createdAt)).slice(0, 1000);
  const finished = all.filter((j) => j.state !== 'running' && j.state !== 'queued')
    .sort((a, b) => (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt)).slice(0, 50);
  return [...running, ...queued, ...finished];
}

/** progresso de uma cópia: % + velocidade (média dos últimos segundos) + bytes */
function copyProgress(job) {
  let mark = { t: Date.now(), d: 0 };
  return (d, total) => {
    job.progress = total ? Math.round((d / total) * 1000) / 10 : 100;
    job.bytes = d; job.total = total;
    const now = Date.now();
    if (now - mark.t >= 2000) {
      const rate = ((d - mark.d) * 1000) / (now - mark.t);
      job.rate = job.rate ? Math.round(job.rate * 0.5 + rate * 0.5) : Math.round(rate);
      mark = { t: now, d };
      job.updatedAt = new Date().toISOString();
    }
  };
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
    const k = fileQueue.findIndex((q) => q.job.id === id);
    if (k >= 0) fileQueue.splice(k, 1);
    const n = subQueue.findIndex((q) => q.job.id === id);
    if (n >= 0) subQueue.splice(n, 1);
    const mk = markersQueue.findIndex((q) => q.job.id === id);
    if (mk >= 0) markersQueue.splice(mk, 1);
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
  // o ficheiro mudou: o tamanho guardado em memória deixa de valer
  if (patch.state === 'done') { forgetSize(job.dest); forgetSize(job.src); if (job.mediaId) forgetMediaSize(job.mediaId); }
}

/**
 * mode: 'hardlink' (mantém o seed sem ocupar espaço; cai para cópia se estiver noutro disco),
 *       'copy', 'move'
 */
/* ---- fila das cópias/movimentos para a biblioteca (N de cada vez; por omissão 1) ---- */
const fileQueue = []; // { job, work, pending } — a ordem é a do pedido (episódios por ordem)
let fileRunning = 0;

export function fileConcurrency() {
  return Math.min(8, Math.max(1, Number(S.files?.concurrency) || 1));
}

/** destino já reservado por uma cópia na fila ou a decorrer */
export function destBusy(dest) {
  const d = path.resolve(dest);
  for (const j of jobs.values()) {
    if (j.kind === 'file' && (j.state === 'queued' || j.state === 'running') && path.resolve(j.dest) === d) return j;
  }
  return null;
}

export function pumpFiles() {
  // o primeiro da fila ainda a ver se dá para ligar/mudar o nome (milissegundos) → espera por ele, para manter a ordem
  while (fileRunning < fileConcurrency() && fileQueue.length && !fileQueue[0].pending) {
    const next = fileQueue.shift();
    fileRunning++;
    update(next.job, { state: 'running', startedAt: new Date().toISOString() });
    next.work().finally(() => { fileRunning--; pumpFiles(); });
  }
}

export function startFileJob({ src, dest, mode = 'hardlink', label, mediaId = null, purpose = null, onDone = null }) {
  const busy = destBusy(dest);
  if (busy) throw new Error(`Já há uma cópia para ${path.basename(dest)} na fila`);
  const job = {
    id: crypto.randomUUID(),
    kind: 'file',
    label,
    src,
    dest,
    mode,
    mediaId,
    purpose, // 'disk-move' = mover para outro disco
    state: 'queued',
    progress: 0,
    error: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  jobs.set(job.id, job);

  const fail = async (err) => {
    stoppers.delete(job.id);
    await fsp.unlink(`${dest}.part`).catch(() => {});
    if (err.cancelled) return update(job, { state: 'cancelled', error: null });
    update(job, { state: 'error', error: err.message });
  };
  const finish = async () => {
    if (job.state === 'done' && onDone) await onDone(job).catch((e) => update(job, { warning: `Copiado, mas não foi possível atualizar a biblioteca: ${e.message}` }));
  };

  // cópia a sério (para um .part: se a API reiniciar a meio, nunca fica um ficheiro cortado com o nome final) — vai para a fila
  const work = () => (async () => {
    try { await fsp.access(dest); throw new Error('O ficheiro de destino já existe'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    const part = `${dest}.part`;
    await resilientCopy(src, part, {
      onProgress: copyProgress(job),
      setStop: (fn) => stoppers.set(job.id, fn),
    });
    stoppers.delete(job.id);
    await fsp.rename(part, dest);
    if (mode === 'move') await fsp.unlink(src);
    update(job, { state: 'done', progress: 100, method: 'copy' });
  })().then(finish).catch(fail);

  // lugar na fila reservado já (ordem do pedido); enquanto "pending" tenta o caminho instantâneo
  const entry = { job, work, pending: true };
  fileQueue.push(entry);
  const leave = () => { const i = fileQueue.indexOf(entry); if (i >= 0) fileQueue.splice(i, 1); };

  // ligação (hardlink) ou mudança de nome no mesmo disco: instantâneo, não espera pela fila
  (async () => {
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    try { await fsp.access(dest); throw new Error('O ficheiro de destino já existe'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    if (mode === 'move') {
      try { await fsp.rename(src, dest); update(job, { state: 'done', progress: 100, method: 'rename' }); return true; } catch (e) { if (e.code !== 'EXDEV') throw e; }
    }
    if (mode === 'hardlink') {
      try { await fsp.link(src, dest); update(job, { state: 'done', progress: 100, method: 'hardlink' }); return true; } catch (e) { if (!['EXDEV', 'EPERM', 'ENOTSUP'].includes(e.code)) throw e; }
    }
    return false;
  })().then(async (instant) => {
    entry.pending = false;
    if (instant || job.state !== 'queued') leave(); // feito, ou cancelado entretanto
    pumpFiles();
    if (instant) await finish();
  }).catch(async (e) => { leave(); pumpFiles(); await fail(e); });

  return job;
}

/* ------------------------------------------------------------------ */
/* Conversão para MP4 (ffmpeg) — feita na biblioteca, uma de cada vez   */
/* ------------------------------------------------------------------ */
import { spawn } from 'node:child_process';
import { S } from '../settings.js';
import { buildArgs, pickBackend, aacLayoutFilter } from './ffmpeg.js';
import { writeLog } from './httplog.js';
import { forgetSize, forgetMediaSize } from './sizes.js';
import os from 'node:os';

/** pasta temporária local (dentro do contentor) para as conversões */
export const CONVERT_TMP = process.env.CONVERT_TMP || path.join(os.tmpdir(), 'movies-convert');
// limpa restos de conversões interrompidas (a API reiniciou a meio)
fsp.rm(CONVERT_TMP, { recursive: true, force: true }).catch(() => {});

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

/** escolhe a faixa de legenda de texto (português primeiro) */
function pickTextSub(info) {
  return info?.subs?.find((x) => TEXT_SUBS.has(x.codec_name) && /^(por|pt)/i.test(x.tags?.language || ''))
    || info?.subs?.find((x) => TEXT_SUBS.has(x.codec_name)) || null;
}

/**
 * legenda de texto embutida (ex.: .mkv) → WebVTT, sem mexer no vídeo (null se não houver).
 * Atenção: o ffmpeg tem de ler o ficheiro todo — fora das conversões usa startSubtitleJob (fila).
 * opts.setStop(fn) regista quem mata o processo; opts.timeout em ms.
 */
export async function extractEmbeddedSubtitle(src, info = null, { setStop, timeout = 20 * 60 * 1000 } = {}) {
  try {
    info = info || (await probe(src));
    const sub = pickTextSub(info);
    if (!sub) return null;
    const vtt = await new Promise((resolve, reject) => {
      const p = spawn('ffmpeg', ['-v', 'error', '-nostdin', '-i', src, '-map', `0:${sub.index}`, '-f', 'webvtt', 'pipe:1']);
      let out = '';
      const t = setTimeout(() => p.kill('SIGKILL'), timeout);
      setStop?.(() => { p.kill('SIGKILL'); reject(new Cancelled()); });
      p.stdout.on('data', (d) => { out += d; });
      p.stderr.on('data', () => {});
      p.on('error', reject);
      p.on('close', (code) => { clearTimeout(t); if (code === 0) resolve(out); else reject(new Error(`ffmpeg saiu com ${code}`)); });
    });
    return vtt && vtt.includes('-->') ? vtt : null;
  } catch (e) {
    if (e.cancelled) throw e;
    return null;
  }
}

/* ---- fila das legendas embutidas: uma de cada vez, visível em Tarefas ---- */
const subQueue = [];
let subRunning = false;

function pumpSubs() {
  if (subRunning || !subQueue.length) return;
  const next = subQueue.shift();
  subRunning = true;
  update(next.job, { state: 'running', startedAt: new Date().toISOString() });
  next.work()
    .then(() => update(next.job, { state: 'done', progress: 100 }))
    .catch((err) => update(next.job, err?.cancelled ? { state: 'cancelled', error: null } : { state: 'error', error: err.message }))
    .finally(() => { stoppers.delete(next.job.id); subRunning = false; pumpSubs(); });
}

/** há tarefas de legendas a correr ou em fila? (a verificação automática espera que acabem) */
export const subsBusy = () => subRunning || subQueue.length > 0;

/**
 * Extrai a legenda embutida de um ficheiro, na fila (uma de cada vez).
 * onVtt(vtt) é chamado se encontrar legenda.
 */
export function startSubtitleJob({ src, label, forMedia = null, onVtt }) {
  const job = {
    id: crypto.randomUUID(), kind: 'subs', label, src, forMedia, mode: 'subs',
    state: 'queued', progress: 0, error: null,
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  };
  jobs.set(job.id, job);
  subQueue.push({
    job,
    work: async () => {
      const vtt = await extractEmbeddedSubtitle(src, null, { setStop: (fn) => stoppers.set(job.id, fn) });
      if (vtt) { await onVtt?.(vtt); update(job, { method: 'legenda encontrada' }); } else update(job, { method: 'sem legenda de texto' });
    },
  });
  pumpSubs();
  return job;
}

/** tarefa de legendas genérica (ex.: legendas online para uma temporada) — corre na fila das legendas */
export function startSubsTask({ label, run }) {
  const job = {
    id: crypto.randomUUID(), kind: 'subs', label, mode: 'subs', state: 'queued', progress: 0, error: null,
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  };
  jobs.set(job.id, job);
  subQueue.push({
    job,
    work: async () => {
      let stop = false;
      stoppers.set(job.id, () => { stop = true; });
      await run({
        progress: (p, phase) => update(job, { progress: Math.round(p * 10) / 10, phase: phase || null }),
        stopped: () => stop,
        done: (method) => update(job, { method }),
        set: (patch) => update(job, patch), // ex.: { result } para o painel ler no fim
      });
      if (stop) { const e = new Error('Cancelada'); e.cancelled = true; throw e; }
    },
  });
  pumpSubs();
  return job;
}

/* ---- trabalhos automáticos (análise da biblioteca, línguas, IMDb, GitHub, limpezas…): só para aparecerem em Tarefas ---- */

const BG_KEEP = 5; // de cada tipo, só as últimas terminadas ficam na lista (as limpezas de hora a hora não enchem Tarefas)

function pruneBg(kind) {
  const old = [...jobs.values()]
    .filter((j) => j.bg && j.kind === kind && j.state !== 'running' && j.state !== 'queued')
    .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  for (const j of old.slice(BG_KEEP)) jobs.delete(j.id);
}

/**
 * Uma tarefa que já está a correr noutro sítio (o trabalho é de quem a chama; isto só a mostra em Tarefas).
 *  kind: compat · lang · imdb · github · cleanup · sizes   total: quantos passos (0 = sem percentagem)
 *  stop: () => void — se existir, a tarefa pode ser parada no painel
 * → { job, step(texto), progress(p, fase), total(n), note(texto), done(resumo), fail(erro), stopped() }
 */
export function bgTask({ kind, label, total = 0, stop = null, mediaId = null }) {
  const now = new Date().toISOString();
  const job = {
    id: crypto.randomUUID(), kind, bg: true, label, mode: kind, state: 'running', progress: 0, error: null, mediaId,
    count: 0, steps: total || 0, phase: null, method: null, createdAt: now, startedAt: now, updatedAt: now,
  };
  jobs.set(job.id, job);
  let stoppedFlag = false;
  if (stop) stoppers.set(job.id, () => { stoppedFlag = true; try { stop(); } catch { /* */ } finish({ state: 'cancelled', error: null }); });
  const finish = (patch) => {
    if (job.state !== 'running') return;
    stoppers.delete(job.id);
    update(job, patch);
    pruneBg(kind);
  };
  const pct = () => (job.steps ? Math.min(99.9, Math.round((job.count / job.steps) * 1000) / 10) : job.progress);
  return {
    job,
    stopped: () => stoppedFlag,
    total(n) { job.steps = Math.max(Number(n) || 0, job.count); update(job, { progress: pct() }); },
    step(phase) { job.count++; if (job.count > job.steps && job.steps) job.steps = job.count; update(job, { progress: pct(), phase: phase ?? job.phase }); },
    progress(p, phase) { update(job, { progress: Math.round(Math.min(99.9, p) * 10) / 10, ...(phase !== undefined ? { phase } : {}) }); },
    note(method) { update(job, { method }); },
    done(method) { finish({ state: 'done', progress: 100, phase: null, ...(method !== undefined ? { method } : {}) }); },
    fail(err) { finish({ state: 'error', error: String(err?.message || err).slice(0, 300) }); },
  };
}

/** uma tarefa curta de uma vez: corre fn(handle) e regista o resultado (o que fn devolver fica como resumo) */
export async function bgOnce({ kind, label }, fn) {
  const t = bgTask({ kind, label });
  try { const r = await fn(t); t.done(typeof r === 'string' ? r : undefined); return r; } catch (e) { t.fail(e); throw e; }
}

/** o Whisper foi desligado: pára as legendas do Whisper (a correr e na fila) → quantas */
export function stopWhisperJobs() {
  let n = 0;
  for (const j of jobs.values()) {
    if (j.state !== 'queued' && j.state !== 'running') continue;
    if (!(j.kind === 'subs' && /whisper/i.test(j.label || '')) && j.kind !== 'lang') continue;
    if (cancelJob(j.id).ok) n++;
  }
  return n;
}

/* ---- fila da deteção de intro/créditos (lib/detect.js): uma de cada vez, visível em Tarefas ---- */
const markersQueue = [];
let markersRunning = false;

function pumpMarkers() {
  if (markersRunning || !markersQueue.length) return;
  const next = markersQueue.shift();
  markersRunning = true;
  update(next.job, { state: 'running', startedAt: new Date().toISOString() });
  next.work()
    .then(() => update(next.job, { state: 'done', progress: 100 }))
    .catch((err) => update(next.job, err?.cancelled ? { state: 'cancelled', error: null } : { state: 'error', error: err.message }))
    .finally(() => { stoppers.delete(next.job.id); markersRunning = false; pumpMarkers(); });
}

/** há deteções a correr ou em fila? (a análise automática espera que acabem) */
export const markersBusy = () => markersRunning || markersQueue.length > 0;

/** deteção de intro/créditos numa temporada: run({ progress, stopped, done }) */
export function startMarkersTask({ label, run, mediaIds = [] }) {
  const job = {
    id: crypto.randomUUID(), kind: 'markers', label, mode: 'markers', state: 'queued', progress: 0, error: null, mediaIds,
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  };
  jobs.set(job.id, job);
  markersQueue.push({
    job,
    work: async () => {
      let stop = false;
      stoppers.set(job.id, () => { stop = true; });
      await run({
        progress: (p, phase) => update(job, { progress: Math.round(p * 10) / 10, ...(phase !== undefined ? { phase } : {}) }),
        stopped: () => stop,
        done: (method) => update(job, { method }),
      });
      if (stop) { const e = new Error('Cancelada'); e.cancelled = true; throw e; }
    },
  });
  pumpMarkers();
  return job;
}

/* ---- fila: as conversões correm N de cada vez (Definições → Conversões; por omissão 1) ---- */
const queue = []; // { job, work }
let running = 0;

export function convertConcurrency() {
  return Math.min(8, Math.max(1, Number(S.ffmpeg?.concurrency) || 1));
}

export function pump() {
  while (running < convertConcurrency() && queue.length) {
    const next = queue.shift();
    running++;
    update(next.job, { state: 'running', startedAt: new Date().toISOString() });
    next.work()
      .catch(async (err) => {
        stoppers.delete(next.job.id);
        if (err?.cancelled || next.job.cancelRequested) return update(next.job, { state: 'cancelled', error: null });
        update(next.job, { state: 'error', error: err.message });
      })
      .finally(() => { running--; pump(); });
  }
}

/**
 * Converte/remuxa qualquer vídeo para MP4 (H.264/HEVC + AAC, faststart). Entra sempre na fila.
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

  let log = null; // dados para o log da conversão
  const inner = async () => {
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    if (!inPlace) {
      try { await fsp.access(dest); throw new Error('O ficheiro de destino já existe'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    }
    const srcSize = (await fsp.stat(src).catch(() => null))?.size || null;
    const t0 = Date.now();
    const attempts = []; // tudo o que o ffmpeg fez (vai para Admin → Logs)

    // trabalho no disco local: original copiado para /tmp do contentor, ffmpeg só mexe em ficheiros locais
    let input = src;
    let tmp = `${dest}.part.mp4`;
    let workDir = null;
    if (S.ffmpeg?.localWork !== false) {
      const need = (srcSize || 0) * 2.2 + 512 * 1024 * 1024; // original + MP4 + margem
      await fsp.mkdir(CONVERT_TMP, { recursive: true });
      const st = await fsp.statfs(CONVERT_TMP).catch(() => null);
      const free = st ? st.bavail * st.bsize : 0;
      if (!st || free < need) {
        job.warning = `Pouco espaço no disco local (${Math.round(free / 1e9)} GB livres, precisa de ~${Math.ceil(need / 1e9)} GB) — convertido diretamente no disco da biblioteca`;
      } else {
        workDir = await fsp.mkdtemp(path.join(CONVERT_TMP, `${job.id.slice(0, 8)}-`));
        input = path.join(workDir, `src${path.extname(src) || '.bin'}`);
        tmp = path.join(workDir, 'out.mp4');
        job.phase = 'a copiar para o disco local';
        job.progress = 0;
        await resilientCopy(src, input, {
          onProgress: (d, total) => { job.progress = total ? Math.round((d / total) * 1000) / 10 : 100; job.updatedAt = new Date().toISOString(); },
          setStop: (fn) => stoppers.set(job.id, fn),
        });
        stoppers.delete(job.id);
      }
    }
    job.localWork = !!workDir;
    log = { info: null, srcSize, attempts, t0, workDir };

    try {
    const info = await probe(input);
    log.info = info;
    if (!info.video) throw new Error('Sem faixa de vídeo');
    job.phase = 'a converter';

    const encode = (backend, forceNow = force) => {
      const { args, label: how, copyVideo } = buildArgs({ src: input, out: tmp, info, backend, force: forceNow });
      job.method = `ffmpeg: ${how}`;
      job.backend = backend;
      job.command = `ffmpeg ${args.join(' ')}`;
      job.progress = 0;
      const attempt = { backend, label: how, copyVideo, command: job.command, startedAt: new Date().toISOString(), stderr: '' };
      attempts.push(attempt);
      return new Promise((resolve, reject) => {
        // prioridade baixa: o resto do servidor (site, streams, Docker) passa à frente
        const p = S.ffmpeg?.lowPriority !== false ? spawn('nice', ['-n', '15', 'ffmpeg', ...args]) : spawn('ffmpeg', args);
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
        p.stderr.on('data', (d) => { err = (err + d).slice(-12000); });
        p.on('error', (e) => reject(e.code === 'ENOENT' ? new Error('ffmpeg não está instalado') : e));
        p.on('close', async (code) => {
          attempt.exitCode = code;
          attempt.stderr = err;
          attempt.seconds = Math.round((Date.now() - Date.parse(attempt.startedAt)) / 1000);
          if (stopped) { attempt.result = 'parada'; return reject(new Cancelled()); }
          if (code !== 0) {
            attempt.result = 'erro';
            return reject(new Error(err.split('\n').filter(Boolean).slice(-3).join(' ') || `ffmpeg terminou com o código ${code}`));
          }
          // confirma a duração do resultado: um MP4 bem mais curto que o original não serve
          const out = await probe(tmp).catch(() => null);
          attempt.outDuration = out?.duration || 0;
          attempt.outSize = (await fsp.stat(tmp).catch(() => null))?.size || null;
          const short = info.duration > 60 && attempt.outDuration < info.duration * 0.9 && info.duration - attempt.outDuration > 30;
          if (short) {
            attempt.result = 'curto';
            const e = new Error(`O MP4 ficou com ${fmtDur(attempt.outDuration)} em vez de ${fmtDur(info.duration)}`);
            e.short = true;
            return reject(e);
          }
          attempt.result = 'ok';
          return resolve();
        });
      });
    };

    const backend = await pickBackend();
    const tryEncode = async (b, forceNow) => {
      try { await encode(b, forceNow); } catch (e) { await fsp.unlink(tmp).catch(() => {}); throw e; }
    };
    try {
      await tryEncode(backend, force);
    } catch (e) {
      if (e.cancelled) throw e;
      if (e.short && !attempts[attempts.length - 1].copyVideo) {
        // já foi recodificado e continua curto → o próprio ficheiro está danificado/incompleto
        throw new Error(`${e.message} — o ficheiro original parece danificado ou incompleto (foi mantido)`);
      }
      if (e.short) {
        // copiar o vídeo deu uma duração errada (tempos estragados) → recodifica
        job.warning = `${e.message} ao copiar o vídeo — recodificado`;
        await tryEncode(backend, true).catch(async (e2) => {
          if (e2.cancelled || backend === 'cpu' || !S.ffmpeg?.hwFallback || e2.short) throw e2.short ? new Error(`${e2.message} — o ficheiro original parece danificado ou incompleto (foi mantido)`) : e2;
          await tryEncode('cpu', true);
        });
      } else {
        // a GPU falhou (driver, formato não suportado…) → tenta no CPU
        if (backend === 'cpu' || !S.ffmpeg?.hwFallback) throw e;
        job.warning = `A ${backend === 'nvidia' ? 'NVIDIA' : 'gráfica Intel/AMD'} falhou (${e.message.slice(0, 200)}) — convertido no CPU`;
        await tryEncode('cpu', force).catch(async (e2) => {
          if (e2.short && attempts[attempts.length - 1].copyVideo) {
            job.warning = `${e2.message} ao copiar o vídeo — recodificado`;
            return tryEncode('cpu', true);
          }
          throw e2;
        });
      }
    }
    stoppers.delete(job.id);
    // legenda de texto embutida (mkv) → WebVTT (lida antes de substituir o original)
    const subtitleVtt = S.ffmpeg?.extractSubs !== false ? await extractEmbeddedSubtitle(input, info, { setStop: (fn) => stoppers.set(job.id, fn) }) : null;
    stoppers.delete(job.id);
    if (workDir) {
      // MP4 local → biblioteca: para um .part ao lado, confirma o tamanho e só depois troca
      job.phase = 'a copiar o MP4 para a biblioteca';
      job.progress = 0;
      const part = `${dest}.part.mp4`;
      try {
        await resilientCopy(tmp, part, {
          onProgress: (d, total) => { job.progress = total ? Math.round((d / total) * 1000) / 10 : 100; job.updatedAt = new Date().toISOString(); },
          setStop: (fn) => stoppers.set(job.id, fn),
        });
      } catch (e) { await fsp.unlink(part).catch(() => {}); throw e; }
      stoppers.delete(job.id);
      await fsp.rename(part, dest);
    } else {
      await fsp.rename(tmp, dest);
    }
    if (mode === 'move' && !inPlace) await fsp.unlink(src).catch(() => {});
    update(job, { state: 'done', progress: 100, phase: null });
    if (job.mediaId) forgetThumbs(job.mediaId).catch(() => {}); // o vídeo mudou: as miniaturas voltam a ser geradas
    if (onDone) await onDone({ subtitleVtt }).catch(() => {});
    } finally {
      if (workDir) await fsp.rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
  };

  // escreve o resultado em Admin → Logs (origem "ffmpeg"), com tudo o que é preciso para perceber erros
  const writeConvLog = (state, err) => {
    const info = log?.info;
    const last = log?.attempts?.[log.attempts.length - 1];
    const v = info?.video;
    writeLog({
      direction: 'job',
      source: 'ffmpeg',
      method: 'CONV',
      host: job.backend || '',
      path: label,
      url: `${src} → ${dest}`,
      status: last?.exitCode ?? null,
      ok: state === 'done',
      duration: log ? Date.now() - log.t0 : null,
      errorCode: state === 'done' ? null : state === 'cancelled' ? 'CANCELADA' : err?.message?.includes('em vez de') ? 'DURACAO' : 'FFMPEG',
      errorMessage: state === 'done' ? (job.warning || null) : state === 'cancelled' ? 'Parada pelo administrador' : err?.message,
      details: {
        job: { id: job.id, mediaId, force: !!force, mode, warning: job.warning || null, localWork: !!log?.workDir, workDir: log?.workDir || null },
        input: info ? {
          file: src, size: log.srcSize, duration: info.duration, durationText: fmtDur(info.duration),
          video: v ? { codec: v.codec_name, profile: v.profile, width: v.width, height: v.height, pix_fmt: v.pix_fmt, fps: v.avg_frame_rate, bitrate: v.bit_rate || null } : null,
          audio: info.audio.map((a) => ({ index: a.index, codec: a.codec_name, channels: a.channels, language: a.tags?.language || null })),
          subtitles: info.subs.map((x) => ({ index: x.index, codec: x.codec_name, language: x.tags?.language || null })),
        } : null,
        output: last ? { file: dest, size: last.outSize ?? null, duration: last.outDuration ?? null, durationText: last.outDuration ? fmtDur(last.outDuration) : null } : null,
        attempts: (log?.attempts || []).map((a) => ({ ...a, stderr: a.stderr?.slice(-6000) })),
      },
    });
  };
  const work = async () => {
    try {
      await inner();
      writeConvLog('done');
    } catch (e) {
      writeConvLog(e?.cancelled || job.cancelRequested ? 'cancelled' : 'error', e);
      throw e;
    }
  };

  queue.push({ job, work });
  pump();
  return job;
}

/* ---- faixas de áudio: escolher a que toca (e, se quiser, apagar as outras) ----
 * O browser/as apps tocam a 1.ª faixa. Isto reescreve o ficheiro com a faixa escolhida em 1.º,
 * sem recodificar o vídeo (cópia). Só o áudio que não é AAC é convertido (para tocar no browser).
 * Escreve ao lado (precisa de espaço ≈ tamanho do ficheiro) e só troca no fim. */
export const LANG_PT = {
  eng: 'Inglês', en: 'Inglês', por: 'Português', pt: 'Português', pob: 'Português (BR)', spa: 'Espanhol', es: 'Espanhol',
  ita: 'Italiano', it: 'Italiano', deu: 'Alemão', ger: 'Alemão', de: 'Alemão', fra: 'Francês', fre: 'Francês', fr: 'Francês',
  jpn: 'Japonês', ja: 'Japonês', kor: 'Coreano', chi: 'Chinês', zho: 'Chinês', rus: 'Russo', pol: 'Polaco', nld: 'Neerlandês', dut: 'Neerlandês',
  hin: 'Hindi', tur: 'Turco', ara: 'Árabe', swe: 'Sueco', nor: 'Norueguês', dan: 'Dinamarquês', fin: 'Finlandês',
};

export async function audioTracks(file) {
  const info = await probe(file);
  return {
    duration: info.duration,
    tracks: info.audio.map((a, i) => ({
      index: a.index, n: i + 1, codec: a.codec_name, channels: a.channels || null, layout: a.channel_layout || null,
      language: a.tags?.language || null, languageName: LANG_PT[String(a.tags?.language || '').toLowerCase()] || null,
      title: a.tags?.title || null, default: !!a.disposition?.default, bitrate: Number(a.bit_rate || a.tags?.BPS) || null,
    })),
  };
}

export function startAudioJob({ file, index, keepOthers = true, keep = null, label, mediaId = null }) {
  const job = {
    id: crypto.randomUUID(), kind: 'audio', label, src: file, dest: file, mode: 'audio', state: 'queued', progress: 0, error: null, mediaId,
    method: 'ffmpeg: faixa de áudio', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  };
  jobs.set(job.id, job);
  const work = async () => {
    const info = await probe(file);
    const chosen = info.audio.find((a) => a.index === Number(index));
    if (!info.video) throw new Error('Sem faixa de vídeo');
    if (!chosen) throw new Error('Essa faixa de áudio já não existe no ficheiro');
    // keep: índices das faixas a manter (além da escolhida); sem keep → todas ou nenhuma (keepOthers)
    const others = info.audio.filter((a) => a.index !== chosen.index && (keep ? keep.includes(a.index) : keepOthers));
    const size = (await fsp.stat(file)).size;
    const st = await fsp.statfs(path.dirname(file)).catch(() => null);
    if (st && st.bavail * st.bsize < size * 1.05 + 200e6) {
      throw new Error(`Pouco espaço no disco: precisa de ~${Math.ceil((size * 1.05) / 1e9)} GB livres ao lado do ficheiro para reescrever`);
    }
    const ext = path.extname(file).toLowerCase() || '.mp4';
    const tmp = `${file}.audio.part${ext}`;
    const args = ['-y', '-hide_banner', '-nostats', '-progress', 'pipe:1', '-i', file, '-map', '0:v:0', '-map', `0:${chosen.index}`];
    for (const o of others) args.push('-map', `0:${o.index}`);
    args.push('-c:v', 'copy');
    [chosen, ...others].forEach((t, i) => {
      if (t.codec_name === 'aac') args.push(`-c:a:${i}`, 'copy');
      else args.push(`-c:a:${i}`, 'aac', `-b:a:${i}`, (t.channels || 2) > 2 ? '384k' : '192k', `-filter:a:${i}`, aacLayoutFilter(t.channels));
      args.push(`-disposition:a:${i}`, i === 0 ? 'default' : '0');
    });
    if (info.video.codec_name === 'hevc' && ext === '.mp4') args.push('-tag:v', 'hvc1');
    args.push('-sn', '-max_muxing_queue_size', '4096');
    if (ext === '.mp4' || ext === '.m4v') args.push('-movflags', '+faststart');
    args.push(tmp);
    job.command = `ffmpeg ${args.join(' ')}`;
    job.phase = 'a reescrever o áudio';
    try {
      await new Promise((resolve, reject) => {
        const p = S.ffmpeg?.lowPriority !== false ? spawn('nice', ['-n', '15', 'ffmpeg', ...args]) : spawn('ffmpeg', args);
        let stopped = false;
        stoppers.set(job.id, () => { stopped = true; try { p.kill('SIGKILL'); } catch { /* saiu */ } });
        let err = '';
        p.stdout.on('data', (d) => {
          const m = /out_time_(?:us|ms)=(\d+)/.exec(String(d));
          if (m && info.duration) job.progress = Math.min(99.9, Math.round((Number(m[1]) / 1e6 / info.duration) * 1000) / 10);
          job.updatedAt = new Date().toISOString();
        });
        p.stderr.on('data', (d) => { err = (err + d).slice(-8000); });
        p.on('error', (e) => reject(e.code === 'ENOENT' ? new Error('ffmpeg não está instalado') : e));
        p.on('close', (code) => {
          stoppers.delete(job.id);
          if (stopped) return reject(new Cancelled());
          if (code !== 0) return reject(new Error(err.split('\n').filter(Boolean).slice(-3).join(' ') || `ffmpeg terminou com o código ${code}`));
          resolve();
        });
      });
      const out = await probe(tmp);
      if (info.duration > 60 && out.duration < info.duration * 0.97) throw new Error(`O resultado ficou com ${fmtDur(out.duration)} em vez de ${fmtDur(info.duration)} — o original foi mantido`);
      await fsp.rename(tmp, file);
    } catch (e) {
      await fsp.unlink(tmp).catch(() => {});
      throw e;
    }
    const lang = LANG_PT[String(chosen.tags?.language || '').toLowerCase()] || chosen.tags?.language || `faixa ${info.audio.indexOf(chosen) + 1}`;
    const gone = info.audio.length - 1 - others.length;
    update(job, { state: 'done', progress: 100, phase: null, method: `áudio: ${lang} em 1.º${gone ? ` (${gone} faixa(s) apagada(s))` : ''}` });
  };
  queue.push({ job, work });
  pump();
  return job;
}

/** 20 s de uma faixa de áudio em MP3 (para ouvir no painel e perceber que língua é) */
export function audioPreview(file, index, at, res, dur = 20) {
  const p = spawn('ffmpeg', ['-v', 'error', '-ss', String(Math.max(0, at)), '-i', file, '-t', String(Math.min(3600, Math.max(5, dur))), '-map', `0:${Number(index)}`, '-ac', '2', '-c:a', 'libmp3lame', '-b:a', '128k', '-f', 'mp3', 'pipe:1']);
  res.set({ 'Content-Type': 'audio/mpeg', 'Cache-Control': 'private, max-age=3600' });
  p.stdout.pipe(res);
  p.on('error', () => { if (!res.headersSent) res.status(500).end(); else res.end(); });
  res.on('close', () => { try { p.kill('SIGKILL'); } catch { /* saiu */ } });
}
