/** Rotas do catálogo (front-end). Protegidas por login se "require_login" estiver ligado. */
import { Router } from 'express';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { pool } from '../db.js';
import { viewer } from '../middleware/auth.js';
import { asyncHandler, HttpError, resolveMediaFile } from '../lib/util.js';
import { listMedia, getMedia, getMediaLite, toPublic, addHit, listSeries, getSeries, LITE_FIELDS } from '../lib/media.js';
import { dataUriToBuffer } from '../lib/subtitles.js';
import { searchSubtitles, fetchSubtitle } from '../lib/opensubs.js';
import { S } from '../settings.js';

const r = Router();
r.use(['/media', '/series', '/home', '/browse', '/search'], viewer);

const MIME = { mp4: 'video/mp4', m4v: 'video/mp4', mkv: 'video/x-matroska', webm: 'video/webm', avi: 'video/x-msvideo', mov: 'video/quicktime', ts: 'video/mp2t' };
const LITE_SQL = `${LITE_FIELDS.join(', ')}, image IS NOT NULL AS has_image, subtitle IS NOT NULL AS has_subtitle`;

/* ---------- "cartões" unificados para filmes e séries ---------- */

export const movieCard = (m) => ({
  kind: 'movie',
  key: `m:${m.id}`,
  id: m.id,
  title: m.name,
  year: m.year,
  imdbrating: m.imdbrating,
  genre: m.genre,
  plot: m.plot,
  hits: m.hits,
  image_id: m.has_image ? m.id : null,
  added: m.creation_date,
});

export const seriesCard = (s) => ({
  kind: 'series',
  key: `s:${s.name}`,
  name: s.name,
  title: s.name,
  year: s.year,
  imdbrating: s.imdbrating,
  genre: s.genre,
  plot: s.plot,
  hits: s.hits,
  seasons: s.seasons,
  episodes: s.episodes,
  image_id: s.cover_id || null,
  first_id: s.first_id,
  added: s.last_added,
});

async function movies(order, limit, where = '', args = []) {
  const [rows] = await pool.query(
    `SELECT ${LITE_SQL} FROM media WHERE type = 'movies' ${where} ORDER BY ${order} LIMIT ?`, [...args, limit]
  );
  return rows.map(movieCard);
}

/* ---------- Home ---------- */

r.get('/home', asyncHandler(async (req, res) => {
  const [recentMovies, topMovies, ratedMovies, series] = await Promise.all([
    movies('creation_date DESC', 30),
    movies('hits DESC, creation_date DESC', 30, 'AND hits > 0'),
    movies("CAST(SUBSTRING_INDEX(imdbrating, '/', 1) AS DECIMAL(3,1)) DESC", 30, 'AND imdbrating IS NOT NULL'),
    listSeries({ sort: 'recent', limit: 60 }),
  ]);
  const seriesCards = series.map(seriesCard);

  const recent = [...recentMovies, ...seriesCards].sort((a, b) => new Date(b.added) - new Date(a.added)).slice(0, 30);
  const top = [...topMovies, ...seriesCards.filter((s) => s.hits > 0)].sort((a, b) => b.hits - a.hits).slice(0, 20);

  // hero: títulos com imagem, preferindo os mais recentes/bem avaliados
  const heroPool = [...recent.slice(0, 10), ...ratedMovies.slice(0, 6)].filter((c) => c.image_id);
  const seen = new Set();
  const hero = heroPool.filter((c) => !seen.has(c.key) && seen.add(c.key)).slice(0, 6);

  // linhas por género (primeiro género de cada título)
  const byGenre = {};
  for (const c of [...recentMovies, ...seriesCards]) {
    const g = (c.genre || '').split(',')[0].trim();
    if (g) (byGenre[g] ||= []).push(c);
  }
  const genreRows = Object.entries(byGenre)
    .filter(([, list]) => list.length >= 3)
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, 5)
    .map(([g, items]) => ({ key: `genre:${g}`, title: g, items }));

  const rows = [
    { key: 'recent', title: 'Adicionados recentemente', items: recent },
    { key: 'top', title: 'Mais vistos', items: top, ranked: true },
    { key: 'movies', title: 'Filmes', items: recentMovies, link: '/filmes' },
    { key: 'series', title: 'Séries', items: seriesCards.slice(0, 30), link: '/series' },
    { key: 'rated', title: 'Melhor avaliados no IMDb', items: ratedMovies },
    ...genreRows,
  ].filter((row) => row.items.length);

  res.json({ hero, rows });
}));

/* ---------- Navegar / pesquisar ---------- */

// GET /api/browse?type=movies|series&sort=recent|hits|name|year|rating&genre=
r.get('/browse', asyncHandler(async (req, res) => {
  const { type = 'movies', sort = 'recent', genre } = req.query;
  if (type === 'series') {
    let list = (await listSeries({ sort: sort === 'rating' ? 'recent' : sort, limit: 1000 })).map(seriesCard);
    if (genre) list = list.filter((c) => (c.genre || '').toLowerCase().includes(String(genre).toLowerCase()));
    return res.json(list);
  }
  const order = {
    recent: 'creation_date DESC', hits: 'hits DESC', name: 'name ASC', year: 'year DESC, name ASC',
    rating: "CAST(SUBSTRING_INDEX(imdbrating, '/', 1) AS DECIMAL(3,1)) DESC",
  }[sort] || 'creation_date DESC';
  res.json(await movies(order, 2000, genre ? 'AND genre LIKE ?' : '', genre ? [`%${genre}%`] : []));
}));

r.get('/search', asyncHandler(async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (!q) return res.json([]);
  const [mv, sr] = await Promise.all([
    movies('hits DESC, name ASC', 60, 'AND (name LIKE ? OR genre LIKE ?)', [`%${q}%`, `%${q}%`]),
    listSeries({ q, limit: 40 }),
  ]);
  res.json([...sr.map(seriesCard), ...mv]);
}));

/* ---------- Média (formato da base de dados) ---------- */

// GET /api/media?q=&type=&sort=&page=&limit=&lite=1
r.get('/media', asyncHandler(async (req, res) => {
  const { q, type, sort, page, limit, lite } = req.query;
  res.json(await listMedia({ q, type, sort, page, limit, lite: lite === '1' || lite === 'true' }));
}));

// GET /api/media/:id → objeto completo (id, name, ext, imdbid, image, type, disk, hits, imdbrating, creation_date, year, subtitle, …)
// GET /api/media/:id?lite=1 → sem base64 (has_image/has_subtitle)
r.get('/media/:id', asyncHandler(async (req, res) => {
  if (req.query.lite) {
    const m = await getMediaLite(req.params.id);
    if (!m) throw new HttpError(404, 'Não encontrado');
    return res.json(m);
  }
  const m = await getMedia(req.params.id);
  if (!m) throw new HttpError(404, 'Não encontrado');
  res.json(toPublic(m));
}));

r.get('/media/:id/image', asyncHandler(async (req, res) => {
  const [rows] = await pool.query('SELECT image FROM media WHERE id = ?', [req.params.id]);
  const img = rows[0] && dataUriToBuffer(rows[0].image);
  if (!img) throw new HttpError(404, 'Sem imagem');
  const mime = img.mime && img.mime !== 'image/' ? img.mime : 'image/jpeg'; // corrige "data:image/;base64"
  res.set({ 'Content-Type': mime, 'Cache-Control': 'private, max-age=86400' }).send(img.buffer);
}));

r.get('/media/:id/subtitle.vtt', asyncHandler(async (req, res) => {
  const [rows] = await pool.query('SELECT subtitle FROM media WHERE id = ?', [req.params.id]);
  const sub = rows[0] && dataUriToBuffer(rows[0].subtitle);
  if (!sub) throw new HttpError(404, 'Sem legenda');
  res.set({ 'Content-Type': 'text/vtt; charset=utf-8', 'Cache-Control': 'private, max-age=3600' }).send(sub.buffer);
}));

// legendas online (OpenSubtitles) para o player
// GET /api/media/:id/subtitles → { stored: bool, online: [...] }
r.get('/media/:id/subtitles', asyncHandler(async (req, res) => {
  const [rows] = await pool.query('SELECT imdbid, type, season, episode, subtitle IS NOT NULL AS has_sub FROM media WHERE id = ?', [req.params.id]);
  const m = rows[0];
  if (!m) throw new HttpError(404, 'Não encontrado');
  let online = [];
  let error = null;
  if (m.imdbid) {
    try {
      online = (await searchSubtitles({ imdbid: m.imdbid, season: m.type === 'series' ? m.season : null, episode: m.type === 'series' ? m.episode : null }))
        .map(({ link: _l, ...x }) => x);
    } catch (e) { error = e.message; }
  }
  res.json({ stored: !!m.has_sub, online, error, languages: S.subtitleLanguages });
}));

// GET /api/media/:id/subtitles/:subId.vtt → legenda online convertida para WebVTT
r.get('/media/:id/subtitles/:subId.vtt', asyncHandler(async (req, res) => {
  const [rows] = await pool.query('SELECT imdbid, type, season, episode FROM media WHERE id = ?', [req.params.id]);
  const m = rows[0];
  if (!m?.imdbid) throw new HttpError(404, 'Não encontrado');
  const list = await searchSubtitles({ imdbid: m.imdbid, season: m.type === 'series' ? m.season : null, episode: m.type === 'series' ? m.episode : null });
  const item = list.find((x) => x.id === req.params.subId);
  if (!item) throw new HttpError(404, 'Legenda não encontrada');
  const { vtt } = await fetchSubtitle(item);
  res.set({ 'Content-Type': 'text/vtt; charset=utf-8', 'Cache-Control': 'private, max-age=86400' }).send(vtt);
}));

r.post('/media/:id/hit', asyncHandler(async (req, res) => {
  await addHit(req.params.id);
  res.json({ ok: true });
}));

// vídeo com suporte a Range (seek)
r.get('/media/:id/stream', asyncHandler(async (req, res) => {
  const [rows] = await pool.query('SELECT id, name, ext, type, disk, season, episode, imdbid, year, file_path FROM media WHERE id = ?', [req.params.id]);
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
    return fs.createReadStream(file).pipe(res);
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
  fs.createReadStream(file, { start, end }).pipe(res);
}));

/* ---------- Séries ---------- */

r.get('/series', asyncHandler(async (req, res) => {
  res.json((await listSeries({ q: req.query.q, sort: req.query.sort, limit: req.query.limit })).map(seriesCard));
}));

// GET /api/series/:key (nome ou imdbid) → temporadas + episódios
r.get('/series/:key', asyncHandler(async (req, res) => {
  const s = await getSeries(req.params.key);
  if (!s) throw new HttpError(404, 'Série não encontrada');
  res.json(s);
}));

export default r;
