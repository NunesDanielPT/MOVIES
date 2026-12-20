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
  // marcado à mão: a deteção automática nunca escreve por cima
  const set = { intro_start, intro_end, credits_len, markers_src: 'manual', markers_conf: null, markers_at: new Date() };
  if (b.post_credits !== undefined) set.post_credits = credits_len != null && b.post_credits ? 1 : 0;
  let sql = 'UPDATE media SET ? WHERE id = ?';
  let args = [set, m.id];
  if (scope !== 'episode' && m.type === 'series') {
    const key = m.imdbid ? ['imdbid = ?', m.imdbid] : ['name = ?', m.name];
    sql = `UPDATE media SET ? WHERE type = 'series' AND ${key[0]}${scope === 'season' ? ' AND season <=> ?' : ''}`;
    args = scope === 'season' ? [set, key[1], m.season] : [set, key[1]];
  }
  const [r] = await pool.query(sql, args);
  const where = scope === 'season' ? `temporada ${m.season}` : scope === 'series' ? 'série toda' : 'este episódio';
  return { updated: r.affectedRows, where, intro_start, intro_end, credits_len, post_credits: set.post_credits ?? null, markers_src: 'manual' };
}

/** início do vídeo (corta a publicidade do início) — guardado à parte da intro/créditos, com o seu âmbito */
export async function saveStart(m, b = {}) {
  let start_at = null;
  if (b.start_at !== null && b.start_at !== '' && b.start_at !== undefined) {
    const n = Number(b.start_at);
    if (!Number.isFinite(n) || n < 0 || n > 4 * 3600) throw new HttpError(400, 'Tempo inválido');
    start_at = n < 0.5 ? null : Math.round(n * 10) / 10;
  }
  const scope = ['episode', 'season', 'series'].includes(b.scope) ? b.scope : 'episode';
  let sql = 'UPDATE media SET start_at = ? WHERE id = ?';
  let args = [start_at, m.id];
  if (scope !== 'episode' && m.type === 'series') {
    const key = m.imdbid ? ['imdbid = ?', m.imdbid] : ['name = ?', m.name];
    sql = `UPDATE media SET start_at = ? WHERE type = 'series' AND ${key[0]}${scope === 'season' ? ' AND season <=> ?' : ''}`;
    args = scope === 'season' ? [start_at, key[1], m.season] : [start_at, key[1]];
  }
  const [r] = await pool.query(sql, args);
  const where = scope === 'season' && m.type === 'series' ? `temporada ${m.season}` : scope === 'series' && m.type === 'series' ? 'série toda' : 'este título';
  return { updated: r.affectedRows, where, start_at };
}
