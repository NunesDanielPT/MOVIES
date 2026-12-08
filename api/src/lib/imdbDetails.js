/**
 * Ficha completa de um título no IMDb para a página de detalhe do site (tipo Netflix):
 * sinopse, classificação etária, duração, rating e votos, géneros, realização/criação, argumento,
 * elenco (com fotos e personagens), trailer e — nas séries — nome/sinopse/imagem de cada episódio.
 *
 * Usa o GraphQL público do site do IMDb (caching.graphql.imdb.com), o mesmo que o FlexGet usa porque
 * as páginas HTML do IMDb mostram muitas vezes um desafio anti-robô. Se a consulta completa falhar
 * (o IMDb muda o esquema de vez em quando), tenta uma consulta mais simples; o trailer tem como
 * alternativa o do YouTube vindo da API de filmes (YTS) e a sinopse a do OMDb.
 */
import axios from 'axios';
import { pool } from '../db.js';
import { S } from '../settings.js';
import { instrumentAxios } from './httplog.js';

const GQL = process.env.IMDB_GRAPHQL_URL || 'https://caching.graphql.imdb.com/';
const TTL = 6 * 3600 * 1000;
const cache = new Map();

const http = axios.create({
  timeout: 15000,
  headers: {
    'Content-Type': 'application/json',
    'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0',
    'Accept-Language': 'pt-PT,pt;q=0.9,en;q=0.8',
    'x-imdb-client-name': 'imdb-web-next-localized',
  },
});
instrumentAxios(http, 'imdb');

const FULL = `query T($id: ID!) {
  title(id: $id) {
    id
    titleText { text }
    originalTitleText { text }
    titleType { id text }
    releaseYear { year endYear }
    ratingsSummary { aggregateRating voteCount }
    runtime { seconds }
    certificate { rating }
    plot { plotText { plainText } }
    titleGenres { genres { genre { text } } }
    primaryImage { url }
    principalCredits { category { id text } credits { name { id nameText { text } primaryImage { url } } } }
    credits(first: 30) {
      edges { node { category { id text } name { id nameText { text } primaryImage { url } } ... on Cast { characters { name } } } }
    }
    primaryVideos(first: 3) {
      edges { node { id name { value } contentType { displayName { value } } thumbnail { url } playbackURLs { displayMimeType url } } }
    }
  }
}`;

// sem elenco detalhado nem vídeos (se o IMDb mudar estes campos)
const SIMPLE = `query T($id: ID!) {
  title(id: $id) {
    id
    titleText { text }
    releaseYear { year endYear }
    ratingsSummary { aggregateRating voteCount }
    runtime { seconds }
    certificate { rating }
    plot { plotText { plainText } }
    titleGenres { genres { genre { text } } }
    primaryImage { url }
    principalCredits { category { id text } credits { name { id nameText { text } primaryImage { url } } } }
  }
}`;

// elenco com fotos, em consultas à parte (o IMDb mudou o "credits" mais de uma vez; tenta as variantes conhecidas)
const CAST_QUERIES = [
  `query C($id: ID!) { title(id: $id) { credits(first: 30, filter: { categories: ["cast"] }) {
    edges { node { name { id nameText { text } primaryImage { url } } ... on Cast { characters { name } } } } } } }`,
  `query C($id: ID!) { title(id: $id) { credits(first: 30, filter: { categories: ["actor", "actress"] }) {
    edges { node { name { id nameText { text } primaryImage { url } } ... on Cast { characters { name } } } } } } }`,
  `query C($id: ID!) { title(id: $id) { credits(first: 30) {
    edges { node { category { id } name { id nameText { text } primaryImage { url } } } } } } }`,
];

async function castWithPhotos(id) {
  for (const q of CAST_QUERIES) {
    try {
      const t = await gql(q, id);
      const list = (t?.credits?.edges || []).map((e) => e.node)
        .filter((n) => n?.name?.nameText?.text && (!n.category?.id || /actor|actress|cast/i.test(n.category.id)))
        .map((n) => ({ name: n.name.nameText.text, photo: resize(n.name.primaryImage?.url, 240), character: (n.characters || []).map((c) => c.name).filter(Boolean).join(' / ') || null }));
      if (list.length) return list;
    } catch { /* tenta a seguinte */ }
  }
  return [];
}

const EPISODES = `query E($id: ID!) {
  title(id: $id) {
    episodes {
      episodes(first: 250) {
        edges { node {
          id
          titleText { text }
          series { episodeNumber { seasonNumber episodeNumber } }
          plot { plotText { plainText } }
          primaryImage { url }
          runtime { seconds }
          releaseYear { year }
        } }
      }
    }
  }
}`;

async function gql(query, id) {
  const { data } = await http.post(GQL, { query, variables: { id } });
  if (data?.errors?.length && !data?.data?.title) throw new Error(data.errors[0].message);
  return data?.data?.title || null;
}

/** imagem do IMDb mais pequena (o URL aceita _V1_UX<largura>_) */
const resize = (url, w) => (url ? url.replace(/\._V1_.*?\.(jpg|png)$/i, `._V1_UX${w}_.$1`) : null);

function pickVideo(videos) {
  const nodes = (videos?.edges || []).map((e) => e.node).filter(Boolean);
  const trailer = nodes.find((n) => /trailer/i.test(n.contentType?.displayName?.value || n.name?.value || '')) || nodes[0];
  if (!trailer) return null;
  const urls = trailer.playbackURLs || [];
  // prefere MP4 (toca em todos os browsers); a melhor qualidade aparece normalmente primeiro
  const mp4 = urls.find((u) => /mp4/i.test(u.displayMimeType || '') && /1080/.test(u.url)) || urls.find((u) => /mp4/i.test(u.displayMimeType || '')) || null;
  const hls = urls.find((u) => /m3u8|mpegurl/i.test(`${u.displayMimeType} ${u.url}`)) || null;
  if (!mp4 && !hls) return null;
  return { type: 'imdb', id: trailer.id, name: trailer.name?.value || 'Trailer', url: (mp4 || hls).url, mime: mp4 ? 'video/mp4' : 'application/x-mpegURL', thumbnail: resize(trailer.thumbnail?.url, 1280) };
}

function shape(t) {
  const credits = t.principalCredits || [];
  const names = (re) => credits.filter((c) => re.test(c.category?.id || c.category?.text || '')).flatMap((c) => c.credits.map((x) => x.name?.nameText?.text)).filter(Boolean);
  const stars = credits.filter((c) => /cast|actor|star/i.test(c.category?.id || c.category?.text || '')).flatMap((c) => c.credits)
    .filter((x) => x.name?.nameText?.text).map((x) => ({ name: x.name.nameText.text, photo: resize(x.name.primaryImage?.url, 240), character: null }));
  let cast = (t.credits?.edges || []).map((e) => e.node)
    .filter((n) => /actor|actress|cast/i.test(n.category?.id || n.category?.text || ''))
    .map((n) => ({ name: n.name?.nameText?.text, photo: resize(n.name?.primaryImage?.url, 240), character: (n.characters || []).map((c) => c.name).filter(Boolean).join(' / ') || null }))
    .filter((c) => c.name);
  if (!cast.length) cast = stars;
  const year = t.releaseYear?.year;
  const endYear = t.releaseYear?.endYear;
  return {
    imdbid: t.id,
    title: t.titleText?.text || null,
    originalTitle: t.originalTitleText?.text && t.originalTitleText.text !== t.titleText?.text ? t.originalTitleText.text : null,
    years: year ? (endYear ? `${year}–${endYear}` : t.titleType?.id?.startsWith('tv') ? `${year}–` : String(year)) : null,
    rating: t.ratingsSummary?.aggregateRating ?? null,
    votes: t.ratingsSummary?.voteCount ?? null,
    runtime: t.runtime?.seconds ? Math.round(t.runtime.seconds / 60) : null,
    certificate: t.certificate?.rating || null,
    plot: t.plot?.plotText?.plainText || null,
    genres: (t.titleGenres?.genres || []).map((g) => g.genre?.text).filter(Boolean),
    directors: names(/director/i),
    writers: names(/writer/i),
    creators: names(/creator/i),
    cast: cast.slice(0, 24),
    poster: resize(t.primaryImage?.url, 600),
    trailer: pickVideo(t.primaryVideos),
  };
}

/** trailer do YouTube (vem com os filmes da API YTS) */
async function ytsTrailer(imdbid) {
  if (!S.ytsApiUrl) return null;
  try {
    const { ytsSearch } = await import('./providers.js');
    const r = await ytsSearch({ q: imdbid });
    const m = (r.items || []).find((x) => x.imdbid === imdbid);
    return m?.trailer ? { type: 'youtube', key: m.trailer, name: 'Trailer' } : null;
  } catch { return null; }
}

export async function titleDetails(imdbid, { type } = {}) {
  if (!/^tt\d{5,}$/.test(String(imdbid || ''))) return null;
  const c = cache.get(imdbid);
  if (c && Date.now() - c.at < TTL) return c.data;
  let t = null;
  let error = null;
  try { t = await gql(FULL, imdbid); } catch (e) { error = e.message; }
  if (!t) { try { t = await gql(SIMPLE, imdbid); error = null; } catch (e) { error = error || e.message; } }
  const data = t ? shape(t) : { imdbid, cast: [], genres: [], directors: [], writers: [], creators: [], trailer: null, error: error || 'IMDb sem resposta' };

  if (!data.trailer && type !== 'series') data.trailer = await ytsTrailer(imdbid);

  // elenco sem fotos (o IMDb não devolveu o "credits" na consulta grande) → consulta só o elenco
  if (t && (!data.cast?.length || data.cast.every((c) => !c.photo) || data.cast.length <= 4)) {
    const more = await castWithPhotos(imdbid);
    if (more.length) {
      const old = new Map((data.cast || []).map((c) => [c.name.toLowerCase(), c]));
      data.cast = more.slice(0, 24).map((c) => ({ ...c, photo: c.photo || old.get(c.name.toLowerCase())?.photo || null }));
    }
  }

  // nas séries: nome, sinopse e imagem de cada episódio
  if (type === 'series' || /–/.test(data.years || '')) {
    try {
      const e = await gql(EPISODES, imdbid);
      data.episodes = (e?.episodes?.episodes?.edges || []).map((x) => x.node).filter((n) => n?.series?.episodeNumber).map((n) => ({
        season: n.series.episodeNumber.seasonNumber, episode: n.series.episodeNumber.episodeNumber,
        title: n.titleText?.text || null, plot: n.plot?.plotText?.plainText || null,
        image: resize(n.primaryImage?.url, 480), runtime: n.runtime?.seconds ? Math.round(n.runtime.seconds / 60) : null,
        year: n.releaseYear?.year || null,
      }));
    } catch { data.episodes = []; }
  }

  // aproveita para preencher a sinopse na biblioteca quando falta
  if (data.plot) pool.query("UPDATE media SET plot = ? WHERE imdbid = ? AND (plot IS NULL OR plot = '')", [data.plot.slice(0, 5000), imdbid]).catch(() => {});
  if (data.genres?.length) pool.query("UPDATE media SET genre = ? WHERE imdbid = ? AND (genre IS NULL OR genre = '')", [data.genres.join(', ').slice(0, 255), imdbid]).catch(() => {});

  // sem resposta do IMDb → guarda só 10 min, para tentar de novo
  cache.set(imdbid, { at: t ? Date.now() : Date.now() - TTL + 10 * 60 * 1000, data });
  return data;
}

/* ---------- Top / populares do momento (painel → Procurar) ---------- */

const CHART = `query C($chart: ChartTitleType!, $n: Int!) {
  chartTitles(first: $n, chart: { chartType: $chart }) {
    edges { currentRank node { id titleText { text } releaseYear { year endYear } titleType { id text }
      ratingsSummary { aggregateRating } primaryImage { url } } }
  }
}`;

const posterSmall = (u, w = 400) => (u ? u.replace(/\._V1_.*\.(jpg|png)$/i, `._V1_SX${w}.$1`) : null);

/**
 * Os 10 títulos mais populares agora no IMDb (preferindo os recentes).
 * type: 'movies' → MOST_POPULAR_MOVIES · 'series' → MOST_POPULAR_TV_SHOWS.
 * Se o IMDb falhar, nos filmes usa a API de filmes (YTS) — os mais recentes bem avaliados.
 */
export async function imdbTrending(type = 'movies', n = 10) {
  const thisYear = new Date().getFullYear();
  try {
    // nome da lista no IMDb (o das séries é MOST_POPULAR_TV_SHOWS; o outro fica como 2.ª tentativa)
    const charts = type === 'series' ? ['MOST_POPULAR_TV_SHOWS', 'MOST_POPULAR_TV'] : ['MOST_POPULAR_MOVIES'];
    let edges = [];
    let lastErr = null;
    for (const chart of charts) {
      try {
        const { data } = await http.post(GQL, { query: CHART, variables: { chart, n: 50 } });
        edges = data?.data?.chartTitles?.edges || [];
        if (edges.length) break;
        lastErr = new Error(data?.errors?.[0]?.message || 'sem resultados');
      } catch (e) { lastErr = e; }
    }
    if (!edges.length) throw lastErr || new Error('sem resultados');
    const all = edges.map((e) => {
      const t = e.node || {};
      const r = t.ratingsSummary?.aggregateRating;
      return {
        imdbid: t.id,
        title: t.titleText?.text,
        year: t.releaseYear?.year || null,
        years: t.releaseYear?.endYear ? `${t.releaseYear.year}–${t.releaseYear.endYear}` : null,
        type: type === 'series' ? 'series' : 'movies',
        kind: t.titleType?.text || '',
        imdbrating: r ? `${r}/10` : null,
        poster: posterSmall(t.primaryImage?.url),
        rank: e.currentRank || null,
      };
    }).filter((x) => /^tt\d+$/.test(x.imdbid || '') && x.title);
    // recentes primeiro (deste ano ou do anterior), sem perder a ordem de popularidade
    const recent = all.filter((x) => (x.years ? Number(String(x.years).slice(-4)) : x.year) >= thisYear - 1);
    const list = [...recent, ...all.filter((x) => !recent.includes(x))].slice(0, n);
    return list.map((x, i) => ({ ...x, rank: i + 1, source: 'IMDb' }));
  } catch (e) {
    if (type === 'series') throw Object.assign(new Error(`IMDb não respondeu (${e.response?.status || e.message})`), { status: 502 });
    const { ytsSearch, ytsConfigured } = await import('./providers.js');
    if (!ytsConfigured()) throw Object.assign(new Error(`IMDb não respondeu (${e.response?.status || e.message})`), { status: 502 });
    const r = await ytsSearch({ sort: 'like_count', limit: 50, minRating: 6 });
    const recent = r.items.filter((m) => m.year >= thisYear - 1);
    return [...recent, ...r.items.filter((m) => !recent.includes(m))].slice(0, n).map((m, i) => ({
      imdbid: m.imdbid, title: m.title, year: m.year, type: 'movies', kind: 'Filme',
      imdbrating: m.imdbrating, poster: m.poster, rank: i + 1, source: 'YTS',
    }));
  }
}
