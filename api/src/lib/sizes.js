/**
 * Tamanho dos ficheiros de vídeo (para o painel: Biblioteca, editor, séries).
 * Os discos podem estar montados por rede/SSH: cada stat tem limite de tempo,
 * correm no máximo 8 ao mesmo tempo e o resultado fica em memória uns minutos.
 */
import fsp from 'node:fs/promises';
import { pool } from '../db.js';
import { resolveMediaFile } from './util.js';

const TTL = 30 * 60 * 1000;      // tamanhos mudam pouco (e forgetSize limpa quando mudam)
const cache = new Map();         // caminho → { size, t }
const inflight = new Map();      // caminho → promessa do stat em curso

/** esquece um ficheiro (depois de copiar/converter/apagar) */
export function forgetSize(file) { if (file) cache.delete(file); }

function withTimeout(p, ms) {
  return Promise.race([p, new Promise((resolve) => setTimeout(() => resolve(undefined), ms))]);
}

/** stat único por ficheiro: se o disco for lento, o resultado fica na cache quando chegar */
function statOnce(file) {
  let p = inflight.get(file);
  if (!p) {
    p = fsp.stat(file).then((st) => (st.isFile() ? st.size : null), () => null).then((size) => {
      cache.set(file, { size, t: Date.now() });
      if (cache.size > 20000) cache.delete(cache.keys().next().value);
      inflight.delete(file);
      return size;
    });
    inflight.set(file, p);
  }
  return p;
}

export async function fileSize(file) {
  if (!file) return null;
  const c = cache.get(file);
  if (c && Date.now() - c.t < TTL) return c.size;
  const size = await withTimeout(statOnce(file), 4000);
  if (size === undefined) return c?.size ?? null; // o disco não respondeu a tempo
  return size;
}

/**
 * { sizes: { id → bytes | null }, pending } para uma lista de títulos (vai buscar o file_path se faltar).
 * Espera no máximo `budget` ms: o que não chegar a tempo fica de fora (pending > 0) e continua a ser
 * lido em fundo — o pedido seguinte já o encontra na cache. Assim a lista nunca fica presa aos discos.
 */
export async function sizesFor(rows, budget = 1500) {
  const list = rows.filter((r) => r?.id);
  if (!list.length) return { sizes: {}, pending: 0 };
  const need = list.filter((r) => r.file_path === undefined).map((r) => r.id);
  const paths = {};
  if (need.length) {
    const [fp] = await pool.query('SELECT id, file_path FROM media WHERE id IN (?)', [need]);
    for (const x of fp) paths[x.id] = x.file_path;
  }
  const sizes = {};
  const todo = [];
  for (const r of list) {
    const file = resolveMediaFile({ ...r, file_path: r.file_path === undefined ? paths[r.id] ?? null : r.file_path });
    if (!file) { sizes[r.id] = null; continue; }
    const c = cache.get(file);
    if (c && Date.now() - c.t < TTL) sizes[r.id] = c.size;
    else todo.push([r.id, file]);
  }
  if (todo.length) {
    let i = 0;
    const worker = async () => {
      while (i < todo.length) {
        const [id, file] = todo[i++];
        const size = await withTimeout(statOnce(file), 4000);
        if (size !== undefined) sizes[id] = size;
      }
    };
    // no máximo 8 stats ao mesmo tempo; os workers continuam em fundo depois do prazo
    const all = Promise.all(Array.from({ length: Math.min(8, todo.length) }, worker));
    await withTimeout(all, budget);
  }
  const out = { ...sizes };
  return { sizes: out, pending: list.length - Object.keys(out).length };
}
