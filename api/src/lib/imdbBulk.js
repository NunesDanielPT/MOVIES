/**
 * Atualizar do IMDb todos os títulos da biblioteca (em segundo plano).
 *  fields: 'missing' → só preenche o que está vazio · 'all' → substitui pelo que vier do IMDb/OMDb
 *  posters: 'missing' → só onde não há poster · 'all' → substitui todos · 'none' → não mexe
 * Cada IMDb ID é consultado uma só vez (numa série, a mesma ficha serve para todos os episódios).
 * Com chave OMDb usa-a primeiro (rating/sinopse/géneros); o resto vem do IMDb.
 */
import { pool } from '../db.js';
import { getTitle } from './imdb.js';
import { imageUrlToDataUri } from './omdb.js';
import { invalidateCatalog } from './cache.js';
import { bgTask } from './jobs.js';

const state = { job: null };
export const imdbBulkStatus = () => (state.job ? { ...state.job, cancel: undefined } : null);
export function cancelImdbBulk() {
  if (state.job?.state === 'running') state.job.cancel = true;
  return imdbBulkStatus();
}

const empty = (v) => v == null || v === '';

export async function startImdbBulk({ fields = 'missing', posters = 'missing', type = 'all' } = {}) {
  if (state.job?.state === 'running') throw Object.assign(new Error('Já há uma atualização a decorrer'), { status: 409 });
  const where = type === 'movies' ? "AND type = 'movies'" : type === 'series' ? "AND type = 'series'" : '';
  const [rows] = await pool.query(
    `SELECT id, name, type, imdbid, plot, genre, imdbrating, year, image IS NULL AS no_image FROM media WHERE imdbid IS NOT NULL AND imdbid <> '' ${where}`,
  );
  const groups = new Map();
  for (const r of rows) {
    if (!groups.has(r.imdbid)) groups.set(r.imdbid, []);
    groups.get(r.imdbid).push(r);
  }
  // "só o que falta": salta os títulos que já têm tudo
  const list = [...groups.entries()].filter(([, items]) => fields === 'all' || posters === 'all'
    || items.some((m) => empty(m.plot) || empty(m.genre) || empty(m.imdbrating) || empty(m.year) || (posters === 'missing' && m.no_image)));

  const job = {
    state: 'running', startedAt: new Date().toISOString(), finishedAt: null, fields, posters, type,
    total: list.length, processed: 0, updated: 0, unchanged: 0, failed: 0, skipped: groups.size - list.length,
    current: null, errors: [], cancel: false,
  };
  state.job = job;
  const kindLabel = type === 'movies' ? 'filmes' : type === 'series' ? 'séries' : 'filmes e séries';
  const task = bgTask({
    kind: 'imdb', label: `Atualizar do IMDb (${kindLabel}${fields === 'all' ? ', substituir dados' : ', só o que falta'})`, total: list.length,
    stop: () => { job.cancel = true; },
  });

  (async () => {
    let i = 0;
    const worker = async () => {
      while (i < list.length && !job.cancel) {
        const [imdbid, items] = list[i++];
        job.current = items[0].name;
        task.progress(task.job.progress, `${items[0].name} (${imdbid})`);
        try {
          const t = await getTitle(imdbid);
          let poster = null;
          const needPoster = posters === 'all' || (posters === 'missing' && items.some((m) => m.no_image));
          if (needPoster && t.poster) poster = await imageUrlToDataUri(t.poster).catch(() => null);
          let changed = 0;
          for (const m of items) {
            const patch = {};
            const set = (k, v) => { if (!empty(v) && (fields === 'all' ? String(m[k] ?? '') !== String(v) : empty(m[k]))) patch[k] = v; };
            set('imdbrating', t.imdbrating);
            set('genre', t.genre);
            set('plot', t.plot);
            if (m.type !== 'series') set('year', t.year); else if (empty(m.year)) set('year', t.year);
            if (poster && (posters === 'all' || m.no_image)) patch.image = poster;
            const keys = Object.keys(patch);
            if (!keys.length) continue;
            await pool.query(`UPDATE media SET ${keys.map((k) => `\`${k}\` = ?`).join(', ')} WHERE id = ?`, [...keys.map((k) => patch[k]), m.id]);
            changed++;
            invalidateCatalog();
          }
          if (changed) job.updated++; else job.unchanged++;
        } catch (e) {
          job.failed++;
          if (job.errors.length < 100) job.errors.push(`${items[0].name} (${imdbid}): ${e.message}`);
        }
        job.processed++;
        task.step();
        await new Promise((r) => setTimeout(r, 250)); // não massacrar o IMDb/OMDb
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    job.state = job.cancel ? 'cancelled' : 'done';
    if (!job.cancel) task.done([`${job.updated} atualizado(s)`, `${job.unchanged} sem mudanças`, job.failed && `${job.failed} com erro`].filter(Boolean).join(' · '));
  })()
    .catch((e) => { job.state = 'error'; job.errors.unshift(e.message); task.fail(e); })
    .finally(() => { job.finishedAt = new Date().toISOString(); job.current = null; });

  return imdbBulkStatus();
}
