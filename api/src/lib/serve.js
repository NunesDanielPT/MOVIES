/** Servir imagem, legenda e vídeo de um título local (usado pelo site e pelo APIMesh) */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { pool } from '../db.js';
import { HttpError, resolveMediaFile } from './util.js';
import { dataUriToBuffer } from './subtitles.js';
import { pipeOut } from './traffic.js';
import { countStream } from './disks.js';

export const MIME = { mp4: 'video/mp4', m4v: 'video/mp4', mkv: 'video/x-matroska', webm: 'video/webm', avi: 'video/x-msvideo', mov: 'video/quicktime', ts: 'video/mp2t' };

export async function serveImage(id, res) {
  const [rows] = await pool.query('SELECT image FROM media WHERE id = ?', [id]);
  const img = rows[0] && dataUriToBuffer(rows[0].image);
  if (!img) throw new HttpError(404, 'Sem imagem');
  const mime = img.mime && img.mime !== 'image/' ? img.mime : 'image/jpeg'; // corrige "data:image/;base64"
  res.set({ 'Content-Type': mime, 'Cache-Control': 'private, max-age=86400' }).send(img.buffer);
}

export async function serveSubtitle(id, res) {
  const [rows] = await pool.query('SELECT subtitle FROM media WHERE id = ?', [id]);
  const sub = rows[0] && dataUriToBuffer(rows[0].subtitle);
  if (!sub) throw new HttpError(404, 'Sem legenda');
  res.set({ 'Content-Type': 'text/vtt; charset=utf-8', 'Cache-Control': 'private, max-age=3600' }).send(sub.buffer);
}

/** vídeo com suporte a Range (seek) */
export async function serveStream(id, req, res) {
  const [rows] = await pool.query('SELECT id, name, ext, type, disk, season, episode, imdbid, year, file_path FROM media WHERE id = ?', [id]);
  const m = rows[0];
  if (!m) throw new HttpError(404, 'Não encontrado');
  const file = resolveMediaFile(m);
  if (!file) throw new HttpError(404, `Disco "${m.disk}" não configurado`);
  let stat;
  try { stat = await fsp.stat(file); } catch { throw new HttpError(404, 'Ficheiro não encontrado no disco'); }

  const type = MIME[m.ext] || 'application/octet-stream';
  const range = req.headers.range;
  if (!range) {
    res.writeHead(200, { 'Content-Length': stat.size, 'Content-Type': type, 'Accept-Ranges': 'bytes' });
    return pipeOut(req, countStream(fs.createReadStream(file), file, 'read'), res);
  }
  const [s, e] = range.replace(/bytes=/, '').split('-');
  const start = parseInt(s, 10) || 0;
  const end = e ? Math.min(parseInt(e, 10), stat.size - 1) : Math.min(start + 8 * 1024 * 1024, stat.size - 1);
  if (start >= stat.size) {
    res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
    return res.end();
  }
  res.writeHead(206, {
    'Content-Range': `bytes ${start}-${end}/${stat.size}`,
    'Accept-Ranges': 'bytes',
    'Content-Length': end - start + 1,
    'Content-Type': type,
  });
  pipeOut(req, countStream(fs.createReadStream(file, { start, end }), file, 'read'), res);
}
