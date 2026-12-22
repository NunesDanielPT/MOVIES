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
  // TMDB: logótipos, fundos, elenco com fotos e sinopse em português na página de detalhe
  tmdb_api_key: { def: env.TMDB_API_KEY || '', type: 'secret' },
  tmdb_language: { def: env.TMDB_LANGUAGE || 'pt-PT', type: 'string' },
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
  // segundos à espera do Jackett/Prowlarr (só responde quando todos os indexadores responderem)
  torznab_timeout: { def: env.TORZNAB_TIMEOUT || '90', type: 'string' },
  torznab_api_key: { def: env.TORZNAB_API_KEY || '', type: 'secret' },
  movie_path_pattern: { def: env.MOVIE_PATH_PATTERN || 'movies/{imdbid}.mp4', type: 'string' },
  episode_path_pattern: { def: env.EPISODE_PATH_PATTERN || 'series/{imdbid}_s{season}_e{episode}.mp4', type: 'string' },
  ffmpeg_crf: { def: env.FFMPEG_CRF || '21', type: 'number' },
  // conversão para MP4 (ffmpeg) — escolhidas em listas no painel
  ffmpeg_hw: { def: env.FFMPEG_HW || 'auto', type: 'string' }, // auto | none | nvidia | intel
  ffmpeg_video_codec: { def: env.FFMPEG_VIDEO_CODEC || 'h264', type: 'string' }, // h264 | hevc
  ffmpeg_video_mode: { def: env.FFMPEG_VIDEO_MODE || 'auto', type: 'string' }, // auto (copia se o browser tocar) | always
  ffmpeg_preset: { def: env.FFMPEG_PRESET || 'veryfast', type: 'string' },
  ffmpeg_tune: { def: env.FFMPEG_TUNE || 'none', type: 'string' },
  ffmpeg_max_height: { def: env.FFMPEG_MAX_HEIGHT || '0', type: 'string' },
  ffmpeg_hw_decode: { def: env.FFMPEG_HW_DECODE ?? 'true', type: 'bool' },
  ffmpeg_gpu: { def: env.FFMPEG_GPU || '0', type: 'string' }, // índice da GPU NVIDIA
  ffmpeg_vaapi_device: { def: env.FFMPEG_VAAPI_DEVICE || '/dev/dri/renderD128', type: 'string' },
  ffmpeg_audio_mode: { def: env.FFMPEG_AUDIO_MODE || 'auto', type: 'string' }, // auto (copia AAC) | always
  ffmpeg_audio_bitrate: { def: env.FFMPEG_AUDIO_BITRATE || 'auto', type: 'string' },
  ffmpeg_audio_channels: { def: env.FFMPEG_AUDIO_CHANNELS || 'original', type: 'string' },
  ffmpeg_audio_lang: { def: env.FFMPEG_AUDIO_LANG || 'first', type: 'string' },
  // 'one' = só a faixa preferida (poupa espaço) · 'all' = todas, com a preferida em 1.º (dá para trocar depois)
  ffmpeg_audio_tracks: { def: env.FFMPEG_AUDIO_TRACKS || 'one', type: 'string' },
  ffmpeg_threads: { def: env.FFMPEG_THREADS || '0', type: 'string' },
  ffmpeg_extract_subs: { def: env.FFMPEG_EXTRACT_SUBS ?? 'true', type: 'bool' },
  ffmpeg_hw_fallback: { def: 'true', type: 'bool' },
  // converter numa pasta local do contentor (discos montados por rede/SSH podem falhar a meio)
  // quantas conversões correm ao mesmo tempo (as outras esperam na fila)
  // quantas cópias/movimentos para a biblioteca correm ao mesmo tempo (as outras esperam na fila)
  copy_concurrency: { def: env.COPY_CONCURRENCY || '1', type: 'string' },
  ffmpeg_concurrency: { def: env.FFMPEG_CONCURRENCY || '1', type: 'string' },
  // o ffmpeg corre com prioridade baixa (nice) para o servidor não ficar lento durante as conversões
  ffmpeg_low_priority: { def: env.FFMPEG_LOW_PRIORITY ?? 'true', type: 'bool' },
  ffmpeg_local_work: { def: env.FFMPEG_LOCAL_WORK ?? 'true', type: 'bool' },
  // introdução antes dos filmes
  intro_enabled: { def: env.INTRO_ENABLED ?? 'true', type: 'bool' },
  intro_sound: { def: env.INTRO_SOUND ?? 'true', type: 'bool' },
  // séries: segundos da contagem para o próximo episódio (0 = só o botão, sem passar sozinho)
  player_next_countdown: { def: '10', type: 'string' },
  // séries: botão "Saltar intro" (auto = salta sozinho)
  player_skip_intro: { def: 'button', type: 'string' }, // button | auto | off
  player_thumbs: { def: 'true', type: 'bool' }, // miniaturas na barra de tempo do leitor do site
  // séries: detetar sozinho a intro e os créditos das temporadas novas (lib/detect.js)
  markers_auto: { def: env.MARKERS_AUTO ?? 'true', type: 'bool' },
  intro_frequency: { def: env.INTRO_FREQUENCY || 'always', type: 'string' }, // always | session | first
  // APIMesh
  mesh_enabled: { def: env.MESH_ENABLED ?? 'true', type: 'bool' },
  mesh_name: { def: env.MESH_NAME || '', type: 'string' },
  mesh_show_remote: { def: env.MESH_SHOW_REMOTE ?? 'true', type: 'bool' },
  // segurança (tudo desligado por omissão → comportamento igual ao de antes)
  sec_approval: { def: env.SEC_APPROVAL || 'off', type: 'string' }, // off | over_limit | always
  sec_device_limit: { def: 'false', type: 'bool' },
  sec_max_devices: { def: '3', type: 'number' },
  sec_limit_action: { def: 'block', type: 'string' }, // block | replace_oldest
  sec_stream_limit: { def: 'false', type: 'bool' },
  sec_max_streams: { def: '2', type: 'number' },
  sec_inactive_days: { def: '0', type: 'number' },
  sec_legacy_sessions: { def: 'true', type: 'bool' }, // aceita sessões antigas (sem dispositivo)
  sec_secure_links: { def: 'false', type: 'bool' },
  sec_link_hours: { def: '6', type: 'number' },
  sec_geoip: { def: 'false', type: 'bool' },
  sec_alert_concurrent_ips: { def: 'false', type: 'bool' },
  sec_alert_ips_week: { def: '0', type: 'number' },
  sec_alert_failed_logins: { def: '0', type: 'number' },
  sec_failed_block_minutes: { def: '15', type: 'number' },
  sec_alert_action: { def: 'notify', type: 'string' }, // notify | block_device | block_account
  // tráfego
  traffic_stream_mbps: { def: '0', type: 'number' },
  traffic_server_mbps: { def: '0', type: 'number' },
  traffic_cap_gb: { def: '0', type: 'number' },
  traffic_cap_action: { def: 'warn', type: 'string' }, // warn | block
  traffic_retention_days: { def: '365', type: 'number' },
  opensubtitles_url: { def: env.OPENSUBTITLES_URL || 'http://rest.opensubtitles.org/search/imdbid-{imdbid}', type: 'string' },
  opensubtitles_user_agent: { def: env.OPENSUBTITLES_USER_AGENT || 'TemporaryUserAgent', type: 'string' },
  subtitle_languages: { def: env.SUBTITLE_LANGUAGES || 'por,pob,eng', type: 'string' },
  subtitle_all_languages: { def: 'false', type: 'bool' },
  subtitle_auto: { def: env.SUBTITLE_AUTO ?? 'true', type: 'bool' },
  // acertar sozinho o atraso/velocidade das legendas guardadas (lib/subalign.js)
  subtitle_auto_sync: { def: env.SUBTITLE_AUTO_SYNC ?? 'true', type: 'bool' },
  // legenda que não bate certo (outra versão): procurar sozinho outra no OpenSubtitles (hash do ficheiro primeiro)
  subtitle_auto_replace: { def: env.SUBTITLE_AUTO_REPLACE ?? 'true', type: 'bool' },
  // downloads do OpenSubtitles por dia (0 = sem limite); as tarefas automáticas usam no máximo metade
  opensubtitles_daily_limit: { def: env.OPENSUBTITLES_DAILY_LIMIT || '100', type: 'number' },
  // Whisper (contentor movies-whisper, opcional): desligado = as legendas acertam-se só pela voz no som (como antes)
  // vigiar os discos (lib/diskwatch.js): alerta quando um disco desaparece ou há títulos sem ficheiro
  disk_watch: { def: env.DISK_WATCH ?? 'true', type: 'bool' },
  // notificações por Telegram (lib/notify.js): token do bot (@BotFather) e chat de destino
  notify_telegram_token: { def: env.NOTIFY_TELEGRAM_TOKEN || '', type: 'secret' },
  notify_telegram_chat: { def: env.NOTIFY_TELEGRAM_CHAT || '', type: 'string' },
  // enviar também os alertas de segurança (dois IPs, logins falhados, teto de tráfego…)
  notify_security: { def: env.NOTIFY_SECURITY ?? 'false', type: 'bool' },
  whisper_enabled: { def: env.WHISPER_ENABLED ?? 'false', type: 'bool' },
  whisper_url: { def: env.WHISPER_URL || 'http://movies-whisper:9000', type: 'string' },
  whisper_model: { def: env.WHISPER_MODEL || 'small', type: 'string' },
  // gerar sozinho uma legenda para os títulos que ficaram sem nenhuma
  whisper_auto_generate: { def: env.WHISPER_AUTO_GENERATE ?? 'false', type: 'bool' },
  // legenda gerada: 'transcribe' (na língua falada), 'translate' (traduzida para inglês) ou 'pt' (traduzida para português)
  whisper_task: { def: env.WHISPER_TASK || 'transcribe', type: 'string' },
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
    tmdb: { key: raw.tmdb_api_key || '', language: (raw.tmdb_language || 'pt-PT').trim() || 'pt-PT' },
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
    torznabTimeout: Math.min(300, Math.max(10, Number(raw.torznab_timeout) || 90)),
    torznabApiKey: raw.torznab_api_key,
    moviePattern: raw.movie_path_pattern || 'movies/{imdbid}.mp4',
    episodePattern: raw.episode_path_pattern || 'series/{imdbid}_s{season}_e{episode}.mp4',
    ffmpegCrf: cast('ffmpeg_crf', raw.ffmpeg_crf) || 21,
    files: { concurrency: Math.min(8, Math.max(1, Number(raw.copy_concurrency) || 1)) },
    ffmpeg: {
      hw: raw.ffmpeg_hw, videoCodec: raw.ffmpeg_video_codec, videoMode: raw.ffmpeg_video_mode, preset: raw.ffmpeg_preset, tune: raw.ffmpeg_tune,
      maxHeight: Number(raw.ffmpeg_max_height) || 0, hwDecode: cast('ffmpeg_hw_decode', raw.ffmpeg_hw_decode), gpu: raw.ffmpeg_gpu || '0',
      vaapiDevice: raw.ffmpeg_vaapi_device, audioMode: raw.ffmpeg_audio_mode, audioBitrate: raw.ffmpeg_audio_bitrate,
      audioChannels: raw.ffmpeg_audio_channels, audioLang: raw.ffmpeg_audio_lang, audioTracks: raw.ffmpeg_audio_tracks === 'all' ? 'all' : 'one', threads: Number(raw.ffmpeg_threads) || 0,
      extractSubs: cast('ffmpeg_extract_subs', raw.ffmpeg_extract_subs), hwFallback: cast('ffmpeg_hw_fallback', raw.ffmpeg_hw_fallback),
      localWork: cast('ffmpeg_local_work', raw.ffmpeg_local_work),
      concurrency: Math.min(8, Math.max(1, Number(raw.ffmpeg_concurrency) || 1)),
      lowPriority: cast('ffmpeg_low_priority', raw.ffmpeg_low_priority),
      crf: cast('ffmpeg_crf', raw.ffmpeg_crf) || 21,
    },
    player: {
      nextCountdown: Math.min(60, Math.max(0, Number(raw.player_next_countdown) || 0)),
      skipIntro: ['button', 'auto', 'off'].includes(raw.player_skip_intro) ? raw.player_skip_intro : 'button',
      thumbs: cast('player_thumbs', raw.player_thumbs),
    },
    markersAuto: cast('markers_auto', raw.markers_auto),
    intro: { enabled: cast('intro_enabled', raw.intro_enabled), sound: cast('intro_sound', raw.intro_sound), frequency: raw.intro_frequency || 'always' },
    mesh: { enabled: cast('mesh_enabled', raw.mesh_enabled), name: raw.mesh_name || '', showRemote: cast('mesh_show_remote', raw.mesh_show_remote) },
    security: {
      approval: ['off', 'over_limit', 'always'].includes(raw.sec_approval) ? raw.sec_approval : 'off',
      deviceLimit: cast('sec_device_limit', raw.sec_device_limit),
      maxDevices: Math.max(1, Number(raw.sec_max_devices) || 3),
      limitAction: raw.sec_limit_action === 'replace_oldest' ? 'replace_oldest' : 'block',
      streamLimit: cast('sec_stream_limit', raw.sec_stream_limit),
      maxStreams: Math.max(1, Number(raw.sec_max_streams) || 2),
      inactiveDays: Math.max(0, Number(raw.sec_inactive_days) || 0),
      legacySessions: cast('sec_legacy_sessions', raw.sec_legacy_sessions),
      secureLinks: cast('sec_secure_links', raw.sec_secure_links),
      linkHours: Math.min(72, Math.max(1, Number(raw.sec_link_hours) || 6)),
      geoip: cast('sec_geoip', raw.sec_geoip),
      alertConcurrentIps: cast('sec_alert_concurrent_ips', raw.sec_alert_concurrent_ips),
      alertIpsWeek: Math.max(0, Number(raw.sec_alert_ips_week) || 0),
      alertFailedLogins: Math.max(0, Number(raw.sec_alert_failed_logins) || 0),
      failedBlockMinutes: Math.max(0, Number(raw.sec_failed_block_minutes) || 0),
      alertAction: ['notify', 'block_device', 'block_account'].includes(raw.sec_alert_action) ? raw.sec_alert_action : 'notify',
    },
    traffic: {
      streamMbps: Math.max(0, Number(raw.traffic_stream_mbps) || 0),
      serverMbps: Math.max(0, Number(raw.traffic_server_mbps) || 0),
      capGb: Math.max(0, Number(raw.traffic_cap_gb) || 0),
      capAction: raw.traffic_cap_action === 'block' ? 'block' : 'warn',
      retentionDays: Math.max(7, Number(raw.traffic_retention_days) || 365),
    },
    diskWatch: cast('disk_watch', raw.disk_watch),
    notify: {
      telegramToken: String(raw.notify_telegram_token || '').trim(),
      telegramChat: String(raw.notify_telegram_chat || '').trim(),
      security: cast('notify_security', raw.notify_security),
    },
    openSubsUrl: raw.opensubtitles_url,
    openSubsUserAgent: raw.opensubtitles_user_agent,
    openSubsDailyLimit: Math.max(0, Number(raw.opensubtitles_daily_limit) || 0),
    subtitleAutoReplace: cast('subtitle_auto_replace', raw.subtitle_auto_replace),
    whisper: {
      enabled: cast('whisper_enabled', raw.whisper_enabled),
      url: String(raw.whisper_url || '').trim().replace(/\/+$/, ''),
      model: String(raw.whisper_model || 'small').trim() || 'small',
      autoGenerate: cast('whisper_auto_generate', raw.whisper_auto_generate),
      task: ['translate', 'pt'].includes(raw.whisper_task) ? raw.whisper_task : 'transcribe',
    },
    subtitleLanguages: String(raw.subtitle_languages || '').split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean),
    subtitleAllLanguages: cast('subtitle_all_languages', raw.subtitle_all_languages),
    subtitleAuto: cast('subtitle_auto', raw.subtitle_auto),
    subtitleAutoSync: cast('subtitle_auto_sync', raw.subtitle_auto_sync),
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
