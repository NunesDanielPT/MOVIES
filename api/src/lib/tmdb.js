/**
 * TMDB (themoviedb.org) — extras para a página de detalhe do site:
 * logótipo transparente do título, imagem de fundo larga (sem texto), sinopse em português,
 * elenco com fotos e trailer do YouTube.
 *
 * Aceita a "API Key" (v3, 32 caracteres) ou o "API Read Access Token" (v4, começa por "eyJ").
 * Sem chave nas Definições, nada disto é usado (a ficha continua a vir só do IMDb).
 */
import axios from 'axios';
import { S } from '../settings.js';
import { instrumentAxios } from './httplog.js';

const API = process.env.TMDB_API_URL || 'https://api.themoviedb.org/3';
const IMG = process.env.TMDB_IMG_URL || 'https://image.tmdb.org/t/p';
const TTL = 12 * 3600 * 1000;
const cache = new Map();

const http = axios.create({ timeout: 12000 });
instrumentAxios(http, 'tmdb');

const key = () => String(S.tmdb?.key || '').trim();
export const tmdbEnabled = () => !!key();

function req(path, params = {}, k = key()) {
  const bearer = k.startsWith('eyJ');
  return http.get(`${API}${path}`, {
    params: bearer ? params : { ...params, api_key: k },
    headers: bearer ? { Authorization: `Bearer ${k}` } : undefined,
  }).then((r) => r.data);
}

/** testa a chave (painel → Definições) */
export async function testTmdb(k = key()) {
  if (!String(k || '').trim()) return { ok: false, error: 'Falta a chave' };
  try {
    const d = await req('/find/tt0133093', { external_source: 'imdb_id' }, String(k).trim());
    const m = d.movie_results?.[0];
    return { ok: true, sample: m ? `${m.title} (${String(m.release_date || '').slice(0, 4)})` : 'ligado' };
  } catch (e) {
    const st = e.response?.status;
    return { ok: false, error: st === 401 ? 'Chave inválida (401)' : e.response?.data?.status_message || e.message };
  }
}

const lang = () => S.tmdb?.language || 'pt-PT';
const short = (l) => String(l).split('-')[0];

/** a melhor imagem por língua: a preferida, depois inglês, depois sem texto */
function pick(list, prefs) {
  const items = (list || []).slice().sort((a, b) => (b.vote_average || 0) - (a.vote_average || 0) || (b.width || 0) - (a.width || 0));
  for (const p of prefs) {
    const hit = items.find((i) => (i.iso_639_1 || null) === p);
    if (hit) return hit;
  }
  return items[0] || null;
}

/**
 * Extras do TMDB para um IMDb ID. type: 'movies' | 'series' (ajuda a escolher se o IMDb ID tiver os dois).
 * Devolve null se não houver chave ou o título não existir no TMDB.
 */
export async function tmdbExtras(imdbid, type) {
  if (!tmdbEnabled() || !/^tt\d{5,}$/.test(String(imdbid || ''))) return null;
  const ck = `${imdbid}:${lang()}`;
  const c = cache.get(ck);
  if (c && Date.now() - c.at < TTL) return c.data;
  let data = null;
  try {
    const found = await req(`/find/${imdbid}`, { external_source: 'imdb_id' });
    const tv = found.tv_results?.[0];
    const mv = found.movie_results?.[0];
    const hit = type === 'series' ? (tv || mv) : (mv || tv);
    if (hit) {
      const kind = hit === tv ? 'tv' : 'movie';
      const L = lang();
      const d = await req(`/${kind}/${hit.id}`, {
        language: L,
        append_to_response: 'images,credits,videos',
        include_image_language: `${short(L)},en,null`,
        include_video_language: `${short(L)},en,null`,
      });
      const logo = pick(d.images?.logos, [short(L), 'en', null]);
      const backdrop = pick(d.images?.backdrops, [null, short(L), 'en']);
      const vids = (d.videos?.results || []).filter((v) => v.site === 'YouTube');
      const trailer = vids.find((v) => v.type === 'Trailer' && v.iso_639_1 === short(L))
        || vids.find((v) => v.type === 'Trailer' && v.official) || vids.find((v) => v.type === 'Trailer') || vids.find((v) => v.type === 'Teaser');
      data = {
        id: hit.id,
        kind,
        title: d.title || d.name || null,
        overview: d.overview || null, // na língua escolhida (fica vazio se ninguém traduziu)
        tagline: d.tagline || null,
        logo: logo ? `${IMG}/w500${logo.file_path}` : null,
        logoRatio: logo?.aspect_ratio || null,
        backdrop: backdrop ? `${IMG}/w1280${backdrop.file_path}` : (d.backdrop_path ? `${IMG}/w1280${d.backdrop_path}` : null),
        cast: (d.credits?.cast || []).slice(0, 24).map((p) => ({
          name: p.name,
          character: p.character || null,
          photo: p.profile_path ? `${IMG}/w185${p.profile_path}` : null,
        })),
        trailer: trailer ? { type: 'youtube', key: trailer.key, name: trailer.name || 'Trailer' } : null,
      };
    }
  } catch (e) {
    // falha de rede/chave: tenta outra vez daqui a 10 min
    cache.set(ck, { at: Date.now() - TTL + 10 * 60 * 1000, data: null });
    return null;
  }
  cache.set(ck, { at: Date.now(), data });
  return data;
}

/** junta os extras do TMDB à ficha do IMDb (sem estragar o que já vem do IMDb) */
export function mergeTmdb(data, t) {
  if (!t) return { ...data, tmdb: tmdbEnabled() ? 'sem resultado' : 'sem chave' };
  const out = { ...data, logo: t.logo, logoRatio: t.logoRatio, backdrop: t.backdrop, tagline: t.tagline, tmdbId: t.id };
  if (t.overview) out.plotLocal = t.overview; // sinopse em português, quando existe
  // elenco: o do TMDB tem quase sempre fotos; completa as fotos que faltam ao do IMDb
  if (!out.cast?.length) out.cast = t.cast;
  else {
    const photos = new Map(t.cast.map((p) => [p.name.toLowerCase(), p]));
    out.cast = out.cast.map((p) => {
      const m = photos.get(String(p.name).toLowerCase());
      return { ...p, photo: p.photo || m?.photo || null, character: p.character || m?.character || null };
    });
  }
  if (!out.trailer && t.trailer) out.trailer = t.trailer;
  out.tmdb = 'ok';
  return out;
}
