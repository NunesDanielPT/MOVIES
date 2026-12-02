import axios from 'axios';
import { S } from '../settings.js';
import { HttpError } from './util.js';

import { instrumentAxios } from './httplog.js';

const http = instrumentAxios(axios.create({ baseURL: 'https://www.omdbapi.com/', timeout: 10000 }), 'omdb');

function key() {
  if (!S.omdbKey) throw new HttpError(503, 'OMDB_API_KEY não configurada (obtém uma grátis em omdbapi.com)');
  return S.omdbKey;
}

const typeMap = { movie: 'movies', series: 'series', episode: 'series' };

export async function searchTitles(q, { year, type } = {}) {
  const { data } = await http.get('', {
    params: { apikey: key(), s: q, y: year || undefined, type: type === 'series' ? 'series' : type === 'movies' ? 'movie' : undefined },
  });
  if (data.Response === 'False') return [];
  return data.Search.map((r) => ({
    imdbid: r.imdbID,
    title: r.Title,
    year: parseInt(r.Year, 10) || null,
    type: typeMap[r.Type] || r.Type,
    poster: r.Poster && r.Poster !== 'N/A' ? r.Poster : null,
  }));
}

export async function getTitle(imdbid) {
  const { data } = await http.get('', { params: { apikey: key(), i: imdbid, plot: 'short' } });
  if (data.Response === 'False') throw new HttpError(404, data.Error || 'Título não encontrado');
  return {
    imdbid: data.imdbID,
    title: data.Title,
    year: parseInt(data.Year, 10) || null,
    type: typeMap[data.Type] || 'movies',
    imdbrating: data.imdbRating && data.imdbRating !== 'N/A' ? `${data.imdbRating}/10` : null,
    poster: data.Poster && data.Poster !== 'N/A' ? data.Poster : null,
    plot: data.Plot !== 'N/A' ? data.Plot : null,
    genre: data.Genre !== 'N/A' ? data.Genre : null,
    runtime: data.Runtime !== 'N/A' ? data.Runtime : null,
  };
}

/** descarrega uma imagem e devolve data URI base64 */
export async function imageUrlToDataUri(url) {
  if (!url) return null;
  const res = await axios.get(url, { responseType: 'arraybuffer', timeout: 15000 });
  const mime = (res.headers['content-type'] || 'image/jpeg').split(';')[0];
  return `data:${mime};base64,${Buffer.from(res.data).toString('base64')}`;
}
