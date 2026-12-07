/**
 * Miniaturas para a barra de tempo do leitor do site (passar o rato mostra a imagem daquele momento).
 *
 * Para cada título gera-se uma "sprite": uma imagem JPEG com até 200 miniaturas de 160×90 em grelha
 * (≈ 150–300 KB por título). Cada miniatura é tirada com um seek rápido do ffmpeg (-ss antes do -i),
 * por isso lê pouco do disco — serve bem em discos de rede. Gera-se na primeira vez que alguém vê
 * o título, em segundo plano e uma de cada vez, com prioridade baixa.
 *
 * Ficam em THUMBS_DIR (por defeito /cache/thumbs se existir, senão na pasta temporária).
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pool } from '../db.js';
import { resolveMediaFile } from './util.js';
import { S } from '../settings.js';

const W = 160;
const H = 90;
const MAX = 200;
const COLS = 20;

export const THUMBS_DIR = process.env.THUMBS_DIR
  || (fs.existsSync('/cache') ? '/cache/thumbs' : path.join(os.tmpdir(), 'moviesflix-thumbs'));

const queue = [];
const busy = new Set();
const failed = new Map(); // id → quando falhou (não tenta outra vez durante 1 h)
let running = 0;

const files = (id) => ({ img: path.join(THUMBS_DIR, `${id}.jpg`), meta: path.join(THUMBS_DIR, `${id}.json`) });

function run(cmd, args, timeoutMs = 60000) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const out = [];
    let err = '';
    p.stdout.on('data', (c) => out.push(c));
    p.stderr.on('data', (c) => { err += c; if (err.length > 4000) err = err.slice(-4000); });
    const t = setTimeout(() => { try { p.kill('SIGKILL'); } catch { /* saiu */ } reject(new Error('ffmpeg demorou demasiado')); }, timeoutMs);
    p.on('error', (e) => { clearTimeout(t); reject(e); });
    p.on('close', (code) => {
      clearTimeout(t);
      if (code === 0) resolve(Buffer.concat(out));
      else reject(new Error(err.trim().split('\n').pop() || `saiu com ${code}`));
    });
  });
}

async function duration(file) {
  const out = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], 30000);
  const d = Number(String(out).trim());
  if (!isFinite(d) || d <= 0) throw new Error('Duração desconhecida');
  return d;
}

/** gera a sprite de um título (chamado pela fila) */
async function generate(id) {
  const [[m]] = await pool.query('SELECT id, name, ext, type, disk, season, episode, imdbid, year, file_path FROM media WHERE id = ?', [id]);
  if (!m) return;
  const file = resolveMediaFile(m);
  if (!file) return;
  await fsp.access(file);
  const dur = await duration(file);
  const interval = Math.max(5, Math.ceil(dur / MAX));
  const count = Math.max(1, Math.min(MAX, Math.floor((dur - 1) / interval) + 1));
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'thumbs-'));
  try {
    for (let i = 0; i < count; i++) {
      const at = Math.min(dur - 0.5, i * interval + Math.min(2, interval / 2));
      await run('nice', ['-n', '15', 'ffmpeg', '-v', 'error', '-ss', at.toFixed(2), '-i', file, '-frames:v', '1', '-an', '-sn',
        '-vf', `scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:black`,
        '-q:v', '6', '-y', path.join(tmp, `t${String(i).padStart(3, '0')}.jpg`)], 30000)
        .catch(async () => {
          // fim do ficheiro ou frame estragado: repete a anterior para a grelha não ficar com buracos
          if (i > 0) await fsp.copyFile(path.join(tmp, `t${String(i - 1).padStart(3, '0')}.jpg`), path.join(tmp, `t${String(i).padStart(3, '0')}.jpg`));
          else throw new Error('Não foi possível tirar imagens do vídeo');
        });
    }
    const cols = Math.min(COLS, count);
    const rows = Math.ceil(count / cols);
    const { img, meta } = files(id);
    await fsp.mkdir(THUMBS_DIR, { recursive: true });
    await run('nice', ['-n', '15', 'ffmpeg', '-v', 'error', '-start_number', '0', '-i', path.join(tmp, 't%03d.jpg'),
      '-frames:v', '1', '-vf', `tile=${cols}x${rows}`, '-q:v', '5', '-y', `${img}.part.jpg`], 60000);
    await fsp.rename(`${img}.part.jpg`, img);
    await fsp.writeFile(meta, JSON.stringify({ v: 1, interval, count, cols, rows, w: W, h: H, duration: dur }));
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
  }
}

function pump() {
  while (running < 1 && queue.length) {
    const id = queue.shift();
    running++;
    generate(id)
      .catch((e) => { failed.set(id, Date.now()); console.warn(`[thumbs] ${id}: ${e.message}`); })
      .finally(() => { busy.delete(id); running--; pump(); });
  }
}

/** info das miniaturas de um título; se ainda não existem, põe na fila e devolve { pending: true } */
export async function thumbsInfo(id) {
  if (S.player?.thumbs === false) return { off: true };
  const { meta } = files(id);
  try {
    return { ready: true, ...JSON.parse(await fsp.readFile(meta, 'utf8')) };
  } catch {
    if (Date.now() - (failed.get(id) || 0) < 3600e3) return { failed: true };
    if (!busy.has(id)) {
      busy.add(id);
      queue.push(id);
      pump();
    }
    return { pending: true };
  }
}

export async function serveThumbs(id, res) {
  const { img } = files(id);
  try { await fsp.access(img); } catch { return res.status(404).json({ error: 'Ainda sem miniaturas' }); }
  res.set({ 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=604800' });
  fs.createReadStream(img).pipe(res);
}

/** apaga as miniaturas (ex.: o ficheiro foi convertido/substituído) */
export async function forgetThumbs(id) {
  const { img, meta } = files(id);
  await Promise.all([fsp.unlink(img).catch(() => {}), fsp.unlink(meta).catch(() => {})]);
}
