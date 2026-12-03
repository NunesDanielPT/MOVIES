/**
 * Definições guardadas na base de dados (tabela settings) e editáveis no painel.
 * `S` é um objeto vivo: o código lê S.disks, S.omdbKey, etc. e é atualizado ao gravar.
 */
import { pool } from './db.js';
import { parseDisks, parsePathMap } from './config.js';

const env = process.env;

// chave na BD → { default, tipo }
const DEFS = {
  site_name: { def: env.SITE_NAME || 'MOVIESFLIX', type: 'string' },
  require_login: { def: env.REQUIRE_LOGIN ?? 'true', type: 'bool' },
  allow_signup: { def: env.ALLOW_SIGNUP ?? 'false', type: 'bool' },
  utorrent_host: { def: env.UTORRENT_HOST || '127.0.0.1', type: 'string' },
  utorrent_port: { def: env.UTORRENT_PORT || '8080', type: 'number' },
  utorrent_user: { def: env.UTORRENT_USER || 'admin', type: 'string' },
  utorrent_pass: { def: env.UTORRENT_PASS || '', type: 'secret' },
  utorrent_ssl: { def: env.UTORRENT_SSL ?? 'false', type: 'bool' },
  omdb_api_key: { def: env.OMDB_API_KEY || '', type: 'secret' },
  disks: { def: env.DISKS || '{"library":"/media/library"}', type: 'json' },
  default_disk: { def: env.DEFAULT_DISK || '', type: 'string' },
  torrent_path_map: { def: env.TORRENT_PATH_MAP || '', type: 'string' },
  // pasta onde ficam os torrents descarregados: como a API a vê (contentor) e como o uTorrent a vê
  torrent_dir: { def: env.TORRENT_DIR || '', type: 'string' },
  torrent_dir_client: { def: env.TORRENT_DIR_CLIENT || '', type: 'string' },
  default_import_mode: { def: env.DEFAULT_IMPORT_MODE || 'hardlink', type: 'string' },
  imdb_suggest_url: { def: env.IMDB_SUGGEST_URL || 'https://v3.sg.media-imdb.com/suggestion/x/{search}.json?includeVideos=0', type: 'string' },
  yts_api_url: { def: env.YTS_API_URL || '', type: 'string' },
  torznab_url: { def: env.TORZNAB_URL || '', type: 'string' },
  torznab_api_key: { def: env.TORZNAB_API_KEY || '', type: 'secret' },
  movie_path_pattern: { def: env.MOVIE_PATH_PATTERN || 'movies/{imdbid}.mp4', type: 'string' },
  episode_path_pattern: { def: env.EPISODE_PATH_PATTERN || 'series/{imdbid}_s{season}_e{episode}.mp4', type: 'string' },
  ffmpeg_crf: { def: env.FFMPEG_CRF || '21', type: 'number' },
  opensubtitles_url: { def: env.OPENSUBTITLES_URL || 'http://rest.opensubtitles.org/search/imdbid-{imdbid}', type: 'string' },
  opensubtitles_user_agent: { def: env.OPENSUBTITLES_USER_AGENT || 'TemporaryUserAgent', type: 'string' },
  subtitle_languages: { def: env.SUBTITLE_LANGUAGES || 'por,pob,eng', type: 'string' },
  subtitle_all_languages: { def: 'false', type: 'bool' },
  subtitle_auto: { def: env.SUBTITLE_AUTO ?? 'true', type: 'bool' },
  magnet_trackers: {
    def: env.MAGNET_TRACKERS || [
      'udp://tracker.opentrackr.org:1337/announce',
      'udp://open.stealth.si:80/announce',
      'udp://tracker.torrent.eu.org:451/announce',
      'udp://exodus.desync.com:6969/announce',
      'udp://open.demonii.com:1337/announce',
    ].join('\n'),
    type: 'string',
  },
};

export const SECRET_MASK = '••••••••';

const raw = {};
export const S = {};

function cast(key, value) {
  const t = DEFS[key].type;
  if (t === 'bool') return value === true || value === 'true' || value === '1';
  if (t === 'number') return Number(value);
  if (t === 'json') return parseDisks(value);
  return value ?? '';
}

function rebuild() {
  for (const k of Object.keys(DEFS)) raw[k] ??= DEFS[k].def;
  const disks = cast('disks', raw.disks);
  Object.assign(S, {
    siteName: raw.site_name,
    requireLogin: cast('require_login', raw.require_login),
    allowSignup: cast('allow_signup', raw.allow_signup),
    utorrent: {
      host: raw.utorrent_host,
      port: cast('utorrent_port', raw.utorrent_port),
      user: raw.utorrent_user,
      pass: raw.utorrent_pass,
      ssl: cast('utorrent_ssl', raw.utorrent_ssl),
    },
    omdbKey: raw.omdb_api_key,
    disks,
    defaultDisk: raw.default_disk && disks[raw.default_disk] ? raw.default_disk : Object.keys(disks)[0] || null,
    torrentDir: (raw.torrent_dir || '').trim().replace(/\/+$/, ''),
    torrentDirClient: (raw.torrent_dir_client || '').trim().replace(/[\\/]+$/, ''),
    // caminho do uTorrent → caminho na API (pasta dos torrents primeiro, depois o mapeamento manual)
    pathMap: [
      ...((raw.torrent_dir || '').trim() && (raw.torrent_dir_client || '').trim() && raw.torrent_dir.trim() !== raw.torrent_dir_client.trim()
        ? [[raw.torrent_dir_client.trim().replace(/[\\/]+$/, ''), raw.torrent_dir.trim().replace(/\/+$/, '')]] : []),
      ...parsePathMap(raw.torrent_path_map),
    ],
    defaultImportMode: raw.default_import_mode || 'hardlink',
    imdbSuggestUrl: raw.imdb_suggest_url,
    ytsApiUrl: raw.yts_api_url,
    torznabUrl: raw.torznab_url,
    torznabApiKey: raw.torznab_api_key,
    moviePattern: raw.movie_path_pattern || 'movies/{imdbid}.mp4',
    episodePattern: raw.episode_path_pattern || 'series/{imdbid}_s{season}_e{episode}.mp4',
    ffmpegCrf: cast('ffmpeg_crf', raw.ffmpeg_crf) || 21,
    openSubsUrl: raw.opensubtitles_url,
    openSubsUserAgent: raw.opensubtitles_user_agent,
    subtitleLanguages: String(raw.subtitle_languages || '').split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean),
    subtitleAllLanguages: cast('subtitle_all_languages', raw.subtitle_all_languages),
    subtitleAuto: cast('subtitle_auto', raw.subtitle_auto),
    magnetTrackers: String(raw.magnet_trackers || '').split(/[\s,]+/).map((x) => x.trim()).filter(Boolean),
  });
  listeners.forEach((fn) => fn(S));
}

const listeners = new Set();
export const onSettingsChange = (fn) => listeners.add(fn);

export async function loadSettings() {
  const [rows] = await pool.query('SELECT k, v FROM settings');
  for (const r of rows) if (DEFS[r.k]) raw[r.k] = r.v;
  // nome antigo por omissão → novo nome da marca
  if (raw.site_name === 'MOVIES') raw.site_name = 'MOVIESFLIX';
  rebuild();
}

/** valores para o painel (segredos mascarados) */
export function publicSettings() {
  const out = {};
  for (const [k, d] of Object.entries(DEFS)) {
    let v = raw[k];
    if (d.type === 'secret') v = v ? SECRET_MASK : '';
    else if (d.type === 'bool') v = cast(k, v);
    else if (d.type === 'number') v = Number(v);
    else if (d.type === 'json') v = cast(k, v);
    out[k] = v;
  }
  return out;
}

export async function saveSettings(patch) {
  for (const [k, value] of Object.entries(patch || {})) {
    if (!DEFS[k]) continue;
    if (DEFS[k].type === 'secret' && value === SECRET_MASK) continue; // não mudou
    let v = value;
    if (DEFS[k].type === 'json') v = JSON.stringify(typeof value === 'string' ? parseDisks(value) : value);
    else v = String(value ?? '');
    raw[k] = v;
    await pool.query('INSERT INTO settings (k, v) VALUES (?, ?) ON DUPLICATE KEY UPDATE v = VALUES(v)', [k, v]);
  }
  rebuild();
  return publicSettings();
}
