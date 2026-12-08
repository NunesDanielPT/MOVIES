/** Intro e créditos de um episódio (e, opcionalmente, da temporada ou da série toda) + início do vídeo */
import { pool } from '../db.js';
import { HttpError } from './util.js';

export async function saveMarkers(m, b = {}) {
  const val = (v, max) => {
    if (v === null || v === '' || v === undefined) return null;
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0 || n > max) throw new HttpError(400, 'Tempo inválido');
    return Math.round(n * 10) / 10;
  };
  const intro_start = val(b.intro_start, 4 * 3600);
  const intro_end = val(b.intro_end, 4 * 3600);
  const credits_len = val(b.credits_len, 3600);
  if ((intro_start == null) !== (intro_end == null)) throw new HttpError(400, 'Marca o início e o fim da intro (ou nenhum)');
  if (intro_start != null && intro_end - intro_start < 2) throw new HttpError(400, 'A intro tem de ter pelo menos 2 segundos');
  const scope = ['episode', 'season', 'series'].includes(b.scope) ? b.scope : 'episode';
  const set = { intro_start, intro_end, credits_len };
  let sql = 'UPDATE media SET ? WHERE id = ?';
  let args = [set, m.id];
  if (scope !== 'episode' && m.type === 'series') {
    const key = m.imdbid ? ['imdbid = ?', m.imdbid] : ['name = ?', m.name];
    sql = `UPDATE media SET ? WHERE type = 'series' AND ${key[0]}${scope === 'season' ? ' AND season <=> ?' : ''}`;
    args = scope === 'season' ? [set, key[1], m.season] : [set, key[1]];
  }
  const [r] = await pool.query(sql, args);
  // início do vídeo (corte da publicidade): é de cada ficheiro, nunca vai para a temporada/série
  let start_at;
  if (b.start_at !== undefined) {
    start_at = val(b.start_at, 4 * 3600);
    if (start_at === 0) start_at = null;
    await pool.query('UPDATE media SET start_at = ? WHERE id = ?', [start_at, m.id]);
  }
  const where = scope === 'season' ? `temporada ${m.season}` : scope === 'series' ? 'série toda' : 'este episódio';
  return { updated: r.affectedRows, where, ...set, ...(start_at !== undefined ? { start_at } : {}) };
}
