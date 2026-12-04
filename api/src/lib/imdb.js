/**
 * Pesquisa no IMDb através do endpoint público de sugestões
 *   https://v3.sg.media-imdb.com/suggestion/x/{search}.json?includeVideos=0
 * (sem chave). O OMDb, se tiver chave, só é usado para completar rating/sinopse/géneros.
 */
import axios from 'axios';
import { S } from '../settings.js';
import { getTitle as omdbTitle } from './omdb.js';
import { HttpError } from './util.js';

const DEFAULT_URL = 'https://v3.sg.media-imdb.com/suggestion/x/{search}.json?includeVideos=0';

const TYPE = {
  movie: 'movies', tvMovie: 'movies', short: 'movies', video: 'movies',
  tvSeries: 'series', tvMiniSeries: 'series', tvEpisode: 'series', tvSpecial: 'movies',
};

/** reduz o tamanho das imagens da Amazon (._V1_.jpg → ._V1_SX400.jpg) */
export function resizeImdbImage(url, width = 400) {
  if (!url) return null;
  return url.replace(/\._V1_.*\.(jpg|png)$/i, `._V1_SX${width}.$1`);
}

function map(d) {
  return {
    imdbid: d.id,
    title: d.l,
    year: d.y || null,
    years: d.yr || null,
    type: TYPE[d.qid] || (d.q && /series/i.test(d.q) ? 'series' : 'movies'),
    kind: d.q || d.qid || '',
    stars: d.s || '',
    poster: resizeImdbImage(d.i?.imageUrl),
    posterFull: d.i?.imageUrl || null,
  };
}

export async function imdbSuggest(query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return [];
  const tpl = S.imdbSuggestUrl || DEFAULT_URL;
  const url = tpl.includes('{search}') ? tpl.replace('{search}', encodeURIComponent(q)) : `${tpl.replace(/\/$/, '')}/${encodeURIComponent(q)}.json`;
  try {
    const { data } = await axios.get(url, { timeout: 10000, headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' } });
    return (data?.d || []).filter((d) => /^tt\d+$/.test(d.id || '')).map(map);
  } catch (e) {
    throw new HttpError(502, `IMDb não respondeu (${e.response?.status || e.code || e.message})`);
  }
}

/** pesquisa filtrada por tipo e (opcionalmente) ano */
export async function searchTitles(q, { type, year } = {}) {
  let list = await imdbSuggest(q);
  if (type === 'movies' || type === 'movie') list = list.filter((x) => x.type === 'movies');
  if (type === 'series') list = list.filter((x) => x.type === 'series');
  if (year) {
    const y = Number(year);
    list.sort((a, b) => Math.abs((a.year || 0) - y) - Math.abs((b.year || 0) - y));
  }
  return list;
}

/** detalhe de um título: IMDb (nome, ano, poster) + OMDb opcional (rating, sinopse, géneros) */
export async function getTitle(imdbid) {
  const list = await imdbSuggest(imdbid);
  // só o título exato: o primeiro resultado de uma pesquisa pode ser outro título
  const base = list.find((x) => x.imdbid === imdbid) || null;
  let extra = {};
  if (S.omdbKey) extra = await omdbTitle(imdbid).catch(() => ({}));
  // ficha completa do IMDb (sinopse, géneros, rating) — sem precisar da chave do OMDb
  let full = null;
  if (!extra.plot || !extra.genre || !extra.imdbrating) {
    try {
      const { titleDetails } = await import('./imdbDetails.js');
      full = await titleDetails(imdbid, { type: base?.type });
      if (full?.error) full = null;
    } catch { full = null; }
  }
  if (!base && !extra.imdbid && !full?.title) throw new HttpError(404, 'Título não encontrado no IMDb');
  return {
    imdbid,
    title: base?.title || extra.title || full?.title,
    year: base?.year || extra.year || (full?.years ? Number(String(full.years).slice(0, 4)) : null),
    type: base?.type || extra.type || 'movies',
    imdbrating: extra.imdbrating || (full?.rating ? `${full.rating}/10` : null),
    poster: base?.poster || extra.poster || full?.poster || null,
    plot: extra.plot || full?.plot || null,
    genre: extra.genre || (full?.genres?.length ? full.genres.join(', ') : null),
    runtime: full?.runtime || null,
    certificate: full?.certificate || null,
  };
}

export { imdbTrending } from './imdbDetails.js';
