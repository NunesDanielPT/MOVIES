/**
 * Tamanho dos ficheiros de vídeo (para o painel: Biblioteca, editor, séries).
 * Ficam guardados na base de dados (media.file_size), por isso a lista não vai aos discos.
 * Os discos podem estar montados por rede/SSH: cada stat tem limite de tempo,
 * correm no máximo 8 ao mesmo tempo e o resultado fica também em memória.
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

const FRESH_OK = 7 * 24 * 3600 * 1000;   // tamanho guardado: volta a confirmar (em fundo) ao fim de 7 dias
const FRESH_MISSING = 3600 * 1000;        // ficheiro em falta: volta a ver ao fim de 1 hora (disco desligado?)

/** o ficheiro deste título mudou: volta a ser medido */
export async function forgetMediaSize(id) {
  if (id) await pool.query('UPDATE media SET file_size_at = NULL WHERE id = ?', [id]).catch(() => {});
}

export function saveSize(id, size) {
  pool.query('UPDATE media SET file_size = ?, file_size_at = NOW() WHERE id = ?', [size, id]).catch(() => {});
}

/**
 * { sizes: { id → bytes | null }, pending } para uma lista de títulos.
 * O tamanho fica guardado na base de dados (media.file_size): só os que nunca foram medidos
 * (ou cujo ficheiro mudou) vão ao disco. Esses esperam no máximo `budget` ms: o que não chegar a
 * tempo fica de fora (pending > 0), continua a ser lido em fundo e fica gravado para o pedido seguinte.
 * Os já guardados há muito tempo são devolvidos logo e confirmados em fundo.
 */
export async function sizesFor(rows, budget = 1500) {
  const ids = [...new Set(rows.filter((r) => r?.id).map((r) => r.id))];
  if (!ids.length) return { sizes: {}, pending: 0 };
  const [db] = await pool.query('SELECT id, name, disk, type, imdbid, season, episode, ext, file_path, file_size, file_size_at FROM media WHERE id IN (?)', [ids]);
  const now = Date.now();
  const sizes = {};
  const todo = [];      // por medir: espera (até ao prazo)
  const refresh = [];   // guardado mas antigo: só em fundo
  for (const r of db) {
    const file = resolveMediaFile(r);
    if (!file) { sizes[r.id] = null; continue; }
    if (r.file_size_at) {
      sizes[r.id] = r.file_size == null ? null : Number(r.file_size);
      const age = now - new Date(r.file_size_at).getTime();
      if (age > (r.file_size == null ? FRESH_MISSING : FRESH_OK)) refresh.push([r.id, file, sizes[r.id]]);
      continue;
    }
    todo.push([r.id, file]);
  }
  // em fundo, sem esperar: grava só se mudou
  for (const [id, file] of refresh.slice(0, 50)) {
    statOnce(file).then((size) => saveSize(id, size));
  }
  if (todo.length) {
    let i = 0;
    const worker = async () => {
      while (i < todo.length) {
        const [id, file] = todo[i++];
        const p = statOnce(file);
        p.then((size) => saveSize(id, size)); // grava mesmo que chegue depois do prazo
        const size = await withTimeout(p, 4000);
        if (size !== undefined) sizes[id] = size;
      }
    };
    // no máximo 8 stats ao mesmo tempo; os workers continuam em fundo depois do prazo
    const all = Promise.all(Array.from({ length: Math.min(8, todo.length) }, worker));
    await withTimeout(all, budget);
  }
  const out = { ...sizes };
  return { sizes: out, pending: ids.length - Object.keys(out).length };
}
