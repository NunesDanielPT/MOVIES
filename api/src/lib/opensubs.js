/**
 * Legendas do OpenSubtitles (API REST antiga):
 *   http://rest.opensubtitles.org/search/imdbid-{imdbid}
 * O URL, o User-Agent e as línguas são configuráveis no painel (Definições → Legendas).
 * Placeholders aceites no URL: {imdbid} (só números), {imdbid_tt} (com "tt"), {season}, {episode}, {lang}
 */
import axios from 'axios';
import zlib from 'node:zlib';
import { S } from '../settings.js';
import { HttpError } from './util.js';
import { decodeText, toVttDataUri } from './subtitles.js';

const CACHE_MS = 60 * 60 * 1000;
const cache = new Map(); // url → { at, items }

const LANG_NAMES = {
  por: 'Português', pob: 'Português (Brasil)', eng: 'Inglês', spa: 'Espanhol', fre: 'Francês',
  ger: 'Alemão', ita: 'Italiano', dut: 'Neerlandês', rus: 'Russo', ara: 'Árabe', chi: 'Chinês', jpn: 'Japonês',
};

export const langName = (code, fallback) => LANG_NAMES[code] || fallback || code;

function buildUrl({ imdbid, season, episode, lang }) {
  const digits = String(imdbid || '').replace(/^tt/i, '').replace(/^0+/, '');
  if (!digits) throw new HttpError(400, 'Este título não tem IMDb ID');
  let tpl = (S.openSubsUrl || 'http://rest.opensubtitles.org/search/imdbid-{imdbid}').trim();
  const hasSE = tpl.includes('{season}') || tpl.includes('{episode}');
  let url = tpl
    .replace(/\{imdbid_tt\}/g, `tt${digits.padStart(7, '0')}`)
    .replace(/\{imdbid\}/g, digits)
    .replace(/\{season\}/g, season ?? '')
    .replace(/\{episode\}/g, episode ?? '')
    .replace(/\{lang\}/g, lang || '');

  // formato REST clássico (/search/chave-valor/...): acrescenta temporada/episódio/língua
  // e ordena os segmentos alfabeticamente, como a API exige
  const m = url.match(/^(.*\/search\/)([^?]*)(\?.*)?$/);
  if (m) {
    const parts = Object.fromEntries(m[2].split('/').filter(Boolean).map((seg) => {
      const i = seg.indexOf('-');
      return [seg.slice(0, i), seg.slice(i + 1)];
    }));
    if (!hasSE && season != null && episode != null) { parts.season = season; parts.episode = episode; }
    if (lang && !tpl.includes('{lang}')) parts.sublanguageid = lang;
    const path = Object.keys(parts).sort().filter((k) => parts[k] !== '' && parts[k] != null).map((k) => `${k}-${parts[k]}`).join('/');
    url = `${m[1]}${path}${m[3] || ''}`;
  }
  return url;
}

/** pesquisa legendas; devolve lista ordenada (línguas preferidas primeiro, depois mais descarregadas) */
export async function searchSubtitles({ imdbid, season, episode, lang = null }) {
  const url = buildUrl({ imdbid, season, episode, lang });
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.items;

  let data;
  try {
    ({ data } = await axios.get(url, {
      timeout: 15000,
      headers: { 'X-User-Agent': S.openSubsUserAgent || 'TemporaryUserAgent', 'User-Agent': S.openSubsUserAgent || 'TemporaryUserAgent' },
    }));
  } catch (e) {
    throw new HttpError(502, `OpenSubtitles não respondeu (${e.response?.status || e.code || e.message})`);
  }
  if (!Array.isArray(data)) throw new HttpError(502, 'Resposta inesperada do serviço de legendas');

  const prefs = S.subtitleLanguages;
  const rank = (l) => { const i = prefs.indexOf(l); return i < 0 ? 999 : i; };
  const items = data
    .filter((x) => x.SubDownloadLink || x.ZipDownloadLink)
    .filter((x) => lang ? x.SubLanguageID === lang : (!prefs.length || S.subtitleAllLanguages || prefs.includes(x.SubLanguageID)))
    .map((x) => ({
      id: String(x.IDSubtitleFile || x.IDSubtitle),
      lang: x.SubLanguageID,
      language: langName(x.SubLanguageID, x.LanguageName),
      iso: x.ISO639 || null,
      name: x.SubFileName || x.MovieReleaseName,
      release: x.MovieReleaseName || null,
      format: (x.SubFormat || 'srt').toLowerCase(),
      encoding: x.SubEncoding || null,
      downloads: Number(x.SubDownloadsCnt || 0),
      rating: Number(x.SubRating || 0),
      hearingImpaired: x.SubHearingImpaired === '1',
      season: x.SeriesSeason ? Number(x.SeriesSeason) : null,
      episode: x.SeriesEpisode ? Number(x.SeriesEpisode) : null,
      link: x.SubDownloadLink || null,
    }))
    .filter((x) => season == null || x.season == null || (x.season === Number(season) && x.episode === Number(episode)))
    .sort((a, b) => rank(a.lang) - rank(b.lang) || b.downloads - a.downloads)
    .slice(0, 60);

  cache.set(url, { at: Date.now(), items });
  return items;
}

/** descarrega (gzip) e converte para WebVTT → { vtt (texto), dataUri } */
export async function fetchSubtitle(item) {
  if (!item?.link) throw new HttpError(404, 'Legenda sem link');
  let buf;
  try {
    const res = await axios.get(item.link, {
      responseType: 'arraybuffer',
      timeout: 20000,
      headers: { 'X-User-Agent': S.openSubsUserAgent || 'TemporaryUserAgent', 'User-Agent': S.openSubsUserAgent || 'TemporaryUserAgent' },
    });
    buf = Buffer.from(res.data);
  } catch (e) {
    throw new HttpError(502, `Não foi possível descarregar a legenda (${e.response?.status || e.code || e.message})`);
  }
  if (buf[0] === 0x1f && buf[1] === 0x8b) buf = zlib.gunzipSync(buf);

  // respeita a codificação indicada (ex.: CP1252) quando o ficheiro não é UTF-8 válido
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    try { text = new TextDecoder((item.encoding || 'windows-1252').toLowerCase()).decode(buf); } catch { text = decodeText(buf); }
  }
  const dataUri = toVttDataUri(Buffer.from(text, 'utf8'), `x.${item.format || 'srt'}`);
  const vtt = Buffer.from(dataUri.split(',')[1], 'base64').toString('utf8');
  return { vtt, dataUri };
}

/** procura e devolve a melhor legenda na língua preferida (para importação automática) */
export async function bestSubtitle({ imdbid, season, episode }) {
  const list = await searchSubtitles({ imdbid, season, episode });
  const pick = list.find((x) => !x.hearingImpaired) || list[0];
  if (!pick) return null;
  return { item: pick, ...(await fetchSubtitle(pick)) };
}

/** palavras de um nome de release (para preferir legendas do mesmo release em todos os episódios) */
const SKIP = new Set(['s01', 'e01', 'the', 'and', 'of', 'a', 'srt', 'pt', 'por', 'eng']);
export function releaseTokens(name) {
  return new Set(String(name || '').toLowerCase().replace(/\.(srt|sub|ass|vtt)$/, '').split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1 && !/^s\d+e\d+$|^s\d+$|^e\d+$|^\d{3,4}$/.test(w) && !SKIP.has(w)));
}

/**
 * A melhor legenda numa língua: sem "para surdos" primeiro, depois a mais parecida com o release de
 * referência (o mesmo release = tempos iguais nos episódios), depois as mais descarregadas.
 */
export async function bestSubtitleFor({ imdbid, season, episode, lang, like }) {
  const list = (await searchSubtitles({ imdbid, season, episode, lang })).filter((x) => !lang || x.lang === lang);
  if (!list.length) return null;
  const ref = like ? releaseTokens(like) : null;
  const score = (x) => {
    let n = 0;
    if (ref?.size) { const t = releaseTokens(x.release || x.name); for (const w of t) if (ref.has(w)) n += 3; }
    if (!x.hearingImpaired) n += 2;
    return n + Math.log10(1 + x.downloads) / 3;
  };
  const pick = list.slice().sort((a, b) => score(b) - score(a))[0];
  return { item: pick, ...(await fetchSubtitle(pick)) };
}
