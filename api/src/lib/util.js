import crypto from 'node:crypto';
import path from 'node:path';
import { S } from '../settings.js';

/** id de 24 hex no estilo ObjectId (timestamp + aleatório) */
export function newId() {
  const ts = Math.floor(Date.now() / 1000).toString(16).padStart(8, '0');
  return ts + crypto.randomBytes(8).toString('hex');
}

/** remove caracteres inválidos em nomes de ficheiro (Windows + Linux) */
export function safeFileName(name) {
  return String(name).replace(/[\\/:*?"<>|\x00-\x1f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 200);
}

/** "Other Mommy (2026) [1080p] [WEBRip]" / "Subservience.2024.720p.BluRay" → { title, year } */
export function parseReleaseName(raw) {
  let s = String(raw || '').replace(/\.[a-z0-9]{2,4}$/i, '');
  if (!/\s/.test(s)) s = s.replace(/[._]/g, ' ');
  // séries: corta em "S01", "S01E02", "Season 1", "Temporada", "Complete"
  const ep = s.match(/^(.*?)\s+(?:S\d{1,2}(?:E\d{1,3})?|Season\s*\d+|Temporada\s*\d+|Complete)\b/i);
  if (ep && ep[1].trim()) {
    const y = ep[1].match(/^(.*?)[\s([]+((?:19|20)\d{2})[)\]]?\s*$/);
    return y ? { title: y[1].trim(), year: Number(y[2]) } : { title: ep[1].trim(), year: null };
  }
  const m = s.match(/^(.*?)[\s([]+((?:19|20)\d{2})(?:[)\]\s]|$)/);
  if (m && m[1].trim()) return { title: m[1].trim(), year: Number(m[2]) };
  const cut = s.split(/[[(]|\b(?:720p|1080p|2160p|4k|web-?dl|webrip|bluray|hdtv|x264|x265)\b/i)[0];
  return { title: cut.trim() || s.trim(), year: null };
}

/** caminho no uTorrent → caminho visto pela API (TORRENT_PATH_MAP) */
export function mapTorrentPath(p) {
  if (!p) return p;
  for (const [from, to] of S.pathMap) {
    if (p.startsWith(from)) {
      const rest = p.slice(from.length).replace(/\\/g, '/');
      return path.posix.join(to, rest);
    }
  }
  return p;
}

/** resolve o ficheiro de vídeo de um registo media, garantindo que fica dentro do disco */
export function resolveMediaFile(media) {
  const root = S.disks[media.disk];
  if (!root) return null;
  const file = path.resolve(root, media.file_path || libraryRelPath(media));
  const rootResolved = path.resolve(root) + path.sep;
  return file.startsWith(rootResolved) ? file : null;
}

export function asyncHandler(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** "Show.Name.S01E02.1080p.mkv" / "Show 1x02" / "Season 1/Episode 02" → { season, episode } */
export function parseEpisode(raw) {
  const s = String(raw || '');
  let m = s.match(/S(\d{1,2})[ ._-]?E(\d{1,3})/i);
  if (m) return { season: Number(m[1]), episode: Number(m[2]) };
  m = s.match(/\b(\d{1,2})x(\d{2,3})\b/i);
  if (m) return { season: Number(m[1]), episode: Number(m[2]) };
  const sm = s.match(/(?:season|temporada|s)[ ._-]?(\d{1,2})/i);
  const em = s.match(/(?:episode|epis[oó]dio|ep|e)[ ._-]?(\d{1,3})\b/i);
  if (sm && em) return { season: Number(sm[1]), episode: Number(em[1]) };
  return { season: null, episode: null };
}

export const pad2 = (n) => String(n ?? 0).padStart(2, '0');

/**
 * caminho relativo ao disco onde o ficheiro deve viver.
 * Regra: filmes  → {imdbid}.mp4          (padrão por defeito: movies/{imdbid}.mp4)
 *        séries  → {imdbid}_s01_e01.mp4  (padrão por defeito: series/{imdbid}_s{season}_e{episode}.mp4)
 * A extensão segue o ficheiro real (ext): um .mkv importado fica {imdbid}.mkv até ser convertido.
 * Os padrões mudam-se em Admin → Definições → Ficheiros. Placeholders:
 *   {imdbid} {season} {episode} (2 dígitos) {name} {year} {ext}
 * Registos antigos sem imdbid usam o nome do título.
 */
export function libraryRelPath({ type, name, ext = 'mp4', season, episode, imdbid, year }) {
  const isEp = type === 'series' && season != null && episode != null;
  const id = imdbid ? String(imdbid).trim() : safeFileName(name);
  const tpl = String(isEp ? S.episodePattern : S.moviePattern);
  const e = String(ext || 'mp4').replace(/^\./, '').toLowerCase();
  const rel = String(tpl)
    .replace(/\{imdbid\}/g, id)
    .replace(/\{season\}/g, pad2(season))
    .replace(/\{episode\}/g, pad2(episode))
    .replace(/\{name\}/g, safeFileName(name))
    .replace(/\{year\}/g, year ?? '')
    .replace(/\{ext\}/g, e);
  // padrões antigos com ".mp4" escrito à mão → ficam com a extensão real do ficheiro
  const fixed = !tpl.includes('{ext}') && e !== 'mp4' ? rel.replace(/\.mp4$/i, `.${e}`) : rel;
  return path.normalize(fixed).replace(/^(\.\.[\/\\])+/, '');
}
