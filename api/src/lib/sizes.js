/**
 * Tamanho dos ficheiros de vídeo (para o painel: Biblioteca, editor, séries).
 * Os discos podem estar montados por rede/SSH: cada stat tem limite de tempo,
 * correm no máximo 8 ao mesmo tempo e o resultado fica em memória uns minutos.
 */
import fsp from 'node:fs/promises';
import { pool } from '../db.js';
import { resolveMediaFile } from './util.js';

const TTL = 5 * 60 * 1000;
const cache = new Map(); // caminho → { size, t }

/** esquece um ficheiro (depois de copiar/converter/apagar) */
export function forgetSize(file) { if (file) cache.delete(file); }

function withTimeout(p, ms) {
  return Promise.race([p, new Promise((resolve) => setTimeout(() => resolve(undefined), ms))]);
}

export async function fileSize(file) {
  if (!file) return null;
  const c = cache.get(file);
  if (c && Date.now() - c.t < TTL) return c.size;
  const st = await withTimeout(fsp.stat(file).catch(() => null), 4000);
  if (st === undefined) return c?.size ?? null; // o disco não respondeu a tempo: não guarda
  const size = st?.isFile() ? st.size : null;
  cache.set(file, { size, t: Date.now() });
  if (cache.size > 20000) cache.delete(cache.keys().next().value);
  return size;
}

/** { id → bytes | null } para uma lista de títulos (vai buscar o file_path se faltar) */
export async function sizesFor(rows) {
  const list = rows.filter((r) => r?.id);
  if (!list.length) return {};
  const need = list.filter((r) => r.file_path === undefined).map((r) => r.id);
  const paths = {};
  if (need.length) {
    const [fp] = await pool.query('SELECT id, file_path FROM media WHERE id IN (?)', [need]);
    for (const x of fp) paths[x.id] = x.file_path;
  }
  const out = {};
  let i = 0;
  const worker = async () => {
    while (i < list.length) {
      const r = list[i++];
      const file = resolveMediaFile({ ...r, file_path: r.file_path === undefined ? paths[r.id] ?? null : r.file_path });
      out[r.id] = await fileSize(file);
    }
  };
  await Promise.all(Array.from({ length: Math.min(8, list.length) }, worker));
  return out;
}
