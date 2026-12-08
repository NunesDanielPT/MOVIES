/** Rotas do utilizador autenticado: continuar a ver, a minha lista, pedidos */
import { Router } from 'express';
import { heartbeat } from '../lib/traffic.js';
import { pool } from '../db.js';
import { requireUser } from '../middleware/auth.js';
import { asyncHandler, HttpError, newId } from '../lib/util.js';
import { LITE_FIELDS, getSeries, listSeries } from '../lib/media.js';
import { searchTitles } from '../lib/imdb.js';
import { movieCard, seriesCard } from './public.js';
import { isRemoteId, remoteLiteMany, remoteSeriesCardsByKey } from '../lib/mesh.js';
import { who, listProfiles, createProfile, updateProfile, deleteProfile, COLORS, ICONS, MAX_PROFILES } from '../lib/profiles.js';
import { getUser } from '../lib/users.js';

const r = Router();
r.use('/me', requireUser);
r.use('/requests', requireUser);

/* ---------- Perfis ("Quem está a ver?") ---------- */
r.get('/me/profiles', asyncHandler(async (req, res) => {
  const u = await getUser(req.user.sub);
  if (!u) throw new HttpError(404, 'Conta não encontrada');
  res.json({ profiles: await listProfiles(u), colors: COLORS, icons: ICONS, max: MAX_PROFILES });
}));
r.post('/me/profiles', asyncHandler(async (req, res) => res.status(201).json(await createProfile(req.user.sub, req.body || {}))));
r.put('/me/profiles/:id', asyncHandler(async (req, res) => res.json(await updateProfile(req.user.sub, req.params.id, req.body || {}))));
r.delete('/me/profiles/:id', asyncHandler(async (req, res) => res.json(await deleteProfile(req.user.sub, req.params.id))));

const LITE_SQL = LITE_FIELDS.map((f) => `m.${f}`).join(', ') + ', m.image IS NOT NULL AS has_image';

// grava a posição de visualização (chamado pelo player a cada ~10 s)
r.put('/me/progress/:mediaId', asyncHandler(async (req, res) => {
  heartbeat(req, req.params.mediaId); // o player continua aberto → o ecrã continua ocupado
  const position = Math.max(0, Math.round(Number(req.body?.position) || 0));
  const duration = Math.max(0, Math.round(Number(req.body?.duration) || 0));
  await pool.query(
    `INSERT INTO watch_progress (user_id, media_id, position, duration) VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE position = VALUES(position), duration = VALUES(duration)`,
    [await who(req), req.params.mediaId, position, duration]
  );
  res.json({ ok: true });
}));

r.get('/me/progress/:mediaId', asyncHandler(async (req, res) => {
  const [rows] = await pool.query('SELECT position, duration FROM watch_progress WHERE user_id = ? AND media_id = ?', [await who(req), req.params.mediaId]);
  res.json(rows[0] || { position: 0, duration: 0 });
}));

// progresso de todos os episódios de uma série (para as barras na lista de episódios)
r.get('/me/progress', asyncHandler(async (req, res) => {
  const ids = String(req.query.ids || '').split(',').filter(Boolean).slice(0, 500);
  if (!ids.length) return res.json({});
  const [rows] = await pool.query('SELECT media_id, position, duration FROM watch_progress WHERE user_id = ? AND media_id IN (?)', [await who(req), ids]);
  res.json(Object.fromEntries(rows.map((x) => [x.media_id, { position: x.position, duration: x.duration }])));
}));

// "Continuar a ver": iniciados e não terminados; nas séries, só o episódio mais recente
r.get('/me/continue', asyncHandler(async (req, res) => {
  const [rows] = await pool.query(
    `SELECT ${LITE_SQL}, w.position, w.duration, w.updated_at
       FROM watch_progress w JOIN media m ON m.id = w.media_id
      WHERE w.user_id = ? AND w.position > 20 AND (w.duration = 0 OR w.position < w.duration * 0.93)
      ORDER BY w.updated_at DESC LIMIT 60`,
    [await who(req)]
  );
  // títulos da rede (APIMesh) — aparecem como os outros
  const [remoteProg] = await pool.query(
    `SELECT media_id, position, duration, updated_at FROM watch_progress
      WHERE user_id = ? AND position > 20 AND (duration = 0 OR position < duration * 0.93) AND CHAR_LENGTH(media_id) <> 24
      ORDER BY updated_at DESC LIMIT 40`,
    [await who(req)]
  );
  const remoteIds = remoteProg.map((x) => x.media_id).filter(isRemoteId);
  if (remoteIds.length) {
    const found = await remoteLiteMany(remoteIds).catch(() => ({}));
    for (const x of remoteProg) {
      const m = found[x.media_id];
      if (m) rows.push({ ...m, has_image: m.has_image, position: x.position, duration: x.duration, updated_at: x.updated_at });
    }
    rows.sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at));
  }
  const seen = new Set();
  const out = [];
  for (const m of rows) {
    const key = m.type === 'series' ? `s:${m.series_key || m.name}` : `m:${m.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      ...movieCard({ ...m, has_image: !!m.has_image }),
      kind: m.type === 'series' ? 'episode' : 'movie',
      key,
      name: m.name,
      series_key: m.series_key,
      season: m.season,
      episode: m.episode,
      position: m.position,
      duration: m.duration,
    });
  }
  res.json(out.slice(0, 20));
}));

r.delete('/me/continue/:mediaId', asyncHandler(async (req, res) => {
  await pool.query('DELETE FROM watch_progress WHERE user_id = ? AND media_id = ?', [await who(req), req.params.mediaId]);
  res.json({ ok: true });
}));

/* ---------- A minha lista (chaves "m:<id>" ou "s:<nome da série>") ---------- */

r.get('/me/list', asyncHandler(async (req, res) => {
  const [keys] = await pool.query('SELECT item_key FROM my_list WHERE user_id = ? ORDER BY created_at DESC', [await who(req)]);
  const movieIds = keys.filter((k) => k.item_key.startsWith('m:')).map((k) => k.item_key.slice(2));
  const seriesNames = new Set(keys.filter((k) => k.item_key.startsWith('s:')).map((k) => k.item_key.slice(2)));
  const byKey = {};
  if (movieIds.length) {
    const [mv] = await pool.query(`SELECT ${LITE_SQL} FROM media m WHERE m.id IN (?)`, [movieIds]);
    mv.forEach((m) => { byKey[`m:${m.id}`] = movieCard({ ...m, has_image: !!m.has_image }); });
  }
  if (seriesNames.size) {
    (await listSeries({ limit: 1000 })).filter((s) => seriesNames.has(s.name)).forEach((s) => { byKey[`s:${s.name}`] = seriesCard(s); });
  }
  // títulos da rede (APIMesh)
  const remoteMovieIds = movieIds.filter((id) => isRemoteId(id) && !byKey[`m:${id}`]);
  if (remoteMovieIds.length) {
    const found = await remoteLiteMany(remoteMovieIds).catch(() => ({}));
    for (const [id, m] of Object.entries(found)) byKey[`m:${id}`] = movieCard({ ...m, has_image: m.has_image });
  }
  const remoteSeriesKeys = [...seriesNames].filter((k) => isRemoteId(k));
  if (remoteSeriesKeys.length) {
    const cards = await remoteSeriesCardsByKey(remoteSeriesKeys).catch(() => ({}));
    for (const [k, c] of Object.entries(cards)) { const { imdbid: _i, ...card } = c; byKey[`s:${k}`] = card; }
  }
  res.json(keys.map((k) => byKey[k.item_key]).filter(Boolean));
}));

r.get('/me/list/keys', asyncHandler(async (req, res) => {
  const [keys] = await pool.query('SELECT item_key FROM my_list WHERE user_id = ?', [await who(req)]);
  res.json(keys.map((k) => k.item_key));
}));

r.post('/me/list', asyncHandler(async (req, res) => {
  const key = String(req.body?.key || '');
  if (!/^[ms]:.+/.test(key)) throw new HttpError(400, 'Chave inválida');
  await pool.query('INSERT IGNORE INTO my_list (user_id, item_key) VALUES (?, ?)', [await who(req), key.slice(0, 300)]);
  res.json({ ok: true });
}));

r.delete('/me/list', asyncHandler(async (req, res) => {
  await pool.query('DELETE FROM my_list WHERE user_id = ? AND item_key = ?', [await who(req), String(req.query.key || '')]);
  res.json({ ok: true });
}));

/* ---------- Pedidos ---------- */

// pesquisa no IMDb (OMDb) para pedir um título; indica se já existe na biblioteca
r.get('/requests/search', asyncHandler(async (req, res) => {
  const results = await searchTitles(String(req.query.q || ''), { type: req.query.type });
  const ids = results.map((x) => x.imdbid);
  let have = new Set();
  if (ids.length) {
    const [rows] = await pool.query('SELECT DISTINCT imdbid FROM media WHERE imdbid IN (?)', [ids]);
    have = new Set(rows.map((x) => x.imdbid));
  }
  const [reqs] = ids.length ? await pool.query('SELECT imdbid, status FROM requests WHERE imdbid IN (?)', [ids]) : [[]];
  const reqMap = Object.fromEntries(reqs.map((x) => [x.imdbid, x.status]));
  res.json(results.map((x) => ({ ...x, available: have.has(x.imdbid), requested: reqMap[x.imdbid] || null })));
}));

r.post('/requests', asyncHandler(async (req, res) => {
  const { imdbid, title, year, type, poster, note } = req.body || {};
  if (!title) throw new HttpError(400, 'Título em falta');
  if (imdbid) {
    const [ex] = await pool.query("SELECT id FROM requests WHERE imdbid = ? AND status IN ('pending','approved')", [imdbid]);
    if (ex.length) throw new HttpError(409, 'Esse título já foi pedido');
  }
  const id = newId();
  await pool.query(
    'INSERT INTO requests (id, user_id, imdbid, title, year, type, poster, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [id, req.user.sub, imdbid || null, title, year || null, type === 'series' ? 'series' : 'movies', poster || null, note || null]
  );
  res.status(201).json({ id });
}));

r.get('/me/requests', asyncHandler(async (req, res) => {
  const [rows] = await pool.query('SELECT * FROM requests WHERE user_id = ? ORDER BY created_at DESC', [req.user.sub]);
  res.json(rows);
}));

r.delete('/me/requests/:id', asyncHandler(async (req, res) => {
  await pool.query("DELETE FROM requests WHERE id = ? AND user_id = ? AND status = 'pending'", [req.params.id, req.user.sub]);
  res.json({ ok: true });
}));

export { getSeries };
export default r;
