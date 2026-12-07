/**
 * Envio de vídeos por partes (chunks) a partir do painel.
 *  1. POST   /admin/uploads                 { mediaId, filename, size } → { id, chunkSize }
 *  2. PUT    /admin/uploads/:id?offset=N    corpo binário (até CHUNK bytes) → { received }
 *  3. POST   /admin/uploads/:id/complete    → move para {imdbid}.<ext>; se pedido, entra na fila de conversão
 *  DELETE   /admin/uploads/:id             → cancela e apaga o temporário
 *
 * O temporário fica numa pasta ".uploads" no próprio disco de destino, para que no fim
 * o ficheiro seja só renomeado (instantâneo) em vez de copiado entre discos.
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { HttpError } from './util.js';

export const CHUNK = 32 * 1024 * 1024;
const uploads = new Map();
const STALE_MS = 24 * 3600 * 1000;

export async function createUpload({ mediaId, filename, size, destFile, convert = false }) {
  if (!destFile) throw new HttpError(400, 'Não sei onde guardar: confirma o disco e o IMDb ID do título');
  const total = Number(size);
  if (!Number.isFinite(total) || total <= 0) throw new HttpError(400, 'Tamanho do ficheiro inválido');
  const ext = path.extname(String(filename || '')).replace('.', '').toLowerCase() || 'bin';
  const dir = path.join(path.dirname(destFile), '.uploads');
  await fsp.mkdir(dir, { recursive: true });
  // espaço livre no disco de destino (com margem para a conversão)
  try {
    const st = await fsp.statfs(dir);
    const free = st.bavail * st.bsize;
    if (free < total * (convert ? 2.1 : 1.02)) throw new HttpError(507, `Sem espaço no disco: livres ${(free / 1e9).toFixed(1)} GB, o ficheiro tem ${(total / 1e9).toFixed(1)} GB${convert ? ' (e a conversão precisa de outro tanto)' : ''}`);
  } catch (e) { if (e instanceof HttpError) throw e; }
  const id = crypto.randomBytes(12).toString('hex');
  const tmp = path.join(dir, `${id}.${ext}.part`);
  await fsp.writeFile(tmp, '');
  const up = { id, mediaId, filename: String(filename || ''), ext, convert: !!convert, size: total, received: 0, tmp, destFile, createdAt: Date.now(), updatedAt: Date.now() };
  uploads.set(id, up);
  cleanupStale();
  return { id, chunkSize: CHUNK, received: 0 };
}

export function getUpload(id) {
  const up = uploads.get(id);
  if (!up) throw new HttpError(404, 'Envio não encontrado (expirou ou a API reiniciou) — começa de novo');
  return up;
}

/** escreve uma parte na posição "offset" (repetir uma parte já recebida é aceite) */
export async function writeChunk(id, offset, buf) {
  const up = getUpload(id);
  const off = Number(offset);
  if (!Buffer.isBuffer(buf) || !buf.length) throw new HttpError(400, 'Parte vazia');
  if (!Number.isFinite(off) || off < 0 || off > up.received) throw new HttpError(409, `Fora de ordem: esperava a posição ${up.received}`);
  if (off + buf.length > up.size) throw new HttpError(400, 'A parte passa do tamanho do ficheiro');
  const fh = await fsp.open(up.tmp, 'r+');
  try {
    await fh.write(buf, 0, buf.length, off);
    if (off + buf.length < up.received) { /* parte repetida no meio — nada a truncar */ } else await fh.truncate(off + buf.length);
  } finally { await fh.close(); }
  up.received = Math.max(up.received, off + buf.length);
  up.updatedAt = Date.now();
  return { received: up.received, size: up.size };
}

export async function finishUpload(id) {
  const up = getUpload(id);
  const st = await fsp.stat(up.tmp);
  if (st.size !== up.size) throw new HttpError(409, `Envio incompleto: ${st.size} de ${up.size} bytes`);
  const final = up.tmp.replace(/\.part$/, '');
  await fsp.rename(up.tmp, final);
  uploads.delete(id);
  return { ...up, tmp: final };
}

export async function cancelUpload(id) {
  const up = uploads.get(id);
  if (!up) return false;
  uploads.delete(id);
  await fsp.unlink(up.tmp).catch(() => {});
  return true;
}

function cleanupStale() {
  for (const up of uploads.values()) {
    if (Date.now() - up.updatedAt > STALE_MS) { uploads.delete(up.id); fs.unlink(up.tmp, () => {}); }
  }
}
