/**
 * Fontes de torrents configuráveis no painel (Definições → Fontes):
 *  - Filmes: qualquer API compatível com o formato YTS (…/v2/list_movies.json)
 *  - Séries: qualquer indexador Torznab (Jackett, Prowlarr, …)
 * Nenhum URL vem pré-definido: o administrador indica os seus.
 */
import axios from 'axios';
import { S } from '../settings.js';
import { HttpError } from './util.js';

const UA = { 'User-Agent': 'Mozilla/5.0 (MOVIES media server)' };

/* ---------------- magnets ---------------- */

export function buildMagnet(hash, name) {
  const params = [`xt=urn:btih:${hash}`];
  if (name) params.push(`dn=${encodeURIComponent(name)}`);
  for (const tr of S.magnetTrackers) params.push(`tr=${encodeURIComponent(tr)}`);
  return `magnet:?${params.join('&')}`;
}

/* ---------------- API tipo YTS (filmes) ---------------- */

function ytsEndpoint() {
  const raw = (S.ytsApiUrl || '').trim();
  if (!raw) throw new HttpError(400, 'Configura o URL da API de filmes em Definições → Fontes');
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
    throw new HttpError(502, `A API de filmes não respondeu (${e.response?.status || e.code || e.message})`);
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
export async function torznabSearch(o) {
  const url = torznabEndpoint();
  const isTv = o.type !== 'movies' && o.type !== 'all';
  const params = {
    apikey: S.torznabApiKey || undefined,
    t: isTv && (o.season || o.episode) ? 'tvsearch' : 'search',
    q: o.q || undefined,
    season: o.season || undefined,
    ep: o.episode || undefined,
    cat: o.type === 'series' ? '5000' : o.type === 'movies' ? '2000' : undefined,
    limit: 100,
  };
  const get = async (p) => {
    try {
      const { data } = await axios.get(url, { params: p, timeout: 30000, headers: UA, responseType: 'text' });
      return parseTorznab(data);
    } catch (e) {
      if (e instanceof HttpError) throw e;
      throw new HttpError(502, `O indexador Torznab não respondeu (${e.response?.status || e.code || e.message})`);
    }
  };
  let items = await get(params);
  // alguns indexadores não suportam tvsearch → tenta pesquisa normal com "S01E02" no texto
  if (!items.length && params.t === 'tvsearch') {
    const se = `${o.season ? `S${String(o.season).padStart(2, '0')}` : ''}${o.episode ? `E${String(o.episode).padStart(2, '0')}` : ''}`;
    items = await get({ ...params, t: 'search', season: undefined, ep: undefined, q: `${o.q} ${se}`.trim() });
  }
  return items.sort((a, b) => b.seeders - a.seeders);
}
