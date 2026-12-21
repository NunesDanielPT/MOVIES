import { pool } from '../db.js';
import { newId } from './util.js';
import { invalidateCatalog } from './cache.js';
import { issueWhere } from './libstats.js';
import { normLang, kickLang } from './lang.js';

export const PUBLIC_FIELDS = ['id', 'name', 'ext', 'imdbid', 'image', 'type', 'disk', 'hits', 'imdbrating', 'creation_date', 'year', 'subtitle', 'season', 'episode'];
export const LITE_FIELDS = ['id', 'name', 'ext', 'imdbid', 'type', 'disk', 'hits', 'imdbrating', 'creation_date', 'year', 'season', 'episode', 'plot', 'genre', 'compat', 'intro_start', 'intro_end', 'credits_len', 'start_at', 'subtitle_lang', 'markers_src', 'markers_conf', 'post_credits', 'subtitle_sync', 'lang', 'lang_src', 'audio_langs'];
const EDITABLE = ['name', 'ext', 'imdbid', 'image', 'type', 'disk', 'hits', 'imdbrating', 'creation_date', 'year', 'subtitle', 'season', 'episode', 'plot', 'genre', 'file_path', 'torrent_hash', 'subtitle_lang', 'subtitle_sync', 'subtitle_sync_info', 'os_hash', 'os_size', 'source_name', 'subtitle_src', 'subtitle_fix_at', 'subtitle_fix_tried', 'lang'];

/** devolve exatamente o formato pedido (ordem incluída) */
export function toPublic(row) {
  const out = {};
  for (const f of PUBLIC_FIELDS) out[f] = row[f] ?? (f === 'hits' ? 0 : null);
  return out;
}

const SORTS = {
  recent: 'creation_date DESC',
  hits: 'hits DESC, creation_date DESC',
  name: 'name ASC, season ASC, episode ASC',
  year: 'year DESC, name ASC',
  rating: "CAST(SUBSTRING_INDEX(imdbrating, '/', 1) AS DECIMAL(3,1)) DESC",
};

/**
 * lite=true → sem image/subtitle (usa /api/media/:id/image), com has_image/has_subtitle
 */
export async function listMedia({ q, type, disk, sort = 'recent', page = 1, limit = 48, lite = false, admin = false, compat = null, issue = null, lang = null } = {}) {
  const where = [];
  const args = [];
  if (q) { where.push('(name LIKE ? OR imdbid = ?)'); args.push(`%${q}%`, q); }
  if (type) { where.push('type = ?'); args.push(type); }
  if (disk) { where.push('disk = ?'); args.push(disk); }
  // só os que não tocam bem no browser (lib/compat.js)
  if (compat === 'bad') where.push("compat IS NOT NULL AND compat <> ''");
  // só os que têm um problema do resumo da biblioteca (lib/libstats.js)
  const iw = issue ? issueWhere(issue) : null;
  if (iw) where.push(`(${iw})`);
  // só numa língua (original); "none" = sem língua
  if (lang === 'none') where.push('lang IS NULL');
  else if (lang) { where.push('lang = ?'); args.push(String(lang)); }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const cols = lite
    ? [...LITE_FIELDS, 'image IS NOT NULL AS has_image', 'subtitle IS NOT NULL AS has_subtitle']
    : [...PUBLIC_FIELDS];
  if (admin) cols.push('file_path', 'torrent_hash');
  if (admin && !lite) cols.push('plot', 'genre');

  limit = Math.min(Math.max(Number(limit) || 48, 1), 500);
  page = Math.max(Number(page) || 1, 1);

  const [[{ total }]] = await pool.query(`SELECT COUNT(*) AS total FROM media ${whereSql}`, args);
  const [rows] = await pool.query(
    `SELECT ${cols.join(', ')} FROM media ${whereSql} ORDER BY ${SORTS[sort] || SORTS.recent} LIMIT ? OFFSET ?`,
    [...args, limit, (page - 1) * limit]
  );
  const items = rows.map((r) => {
    if (lite) return { ...r, has_image: !!r.has_image, has_subtitle: !!r.has_subtitle };
    return admin ? { ...toPublic(r), plot: r.plot, genre: r.genre, file_path: r.file_path, torrent_hash: r.torrent_hash } : toPublic(r);
  });
  return { items, total, page, limit, pages: Math.ceil(total / limit) };
}

export async function getMediaLite(id) {
  const [rows] = await pool.query(
    `SELECT ${LITE_FIELDS.join(', ')}, image IS NOT NULL AS has_image, subtitle IS NOT NULL AS has_subtitle FROM media WHERE id = ?`, [id]);
  const r = rows[0];
  return r ? { ...r, has_image: !!r.has_image, has_subtitle: !!r.has_subtitle } : null;
}

export async function getMedia(id) {
  const [rows] = await pool.query('SELECT * FROM media WHERE id = ?', [id]);
  return rows[0] || null;
}

export async function createMedia(data) {
  const row = { id: newId(), hits: 0, creation_date: new Date(), ...pick(data) };
  // língua escolhida já ao criar → manual; sem ela, o IMDb é consultado em segundo plano (lib/lang.js)
  if (row.lang !== undefined) { row.lang = normLang(row.lang); if (row.lang) row.lang_src = 'manual'; else delete row.lang; }
  const keys = Object.keys(row);
  await pool.query(`INSERT INTO media (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`, keys.map((k) => row[k]));
  invalidateCatalog();
  if (row.imdbid && !row.lang) kickLang(row.imdbid); // título novo: pergunta ao IMDb (só agora)
  return getMedia(row.id);
}

export async function updateMedia(id, data) {
  const patch = pick(data);
  // língua (lib/lang.js): o editor manda a escolhida à mão, ou "" para automática (IMDb/Whisper)
  let relang = false;
  if (data.lang !== undefined || patch.imdbid !== undefined) {
    const [[cur]] = await pool.query('SELECT imdbid, lang, lang_src FROM media WHERE id = ?', [id]);
    const manual = cur?.lang_src === 'manual';
    delete patch.lang;
    const l = data.lang !== undefined ? normLang(data.lang) : undefined;
    if (l) {
      if (!(manual && cur.lang === l)) Object.assign(patch, { lang: l, lang_src: 'manual' });
    } else if (l === null && manual) {
      relang = true; // deixou de ser manual: volta a perguntar ao IMDb
    }
    // IMDb ID novo: a língua automática volta a ser consultada (a manual fica)
    if (patch.imdbid !== undefined && cur && String(cur.imdbid || '') !== String(patch.imdbid || '') && (l === null || (l === undefined && !manual))) relang = true;
    if (relang) Object.assign(patch, { lang: null, lang_src: null, lang_at: null, lang_detect_at: null });
    if (relang) relang = patch.imdbid !== undefined ? patch.imdbid : cur?.imdbid;
  }
  // mudou o que aponta para o ficheiro: o tamanho guardado volta a ser medido (lib/sizes.js)
  if (['file_path', 'disk', 'ext', 'name', 'type', 'season', 'episode', 'imdbid'].some((k) => patch[k] !== undefined)) patch.file_size_at = null;
  // legenda nova → volta a ser verificada (a não ser que venha já com o estado, ex.: corrigida à mão)
  if (patch.subtitle !== undefined && data.subtitle_sync === undefined) { patch.subtitle_sync = null; patch.subtitle_sync_info = null; }
  if (patch.subtitle !== undefined && data.subtitle_src === undefined) patch.subtitle_src = null;
  const keys = Object.keys(patch);
  if (keys.length) {
    await pool.query(`UPDATE media SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [...keys.map((k) => patch[k]), id]);
    invalidateCatalog();
  }
  if (relang) kickLang(relang); // (sem IMDb ID: fica para a verificação pelo Whisper)
  return getMedia(id);
}

export async function deleteMedia(id) {
  // conversão em curso/em fila deste título → pára (o ficheiro a meio é apagado)
  const { activeJobFor, cancelJob } = await import('./jobs.js');
  const job = activeJobFor(id);
  if (job) cancelJob(job.id);
  const [r] = await pool.query('DELETE FROM media WHERE id = ?', [id]);
  await pool.query('DELETE FROM media_subtitles WHERE media_id = ?', [id]).catch(() => {});
  if (r.affectedRows) invalidateCatalog();
  return r.affectedRows > 0;
}

/** séries agrupadas: uma entrada por série (name + imdbid) */
export async function listSeries({ q, sort = 'recent', limit = 200, issue = null, lang = null } = {}) {
  const args = [];
  let where = "WHERE type = 'series'";
  if (q) { where += ' AND name LIKE ?'; args.push(`%${q}%`); }
  // séries com pelo menos um episódio com este problema (a série aparece com todos os episódios)
  const iw = issue ? issueWhere(issue) : null;
  if (iw) where += ` AND name IN (SELECT name FROM (SELECT DISTINCT name FROM media WHERE type = 'series' AND (${iw})) AS si)`;
  // séries com algum episódio nesta língua
  if (lang === 'none') where += " AND name IN (SELECT name FROM (SELECT DISTINCT name FROM media WHERE type = 'series' AND lang IS NULL) AS sl)";
  else if (lang) { where += " AND name IN (SELECT name FROM (SELECT DISTINCT name FROM media WHERE type = 'series' AND lang = ?) AS sl)"; args.push(String(lang)); }
  const order = { recent: 'last_added DESC', hits: 'hits DESC', name: 'name ASC', year: 'year DESC' }[sort] || 'last_added DESC';
  const [rows] = await pool.query(
    `SELECT name, MAX(imdbid) AS imdbid, MIN(year) AS year, MAX(imdbrating) AS imdbrating,
            MAX(plot) AS plot, MAX(genre) AS genre, COUNT(*) AS episodes, COUNT(DISTINCT season) AS seasons, SUM(hits) AS hits,
            MAX(creation_date) AS last_added,
            COALESCE(MAX(CASE WHEN lang_src = 'manual' THEN lang END), MAX(lang)) AS lang,
            MAX(CASE WHEN lang_src = 'manual' THEN 'manual' END) AS lang_manual,
            GROUP_CONCAT(DISTINCT NULLIF(audio_langs, '')) AS audio_langs,
            SUM(LOWER(COALESCE(NULLIF(ext, ''), 'mp4')) <> 'mp4') AS not_mp4,
            SUM(compat IS NOT NULL AND compat <> '' AND compat NOT LIKE 'erro:%') AS compat_bad,
            SUM(compat LIKE '%audio:%') AS compat_audio,
            SUBSTRING_INDEX(GROUP_CONCAT(CASE WHEN image IS NOT NULL THEN id END ORDER BY season, episode), ',', 1) AS cover_id,
            SUBSTRING_INDEX(GROUP_CONCAT(id ORDER BY season, episode), ',', 1) AS first_id
       FROM media ${where} GROUP BY name ORDER BY ${order} LIMIT ?`,
    [...args, Math.min(Number(limit) || 200, 1000)]
  );
  return rows.map((r) => ({ ...r, slug: encodeURIComponent(r.name), hits: Number(r.hits), episodes: Number(r.episodes), seasons: Number(r.seasons), not_mp4: Number(r.not_mp4 || 0), compat_bad: Number(r.compat_bad || 0), compat_audio: Number(r.compat_audio || 0) }));
}

/** episódios de uma série por nome ou imdbid, agrupados por temporada */
export async function getSeries(key) {
  const [rows] = await pool.query(
    `SELECT ${LITE_FIELDS.join(', ')}, image IS NOT NULL AS has_image, subtitle IS NOT NULL AS has_subtitle
       FROM media WHERE type = 'series' AND (name = ? OR imdbid = ?) ORDER BY season, episode`,
    [key, key]
  );
  if (!rows.length) return null;
  const seasons = {};
  for (const r of rows) {
    const s = r.season ?? 0;
    (seasons[s] ||= []).push({ ...r, has_image: !!r.has_image, has_subtitle: !!r.has_subtitle });
  }
  const first = rows[0];
  return {
    name: first.name,
    plot: rows.find((r) => r.plot)?.plot || null,
    genre: rows.find((r) => r.genre)?.genre || null,
    imdbid: first.imdbid,
    year: first.year,
    imdbrating: rows.find((r) => r.imdbrating)?.imdbrating || null,
    cover_id: rows.find((r) => r.has_image)?.id || null,
    episodes: rows.length,
    seasons: Object.entries(seasons).map(([season, episodes]) => ({ season: Number(season), episodes })),
  };
}

export async function addHit(id) {
  await pool.query('UPDATE media SET hits = hits + 1 WHERE id = ?', [id]);
}

function pick(data) {
  const out = {};
  for (const k of EDITABLE) {
    if (data[k] === undefined) continue;
    let v = data[k];
    if (k === 'creation_date' && v) v = new Date(v);
    if (['year', 'hits', 'season', 'episode'].includes(k)) v = v === '' || v === null ? null : Number(v);
    if (k === 'ext' && v) v = String(v).replace(/^\./, '').toLowerCase();
    if (v === '') v = null;
    out[k] = v;
  }
  return out;
}
