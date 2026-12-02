/**
 * Migração a partir do sistema antigo (MongoDB): coleção com documentos
 *   { _id, id, name, ext, imdbid, image, type, disk, hits, imdbrating, creation_date, year, subtitle, … }
 * Mantém o _id (24 hex) como id, para os links antigos continuarem a funcionar.
 */
import fsp from 'node:fs/promises';
import { MongoClient } from 'mongodb';
import { pool } from '../db.js';
import { resolveMediaFile, HttpError } from './util.js';

const state = { running: false, job: null };
export const legacyStatus = () => state.job;

const pick = (doc, keys) => {
  for (const k of keys) {
    if (doc[k] !== undefined && doc[k] !== null && doc[k] !== '') return doc[k];
  }
  return undefined;
};

const num = (v) => {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(String(v).replace(/[^\d.-]/g, ''));
  return Number.isFinite(n) ? n : null;
};

function toDate(v) {
  if (!v) return new Date();
  if (v instanceof Date) return v;
  if (typeof v === 'number') return new Date(v < 1e12 ? v * 1000 : v);
  if (typeof v === 'object' && v.$date) return new Date(v.$date);
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? new Date() : d;
}

function idOf(doc) {
  const raw = doc._id;
  if (raw && typeof raw === 'object' && typeof raw.toHexString === 'function') return raw.toHexString();
  if (raw && typeof raw === 'object' && raw.$oid) return raw.$oid;
  if (typeof raw === 'string' && /^[a-f0-9]{24}$/i.test(raw)) return raw.toLowerCase();
  return null;
}

/** converte um documento antigo para uma linha da tabela media (ou devolve { skip }) */
export function mapLegacyDoc(doc) {
  const id = idOf(doc);
  if (!id) return { skip: 'sem _id válido' };

  let name = String(pick(doc, ['name', 'title', 'nome']) || '').trim();
  let imdbid = String(pick(doc, ['imdbid', 'imdbID', 'imdb_id', 'imdb']) || '').trim();
  let type = String(pick(doc, ['type', 'tipo']) || 'movies').toLowerCase();
  type = /serie|series|tv|show/.test(type) ? 'series' : 'movies';

  let season = num(pick(doc, ['season', 'temporada', 'seasonNumber', 's']));
  let episode = num(pick(doc, ['episode', 'episodio', 'episodeNumber', 'ep', 'e']));

  // imdbid no formato do ficheiro: tt1234567_s01_e02
  const m = imdbid.match(/^(tt\d+)[_-]s(\d{1,2})[_-]?e(\d{1,3})$/i);
  if (m) {
    imdbid = m[1];
    season ??= Number(m[2]);
    episode ??= Number(m[3]);
    type = 'series';
  }
  // temporada/episódio no nome: "Show S01E02" / "Show 1x02"
  const n = name.match(/^(.*?)[\s._-]*(?:S(\d{1,2})[\s._-]?E(\d{1,3})|(\d{1,2})x(\d{2,3}))\b/i);
  if (n && n[1].trim()) {
    season ??= Number(n[2] || n[4]);
    episode ??= Number(n[3] || n[5]);
    name = n[1].trim();
    type = 'series';
  }
  if (season != null || episode != null) type = 'series';
  if (!/^tt\d+$/.test(imdbid)) imdbid = null;
  if (!name) return { skip: 'sem nome', id };

  const image = pick(doc, ['image', 'poster', 'img']);
  const subtitle = pick(doc, ['subtitle', 'subtitles', 'legenda']);

  return {
    row: {
      id,
      name,
      ext: String(pick(doc, ['ext', 'extension']) || 'mp4').replace(/^\./, '').toLowerCase(),
      imdbid,
      image: typeof image === 'string' && image.startsWith('data:') ? image : null,
      type,
      disk: String(pick(doc, ['disk', 'disco']) || 'earth'),
      hits: num(doc.hits) || 0,
      imdbrating: pick(doc, ['imdbrating', 'imdbRating', 'rating']) ? String(pick(doc, ['imdbrating', 'imdbRating', 'rating'])) : null,
      creation_date: toDate(pick(doc, ['creation_date', 'createdAt', 'created_at', 'date'])),
      year: num(doc.year),
      subtitle: typeof subtitle === 'string' && subtitle.startsWith('data:') ? subtitle : null,
      season: type === 'series' ? season : null,
      episode: type === 'series' ? episode : null,
      plot: pick(doc, ['plot', 'description', 'sinopse']) || null,
      genre: Array.isArray(doc.genres) ? doc.genres.join(', ') : (pick(doc, ['genre', 'genres', 'genero']) || null),
    },
  };
}

async function withMongo({ uri, database }, fn) {
  if (!uri || !/^mongodb(\+srv)?:\/\//.test(uri)) throw new HttpError(400, 'URI inválido — ex.: mongodb://utilizador:password@10.10.10.5:27017');
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 8000, connectTimeoutMS: 8000 });
  try {
    await client.connect();
    return await fn(client.db(database || 'movies'), client);
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(502, `MongoDB: ${e.message}`);
  } finally {
    await client.close().catch(() => {});
  }
}

/** lista bases de dados e coleções (para escolher no painel) */
export async function legacyBrowse({ uri, database }) {
  return withMongo({ uri, database }, async (db, client) => {
    const dbs = await client.db().admin().listDatabases({ nameOnly: true }).then((r) => r.databases.map((d) => d.name)).catch(() => []);
    const collections = (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name).sort();
    return { databases: dbs, collections };
  });
}

/** análise antes de importar: contagens, campos, exemplos, já existentes, ficheiros no disco */
export async function legacyPreview({ uri, database, collection }) {
  return withMongo({ uri, database }, async (db) => {
    const col = db.collection(collection || 'files');
    const total = await col.estimatedDocumentCount();
    const docs = await col.find({}, { projection: { image: 0, subtitle: 0 } }).limit(400).toArray();
    const fields = {};
    docs.forEach((d) => Object.keys(d).forEach((k) => { fields[k] = (fields[k] || 0) + 1; }));

    const mapped = docs.map(mapLegacyDoc);
    const rows = mapped.filter((x) => x.row).map((x) => x.row);
    const ids = rows.map((r) => r.id);
    let existing = 0;
    if (ids.length) {
      const [[c]] = await pool.query('SELECT COUNT(*) AS n FROM media WHERE id IN (?)', [ids]);
      existing = Number(c.n);
    }
    let filesFound = 0;
    const checked = rows.slice(0, 60);
    const missingSample = [];
    for (const r of checked) {
      const f = resolveMediaFile(r);
      const ok = f && (await fsp.access(f).then(() => true, () => false));
      if (ok) filesFound++;
      else if (missingSample.length < 8) missingSample.push({ name: r.name, season: r.season, episode: r.episode, path: f || `disco "${r.disk}" não configurado` });
    }
    const disks = [...new Set(rows.map((r) => r.disk))];
    return {
      total,
      analysed: docs.length,
      fields,
      movies: rows.filter((r) => r.type === 'movies').length,
      episodes: rows.filter((r) => r.type === 'series').length,
      series: new Set(rows.filter((r) => r.type === 'series').map((r) => r.name)).size,
      seriesWithoutEpisode: rows.filter((r) => r.type === 'series' && (r.season == null || r.episode == null)).length,
      skipped: mapped.filter((x) => x.skip).length,
      existing,
      disks,
      files: { checked: checked.length, found: filesFound, missingSample },
      sample: rows.slice(0, 12).map(({ image: _i, subtitle: _s, plot: _p, ...r }) => r),
    };
  });
}

/** importa tudo (em segundo plano). overwrite=true atualiza registos que já existam. */
export function legacyImport({ uri, database, collection, overwrite = false, onlyWithFile = false }) {
  if (state.running) throw new HttpError(409, 'Já há uma importação a decorrer');
  const job = {
    state: 'running', startedAt: new Date().toISOString(), total: 0, processed: 0,
    inserted: 0, updated: 0, skipped: 0, noFile: 0, errors: [], finishedAt: null,
  };
  state.job = job;
  state.running = true;

  withMongo({ uri, database }, async (db) => {
    const col = db.collection(collection || 'files');
    job.total = await col.estimatedDocumentCount();
    const cursor = col.find({}).batchSize(50);
    for await (const doc of cursor) {
      job.processed++;
      const { row, skip } = mapLegacyDoc(doc);
      if (!row) { job.skipped++; if (job.errors.length < 50) job.errors.push(`${doc.name || doc._id}: ${skip}`); continue; }
      try {
        if (onlyWithFile) {
          const f = resolveMediaFile(row);
          if (!f || !(await fsp.access(f).then(() => true, () => false))) { job.noFile++; continue; }
        }
        const keys = Object.keys(row);
        const values = keys.map((k) => row[k]);
        const insert = `INSERT INTO media (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`;
        if (overwrite) {
          const [[ex]] = await pool.query('SELECT COUNT(*) AS n FROM media WHERE id = ?', [row.id]);
          await pool.query(`${insert} ON DUPLICATE KEY UPDATE ${keys.filter((k) => k !== 'id').map((k) => `${k} = VALUES(${k})`).join(', ')}`, values);
          if (Number(ex.n)) job.updated++; else job.inserted++;
        } else {
          const [r] = await pool.query(insert.replace('INSERT INTO', 'INSERT IGNORE INTO'), values);
          if (r.affectedRows === 1) job.inserted++; else job.skipped++;
        }
      } catch (e) {
        job.skipped++;
        if (job.errors.length < 50) job.errors.push(`${row.name}: ${e.code === 'ER_NET_PACKET_TOO_LARGE' ? 'imagem/legenda demasiado grande para o max_allowed_packet do MySQL' : e.message}`);
      }
    }
  })
    .then(() => { job.state = 'done'; })
    .catch((e) => { job.state = 'error'; job.errors.unshift(e.message); })
    .finally(() => { job.finishedAt = new Date().toISOString(); state.running = false; });

  return job;
}
