/**
 * Ligação a bases de dados de origem para a migração.
 * Cada adaptador expõe a mesma interface:
 *   databases()            → ['db1', 'db2', …]
 *   tables()               → [{ name, rows }]
 *   columns(table)         → [{ name, type }]   (SQL; no MongoDB vem da amostra)
 *   rows(table, off, lim)  → [{ … }] linhas/documentos "planos" (valores normalizados)
 *   count(table)           → número de linhas
 *   iterate(table, batch)  → async generator de linhas
 *   close()
 */
import fs from 'node:fs';
import mysql from 'mysql2/promise';
import pg from 'pg';
import mssql from 'mssql';
import initSqlJs from 'sql.js';
import { MongoClient } from 'mongodb';
import { HttpError } from '../util.js';

export const DRIVERS = [
  { id: 'mongodb', label: 'MongoDB', mode: 'uri', port: 27017, uriHint: 'mongodb://utilizador:password@10.10.10.5:27017/?authSource=admin' },
  { id: 'mysql', label: 'MySQL / MariaDB', mode: 'host', port: 3306 },
  { id: 'postgres', label: 'PostgreSQL', mode: 'host', port: 5432 },
  { id: 'mssql', label: 'SQL Server', mode: 'host', port: 1433 },
  { id: 'sqlite', label: 'SQLite (ficheiro)', mode: 'file' },
];

const TIMEOUT = 10000;
const driverOf = (id) => DRIVERS.find((d) => d.id === id);

/* ---------------- normalização de valores ---------------- */

export function normalizeValue(v) {
  if (v == null) return v;
  if (Buffer.isBuffer(v)) return v;
  if (v instanceof Uint8Array) return Buffer.from(v);
  if (v instanceof Date) return v;
  if (typeof v === 'bigint') return Number(v);
  if (typeof v === 'object') {
    const t = v._bsontype;
    if (t === 'ObjectId' || t === 'ObjectID') return v.toHexString();
    if (t === 'Binary') return Buffer.from(v.buffer);
    if (t === 'Decimal128' || t === 'Long' || t === 'Int32' || t === 'Double') return Number(v.toString());
    if (t === 'Timestamp') return new Date(v.getHighBits() * 1000);
    if (Array.isArray(v)) return v.map(normalizeValue);
    const out = {};
    for (const [k, x] of Object.entries(v)) out[k] = normalizeValue(x);
    return out;
  }
  return v;
}

/** lê "a.b.c" num documento (ou a chave literal, se existir) */
export function getPath(row, path) {
  if (!row || !path) return undefined;
  if (Object.prototype.hasOwnProperty.call(row, path)) return row[path];
  return path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), row);
}

export function typeOf(v) {
  if (v == null) return 'null';
  if (Buffer.isBuffer(v)) return 'binary';
  if (v instanceof Date) return 'date';
  if (Array.isArray(v)) return 'array';
  if (typeof v === 'string') return v.startsWith('data:') ? 'base64' : /^[a-f0-9]{24}$/i.test(v) ? 'id' : 'string';
  return typeof v;
}

export function preview(v) {
  if (v == null) return null;
  if (Buffer.isBuffer(v)) return `[binário, ${Math.max(1, Math.round(v.length / 1024))} KB]`;
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'string') {
    if (v.startsWith('data:')) return `${v.slice(0, v.indexOf(',') + 1 || 30)}… [${Math.max(1, Math.round(v.length / 1024))} KB]`;
    return v.length > 80 ? `${v.slice(0, 80)}…` : v;
  }
  if (typeof v === 'object') {
    const s = JSON.stringify(v);
    return s.length > 80 ? `${s.slice(0, 80)}…` : s;
  }
  return String(v);
}

/** achata objetos (não arrays) até 2 níveis: { info: { year } } → "info.year" */
function flattenKeys(doc, prefix = '', depth = 0, out = {}) {
  for (const [k, v] of Object.entries(doc || {})) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v) && !Buffer.isBuffer(v) && !(v instanceof Date) && depth < 2) {
      out[key] = v;
      flattenKeys(v, key, depth + 1, out);
    } else out[key] = v;
  }
  return out;
}

function netHint(e, label) {
  const code = e.code || e.originalError?.code;
  const msg = e.message || String(e);
  if (/ECONNREFUSED/.test(code || msg)) return `${label}: ligação recusada — confirma o host/porta e que o contentor movies-api chega lá (${msg})`;
  if (/ETIMEDOUT|ETIMEOUT|timed out|Timeout/i.test(code || msg)) return `${label}: sem resposta (timeout) — firewall, porta ou rede Docker (${msg})`;
  if (/ENOTFOUND|EAI_AGAIN/.test(code || msg)) return `${label}: o nome do host não resolve (${msg})`;
  if (/auth|password|Access denied|Login failed/i.test(msg)) return `${label}: utilizador ou password errados (${msg})`;
  return `${label}: ${msg}`;
}

/* ---------------- MongoDB ---------------- */

async function openMongo(conn, database) {
  let uri = String(conn.uri || '').trim();
  if (!uri && conn.host) {
    const auth = conn.user ? `${encodeURIComponent(conn.user)}:${encodeURIComponent(conn.password || '')}@` : '';
    uri = `mongodb://${auth}${conn.host}:${conn.port || 27017}/?authSource=admin`;
  }
  if (!/^mongodb(\+srv)?:\/\//.test(uri)) throw new HttpError(400, 'URI inválido — ex.: mongodb://utilizador:password@10.10.10.5:27017');
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: TIMEOUT, connectTimeoutMS: TIMEOUT });
  await client.connect();
  const dbName = database || conn.database || client.options?.dbName || 'test';
  const db = client.db(dbName);
  const coll = (t) => db.collection(t);
  return {
    database: dbName,
    async databases() {
      return client.db().admin().listDatabases({ nameOnly: true }).then((r) => r.databases.map((d) => d.name)).catch(() => [dbName]);
    },
    async tables() {
      const list = (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name).filter((n) => !n.startsWith('system.')).sort();
      return Promise.all(list.map(async (name) => ({ name, rows: await coll(name).estimatedDocumentCount().catch(() => null) })));
    },
    async columns() { return null; },
    async rows(t, offset, limit) {
      const docs = await coll(t).find({}).skip(offset).limit(limit).toArray();
      return docs.map(normalizeValue);
    },
    count: (t) => coll(t).estimatedDocumentCount(),
    async *iterate(t, batch = 100) {
      for await (const d of coll(t).find({}).batchSize(batch)) yield normalizeValue(d);
    },
    close: () => client.close().catch(() => {}),
  };
}

/* ---------------- MySQL / MariaDB ---------------- */

async function openMysql(conn, database) {
  const c = await mysql.createConnection(conn.uri ? { uri: conn.uri, connectTimeout: TIMEOUT } : {
    host: conn.host, port: Number(conn.port) || 3306, user: conn.user, password: conn.password || '',
    database: database || conn.database || undefined, connectTimeout: TIMEOUT, dateStrings: false, supportBigNumbers: true,
    ssl: conn.ssl ? { rejectUnauthorized: false } : undefined, allowPublicKeyRetrieval: true,
  });
  const dbName = database || conn.database || (await c.query('SELECT DATABASE() AS d').then(([[r]]) => r.d));
  const q = (t) => `\`${String(dbName).replace(/`/g, '``')}\`.\`${String(t).replace(/`/g, '``')}\``;
  return {
    database: dbName,
    async databases() {
      const [rows] = await c.query('SHOW DATABASES');
      return rows.map((r) => Object.values(r)[0]).filter((d) => !['information_schema', 'performance_schema', 'mysql', 'sys'].includes(d));
    },
    async tables() {
      if (!dbName) return [];
      const [rows] = await c.query('SELECT TABLE_NAME AS name, TABLE_ROWS AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME', [dbName]);
      return rows.map((r) => ({ name: r.name, rows: r.n == null ? null : Number(r.n) }));
    },
    async columns(t) {
      const [rows] = await c.query('SELECT COLUMN_NAME AS name, COLUMN_TYPE AS type FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? ORDER BY ORDINAL_POSITION', [dbName, t]);
      return rows;
    },
    async rows(t, offset, limit) {
      const [rows] = await c.query(`SELECT * FROM ${q(t)} LIMIT ? OFFSET ?`, [limit, offset]);
      return rows.map(normalizeValue);
    },
    count: (t) => c.query(`SELECT COUNT(*) AS n FROM ${q(t)}`).then(([[r]]) => Number(r.n)),
    iterate(t, batch) { return paginate(this, t, batch); },
    close: () => c.end().catch(() => {}),
  };
}

/* ---------------- PostgreSQL ---------------- */

async function openPostgres(conn, database) {
  const client = new pg.Client(conn.uri ? { connectionString: conn.uri, connectionTimeoutMillis: TIMEOUT } : {
    host: conn.host, port: Number(conn.port) || 5432, user: conn.user, password: conn.password || '',
    database: database || conn.database || 'postgres', connectionTimeoutMillis: TIMEOUT,
    ssl: conn.ssl ? { rejectUnauthorized: false } : undefined,
  });
  await client.connect();
  const dbName = (await client.query('SELECT current_database() AS d')).rows[0].d;
  const split = (t) => (t.includes('.') ? [t.slice(0, t.indexOf('.')), t.slice(t.indexOf('.') + 1)] : ['public', t]);
  const q = (t) => split(t).map((p) => `"${p.replace(/"/g, '""')}"`).join('.');
  return {
    database: dbName,
    async databases() {
      return (await client.query('SELECT datname FROM pg_database WHERE NOT datistemplate ORDER BY datname')).rows.map((r) => r.datname);
    },
    async tables() {
      const { rows } = await client.query(`SELECT t.table_schema AS s, t.table_name AS n, c.reltuples::bigint AS r
        FROM information_schema.tables t
        LEFT JOIN pg_class c ON c.relname = t.table_name AND c.relnamespace = (SELECT oid FROM pg_namespace WHERE nspname = t.table_schema)
        WHERE t.table_schema NOT IN ('pg_catalog', 'information_schema') ORDER BY 1, 2`);
      return rows.map((r) => ({ name: r.s === 'public' ? r.n : `${r.s}.${r.n}`, rows: r.r != null && Number(r.r) >= 0 ? Number(r.r) : null }));
    },
    async columns(t) {
      const [s, n] = split(t);
      return (await client.query('SELECT column_name AS name, data_type AS type FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 ORDER BY ordinal_position', [s, n])).rows;
    },
    async rows(t, offset, limit) {
      return (await client.query(`SELECT * FROM ${q(t)} LIMIT $1 OFFSET $2`, [limit, offset])).rows.map(normalizeValue);
    },
    count: async (t) => Number((await client.query(`SELECT COUNT(*) AS n FROM ${q(t)}`)).rows[0].n),
    iterate(t, batch) { return paginate(this, t, batch); },
    close: () => client.end().catch(() => {}),
  };
}

/* ---------------- SQL Server ---------------- */

async function openMssql(conn, database) {
  const pool = new mssql.ConnectionPool(conn.uri || {
    server: conn.host, port: Number(conn.port) || 1433, user: conn.user, password: conn.password || '',
    database: database || conn.database || undefined,
    connectionTimeout: TIMEOUT, requestTimeout: 120000,
    options: { encrypt: !!conn.ssl, trustServerCertificate: true },
    pool: { max: 2 },
  });
  await pool.connect();
  const dbName = (await pool.request().query('SELECT DB_NAME() AS d')).recordset[0].d;
  const split = (t) => (t.includes('.') ? [t.slice(0, t.indexOf('.')), t.slice(t.indexOf('.') + 1)] : ['dbo', t]);
  const q = (t) => split(t).map((p) => `[${p.replace(/]/g, ']]')}]`).join('.');
  return {
    database: dbName,
    async databases() {
      return (await pool.request().query('SELECT name FROM sys.databases WHERE database_id > 4 ORDER BY name')).recordset.map((r) => r.name);
    },
    async tables() {
      const { recordset } = await pool.request().query(`SELECT s.name AS s, t.name AS n, SUM(p.rows) AS r
        FROM sys.tables t JOIN sys.schemas s ON s.schema_id = t.schema_id
        LEFT JOIN sys.partitions p ON p.object_id = t.object_id AND p.index_id IN (0, 1)
        GROUP BY s.name, t.name ORDER BY s.name, t.name`);
      return recordset.map((r) => ({ name: r.s === 'dbo' ? r.n : `${r.s}.${r.n}`, rows: r.r == null ? null : Number(r.r) }));
    },
    async columns(t) {
      const [s, n] = split(t);
      const r = await pool.request().input('s', s).input('n', n)
        .query('SELECT COLUMN_NAME AS name, DATA_TYPE AS type FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @s AND TABLE_NAME = @n ORDER BY ORDINAL_POSITION');
      return r.recordset;
    },
    async rows(t, offset, limit) {
      const r = await pool.request().input('o', offset).input('l', limit)
        .query(`SELECT * FROM ${q(t)} ORDER BY (SELECT NULL) OFFSET @o ROWS FETCH NEXT @l ROWS ONLY`);
      return r.recordset.map(normalizeValue);
    },
    count: async (t) => Number((await pool.request().query(`SELECT COUNT_BIG(*) AS n FROM ${q(t)}`)).recordset[0].n),
    iterate(t, batch) { return paginate(this, t, batch); },
    close: () => pool.close().catch(() => {}),
  };
}

/* ---------------- SQLite (sql.js — sem dependências nativas) ---------------- */

let sqlJs;
async function openSqlite(conn) {
  const file = String(conn.file || '').trim();
  if (!file) throw new HttpError(400, 'Indica o caminho do ficheiro .sqlite/.db (dentro do contentor) ou envia o ficheiro');
  if (!fs.existsSync(file)) throw new HttpError(400, `O ficheiro "${file}" não existe dentro do contentor movies-api`);
  sqlJs ??= await initSqlJs();
  const db = new sqlJs.Database(fs.readFileSync(file));
  const q = (t) => `"${String(t).replace(/"/g, '""')}"`;
  const all = (sql, params = []) => {
    const st = db.prepare(sql);
    try {
      st.bind(params);
      const out = [];
      while (st.step()) out.push(normalizeValue(st.getAsObject()));
      return out;
    } finally { st.free(); }
  };
  return {
    database: 'main',
    async databases() { return ['main']; },
    async tables() {
      return all("SELECT name FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY name")
        .map((r) => ({ name: r.name, rows: all(`SELECT COUNT(*) AS n FROM ${q(r.name)}`)[0].n }));
    },
    async columns(t) { return all(`PRAGMA table_info(${q(t)})`).map((r) => ({ name: r.name, type: r.type || '' })); },
    async rows(t, offset, limit) { return all(`SELECT * FROM ${q(t)} LIMIT ? OFFSET ?`, [limit, offset]); },
    async count(t) { return all(`SELECT COUNT(*) AS n FROM ${q(t)}`)[0].n; },
    iterate(t, batch) { return paginate(this, t, batch); },
    close: async () => db.close(),
  };
}

async function* paginate(adapter, t, batch = 200) {
  for (let off = 0; ; off += batch) {
    const rows = await adapter.rows(t, off, batch);
    for (const r of rows) yield r;
    if (rows.length < batch) return;
  }
}

/* ---------------- API ---------------- */

const OPENERS = { mongodb: openMongo, mysql: openMysql, postgres: openPostgres, mssql: openMssql, sqlite: openSqlite };

export async function openSource(conn = {}, database) {
  const d = driverOf(conn.driver);
  if (!d) throw new HttpError(400, `Tipo de base de dados desconhecido: ${conn.driver}`);
  if (d.mode === 'host' && !conn.uri && !conn.host) throw new HttpError(400, 'Indica o host da base de dados de origem');
  try {
    return await OPENERS[d.id](conn, database || undefined);
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(502, netHint(e, d.label));
  }
}

export async function withSource(conn, database, fn) {
  const src = await openSource(conn, database);
  try {
    return await fn(src);
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(502, netHint(e, driverOf(conn.driver)?.label || 'Origem'));
  } finally {
    await src.close();
  }
}

/** campos de uma tabela/coleção: tipo, % preenchido e um exemplo (de uma amostra) */
export async function describeTable(src, table, sampleSize = 300) {
  const known = (await src.tables()).map((t) => t.name);
  if (!known.includes(table)) throw new HttpError(404, `A tabela/coleção "${table}" não existe em "${src.database}"`);
  const [cols, sample, total] = await Promise.all([src.columns(table), src.rows(table, 0, sampleSize), src.count(table).catch(() => null)]);
  const stats = new Map();
  (cols || []).forEach((c) => stats.set(c.name, { name: c.name, type: c.type, filled: 0, sample: null, kinds: {} }));
  for (const row of sample) {
    const flat = cols ? row : flattenKeys(row);
    for (const [k, v] of Object.entries(flat)) {
      if (!stats.has(k)) stats.set(k, { name: k, type: null, filled: 0, sample: null, kinds: {} });
      const s = stats.get(k);
      if (v != null && v !== '') {
        s.filled++;
        const kind = typeOf(v);
        s.kinds[kind] = (s.kinds[kind] || 0) + 1;
        if (s.sample == null && !(typeof v === 'object' && !Buffer.isBuffer(v) && !(v instanceof Date) && !Array.isArray(v))) s.sample = preview(v);
      }
    }
  }
  const fields = [...stats.values()].map((s) => ({
    name: s.name,
    type: s.type || Object.entries(s.kinds).sort((a, b) => b[1] - a[1]).map(([k]) => k)[0] || 'null',
    filled: sample.length ? Math.round((s.filled / sample.length) * 100) : 0,
    sample: s.sample,
    nested: s.name.includes('.'),
  }));
  return { table, total, sampled: sample.length, fields };
}
