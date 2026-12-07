import fs from 'node:fs';
/**
 * Fontes de torrents configuráveis no painel (Definições → Fontes):
 *  - Filmes: qualquer API compatível com o formato YTS (…/v2/list_movies.json)
 *  - Séries: qualquer indexador Torznab (Jackett, Prowlarr, …)
 * Nenhum URL vem pré-definido: o administrador indica os seus.
 */
import axios from 'axios';
import { S } from '../settings.js';
import { HttpError } from './util.js';

const UA = { 'User-Agent': 'Mozilla/5.0' };

/** mensagem legível para erros de rede (EAI_AGAIN/ENOTFOUND = DNS) */
export function netError(label, e, url) {
  let host = '';
  try { host = new URL(url).host; } catch { /* */ }
  const code = e.response?.status || e.code || e.message;
  if (e.code === 'EAI_AGAIN' || e.code === 'ENOTFOUND') {
    return new HttpError(502, `${label}: o contentor não consegue resolver o endereço "${host}" (DNS, ${e.code}). Confirma o URL e o DNS do contentor movies-api (no stack: dns: [1.1.1.1, 8.8.8.8]).`);
  }
  if (e.code === 'ECONNABORTED' && /torznab/i.test(label)) {
    return new HttpError(504, `${label} demorou mais de ${S.torznabTimeout || 90} s a responder (${host}). Normalmente é um indexador lento ou em baixo: no Jackett usa "Test All" e desativa o que falhar, ou aumenta o tempo em Definições → Torznab.`);
  }
  if (e.code === 'ECONNREFUSED' || e.code === 'EHOSTUNREACH' || e.code === 'ETIMEDOUT' || e.code === 'ECONNABORTED') {
    return new HttpError(502, `${label}: sem ligação a "${host}" (${e.code})`);
  }
  return new HttpError(502, `${label} não respondeu (${code})`);
}

/* ---------------- magnets ---------------- */

export function buildMagnet(hash, name) {
  const params = [`xt=urn:btih:${hash}`];
  if (name) params.push(`dn=${encodeURIComponent(name)}`);
  for (const tr of S.magnetTrackers) params.push(`tr=${encodeURIComponent(tr)}`);
  return `magnet:?${params.join('&')}`;
}

/* ---------------- API tipo YTS (filmes) ---------------- */

export const ytsConfigured = () => !!(S.ytsApiUrl || '').trim();

function ytsEndpoint() {
  const raw = (S.ytsApiUrl || '').trim();
  if (!raw) throw new HttpError(400, 'Configura o URL da API de filmes em Definições → Fontes');
  // aceita "https://…/api/v2/list_movies.json?query_term={imdbid}" — os parâmetros são acrescentados pela API
  if (/list_movies(\.json)?/i.test(raw)) return raw.split('?')[0];
  let base = raw.replace(/\/+$/, '');
  if (!/\/v2$/i.test(base)) base += '/v2';
  return `${base}/list_movies.json`;
}

/**
 * @param {{q?:string, page?:number, limit?:number, quality?:string, sort?:string, genre?:string, minRating?:number}} o
 */
export async function ytsSearch(o = {}) {
  const url = ytsEndpoint();
  const params = {
    query_term: o.q || undefined,
    page: o.page || 1,
    limit: Math.min(Number(o.limit) || 24, 50),
    quality: o.quality || undefined,
    sort_by: o.sort || (o.q ? undefined : 'date_added'),
    genre: o.genre || undefined,
    minimum_rating: o.minRating || undefined,
  };
  let data;
  try {
    ({ data } = await axios.get(url, { params, timeout: 15000, headers: UA }));
  } catch (e) {
    throw netError('A API de filmes', e, url);
  }
  if (typeof data !== 'object' || data.status !== 'ok') throw new HttpError(502, 'Resposta inesperada da API de filmes (não é formato YTS)');
  const movies = data.data?.movies || [];
  return {
    total: data.data?.movie_count || 0,
    page: data.data?.page_number || params.page,
    limit: data.data?.limit || params.limit,
    items: movies.map((m) => ({
      id: m.id,
      imdbid: m.imdb_code || null,
      title: m.title,
      year: m.year,
      imdbrating: m.rating ? `${m.rating}/10` : null,
      runtime: m.runtime || null,
      genres: m.genres || [],
      plot: m.summary || m.description_full || m.synopsis || null,
      poster: m.large_cover_image || m.medium_cover_image || null,
      trailer: m.yt_trailer_code || null,
      language: m.language || null,
      torrents: (m.torrents || []).map((t) => ({
        hash: t.hash,
        quality: t.quality,
        type: t.type,
        codec: t.video_codec || null,
        size: t.size,
        sizeBytes: t.size_bytes,
        seeds: t.seeds,
        peers: t.peers,
        url: t.url,
        magnet: buildMagnet(t.hash, `${m.title_long || m.title} [${t.quality}]`),
      })),
    })),
  };
}

/* ---------------- Torznab (séries e pesquisa geral) ---------------- */

export const torznabConfigured = () => !!(S.torznabUrl || '').trim();

/**
 * Chave da API do Torznab: a das Definições, ou — se estiver vazia — a do Jackett lida
 * diretamente do ficheiro de configuração dele (stack completo: JACKETT_CONFIG aponta para a
 * pasta /config do contentor do Jackett, montada só de leitura). Assim não é preciso copiar a chave.
 */
let jackettKeyCache = { at: 0, key: null };
export function jackettAutoKey() {
  const dir = process.env.JACKETT_CONFIG;
  if (!dir) return null;
  if (Date.now() - jackettKeyCache.at < 60000) return jackettKeyCache.key;
  let key = null;
  for (const f of [`${dir}/Jackett/ServerConfig.json`, `${dir}/ServerConfig.json`]) {
    try {
      const j = JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, ''));
      if (j.APIKey) { key = j.APIKey; break; }
    } catch { /* ainda não existe */ }
  }
  jackettKeyCache = { at: Date.now(), key };
  return key;
}
export const torznabKey = () => (S.torznabApiKey || '').trim() || jackettAutoKey() || '';

function torznabEndpoint() {
  const raw = (S.torznabUrl || '').trim().replace(/\/+$/, '');
  if (!raw) throw new HttpError(400, 'Configura o URL Torznab (Jackett/Prowlarr) em Definições → Fontes');
  return /\/api$/i.test(raw) ? raw : `${raw}/api`;
}

const decode = (s) => String(s || '')
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");

function tag(xml, name) {
  const m = xml.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`, 'i'));
  return m ? decode(m[1]).trim() : null;
}

function attr(xml, name) {
  const m = xml.match(new RegExp(`<torznab:attr[^>]*name="${name}"[^>]*value="([^"]*)"`, 'i'))
    || xml.match(new RegExp(`<torznab:attr[^>]*value="([^"]*)"[^>]*name="${name}"`, 'i'));
  return m ? decode(m[1]) : null;
}

export function parseTorznab(xml) {
  const err = String(xml).match(/<error[^>]*description="([^"]*)"/i);
  if (err) throw new HttpError(502, `Indexador: ${decode(err[1])}`);
  const items = String(xml).split(/<item[\s>]/i).slice(1).map((chunk) => chunk.split(/<\/item>/i)[0]);
  return items.map((it) => {
    const enclosure = it.match(/<enclosure[^>]*url="([^"]+)"/i);
    const link = tag(it, 'link');
    let magnet = attr(it, 'magneturl') || [link, enclosure?.[1]].find((u) => u && u.startsWith('magnet:')) || null;
    const hash = (attr(it, 'infohash') || (magnet && /btih:([a-z0-9]+)/i.exec(magnet)?.[1]) || '').toUpperCase() || null;
    const title = tag(it, 'title');
    if (!magnet && hash) magnet = buildMagnet(hash, title);
    const encLen = it.match(/<enclosure[^>]*length="(\d+)"/i)?.[1];
    const size = Number(tag(it, 'size') || attr(it, 'size') || encLen || 0);
    return {
      title,
      size,
      seeders: Number(attr(it, 'seeders') ?? -1),
      peers: Number(attr(it, 'peers') ?? -1),
      indexer: tag(it, 'jackettindexer') || tag(it, 'prowlarrindexer') || attr(it, 'indexer') || null,
      date: tag(it, 'pubDate'),
      imdbid: (() => { const v = attr(it, 'imdbid') || attr(it, 'imdb'); return v ? `tt${String(v).replace(/^tt/, '').padStart(7, '0')}` : null; })(),
      magnet,
      download: !magnet ? (enclosure?.[1] || link) : null,
      hash,
      infoUrl: tag(it, 'comments') || tag(it, 'guid'),
    };
  }).filter((x) => x.title && (x.magnet || x.download));
}

/**
 * @param {{q:string, type?:'series'|'movies'|'all', season?:number, episode?:number, imdbid?:string}} o
 */
/* fila para o Jackett/Prowlarr: 2 pedidos de cada vez */
let torznabBusy = 0;
const torznabWait = [];
async function torznabSlot(fn) {
  if (torznabBusy >= 2) await new Promise((r) => torznabWait.push(r));
  torznabBusy++;
  try { return await fn(); } finally {
    torznabBusy--;
    torznabWait.shift()?.();
  }
}

export async function torznabSearch(o) {
  const url = torznabEndpoint();
  const isTv = o.type !== 'movies' && o.type !== 'all';
  const imdbDigits = o.imdbid ? String(o.imdbid).replace(/^tt/i, '') : undefined;
  const se = `${o.season ? `S${String(o.season).padStart(2, '0')}` : ''}${o.episode ? `E${String(o.episode).padStart(2, '0')}` : ''}`;
  const cat = o.type === 'series' ? '5000' : o.type === 'movies' ? '2000' : undefined;

  // Sequência de tentativas (para na primeira com resultados):
  //  filmes → t=movie com imdbid → t=movie só com o título → t=search
  //  séries → t=tvsearch só com o título (+ temporada/episódio) → t=search "Título S01E02"
  // O imdbid NÃO vai no tvsearch: com "all", o Jackett recusa o pedido inteiro
  // ("imdbid is not supported for TV search by this indexer") se um único indexador não o suportar.
  const attempts = [];
  if (o.type === 'movies') {
    if (imdbDigits) attempts.push({ t: 'movie', imdbid: imdbDigits, q: undefined });
    if (o.q) attempts.push({ t: 'movie', q: o.q });
    if (o.q) attempts.push({ t: 'search', q: o.q });
  } else if (isTv) {
    if (o.q) attempts.push({ t: 'tvsearch', q: o.q, season: o.season || undefined, ep: o.episode || undefined });
    if (o.q) attempts.push({ t: 'search', q: `${o.q} ${se}`.trim() });
  } else if (o.q) {
    attempts.push({ t: 'search', q: o.q });
  }
  if (!attempts.length) return [];

  let lastError = null;
  for (const at of attempts) {
    try {
      // no máximo 2 pedidos ao Jackett ao mesmo tempo (procurar vários episódios não o entope)
      const { data } = await torznabSlot(() => axios.get(url, { params: { apikey: torznabKey() || undefined, cat, limit: 100, ...at }, timeout: (S.torznabTimeout || 90) * 1000, headers: UA, responseType: 'text' }));
      const items = parseTorznab(data);
      if (items.length) return items.sort((x, y) => y.seeders - x.seeders);
      lastError = null;
    } catch (e) {
      // 400/203 "Function Not Available" etc. → tenta a pesquisa seguinte em vez de desistir
      lastError = e instanceof HttpError ? e : netError('O indexador Torznab', e, url);
      if (!e.response && !(e instanceof HttpError)) break; // erro de rede: não vale a pena insistir
    }
  }
  if (lastError) throw lastError;
  return [];
}

/**
 * Agrupa por repositório (YTS.mx, e cada indexador do Jackett/Prowlarr).
 * Ordem: YTS.mx primeiro, depois os outros pelo maior número de seeds.
 */
export function groupTorrents(list) {
  const map = new Map();
  for (const t of list) {
    const k = t.source || 'Outro';
    if (!map.has(k)) map.set(k, { source: k, repo: t.repo || null, torrents: [], best: -1 });
    const g = map.get(k);
    g.torrents.push(t);
    g.best = Math.max(g.best, t.seeds ?? -1);
  }
  const groups = [...map.values()];
  groups.forEach((g) => g.torrents.sort((a, b) => (b.seeds ?? -1) - (a.seeds ?? -1)));
  return groups.sort((a, b) => (a.repo === 'yts' ? 0 : 1) - (b.repo === 'yts' ? 0 : 1) || b.best - a.best);
}

/* ---------------- torrents para um título do IMDb (escolhe as fontes certas) ---------------- */

const QUALITY_RE = /\b(2160p|4k|1080p|720p|480p|3d)\b/i;
const sizeText = (b) => {
  if (!b) return '—';
  const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0; let n = Number(b);
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(i >= 3 ? 2 : 0)} ${u[i]}`;
};

/**
 * Procura torrents para um título:
 *   filmes → API YTS por imdbid (query_term=tt…) + Torznab (t=movie&imdbid=…)
 *   séries → Torznab (t=tvsearch&imdbid=…, com temporada/episódio opcionais; recua para o título)
 * Devolve { torrents: [...normalizados, por seeds], meta (dados extra da YTS), errors: [...] }
 */
const titleCache = new Map(); // chave → { at, value }
const CACHE_MS = Number(process.env.TORRENT_CACHE_MINUTES || 15) * 60 * 1000;

/** igual a findTorrentsForTitle, mas guarda o resultado 15 min (poupa chamadas às APIs de torrents) */
export async function torrentsForTitle(args, { fresh = false } = {}) {
  const key = JSON.stringify([args.imdbid, args.title, args.year, args.type, args.season || null, args.episode || null, S.ytsApiUrl, S.torznabUrl]);
  const hit = titleCache.get(key);
  if (!fresh && hit && Date.now() - hit.at < CACHE_MS) return { ...hit.value, cached: true, cachedAt: new Date(hit.at).toISOString() };
  const value = await findTorrentsForTitle(args);
  if (!value.errors.length) titleCache.set(key, { at: Date.now(), value });
  if (titleCache.size > 2000) titleCache.delete(titleCache.keys().next().value);
  return value;
}

async function findTorrentsForTitle({ imdbid, title, year, type, season, episode }) {
  const torrents = [];
  const errors = [];
  let meta = null;
  const jobs = [];

  if (type !== 'series' && ytsConfigured() && imdbid) {
    jobs.push(ytsSearch({ q: imdbid, limit: 5 }).then((r) => {
      const m = r.items.find((x) => x.imdbid === imdbid) || (r.items.length === 1 ? r.items[0] : null);
      if (!m) return;
      meta = { imdbrating: m.imdbrating, genre: m.genres.join(', '), plot: m.plot, poster: m.poster, runtime: m.runtime };
      m.torrents.forEach((t) => torrents.push({
        source: 'YTS.mx', repo: 'yts', title: `${m.title} (${m.year})`, quality: t.quality, kind: t.type, codec: t.codec,
        size: t.sizeBytes, sizeText: t.size, seeds: t.seeds, peers: t.peers, hash: String(t.hash).toUpperCase(), magnet: t.magnet, download: null,
      }));
    }).catch((e) => errors.push(e.message)));
  }

  if (torznabConfigured() && (title || imdbid)) {
    const q = type === 'series' ? title : [title, year].filter(Boolean).join(' ');
    jobs.push(torznabSearch({ q, imdbid, type: type === 'series' ? 'series' : 'movies', season, episode }).then((items) => {
      items.slice(0, 40).forEach((x) => torrents.push({
        source: x.indexer || 'Torznab', repo: 'torznab', title: x.title, quality: (x.title.match(QUALITY_RE) || [])[1]?.toLowerCase() || null,
        kind: null, codec: (x.title.match(/\b(x265|hevc|x264|h\.?264|av1)\b/i) || [])[1] || null,
        size: x.size, sizeText: sizeText(x.size), seeds: x.seeders, peers: x.peers, hash: x.hash, magnet: x.magnet, download: x.download,
      }));
    }).catch((e) => errors.push(e.message)));
  }

  await Promise.all(jobs);
  // YTS primeiro: em hashes repetidas fica a do YTS; depois por seeds
  torrents.sort((a, b) => (a.repo === 'yts' ? 0 : 1) - (b.repo === 'yts' ? 0 : 1) || (b.seeds ?? -1) - (a.seeds ?? -1));
  const seen = new Set();
  const unique = torrents.filter((t) => !t.hash || (!seen.has(t.hash) && seen.add(t.hash)));
  return { torrents: unique, groups: groupTorrents(unique), meta, errors };
}

/** corre fn sobre a lista com no máximo n em paralelo */
export async function mapLimit(list, n, fn) {
  const out = new Array(list.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => {
    while (i < list.length) { const k = i++; out[k] = await fn(list[k], k); }
  }));
  return out;
}
