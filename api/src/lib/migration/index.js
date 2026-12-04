/**
 * Migração genérica: qualquer tabela/coleção de origem → qualquer tabela da BD movies,
 * com mapeamento campo a campo escolhido no painel.
 *
 * Para a tabela "media" há regras próprias:
 *  - id: _id/ObjectId (24 hex) mantém-se; outro valor gera um id estável (o mesmo em cada importação)
 *  - type: "serie/tv/show…" → series; temporada/episódio também detetados no imdbid (tt…_s01_e02) e no nome (S01E02 / 1x02)
 *  - image: data URI, BLOB, base64 "cru" ou URL (descarregado) → data URI base64
 *  - subtitle: data URI, texto SRT/VTT/ASS ou URL → WebVTT em base64
 *  - imdbid numérico → tt0000000
 */
import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import axios from 'axios';
import { pool } from '../../db.js';
import { config } from '../../config.js';
import { S } from '../../settings.js';
import { resolveMediaFile, HttpError } from '../util.js';
import { toVttDataUri } from '../subtitles.js';
import { withSource, openSource, describeTable, getPath, preview as previewValue } from './sources.js';
import { invalidateCatalog } from '../cache.js';

export { DRIVERS } from './sources.js';

const HIDDEN_TARGETS = new Set(['api_logs', 'audit_log']);

/* ---------------- destino (BD movies) ---------------- */

const MEDIA_INFO = {
  id: 'Id de 24 hex. Do MongoDB, o _id mantém-se (os links antigos continuam). Sem id, é gerado um estável.',
  name: 'Obrigatório. Nas séries é o nome da série.',
  ext: 'Extensão (por omissão mp4).',
  imdbid: 'tt1234567. Aceita também tt…_s01_e02 (deteta temporada/episódio).',
  image: 'Poster: data URI, BLOB, base64 ou URL (é descarregado e guardado em base64).',
  type: 'movies ou series (aceita "serie", "tv", "show"…).',
  disk: 'Nome do disco em Discos.',
  hits: 'Visualizações.',
  imdbrating: 'Ex.: 7.5/10',
  creation_date: 'Data de criação.',
  year: 'Ano.',
  subtitle: 'Legenda: data URI, texto SRT/VTT/ASS ou URL → WebVTT em base64.',
  season: 'Temporada (séries).',
  episode: 'Episódio (séries).',
  plot: 'Sinopse.',
  genre: 'Géneros (listas são juntas com vírgulas).',
  file_path: 'Caminho do vídeo relativo ao disco (vazio = padrão {imdbid}.mp4).',
  torrent_hash: 'Hash do torrent de origem.',
};

export async function listTargets() {
  const [rows] = await pool.query(
    `SELECT c.TABLE_NAME AS t, c.COLUMN_NAME AS name, c.DATA_TYPE AS dataType, c.COLUMN_TYPE AS type, c.CHARACTER_MAXIMUM_LENGTH AS maxLength,
            c.IS_NULLABLE AS nullable, c.COLUMN_DEFAULT AS def, c.COLUMN_KEY AS ckey, c.EXTRA AS extra, tb.TABLE_TYPE AS tableType, tb.TABLE_ROWS AS n
       FROM information_schema.COLUMNS c JOIN information_schema.TABLES tb ON tb.TABLE_SCHEMA = c.TABLE_SCHEMA AND tb.TABLE_NAME = c.TABLE_NAME
      WHERE c.TABLE_SCHEMA = DATABASE() ORDER BY c.TABLE_NAME, c.ORDINAL_POSITION`,
  );
  const map = new Map();
  for (const r of rows) {
    if (HIDDEN_TARGETS.has(r.t)) continue;
    if (config.mediaTable !== 'media' && r.t === config.mediaTable) continue; // usa-se a view "media"
    if (!map.has(r.t)) map.set(r.t, { name: r.t, rows: r.n == null ? null : Number(r.n), columns: [] });
    const auto = /auto_increment/i.test(r.extra || '');
    map.get(r.t).columns.push({
      name: r.name,
      type: r.type,
      dataType: r.dataType,
      maxLength: r.maxLength == null ? null : Number(r.maxLength),
      primary: r.ckey === 'PRI',
      auto,
      required: r.nullable === 'NO' && r.def == null && !auto && !(r.t === 'media' && ['id', 'type', 'disk', 'ext', 'hits', 'creation_date'].includes(r.name)),
      info: r.t === 'media' ? MEDIA_INFO[r.name] || null : null,
    });
  }
  const list = [...map.values()];
  for (const t of list) {
    if (t.rows == null || t.name === 'media') {
      t.rows = await pool.query(`SELECT COUNT(*) AS n FROM \`${t.name}\``).then(([[x]]) => Number(x.n)).catch(() => null);
    }
  }
  return list.sort((a, b) => (a.name === 'media' ? -1 : b.name === 'media' ? 1 : a.name.localeCompare(b.name)));
}

async function targetInfo(name) {
  const t = (await listTargets()).find((x) => x.name === name);
  if (!t) throw new HttpError(404, `A tabela de destino "${name}" não existe na base de dados movies`);
  return t;
}

/* ---------------- sugestão automática ---------------- */

const ALIASES = {
  id: ['_id', 'id', 'uuid', 'objectid', 'guid', 'codigo'],
  name: ['name', 'title', 'nome', 'nombre', 'titulo', 'original_title', 'originaltitle', 'series_name', 'show'],
  ext: ['ext', 'extension', 'extensao', 'format', 'container'],
  imdbid: ['imdbid', 'imdb_id', 'imdb', 'tconst', 'imdbcode'],
  image: ['image', 'poster', 'img', 'cover', 'capa', 'portada', 'poster_url', 'imagem', 'thumbnail', 'thumb', 'poster_base64', 'artwork'],
  type: ['type', 'tipo', 'kind', 'category', 'media_type', 'mediatype'],
  disk: ['disk', 'disco', 'drive', 'volume', 'storage'],
  hits: ['hits', 'views', 'plays', 'visualizacoes', 'vistas', 'visitas', 'playcount', 'view_count'],
  imdbrating: ['imdbrating', 'imdb_rating', 'rating', 'nota', 'classificacao', 'score', 'vote_average'],
  creation_date: ['creation_date', 'createdat', 'created_at', 'created', 'adicionado', 'criado', 'criado_em', 'date', 'added', 'dateadded', 'date_added', 'data'],
  year: ['year', 'ano', 'anio', 'release_year', 'releaseyear'],
  subtitle: ['subtitle', 'subtitles', 'legenda', 'legendas', 'sub', 'srt', 'vtt'],
  season: ['season', 'temporada', 'seasonnumber', 'season_number'],
  episode: ['episode', 'episodio', 'episodenumber', 'episode_number', 'ep'],
  plot: ['plot', 'description', 'sinopse', 'overview', 'summary', 'descricao'],
  genre: ['genre', 'genres', 'genero', 'generos'],
  file_path: ['file_path', 'filepath', 'path', 'file', 'caminho', 'location'],
  torrent_hash: ['torrent_hash', 'hash', 'infohash', 'info_hash'],
};
const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');

export function suggestMapping(fields, target) {
  const names = fields.map((f) => f.name);
  const byNorm = new Map();
  names.forEach((n) => { if (!byNorm.has(norm(n))) byNorm.set(norm(n), n); });
  const used = new Set();
  const out = {};
  for (const col of target.columns) {
    const options = [col.name, ...(target.name === 'media' ? ALIASES[col.name] || [] : [])].map(norm);
    const hit = options.map((o) => byNorm.get(o)).find((n) => n && !used.has(n));
    if (hit) { out[col.name] = hit; used.add(hit); }
  }
  return out;
}

/* ---------------- conversões ---------------- */

const num = (v) => {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  const n = Number(String(v).replace(',', '.').replace(/[^\d.eE-]/g, ''));
  return Number.isFinite(n) ? n : null;
};

function toDate(v) {
  if (v == null || v === '') return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v;
  if (typeof v === 'number') return new Date(v < 1e12 ? v * 1000 : v);
  if (typeof v === 'object' && v.$date) return new Date(v.$date);
  if (/^\d{10,13}$/.test(String(v))) return toDate(Number(v));
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

const asText = (v) => {
  if (v == null) return null;
  if (Buffer.isBuffer(v)) return v.toString('utf8');
  if (v instanceof Date) return v.toISOString();
  if (Array.isArray(v)) return v.map(asText).join(', ');
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
};

function sniffMime(buf) {
  if (buf[0] === 0x89 && buf[1] === 0x50) return 'image/png';
  if (buf[0] === 0x47 && buf[1] === 0x49) return 'image/gif';
  if (buf.slice(0, 4).toString() === 'RIFF') return 'image/webp';
  return 'image/jpeg';
}

const isUrl = (s) => typeof s === 'string' && /^https?:\/\//i.test(s.trim());
const isRawBase64 = (s) => typeof s === 'string' && s.length > 200 && /^[A-Za-z0-9+/=\s]+$/.test(s.slice(0, 400));

async function download(url) {
  const r = await axios.get(url.trim(), { responseType: 'arraybuffer', timeout: 20000, maxContentLength: 15 * 1024 * 1024, headers: { 'User-Agent': 'Mozilla/5.0' } });
  return Buffer.from(r.data);
}

async function toImage(v, ctx) {
  if (v == null || v === '') return null;
  if (Buffer.isBuffer(v)) return v.length ? `data:${sniffMime(v)};base64,${v.toString('base64')}` : null;
  const s = String(v).trim();
  if (s.startsWith('data:')) return s;
  if (isRawBase64(s)) return `data:${sniffMime(Buffer.from(s.slice(0, 16), 'base64'))};base64,${s.replace(/\s+/g, '')}`;
  if (isUrl(s)) {
    if (ctx.preview) return `[URL → descarregado na importação] ${s}`;
    if (!ctx.downloadImages) return null;
    const buf = await download(s);
    return `data:${sniffMime(buf)};base64,${buf.toString('base64')}`;
  }
  return null;
}

async function toSubtitle(v, ctx) {
  if (v == null || v === '') return null;
  if (Buffer.isBuffer(v)) return toVttDataUri(v);
  const s = String(v);
  if (s.startsWith('data:')) return s;
  if (s.includes('-->') || /^\s*\[Script Info\]/i.test(s)) return toVttDataUri(Buffer.from(s, 'utf8'), /\[Script Info\]/i.test(s) ? 'x.ass' : '');
  if (isUrl(s)) {
    if (ctx.preview) return `[URL → descarregado na importação] ${s}`;
    if (!ctx.downloadImages) return null;
    return toVttDataUri(await download(s), s.split('?')[0]);
  }
  if (isRawBase64(s)) return toVttDataUri(Buffer.from(s, 'base64'));
  return null;
}

const stableId = (...parts) => crypto.createHash('md5').update(parts.map((p) => asText(p) ?? '').join('|')).digest('hex').slice(0, 24);

function coerce(col, v) {
  if (v === undefined) return undefined;
  if (v === null || v === '') return col.required ? (v === '' ? '' : null) : null;
  const t = String(col.dataType).toLowerCase();
  if (/int|decimal|float|double|numeric|bit/.test(t)) return num(v);
  if (/date|time|year/.test(t)) return t === 'year' ? num(v) : toDate(v);
  if (t === 'json') return typeof v === 'string' ? v : JSON.stringify(v);
  if (/blob|binary/.test(t)) return Buffer.isBuffer(v) ? v : Buffer.from(asText(v));
  const s = asText(v);
  return col.maxLength && s.length > col.maxLength ? s.slice(0, col.maxLength) : s;
}

/* ---------------- transformação de uma linha ---------------- */

/**
 * mapping: { colunaDestino: campoOrigem }   fixed: { colunaDestino: valorFixo }
 * devolve { row } ou { skip: 'motivo' }
 */
export async function transformRow(src, job, ctx) {
  const { target, mapping = {}, fixed = {}, table } = job;
  const val = (col) => {
    if (fixed[col] !== undefined && fixed[col] !== null && fixed[col] !== '') return fixed[col];
    return mapping[col] ? getPath(src, mapping[col]) : undefined;
  };

  if (target.name !== 'media') {
    const row = {};
    for (const col of target.columns) {
      const v = coerce(col, val(col.name));
      if (v !== undefined) row[col.name] = v;
    }
    const pk = target.columns.find((c) => c.primary && !c.auto);
    if (pk && row[pk.name] == null && /char/i.test(pk.dataType) && (pk.maxLength || 0) >= 24) row[pk.name] = stableId(table, JSON.stringify(src).slice(0, 2000));
    const missing = target.columns.filter((c) => c.required && (row[c.name] == null || row[c.name] === '')).map((c) => c.name);
    if (missing.length) return { skip: `sem ${missing.join(', ')}`, row };
    return { row };
  }

  // ---- media ----
  let name = asText(val('name'))?.trim() || '';
  let imdbid = asText(val('imdbid'))?.trim() || '';
  let type = String(asText(val('type')) || '').toLowerCase();
  type = /serie|series|tv|show|episod/.test(type) ? 'series' : 'movies';
  let season = num(val('season'));
  let episode = num(val('episode'));

  if (/^\d{5,9}$/.test(imdbid)) imdbid = `tt${imdbid.padStart(7, '0')}`;
  const m = imdbid.match(/^(tt\d+)[_-]s(\d{1,2})[_-]?e(\d{1,3})$/i);
  if (m) {
    imdbid = m[1];
    season ??= Number(m[2]);
    episode ??= Number(m[3]);
    type = 'series';
  }
  const n = name.match(/^(.*?)[\s._-]*(?:S(\d{1,2})[\s._-]?E(\d{1,3})|(\d{1,2})x(\d{2,3}))\b/i);
  if (n && n[1].trim() && !mapping.season && !fixed.season) {
    season ??= Number(n[2] || n[4]);
    episode ??= Number(n[3] || n[5]);
    name = n[1].trim();
    type = 'series';
  }
  if (season != null || episode != null) type = 'series';
  if (fixed.type) type = /serie/.test(String(fixed.type)) ? 'series' : 'movies';
  if (!/^tt\d+$/.test(imdbid)) imdbid = null;

  const rawId = val('id');
  let id = rawId != null ? asText(rawId).trim() : '';
  if (/^[a-f0-9]{24}$/i.test(id)) id = id.toLowerCase();
  else id = id ? stableId(table, id) : stableId(table, name, imdbid, season, episode, asText(val('year')));

  if (!name) return { skip: 'sem nome', row: { id } };

  const notes = [];
  let image = null;
  let subtitle = null;
  try { image = await toImage(val('image'), ctx); } catch (e) { notes.push(`poster: ${e.message}`); }
  try { subtitle = await toSubtitle(val('subtitle'), ctx); } catch (e) { notes.push(`legenda: ${e.message}`); }

  const genreRaw = val('genre');
  const rating = val('imdbrating');
  const ext = String(asText(val('ext')) || 'mp4').replace(/^\./, '').toLowerCase().slice(0, 10);

  const row = {
    id,
    name: name.slice(0, 255),
    ext,
    imdbid,
    image,
    type,
    disk: String(asText(val('disk')) || S.defaultDisk || 'library').slice(0, 64),
    hits: num(val('hits')) || 0,
    imdbrating: rating != null && rating !== '' ? String(asText(rating)).slice(0, 16) : null,
    creation_date: toDate(val('creation_date')) || new Date(),
    year: num(val('year')),
    subtitle,
    season: type === 'series' ? season : null,
    episode: type === 'series' ? episode : null,
    plot: asText(val('plot')) || null,
    genre: Array.isArray(genreRaw) ? genreRaw.join(', ') : asText(genreRaw) || null,
  };
  const fp = asText(val('file_path'));
  if (fp && target.columns.some((c) => c.name === 'file_path')) row.file_path = fp;
  const th = asText(val('torrent_hash'));
  if (th && target.columns.some((c) => c.name === 'torrent_hash')) row.torrent_hash = th.slice(0, 64);

  // campos sem origem não entram (assim uma atualização não apaga o que já existe)
  const given = new Set([...Object.keys(mapping), ...Object.keys(fixed)]);
  for (const k of ['image', 'subtitle', 'imdbid', 'imdbrating', 'year', 'plot', 'genre']) if (!given.has(k) && row[k] == null) delete row[k];
  const always = ['name', 'type', 'season', 'episode'];
  const updatable = Object.keys(row).filter((k) => k !== 'id' && (given.has(k) || always.includes(k)));
  return { row, notes, updatable };
}

/* ---------------- browse / campos ---------------- */

export async function browseSource(conn, database) {
  return withSource(conn, database, async (src) => ({
    database: src.database,
    databases: await src.databases().catch(() => [src.database]),
    tables: await src.tables(),
  }));
}

export async function sourceFields(conn, database, table, target) {
  const desc = await withSource(conn, database, (src) => describeTable(src, table));
  const t = target ? await targetInfo(target).catch(() => null) : null;
  return { ...desc, suggested: t ? suggestMapping(desc.fields, t) : {} };
}

/* ---------------- pré-visualização ---------------- */

function cleanMapping(job, target) {
  const cols = new Set(target.columns.map((c) => c.name));
  const mapping = {};
  const fixed = {};
  for (const [k, v] of Object.entries(job.mapping || {})) if (cols.has(k) && v) mapping[k] = String(v);
  for (const [k, v] of Object.entries(job.fixed || {})) if (cols.has(k) && v !== '' && v != null) fixed[k] = v;
  if (!Object.keys(mapping).length && !Object.keys(fixed).length) throw new HttpError(400, 'Liga pelo menos um campo de origem a uma coluna de destino');
  return { mapping, fixed };
}

const showRow = (row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, previewValue(v)]));

export async function previewMigration(job) {
  const target = await targetInfo(job.target);
  const { mapping, fixed } = cleanMapping(job, target);
  const spec = { ...job, target, mapping, fixed };
  return withSource(job.conn, job.database, async (src) => {
    const total = await src.count(job.table).catch(() => null);
    const raw = await src.rows(job.table, 0, 60);
    const results = [];
    for (const r of raw) results.push(await transformRow(r, spec, { preview: true }));
    const rows = results.filter((x) => !x.skip).map((x) => x.row);
    const pk = target.columns.find((c) => c.primary)?.name;
    let existing = 0;
    const ids = pk ? rows.map((r) => r[pk]).filter((v) => v != null) : [];
    if (ids.length) existing = await pool.query(`SELECT COUNT(*) AS n FROM \`${target.name}\` WHERE \`${pk}\` IN (?)`, [ids]).then(([[c]]) => Number(c.n)).catch(() => 0);

    const out = {
      total, analysed: raw.length, ok: rows.length,
      skipped: results.filter((x) => x.skip).map((x) => ({ reason: x.skip, id: x.row?.id || null })).slice(0, 20),
      skippedCount: results.filter((x) => x.skip).length,
      existing, primaryKey: pk || null,
      columns: Object.keys(rows[0] || Object.fromEntries(Object.keys({ ...mapping, ...fixed }).map((k) => [k, 1]))),
      sample: rows.slice(0, 15).map(showRow),
      unmappedRequired: target.columns.filter((c) => c.required && !mapping[c.name] && !fixed[c.name]).map((c) => c.name),
    };
    if (target.name === 'media') {
      const checked = rows.slice(0, 40);
      let found = 0;
      const missingSample = [];
      for (const r of checked) {
        const f = resolveMediaFile(r);
        if (f && (await fsp.access(f).then(() => true, () => false))) found++;
        else if (missingSample.length < 8) missingSample.push({ name: r.name, season: r.season, episode: r.episode, path: f || `disco "${r.disk}" não está em Discos` });
      }
      out.media = {
        movies: rows.filter((r) => r.type === 'movies').length,
        episodes: rows.filter((r) => r.type === 'series').length,
        series: new Set(rows.filter((r) => r.type === 'series').map((r) => r.name)).size,
        withoutEpisode: rows.filter((r) => r.type === 'series' && (r.season == null || r.episode == null)).length,
        withImage: rows.filter((r) => r.image).length,
        withSubtitle: rows.filter((r) => r.subtitle).length,
        disks: [...new Set(rows.map((r) => r.disk))],
        unknownDisks: [...new Set(rows.map((r) => r.disk))].filter((d) => !S.disks[d]),
        files: { checked: checked.length, found, missingSample },
      };
    }
    return out;
  });
}

/* ---------------- importação (segundo plano) ---------------- */

const state = { job: null, running: false };
export const migrationStatus = () => (state.job ? { ...state.job, cancel: undefined } : null);
export function cancelMigration() {
  if (state.job?.state === 'running') state.job.cancel = true;
  return migrationStatus();
}

export async function startMigration(job) {
  if (state.running) throw new HttpError(409, 'Já há uma migração a decorrer');
  const target = await targetInfo(job.target);
  const { mapping, fixed } = cleanMapping(job, target);
  const spec = { ...job, target, mapping, fixed };
  const opts = { overwrite: !!job.overwrite, onlyWithFile: !!job.onlyWithFile && target.name === 'media', downloadImages: job.downloadImages !== false };

  const src = await openSource(job.conn, job.database); // falha já aqui se a ligação estiver errada
  const run = {
    state: 'running', startedAt: new Date().toISOString(), finishedAt: null,
    source: `${job.conn.driver} · ${src.database}.${job.table}`, target: target.name,
    total: await src.count(job.table).catch(() => 0), processed: 0, inserted: 0, updated: 0, skipped: 0, noFile: 0, errors: [], cancel: false,
  };
  state.job = run;
  state.running = true;
  const pk = target.columns.find((c) => c.primary)?.name;
  const err = (msg) => { if (run.errors.length < 100) run.errors.push(msg); };

  (async () => {
    for await (const doc of src.iterate(job.table, 100)) {
      if (run.cancel) { run.state = 'cancelled'; break; }
      run.processed++;
      let res;
      try { res = await transformRow(doc, spec, { downloadImages: opts.downloadImages }); } catch (e) { run.skipped++; err(`#${run.processed}: ${e.message}`); continue; }
      const { row, skip, notes, updatable } = res;
      const label = row?.name || `registo #${run.processed}${row?.[pk] ? ` (${pk} ${row[pk]})` : ''}`;
      if (skip) { run.skipped++; err(`${label}: ${skip}`); continue; }
      notes?.forEach((x) => err(`${label}: ${x}`));
      try {
        if (opts.onlyWithFile) {
          const f = resolveMediaFile(row);
          if (!f || !(await fsp.access(f).then(() => true, () => false))) { run.noFile++; continue; }
        }
        const keys = Object.keys(row);
        const values = keys.map((k) => row[k]);
        const cols = keys.map((k) => `\`${k}\``).join(', ');
        const insert = `INTO \`${target.name}\` (${cols}) VALUES (${keys.map(() => '?').join(', ')})`;
        if (opts.overwrite && pk && row[pk] != null) {
          const [[ex]] = await pool.query(`SELECT COUNT(*) AS n FROM \`${target.name}\` WHERE \`${pk}\` = ?`, [row[pk]]);
          const upd = (updatable || keys).filter((k) => k !== pk).map((k) => `\`${k}\` = VALUES(\`${k}\`)`).join(', ');
          await pool.query(`INSERT ${insert}${upd ? ` ON DUPLICATE KEY UPDATE ${upd}` : ''}`, values);
          if (Number(ex.n)) run.updated++; else run.inserted++;
        } else {
          const [r] = await pool.query(`INSERT IGNORE ${insert}`, values);
          if (r.affectedRows === 1) run.inserted++; else run.skipped++;
        }
      } catch (e) {
        run.skipped++;
        err(`${label}: ${e.code === 'ER_NET_PACKET_TOO_LARGE' ? 'imagem/legenda maior que o max_allowed_packet do MySQL' : e.sqlMessage || e.message}`);
      }
    }
    if (run.state === 'running') run.state = 'done';
  })()
    .catch((e) => { run.state = 'error'; run.errors.unshift(e.message); })
    .finally(() => { run.finishedAt = new Date().toISOString(); state.running = false; src.close(); invalidateCatalog(); });

  return migrationStatus();
}
