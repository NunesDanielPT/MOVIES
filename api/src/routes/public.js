/** Rotas do catálogo (front-end). Protegidas por login se "require_login" estiver ligado. */
import { Router } from 'express';
import { pool } from '../db.js';
import { viewer } from '../middleware/auth.js';
import { asyncHandler, HttpError } from '../lib/util.js';
import { serveImage, serveSubtitle, serveStream } from '../lib/serve.js';
import { titleDetails } from '../lib/imdbDetails.js';
import { tmdbExtras, mergeTmdb } from '../lib/tmdb.js';
import { thumbsInfo, serveThumbs } from '../lib/thumbs.js';
import { isRemoteId, remoteLite, remoteImage, remoteSubtitle, remoteStream, remoteSeries, remoteMediaInfo, remoteMerged, remoteSearch } from '../lib/mesh.js';
import { listMedia, getMedia, getMediaLite, toPublic, addHit, listSeries, getSeries, LITE_FIELDS } from '../lib/media.js';
import { searchSubtitles, fetchSubtitle } from '../lib/opensubs.js';
import { S } from '../settings.js';
import { beginStream, stopStream } from '../lib/traffic.js';
import { mediaToken } from '../lib/security.js';
import { cached, CATALOG_TTL } from '../lib/cache.js';
import { personalRows, genrePt, genresOf } from '../lib/recs.js';
import { who } from '../lib/profiles.js';
import { appsInfo } from '../lib/apps.js';
import { publicTracks, trackData } from '../lib/subtracks.js';

const r = Router();
r.use(['/media', '/series', '/home', '/browse', '/search', '/title', '/play'], viewer);

// links das apps Android (sempre a última versão) — menu do site e painel
r.get('/apps', asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'public, max-age=600').json({ apps: await appsInfo() });
}));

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

/* ---------- títulos da rede (APIMesh) misturados com os locais ---------- */

/** o que já existe localmente (para não mostrar duplicados vindos da rede) */
export async function localKeys() {
  const [rows] = await pool.query("SELECT DISTINCT imdbid, LOWER(name) AS name, type FROM media");
  return {
    imdb: new Set(rows.filter((r) => r.imdbid).map((r) => r.imdbid)),
    series: new Set(rows.filter((r) => r.type === 'series').map((r) => r.name)),
  };
}

const rating = (c) => parseFloat(String(c.imdbrating || '').split('/')[0]) || 0;
const SORTS = {
  recent: (a, b) => new Date(b.added) - new Date(a.added),
  hits: (a, b) => (b.hits || 0) - (a.hits || 0),
  name: (a, b) => String(a.title).localeCompare(String(b.title), 'pt'),
  year: (a, b) => (b.year || 0) - (a.year || 0) || String(a.title).localeCompare(String(b.title), 'pt'),
  rating: (a, b) => rating(b) - rating(a),
};
const hasGenre = (genre) => (c) => !genre || (c.genre || '').toLowerCase().includes(String(genre).toLowerCase());
// o cartão vai para o site sem dados internos
const clean = ({ imdbid: _i, ...c }) => c;

async function withRemote() {
  try { return await remoteMerged(await localKeys()); } catch { return { movies: [], series: [] }; }
}

/* ---------- Home ---------- */

r.get('/home', asyncHandler(async (req, res) => {
  const { all, ...home } = await cached('catalog:home', CATALOG_TTL, buildHome);
  if (!req.user || req.user.scoped) return res.set('X-Cache-TTL', String(CATALOG_TTL)).json(home);
  // com sessão: sugestões feitas para este utilizador (não vão para a cache)
  let personal = { rows: [], topGenres: [] };
  try { personal = await personalRows(await who(req), all); } catch (e) { console.warn('[recs]', e.message); }
  const rows = [...home.rows];
  const at = Math.max(0, rows.findIndex((r) => r.key === 'recent'));
  const [foryou, ...more] = personal.rows.map((row) => ({ ...row, items: row.items.map(clean) }));
  if (foryou) rows.splice(at, 0, foryou);                       // "Sugeridos para ti" antes dos recentes
  const after = rows.findIndex((r) => r.key === 'top');
  if (more.length) rows.splice(after >= 0 ? after + 1 : rows.length, 0, ...more); // "Porque viste…" depois dos mais vistos
  res.set('Cache-Control', 'private, no-store').json({ ...home, rows });
}));

async function buildHome() {
  const [recentLocal, topLocal, ratedLocal, seriesLocal, remote, allMovies, allSeries] = await Promise.all([
    movies('creation_date DESC', 30),
    movies('hits DESC, creation_date DESC', 30, 'AND hits > 0'),
    movies("CAST(SUBSTRING_INDEX(imdbrating, '/', 1) AS DECIMAL(3,1)) DESC", 30, 'AND imdbrating IS NOT NULL'),
    listSeries({ sort: 'recent', limit: 60 }),
    withRemote(),
    movies('creation_date DESC', 100000),
    listSeries({ sort: 'recent', limit: 100000 }),
  ]);
  const recentMovies = [...recentLocal, ...remote.movies].sort(SORTS.recent).slice(0, 30);
  const topMovies = [...topLocal, ...remote.movies.filter((c) => c.hits > 0)].sort(SORTS.hits).slice(0, 30);
  const ratedMovies = [...ratedLocal, ...remote.movies.filter((c) => rating(c) > 0)].sort(SORTS.rating).slice(0, 30);
  const seriesCards = [...seriesLocal.map(seriesCard), ...remote.series].sort(SORTS.recent).slice(0, 60);

  const recent = [...recentMovies, ...seriesCards].sort(SORTS.recent).slice(0, 30);
  const top = [...topMovies, ...seriesCards.filter((x) => x.hits > 0)].sort(SORTS.hits).slice(0, 20);

  // hero: títulos com imagem, preferindo os mais recentes/bem avaliados
  const heroPool = [...recent.slice(0, 10), ...ratedMovies.slice(0, 6)].filter((c) => c.image_id);
  const seen = new Set();
  const hero = heroPool.filter((c) => !seen.has(c.key) && seen.add(c.key)).slice(0, 6);

  // todo o catálogo (para as linhas por género e para as sugestões de cada utilizador)
  const seenAll = new Set();
  const all = [...allMovies, ...allSeries.map(seriesCard), ...remote.movies, ...remote.series]
    .filter((c) => !seenAll.has(c.key) && seenAll.add(c.key));

  // uma linha por cada género que existe na biblioteca (um título entra em todos os seus géneros)
  const byGenre = {};
  for (const c of all) for (const g of genresOf(c)) (byGenre[g] ||= []).push(c);
  const genreRows = Object.entries(byGenre)
    .sort((a, b) => b[1].length - a[1].length || genrePt(a[0]).localeCompare(genrePt(b[0]), 'pt'))
    .map(([g, items]) => ({
      key: `genre:${g}`,
      title: genrePt(g),
      genre: g,
      items: [...items].sort((a, b) => rating(b) - rating(a) || SORTS.recent(a, b)).slice(0, 40),
    }));

  const rows = [
    { key: 'recent', title: 'Adicionados recentemente', items: recent },
    { key: 'top', title: 'Mais vistos', items: top, ranked: true },
    { key: 'movies', title: 'Filmes', items: recentMovies, link: '/filmes' },
    { key: 'series', title: 'Séries', items: seriesCards.slice(0, 30), link: '/series' },
    { key: 'rated', title: 'Melhor avaliados no IMDb', items: ratedMovies },
    ...genreRows,
  ].filter((row) => row.items.length).map((row) => ({ ...row, items: row.items.map(clean) }));

  return { hero: hero.map(clean), rows, all };
}

/* ---------- Navegar / pesquisar ---------- */

// GET /api/browse?type=movies|series&sort=recent|hits|name|year|rating&genre=
r.get('/browse', asyncHandler(async (req, res) => {
  const { type = 'movies', sort = 'recent', genre = '' } = req.query;
  const key = `catalog:browse:${type === 'series' ? 'series' : 'movies'}:${SORTS[sort] ? sort : 'recent'}:${String(genre).toLowerCase()}`;
  res.json(await cached(key, CATALOG_TTL, () => buildBrowse(type, sort, genre)));
}));

async function buildBrowse(type, sort, genre) {
  const cmp = SORTS[sort] || SORTS.recent;
  const remote = await withRemote();
  if (type === 'series') {
    const local = (await listSeries({ sort: sort === 'rating' ? 'recent' : sort, limit: 1000 })).map(seriesCard);
    return [...local, ...remote.series].filter(hasGenre(genre)).sort(cmp).map(clean);
  }
  const order = {
    recent: 'creation_date DESC', hits: 'hits DESC', name: 'name ASC', year: 'year DESC, name ASC',
    rating: "CAST(SUBSTRING_INDEX(imdbrating, '/', 1) AS DECIMAL(3,1)) DESC",
  }[sort] || 'creation_date DESC';
  const local = await movies(order, 2000, genre ? 'AND genre LIKE ?' : '', genre ? [`%${genre}%`] : []);
  return [...local, ...remote.movies.filter(hasGenre(genre))].sort(cmp).map(clean);
}

r.get('/search', asyncHandler(async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (!q) return res.json([]);
  res.json(await cached(`catalog:search:${q.toLowerCase()}`, CATALOG_TTL, async () => {
  const [mv, sr, keys] = await Promise.all([
    movies('hits DESC, name ASC', 60, 'AND (name LIKE ? OR genre LIKE ?)', [`%${q}%`, `%${q}%`]),
    listSeries({ q, limit: 40 }),
    localKeys(),
  ]);
  const remote = await remoteSearch(q, keys).catch(() => []);
  return [...sr.map(seriesCard), ...mv, ...remote].map(clean);
  }));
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
  if (isRemoteId(req.params.id)) return res.json(await remoteLite(req.params.id));
  if (req.query.lite) {
    const m = await getMediaLite(req.params.id);
    if (!m) throw new HttpError(404, 'Não encontrado');
    // faixas de legenda (padrão + outras línguas), para o menu do leitor
    return res.json({ ...m, subtitles: await publicTracks(m.id) });
  }
  const m = await getMedia(req.params.id);
  if (!m) throw new HttpError(404, 'Não encontrado');
  res.json(toPublic(m));
}));

r.get('/media/:id/image', asyncHandler(async (req, res) => {
  if (isRemoteId(req.params.id)) return remoteImage(req.params.id, req, res);
  await serveImage(req.params.id, res);
}));

r.get('/media/:id/subtitle.vtt', asyncHandler(async (req, res) => {
  if (isRemoteId(req.params.id)) return remoteSubtitle(req.params.id, req, res);
  await serveSubtitle(req.params.id, res);
}));

// legenda noutra língua (as que estão além da padrão)
r.get('/media/:id/subtitle/:sid.vtt', asyncHandler(async (req, res) => {
  if (isRemoteId(req.params.id)) throw new HttpError(404, 'Sem legenda');
  const d = await trackData(req.params.id, req.params.sid);
  if (!d) throw new HttpError(404, 'Sem legenda');
  res.set('Cache-Control', 'private, max-age=300').type('text/vtt; charset=utf-8').send(Buffer.from(String(d).split(',')[1] || '', 'base64'));
}));

// miniaturas da barra de tempo do leitor (geradas na 1.ª vez, em segundo plano)
r.get('/media/:id/thumbs', asyncHandler(async (req, res) => {
  if (isRemoteId(req.params.id)) return res.json({ off: true });
  res.set('Cache-Control', 'no-store').json(await thumbsInfo(req.params.id));
}));
r.get('/media/:id/thumbs.jpg', asyncHandler(async (req, res) => {
  if (isRemoteId(req.params.id)) throw new HttpError(404, 'Sem miniaturas');
  await serveThumbs(req.params.id, res);
}));

// legendas online (OpenSubtitles) para o player
// GET /api/media/:id/subtitles → { stored: bool, online: [...] }
r.get('/media/:id/subtitles', asyncHandler(async (req, res) => {
  let m;
  if (isRemoteId(req.params.id)) m = await remoteMediaInfo(req.params.id);
  else [[m]] = await pool.query('SELECT imdbid, type, season, episode, subtitle IS NOT NULL AS has_sub FROM media WHERE id = ?', [req.params.id]);
  if (!m) throw new HttpError(404, 'Não encontrado');
  let online = [];
  let error = null;
  // só o administrador escolhe legendas online: os clientes veem a legenda da biblioteca (afinada no painel)
  if (req.user?.role !== 'admin') return res.json({ stored: !!m.has_sub, online: [], error: null, languages: [] });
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
  if (req.user?.role !== 'admin') throw new HttpError(403, 'Só a legenda da biblioteca está disponível');
  let m;
  if (isRemoteId(req.params.id)) m = await remoteMediaInfo(req.params.id);
  else [[m]] = await pool.query('SELECT imdbid, type, season, episode FROM media WHERE id = ?', [req.params.id]);
  if (!m?.imdbid) throw new HttpError(404, 'Não encontrado');
  const lang = /^[a-z]{3}$/.test(String(req.query.lang || '')) ? req.query.lang : null;
  const list = await searchSubtitles({ imdbid: m.imdbid, season: m.type === 'series' ? m.season : null, episode: m.type === 'series' ? m.episode : null, lang });
  const item = list.find((x) => x.id === req.params.subId);
  if (!item) throw new HttpError(404, 'Legenda não encontrada');
  const { vtt } = await fetchSubtitle(item);
  res.set({ 'Content-Type': 'text/vtt; charset=utf-8', 'Cache-Control': 'private, max-age=86400' }).send(vtt);
}));

r.post('/media/:id/hit', asyncHandler(async (req, res) => {
  if (isRemoteId(req.params.id)) return res.json({ ok: true });
  await addHit(req.params.id);
  res.json({ ok: true });
}));

// vídeo com suporte a Range (seek)
r.get('/media/:id/stream', asyncHandler(async (req, res) => {
  req._stream = await beginStream(req, req.params.id);
  if (isRemoteId(req.params.id)) return remoteStream(req.params.id, req, res);
  await serveStream(req.params.id, req, res);
}));

/**
 * POST /api/play/:id → antes de abrir o player: verifica ecrãs/teto e devolve como pedir o vídeo.
 * Com "links protegidos" ligado devolve query=st=… (link só para este título, preso ao dispositivo, expira).
 * Sem isso devolve query=null e o cliente usa o ?t= de sempre.
 */
r.post('/play/:id', asyncHandler(async (req, res) => {
  const id = req.params.id;
  if (!/^[\w.-]{8,96}$/.test(id)) throw new HttpError(400, 'Título inválido');
  await beginStream(req, id);
  const secure = S.security.secureLinks && req.user && !req.user.scoped;
  res.json({
    secure: !!secure,
    query: secure ? `st=${mediaToken(req.user, id)}` : null,
    expires_in: secure ? S.security.linkHours * 3600 : null,
  });
}));

// o player fechou → liberta o ecrã para outro dispositivo
r.post('/play/:id/stop', asyncHandler(async (req, res) => {
  stopStream(req, req.params.id);
  res.json({ ok: true });
}));

/* ---------- Ficha do IMDb (detalhe tipo Netflix) ---------- */

// GET /api/title/tt1234567?type=movies|series → sinopse, elenco, realização, trailer, episódios…
r.get('/title/:imdbid', asyncHandler(async (req, res) => {
  const [base, extra] = await Promise.all([titleDetails(req.params.imdbid, { type: req.query.type }), tmdbExtras(req.params.imdbid, req.query.type)]);
  if (!base) throw new HttpError(400, 'IMDb ID inválido');
  const d = mergeTmdb(base, extra);
  res.set('Cache-Control', 'private, max-age=600').json(d);
}));

/* ---------- Séries ---------- */

r.get('/series', asyncHandler(async (req, res) => {
  const { q = '', sort = '', limit = '' } = req.query;
  res.json(await cached(`catalog:series:${String(q).toLowerCase()}:${sort}:${limit}`, CATALOG_TTL,
    async () => (await listSeries({ q: q || undefined, sort: sort || undefined, limit: limit || undefined })).map(seriesCard)));
}));

// GET /api/series/:key (nome ou imdbid) → temporadas + episódios
r.get('/series/:key', asyncHandler(async (req, res) => {
  if (isRemoteId(req.params.key)) return res.json(await remoteSeries(req.params.key));
  const s = await cached(`catalog:serie:${String(req.params.key).toLowerCase()}`, CATALOG_TTL, async () => (await getSeries(req.params.key)) || null);
  if (!s) throw new HttpError(404, 'Série não encontrada');
  res.json(s);
}));

export default r;
