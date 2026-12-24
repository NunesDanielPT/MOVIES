/**
 * APIMesh — rede entre várias instalações do MOVIESFLIX para partilhar filmes e séries.
 *
 *  Partilhar (servidor):  geras um token em Admin → APIMesh e dás à outra pessoa
 *                         (com o endereço da tua API). Ela vê o teu catálogo e vê os vídeos
 *                         através dos endpoints /api/mesh/* — só com um token válido.
 *  Ver (cliente):         acrescentas o endereço + token de outro servidor. A tua API vai
 *                         buscar o catálogo dele (cache de 10 min) e mostra-o no teu site.
 *                         Imagens, legendas e vídeo passam pela tua API (proxy), por isso o
 *                         token nunca chega ao browser dos teus utilizadores.
 *
 * No site os títulos da rede aparecem misturados com os locais, sem indicação da origem:
 *   id de um título remoto = <id do servidor (8 hex)><id do título no servidor (24 hex)> → 32 hex
 *   chave de uma série remota = rs.<id do servidor>.<nome>  (só usada nos pedidos à API)
 * Só se partilha o catálogo local de cada servidor (não há reencaminhamento entre redes).
 */
import crypto from 'node:crypto';
import axios from 'axios';
import { pipeOut } from './traffic.js';
import { pool } from '../db.js';
import { S } from '../settings.js';
import { HttpError } from './util.js';
import { instrumentAxios } from './httplog.js';
import { LITE_FIELDS } from './media.js';

export const MESH_VERSION = 1;
const CATALOG_TTL = Number(process.env.MESH_CACHE_MINUTES || 10) * 60 * 1000;
const http = axios.create({ timeout: 15000, headers: { 'User-Agent': 'Mozilla/5.0' }, maxRedirects: 3 });
instrumentAxios(http, 'mesh');

const sha = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
const REMOTE_MEDIA_RE = /^([a-f0-9]{8})([a-f0-9]{24})$/i;
const REMOTE_SERIES_RE = /^rs\.([a-f0-9]{8})\.(.+)$/;
export const isRemoteId = (id) => REMOTE_MEDIA_RE.test(String(id || '')) || REMOTE_SERIES_RE.test(String(id || ''));
const remoteId = (peerId, id) => `${peerId}${String(id).toLowerCase()}`;
const remoteSeriesKey = (peerId, name) => `rs.${peerId}.${name}`;
const parseRemote = (rid) => {
  const s = String(rid || '');
  let m = s.match(REMOTE_MEDIA_RE);
  if (m) return { peerId: m[1].toLowerCase(), id: m[2].toLowerCase() };
  m = s.match(REMOTE_SERIES_RE);
  return m ? { peerId: m[1], id: m[2] } : {};
};

/* ================= tokens (quem pode ver o meu catálogo) ================= */

export async function listTokens() {
  const [rows] = await pool.query('SELECT id, label, token_prefix, allow_stream, allow_edit, allow_download, created_by, created_at, last_used_at, last_ip, last_server, uses, revoked FROM mesh_tokens ORDER BY created_at DESC');
  return rows.map((r) => ({ ...r, allow_stream: !!r.allow_stream, allow_edit: !!r.allow_edit, allow_download: !!r.allow_download, revoked: !!r.revoked }));
}

export async function createToken({ label, allowStream = true, allowEdit = false, allowDownload = false, by }) {
  const name = String(label || '').trim().slice(0, 120);
  if (!name) throw new HttpError(400, 'Dá um nome ao token (ex.: o nome da pessoa ou do servidor)');
  const token = `mfx_${crypto.randomBytes(24).toString('hex')}`;
  const id = crypto.randomBytes(12).toString('hex');
  await pool.query('INSERT INTO mesh_tokens (id, label, token_hash, token_prefix, allow_stream, allow_edit, allow_download, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [id, name, sha(token), token.slice(0, 12), allowStream ? 1 : 0, allowEdit ? 1 : 0, allowDownload ? 1 : 0, by || null]);
  return { id, label: name, token };
}

export async function updateToken(id, { revoked, allowStream, allowEdit, allowDownload, label }) {
  const sets = [];
  const args = [];
  if (allowEdit !== undefined) { sets.push('allow_edit = ?'); args.push(allowEdit ? 1 : 0); }
  if (allowDownload !== undefined) { sets.push('allow_download = ?'); args.push(allowDownload ? 1 : 0); }
  if (revoked !== undefined) { sets.push('revoked = ?'); args.push(revoked ? 1 : 0); }
  if (allowStream !== undefined) { sets.push('allow_stream = ?'); args.push(allowStream ? 1 : 0); }
  if (label) { sets.push('label = ?'); args.push(String(label).slice(0, 120)); }
  if (!sets.length) return;
  const [r] = await pool.query(`UPDATE mesh_tokens SET ${sets.join(', ')} WHERE id = ?`, [...args, id]);
  if (!r.affectedRows) throw new HttpError(404, 'Token não encontrado');
}

export async function deleteToken(id) {
  const [r] = await pool.query('DELETE FROM mesh_tokens WHERE id = ?', [id]);
  if (!r.affectedRows) throw new HttpError(404, 'Token não encontrado');
}

const lastTouch = new Map();
/** middleware dos endpoints /api/mesh/*: valida o token de outro servidor */
export async function meshAuth(req, res, next) {
  try {
    if (!S.mesh?.enabled) throw new HttpError(403, 'Este servidor não está a partilhar no APIMesh');
    const h = req.headers.authorization || '';
    const token = (h.startsWith('Bearer ') ? h.slice(7) : '') || req.headers['x-mesh-token'] || req.query.mt;
    if (!token || !String(token).startsWith('mfx_')) throw new HttpError(401, 'Token do APIMesh em falta');
    const [[row]] = await pool.query('SELECT id, label, allow_stream, allow_edit, allow_download, revoked FROM mesh_tokens WHERE token_hash = ?', [sha(token)]);
    if (!row || row.revoked) throw new HttpError(401, 'Token do APIMesh inválido ou revogado');
    req.meshToken = { id: row.id, label: row.label, allowStream: !!row.allow_stream, allowEdit: !!row.allow_edit, allowDownload: !!row.allow_download };
    // regista o uso (no máximo uma vez por minuto por token, para não escrever a cada pedaço de vídeo)
    if (Date.now() - (lastTouch.get(row.id) || 0) > 60000) {
      lastTouch.set(row.id, Date.now());
      const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').toString().split(',')[0].trim();
      pool.query('UPDATE mesh_tokens SET last_used_at = NOW(), last_ip = ?, last_server = ?, uses = uses + 1 WHERE id = ?',
        [ip.slice(0, 64), String(req.headers['x-mesh-server'] || '').slice(0, 255) || null, row.id]).catch(() => {});
    }
    next();
  } catch (e) { next(e); }
}

/** catálogo local que se partilha (só títulos deste servidor) */
export async function localCatalog() {
  const [rows] = await pool.query(`SELECT ${LITE_FIELDS.join(', ')}, image IS NOT NULL AS has_image, subtitle IS NOT NULL AS has_subtitle FROM media ORDER BY creation_date DESC LIMIT 20000`);
  return rows.map(({ disk: _d, ...r }) => ({ ...r, has_image: !!r.has_image, has_subtitle: !!r.has_subtitle }));
}

export async function localInfo() {
  const [[c]] = await pool.query("SELECT SUM(type = 'movies') AS movies, COUNT(DISTINCT CASE WHEN type = 'series' THEN name END) AS series, SUM(type = 'series') AS episodes FROM media");
  return {
    app: 'MOVIESFLIX', mesh: MESH_VERSION, name: S.mesh?.name || S.siteName,
    movies: Number(c.movies) || 0, series: Number(c.series) || 0, episodes: Number(c.episodes) || 0,
  };
}

/* ================= servidores ligados (de quem vejo o catálogo) ================= */

/** "api.dominio.pt", "https://api.dominio.pt", ".../api" → "https://api.dominio.pt/api" */
export function normalizeUrl(u) {
  let url = String(u || '').trim().replace(/\/+$/, '');
  if (!url) throw new HttpError(400, 'Falta o endereço da API do outro servidor');
  if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
  try { new URL(url); } catch { throw new HttpError(400, `Endereço inválido: ${u}`); }
  return /\/api$/.test(url) ? url : `${url}/api`;
}

/** convite "mfx1:<base64 de {url, token, name}>" → { url, token, name } */
export function parseInvite(s) {
  const str = String(s || '').trim();
  if (!str.startsWith('mfx1:')) return null;
  try {
    const j = JSON.parse(Buffer.from(str.slice(5), 'base64url').toString('utf8'));
    return { url: j.u, token: j.t, name: j.n };
  } catch { throw new HttpError(400, 'Convite inválido'); }
}
export const makeInvite = ({ url, token, name }) => `mfx1:${Buffer.from(JSON.stringify({ u: url, t: token, n: name })).toString('base64url')}`;

const peerHeaders = (peer) => ({ Authorization: `Bearer ${peer.token}`, 'X-Mesh-Server': S.mesh?.name || S.siteName || 'MOVIESFLIX' });

function peerError(e, peer) {
  const st = e.response?.status;
  const msg = e.response?.data?.error;
  if (st === 401) return `Token recusado pelo servidor${msg ? ` (${msg})` : ''}`;
  if (st === 403) return msg || 'O servidor não está a partilhar';
  if (st === 404) return `Não é uma API MOVIESFLIX com APIMesh (404 em ${peer.url}/mesh/info)`;
  if (st) return `${st}${msg ? ` — ${msg}` : ''}`;
  if (/ENOTFOUND|EAI_AGAIN/.test(e.code)) return `O endereço não resolve (${e.code})`;
  if (e.code === 'ECONNREFUSED') return 'Ligação recusada';
  if (/ETIMEDOUT|ECONNABORTED/.test(e.code)) return 'Sem resposta (timeout)';
  return e.message;
}

/** testa url+token antes de guardar */
export async function testPeer({ url, token }) {
  const base = normalizeUrl(url);
  if (!String(token || '').startsWith('mfx_')) throw new HttpError(400, 'O token tem de começar por mfx_');
  const t0 = Date.now();
  try {
    const { data } = await http.get(`${base}/mesh/info`, { headers: peerHeaders({ token }) });
    if (data?.app !== 'MOVIESFLIX') throw new Error('A resposta não é de uma API MOVIESFLIX');
    return { ok: true, url: base, latency: Date.now() - t0, info: data };
  } catch (e) {
    return { ok: false, url: base, latency: Date.now() - t0, error: peerError(e, { url: base }) };
  }
}

export async function listPeers({ withToken = false } = {}) {
  const [rows] = await pool.query('SELECT * FROM mesh_peers ORDER BY created_at');
  return rows.map((p) => ({ ...p, enabled: !!p.enabled, can_edit: !!p.can_edit, can_download: !!p.can_download, token: withToken ? p.token : `${p.token.slice(0, 12)}…` }));
}

async function getPeer(id) {
  const [[p]] = await pool.query('SELECT * FROM mesh_peers WHERE id = ?', [id]);
  return p ? { ...p, enabled: !!p.enabled } : null;
}

export async function addPeer({ url, token, name, invite }) {
  const inv = invite ? parseInvite(invite) : null;
  const u = inv?.url || url;
  const tk = String(inv?.token || token || '').trim();
  const test = await testPeer({ url: u, token: tk });
  if (!test.ok) throw new HttpError(400, `Não foi possível ligar: ${test.error}`);
  const [[dup]] = await pool.query('SELECT id FROM mesh_peers WHERE url = ?', [test.url]);
  if (dup) throw new HttpError(409, 'Esse servidor já está ligado');
  const id = crypto.randomBytes(4).toString('hex');
  const label = String(name || inv?.name || test.info.name || new URL(test.url).hostname).slice(0, 120);
  await pool.query(
    'INSERT INTO mesh_peers (id, name, url, token, remote_name, remote_version, status, last_checked, latency_ms, movies, series, episodes, can_edit) VALUES (?, ?, ?, ?, ?, ?, ?, NOW(), ?, ?, ?, ?, ?)',
    [id, label, test.url, tk, test.info.name, String(test.info.mesh), 'ok', test.latency, test.info.movies, test.info.series, test.info.episodes, test.info.edit ? 1 : 0],
  );
  cache.delete(id);
  return getPeer(id);
}

export async function updatePeer(id, b) {
  const p = await getPeer(id);
  if (!p) throw new HttpError(404, 'Servidor não encontrado');
  const next = { name: b.name ?? p.name, enabled: b.enabled ?? p.enabled, url: b.url ? normalizeUrl(b.url) : p.url, token: b.token ? String(b.token).trim() : p.token };
  if (b.url || b.token) {
    const t = await testPeer(next);
    if (!t.ok) throw new HttpError(400, `Não foi possível ligar: ${t.error}`);
  }
  await pool.query('UPDATE mesh_peers SET name = ?, enabled = ?, url = ?, token = ? WHERE id = ?', [String(next.name).slice(0, 120), next.enabled ? 1 : 0, next.url, next.token, id]);
  cache.delete(id);
  return getPeer(id);
}

export async function deletePeer(id) {
  const [r] = await pool.query('DELETE FROM mesh_peers WHERE id = ?', [id]);
  if (!r.affectedRows) throw new HttpError(404, 'Servidor não encontrado');
  cache.delete(id);
}

/** verifica um servidor e atualiza o estado guardado */
export async function checkPeer(id) {
  const p = await getPeer(id);
  if (!p) throw new HttpError(404, 'Servidor não encontrado');
  const t = await testPeer(p);
  await pool.query('UPDATE mesh_peers SET status = ?, last_error = ?, last_checked = NOW(), latency_ms = ?, remote_name = COALESCE(?, remote_name), remote_version = COALESCE(?, remote_version), movies = COALESCE(?, movies), series = COALESCE(?, series), episodes = COALESCE(?, episodes), can_edit = COALESCE(?, can_edit), can_download = COALESCE(?, can_download) WHERE id = ?',
    [t.ok ? 'ok' : 'error', t.ok ? null : String(t.error).slice(0, 1000), t.latency, t.info?.name || null, t.info ? String(t.info.mesh) : null, t.info?.movies ?? null, t.info?.series ?? null, t.info?.episodes ?? null, t.info ? (t.info.edit ? 1 : 0) : null, t.info ? (t.info.download ? 1 : 0) : null, id]);
  if (t.ok) cache.delete(id);
  return { ...t, peer: await getPeer(id) };
}

/* ================= catálogos remotos (cache) ================= */

const cache = new Map(); // peerId → { at, items, error }

async function peerCatalog(p) {
  const c = cache.get(p.id);
  if (c && Date.now() - c.at < CATALOG_TTL) return c;
  try {
    const { data } = await http.get(`${p.url}/mesh/catalog`, { headers: peerHeaders(p), timeout: 30000 });
    const items = (data.items || []).filter((m) => /^[a-f0-9]{24}$/i.test(String(m.id))).map((m) => ({ ...m, peer_id: p.id, peer_name: p.name, rid: remoteId(p.id, m.id) }));
    const entry = { at: Date.now(), items, error: null };
    cache.set(p.id, entry);
    pool.query("UPDATE mesh_peers SET status = 'ok', last_error = NULL, last_checked = NOW() WHERE id = ?", [p.id]).catch(() => {});
    return entry;
  } catch (e) {
    const entry = { at: Date.now() - CATALOG_TTL + 60000, items: c?.items || [], error: peerError(e, p) }; // tenta de novo daqui a 1 min
    cache.set(p.id, entry);
    pool.query("UPDATE mesh_peers SET status = 'error', last_error = ?, last_checked = NOW() WHERE id = ?", [entry.error.slice(0, 1000), p.id]).catch(() => {});
    return entry;
  }
}

async function activePeers() {
  if (!S.mesh?.showRemote) return [];
  const [rows] = await pool.query('SELECT * FROM mesh_peers WHERE enabled = 1 ORDER BY created_at');
  return rows;
}

export async function refreshPeerCatalog(id) {
  cache.delete(id);
  const p = await getPeer(id);
  if (!p) throw new HttpError(404, 'Servidor não encontrado');
  const c = await peerCatalog(p);
  return { items: c.items.length, error: c.error };
}

async function allRemote() {
  const peers = await activePeers();
  const lists = await Promise.all(peers.map((p) => peerCatalog(p).then((c) => c.items).catch(() => [])));
  return lists.flat();
}

/* ---------- cartões para o site (mesmo formato dos locais) ---------- */

const movieCard = (m) => ({
  kind: 'movie', key: `m:${m.rid}`, id: m.rid, title: m.name, year: m.year, imdbrating: m.imdbrating, genre: m.genre, plot: m.plot,
  hits: m.hits, image_id: m.has_image ? m.rid : null, added: m.creation_date, imdbid: m.imdbid || null,
});

function seriesCards(items) {
  const by = new Map();
  for (const m of items.filter((x) => x.type === 'series')) {
    const k = `${m.peer_id}|${m.name}`;
    if (!by.has(k)) by.set(k, []);
    by.get(k).push(m);
  }
  return [...by.values()].map((eps) => {
    eps.sort((a, b) => (a.season ?? 0) - (b.season ?? 0) || (a.episode ?? 0) - (b.episode ?? 0));
    const f = eps[0];
    const skey = remoteSeriesKey(f.peer_id, f.name);
    return {
      kind: 'series', key: `s:${skey}`, name: f.name, series_key: skey, title: f.name,
      year: Math.min(...eps.map((e) => e.year || 9999)) === 9999 ? null : Math.min(...eps.map((e) => e.year || 9999)),
      imdbrating: eps.find((e) => e.imdbrating)?.imdbrating || null, genre: eps.find((e) => e.genre)?.genre || null, plot: eps.find((e) => e.plot)?.plot || null,
      hits: eps.reduce((a, e) => a + (e.hits || 0), 0), seasons: new Set(eps.map((e) => e.season)).size, episodes: eps.length,
      image_id: eps.find((e) => e.has_image)?.rid || null, first_id: f.rid,
      added: eps.reduce((a, e) => (new Date(e.creation_date) > new Date(a) ? e.creation_date : a), f.creation_date),
      imdbid: eps.find((e) => e.imdbid)?.imdbid || null,
    };
  });
}

/**
 * Cartões da rede para juntar aos locais, sem duplicados:
 * ignora o que já existe localmente (mesmo IMDb ID, ou série com o mesmo nome)
 * e, entre servidores, fica com o primeiro.
 * local = { imdb: Set(imdbids locais), series: Set(nomes de séries locais em minúsculas) }
 */
export async function remoteMerged(local = { imdb: new Set(), series: new Set() }) {
  const items = await allRemote();
  const seenImdb = new Set(local.imdb);
  const movies = [];
  for (const c of items.filter((m) => m.type !== 'series').map(movieCard)) {
    const k = c.imdbid || `${String(c.title).toLowerCase()}|${c.year || ''}`;
    if (seenImdb.has(k)) continue;
    seenImdb.add(k);
    movies.push(c);
  }
  const seenSeries = new Set(local.series);
  const series = [];
  for (const c of seriesCards(items)) {
    const k = String(c.name).toLowerCase();
    if (seenSeries.has(k) || (c.imdbid && local.imdb.has(c.imdbid))) continue;
    seenSeries.add(k);
    series.push(c);
  }
  return { movies, series };
}

export async function remoteSearch(q, local) {
  const needle = String(q || '').toLowerCase();
  if (!needle) return [];
  const { movies, series } = await remoteMerged(local);
  const hit = (c) => `${c.title} ${c.genre || ''}`.toLowerCase().includes(needle);
  return [...series.filter(hit), ...movies.filter(hit)].slice(0, 60);
}

/* ---------- títulos remotos individuais ---------- */

async function resolveRemote(rid) {
  const { peerId, id } = parseRemote(rid);
  const p = peerId && (await getPeer(peerId));
  if (!p || !p.enabled) throw new HttpError(404, 'Não encontrado');
  return { p, id };
}

function liteOut(m) {
  const { peer_id: _p, peer_name: _n, rid, ...rest } = m;
  return { ...rest, id: rid, series_key: m.type === 'series' ? remoteSeriesKey(m.peer_id, m.name) : undefined };
}

export async function remoteLite(rid) {
  const { p, id } = await resolveRemote(rid);
  const c = await peerCatalog(p);
  const m = c.items.find((x) => String(x.id).toLowerCase() === id);
  if (!m) throw new HttpError(404, 'Não encontrado');
  return liteOut(m);
}

/** vários títulos remotos de uma vez (ignora os que já não existem) */
export async function remoteLiteMany(rids) {
  const out = {};
  for (const rid of rids) {
    try { out[rid] = await remoteLite(rid); } catch { /* servidor desligado ou título removido */ }
  }
  return out;
}

/** cartões das séries remotas pelas chaves rs.… (para "A minha lista") */
export async function remoteSeriesCardsByKey(keys) {
  if (!keys.length) return {};
  const items = await allRemote();
  const cards = seriesCards(items);
  return Object.fromEntries(cards.filter((c) => keys.includes(c.series_key)).map((c) => [c.series_key, c]));
}

export async function remoteMediaInfo(rid) {
  const m = await remoteLite(rid);
  return { imdbid: m.imdbid, type: m.type, season: m.season, episode: m.episode, has_sub: m.has_subtitle };
}

export async function remoteSeries(skey) {
  const { p, id: name } = await resolveRemote(skey);
  const c = await peerCatalog(p);
  const eps = c.items.filter((m) => m.type === 'series' && m.name === name)
    .sort((a, b) => (a.season ?? 0) - (b.season ?? 0) || (a.episode ?? 0) - (b.episode ?? 0));
  if (!eps.length) throw new HttpError(404, 'Série não encontrada');
  const seasons = {};
  for (const e of eps) (seasons[e.season ?? 0] ||= []).push(liteOut(e));
  return {
    name, series_key: skey,
    plot: eps.find((e) => e.plot)?.plot || null, genre: eps.find((e) => e.genre)?.genre || null, imdbid: eps[0].imdbid, year: eps[0].year,
    imdbrating: eps.find((e) => e.imdbrating)?.imdbrating || null, cover_id: eps.find((e) => e.has_image)?.rid || null, episodes: eps.length,
    seasons: Object.entries(seasons).map(([season, episodes]) => ({ season: Number(season), episodes })),
  };
}

/** proxy de imagem/legenda/vídeo (passa Range e os cabeçalhos certos) */
async function proxy(rid, kind, req, res) {
  const { p, id } = await resolveRemote(rid);
  const headers = peerHeaders(p);
  if (kind === 'stream' && req.headers.range) headers.Range = req.headers.range;
  const ctrl = new AbortController();
  req.on('close', () => ctrl.abort());
  let r;
  try {
    r = await axios.get(`${p.url}/mesh/media/${encodeURIComponent(id)}/${kind === 'subtitle' ? 'subtitle.vtt' : kind}`, {
      headers, responseType: 'stream', timeout: kind === 'stream' ? 0 : 20000, signal: ctrl.signal, validateStatus: () => true, maxRedirects: 0,
    });
  } catch (e) {
    if (e.name === 'CanceledError') return;
    throw new HttpError(502, 'Não foi possível abrir este título agora');
  }
  if (r.status >= 400) {
    r.data.resume();
    throw new HttpError(r.status === 401 || r.status >= 500 ? 502 : r.status, r.status === 404 ? 'Não encontrado' : 'Não foi possível abrir este título agora');
  }
  const pass = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'cache-control', 'last-modified', 'etag'];
  const out = {};
  for (const h of pass) if (r.headers[h]) out[h] = r.headers[h];
  res.writeHead(r.status, out);
  if (kind === 'stream') return pipeOut(req, r.data, res);
  r.data.pipe(res);
  r.data.on('error', () => res.destroy());
}

export const remoteImage = (rid, req, res) => proxy(rid, 'image', req, res);
export const remoteSubtitle = (rid, req, res) => proxy(rid, 'subtitle', req, res);
export const remoteStream = (rid, req, res) => proxy(rid, 'stream', req, res);

/* ================= painel: biblioteca da rede e duplicados ================= */

/** todos os títulos dos servidores ligados e ativos (independente de "mostrar no site") */
async function networkItems() {
  const [peers] = await pool.query('SELECT * FROM mesh_peers WHERE enabled = 1 ORDER BY created_at');
  const lists = await Promise.all(peers.map((p) => peerCatalog(p).then((c) => c.items).catch(() => [])));
  return lists.flat();
}

/**
 * Quantos títulos a rede junta aos meus (para os totais do painel), sem os que já tenho:
 * filmes com o mesmo IMDb ID (ou nome+ano), séries com o mesmo nome; entre servidores conta uma vez.
 * Usa a cache dos catálogos; se um servidor demorar, não espera mais de `wait` ms (→ null).
 * → { movies, series, episodes, servers } | null
 */
export async function networkCounts({ wait = 8000 } = {}) {
  const work = (async () => {
    const [peers] = await pool.query('SELECT COUNT(*) AS n FROM mesh_peers WHERE enabled = 1');
    if (!Number(peers[0].n)) return { movies: 0, series: 0, episodes: 0, servers: 0 };
    const items = await networkItems();
    const [loc] = await pool.query("SELECT DISTINCT type, imdbid, LOWER(name) AS name, year FROM media");
    const imdb = new Set();
    const keys = new Set();
    const series = new Set();
    for (const r of loc) {
      if (r.imdbid) imdb.add(r.imdbid);
      if (r.type === 'series') series.add(r.name);
      else keys.add(`${r.name}|${r.year || ''}`);
    }
    let movies = 0;
    for (const m of items.filter((x) => x.type !== 'series')) {
      const k = `${String(m.name).toLowerCase()}|${m.year || ''}`;
      if ((m.imdbid && imdb.has(m.imdbid)) || keys.has(k)) continue;
      if (m.imdbid) imdb.add(m.imdbid);
      keys.add(k);
      movies += 1;
    }
    const byName = new Map(); // nome → episódios (o 1.º servidor que a tem)
    for (const e of items.filter((x) => x.type === 'series')) {
      const n = String(e.name).toLowerCase();
      if (series.has(n) || (e.imdbid && imdb.has(e.imdbid) && !byName.has(n))) continue;
      if (!byName.has(n)) byName.set(n, { peer: e.peer_id, eps: 0 });
      const s = byName.get(n);
      if (s.peer === e.peer_id) s.eps += 1;
    }
    const servers = new Set(items.map((x) => x.peer_id)).size;
    return { movies, series: byName.size, episodes: [...byName.values()].reduce((a, s) => a + s.eps, 0), servers };
  })();
  return Promise.race([work, new Promise((r) => { setTimeout(() => r(null), wait).unref?.(); })]).catch(() => null);
}

const ratingNum = (r) => parseFloat(String(r || '').split('/')[0]) || 0;
const LIB_SORT = {
  recent: (a, b) => new Date(b.added) - new Date(a.added),
  name: (a, b) => String(a.name).localeCompare(String(b.name), 'pt'),
  year: (a, b) => (b.year || 0) - (a.year || 0),
  hits: (a, b) => (b.hits || 0) - (a.hits || 0),
  rating: (a, b) => ratingNum(b.imdbrating) - ratingNum(a.imdbrating),
};

/** Biblioteca da rede para o painel (com o nome do servidor de cada título) */
export async function networkLibrary({ type = 'movies', q = '', sort = 'recent' } = {}) {
  const needle = String(q || '').toLowerCase().trim();
  const items = await networkItems();
  const [pe] = await pool.query('SELECT id FROM mesh_peers WHERE can_edit = 1').catch(() => [[]]);
  const canEdit = new Set(pe.map((x) => x.id)); // servidores cujo dono me deixa editar
  const match = (m) => !needle || `${m.name} ${m.imdbid || ''}`.toLowerCase().includes(needle);
  if (type === 'series') {
    const by = new Map();
    for (const m of items.filter((x) => x.type === 'series' && match(x))) {
      const k = `${m.peer_id}|${m.name}`;
      if (!by.has(k)) by.set(k, []);
      by.get(k).push(m);
    }
    return [...by.values()].map((eps) => {
      eps.sort((a, b) => (a.season ?? 0) - (b.season ?? 0) || (a.episode ?? 0) - (b.episode ?? 0));
      const f = eps[0];
      const seasons = {};
      eps.forEach((e) => { (seasons[e.season ?? 0] ||= []).push(e.episode); });
      return {
        remote: true, key: remoteSeriesKey(f.peer_id, f.name), name: f.name, imdbid: eps.find((e) => e.imdbid)?.imdbid || null,
        year: f.year, imdbrating: eps.find((e) => e.imdbrating)?.imdbrating || null, plot: eps.find((e) => e.plot)?.plot || null,
        genre: eps.find((e) => e.genre)?.genre || null, seasons: Object.keys(seasons).length, episodes: eps.length, season_list: seasons,
        hits: eps.reduce((a, e) => a + (e.hits || 0), 0), cover_id: eps.find((e) => e.has_image)?.rid || null,
        added: eps.reduce((a, e) => (new Date(e.creation_date) > new Date(a) ? e.creation_date : a), f.creation_date),
        last_added: null, server: f.peer_name, server_id: f.peer_id, editable: canEdit.has(f.peer_id),
      };
    }).map((x) => ({ ...x, last_added: x.added })).sort(LIB_SORT[sort] || LIB_SORT.recent);
  }
  return items.filter((m) => m.type !== 'series' && match(m)).map((m) => ({
    remote: true, id: m.rid, name: m.name, year: m.year, imdbid: m.imdbid, imdbrating: m.imdbrating, genre: m.genre, plot: m.plot,
    has_image: m.has_image, has_subtitle: m.has_subtitle, hits: m.hits, ext: m.ext, creation_date: m.creation_date, added: m.creation_date,
    server: m.peer_name, server_id: m.peer_id, editable: canEdit.has(m.peer_id),
  })).sort(LIB_SORT[sort] || LIB_SORT.recent);
}

/**
 * Onde já existe cada IMDb ID na rede.
 * → { tt123: [{ server, type, count, seasons: { "1": [1,2,3] } }] }
 */
export async function networkAvailability(imdbids) {
  const want = new Set((imdbids || []).filter(Boolean));
  if (!want.size) return {};
  const out = {};
  const acc = new Map();
  for (const m of await networkItems()) {
    if (!m.imdbid || !want.has(m.imdbid)) continue;
    const k = `${m.imdbid}|${m.peer_id}`;
    if (!acc.has(k)) acc.set(k, { imdbid: m.imdbid, server: m.peer_name, type: m.type, count: 0, seasons: {} });
    const a = acc.get(k);
    a.count++;
    if (m.type === 'series') (a.seasons[m.season ?? 0] ||= []).push(m.episode);
  }
  for (const a of acc.values()) {
    Object.values(a.seasons).forEach((l) => l.sort((x, y) => x - y));
    const { imdbid, ...rest } = a;
    (out[imdbid] ||= []).push(rest);
  }
  return out;
}

/** estado para o painel */
export async function meshOverview() {
  const peers = await listPeers();
  return peers.map((p) => {
    const c = cache.get(p.id);
    return { ...p, cached: c ? { items: c.items.length, at: new Date(c.at).toISOString(), error: c.error } : null };
  });
}


/* ================= editar títulos de outro servidor (se o dono deixar) ================= */

/** id remoto (32 hex) ou chave de série remota (rs.<peer>.<nome>) → { peer, id } */
export async function editTarget(rid) {
  const { peerId, id } = parseRemote(rid);
  if (!peerId) throw new HttpError(404, 'Não é um título do APIMesh');
  const p = await getPeer(peerId);
  if (!p || !p.enabled) throw new HttpError(404, 'Esse servidor do APIMesh já não está ligado');
  return { peer: p, id };
}

/**
 * Pedido de edição ao servidor dono do título: /api/mesh/edit/…
 * O dono decide (permissão "Pode editar" no token que me deu); ficheiros nunca.
 */
export async function peerEdit(rid, method, sub = '', body = undefined, params = undefined) {
  const { peer, id } = await editTarget(rid);
  const kind = String(rid).startsWith('rs.') ? 'series' : 'media';
  try {
    const { data } = await http.request({
      method, url: `${peer.url}/mesh/edit/${kind}/${encodeURIComponent(id)}${sub}`,
      headers: peerHeaders(peer), data: body, params, timeout: 60000, maxBodyLength: 50 * 1024 * 1024, maxContentLength: 50 * 1024 * 1024,
    });
    if (kind === 'media') cache.delete(peer.id); // o catálogo dele mudou
    return { data, peer };
  } catch (e) {
    const st = e.response?.status;
    // só a recusa de permissão desliga o "podes editar" (outros 403 são erros normais)
    if (st === 403 && e.response?.data?.code === 'mesh_edit_denied') {
      pool.query('UPDATE mesh_peers SET can_edit = 0 WHERE id = ?', [peer.id]).catch(() => {});
      throw new HttpError(403, `"${peer.name}" não te deu permissão para editar os títulos dele (no APIMesh dele: "Pode editar" no token que te deu).`);
    }
    throw new HttpError(st && st < 500 ? st : 502, `${peer.name}: ${e.response?.data?.error || peerError(e, peer)}`);
  }
}

/**
 * Download no uTorrent de outro servidor (/api/mesh/download). O dono decide ("Pode descarregar"
 * no token que me deu); o torrent fica lá e é importado para a biblioteca dele.
 */
export async function peerDownload(peerId, body) {
  const peer = (await listPeers({ withToken: true })).find((p) => p.id === peerId);
  if (!peer || !peer.enabled) throw new HttpError(404, 'Servidor da rede não encontrado');
  try {
    const { data } = await http.post(`${peer.url}/mesh/download`, body, { headers: peerHeaders(peer), timeout: 45000 });
    return { ...data, peer: peer.name };
  } catch (e) {
    const st = e.response?.status;
    if (st === 403 && e.response?.data?.code === 'mesh_download_denied') {
      pool.query('UPDATE mesh_peers SET can_download = 0 WHERE id = ?', [peer.id]).catch(() => {});
      throw new HttpError(403, `"${peer.name}" não te deu permissão para descarregar lá (no APIMesh dele: "Pode descarregar" no token que te deu).`);
    }
    throw new HttpError(st && st < 500 ? st : 502, `${peer.name}: ${e.response?.data?.error || peerError(e, peer)}`);
  }
}

/** ids locais do dono → ids remotos (para o painel) */
export const toRemoteId = (peerId, id) => remoteId(peerId, id);
export const toRemoteSeriesKey = (peerId, name) => remoteSeriesKey(peerId, name);

/** discos dos outros servidores (painel → Discos). Cada servidor responde em até 6 s; os que falham vêm com erro. */
export async function peersDisks() {
  const peers = (await listPeers({ withToken: true })).filter((p) => p.enabled);
  return Promise.all(peers.map(async (p) => {
    const t0 = Date.now();
    try {
      const { data } = await http.get(`${p.url}/mesh/disks`, { headers: peerHeaders(p), timeout: 6000 });
      return { id: p.id, name: p.name || data.name, ok: true, latency: Date.now() - t0, disks: data.disks || [] };
    } catch (e) {
      const st = e.response?.status;
      return { id: p.id, name: p.name, ok: false, disks: [], error: st === 404 ? 'Esse servidor ainda não tem a versão com discos na rede (Recreate ao movies-api lá)' : peerError(e, p) };
    }
  }));
}
