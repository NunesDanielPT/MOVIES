/**
 * Logs detalhados de tudo o que passa pela API:
 *  - "in":  pedidos recebidos (site/admin) — método, caminho, IP, utilizador, headers, query, body, resposta
 *  - "out": pedidos feitos pela API (IMDb, API de filmes, Torznab, uTorrent, OpenSubtitles…) — host:porta,
 *           headers, payload enviado e recebido, DNS, erro completo
 * Guardados na tabela api_logs (retenção configurável) com um buffer em memória se a BD estiver em baixo.
 * Sem máscaras: headers, tokens e payloads ficam como foram enviados. Só imagens/legendas em base64
 * são resumidas e corpos muito grandes cortados (para a tabela não crescer sem limite).
 */
import axios from 'axios';
import { pool } from '../db.js';
import { dnsInfo } from './netfix.js';

const MAX_BODY = 16 * 1024;
const RETENTION_DAYS = Number(process.env.LOG_RETENTION_DAYS || 7);
const MAX_ROWS = Number(process.env.LOG_MAX_ROWS || 50000);

let ready = false;
const queue = [];
const memory = []; // últimos 300 (para quando a BD não está disponível)

export function setLogsReady(v) { ready = v; }

/* ---------------- utilitários ---------------- */

export function mask(value, depth = 0) {
  if (value == null || depth > 6) return value;
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) return `[binário, ${value.length} bytes]`;
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => mask(v, depth + 1));
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = mask(v, depth + 1);
    return out;
  }
  if (typeof value === 'string') {
    if (value.startsWith('data:') && value.length > 200) return `${value.slice(0, 60)}… [base64, ${Math.round(value.length / 1024)} KB]`;
    return value;
  }
  return value;
}

function clip(body) {
  if (body == null) return null;
  let s;
  if (Buffer.isBuffer(body) || body instanceof ArrayBuffer) return `[binário, ${body.byteLength ?? body.length} bytes]`;
  if (typeof body === 'string') s = body;
  else {
    try { s = JSON.stringify(mask(body), null, 2); } catch { s = String(body); }
  }
  s = s.replace(/"data:[^"]{200,}"/g, (m) => `"${m.slice(1, 60)}… [base64]"`);
  return s.length > MAX_BODY ? `${s.slice(0, MAX_BODY)}\n… [cortado, ${s.length} caracteres]` : s;
}

const pickHeaders = (h) => {
  if (!h) return {};
  const obj = typeof h.toJSON === 'function' ? h.toJSON() : { ...h };
  return mask(obj);
};

let hostSources = () => ({});
export function setHostSources(fn) { hostSources = fn; }

function sourceOf(host) {
  if (!host) return 'externo';
  const named = hostSources()[host];
  if (named) return named;
  if (/imdb/i.test(host)) return 'imdb';
  if (/opensubtitles/i.test(host)) return 'opensubtitles';
  if (/omdbapi/i.test(host)) return 'omdb';
  return host;
}

/* ---------------- escrita ---------------- */

export function writeLog(entry) {
  const row = {
    ts: new Date(),
    direction: entry.direction,
    source: String(entry.source || '').slice(0, 60),
    method: String(entry.method || '').slice(0, 10),
    url: String(entry.url || '').slice(0, 2000),
    host: String(entry.host || '').slice(0, 255),
    port: entry.port ? Number(entry.port) : null,
    path: String(entry.path || '').slice(0, 1000),
    status: entry.status ?? null,
    ok: entry.ok ? 1 : 0,
    duration_ms: entry.duration ?? null,
    user_id: entry.userId || null,
    username: entry.username || null,
    ip: entry.ip || null,
    error_code: entry.errorCode ? String(entry.errorCode).slice(0, 64) : null,
    error_message: entry.errorMessage ? String(entry.errorMessage).slice(0, 4000) : null,
    details: JSON.stringify(entry.details || {}),
  };
  memory.push({ ...row, id: `mem-${Date.now()}-${memory.length}` });
  if (memory.length > 300) memory.shift();
  queue.push(row);
  if (queue.length > 2000) queue.splice(0, queue.length - 2000);
}

async function flush() {
  if (!ready || !queue.length) return;
  const batch = queue.splice(0, 200);
  const cols = Object.keys(batch[0]);
  try {
    await pool.query(`INSERT INTO api_logs (${cols.join(', ')}) VALUES ?`, [batch.map((r) => cols.map((c) => r[c]))]);
  } catch (e) {
    if (e.code === 'ER_NO_SUCH_TABLE') return;
    console.warn('[logs] não foi possível gravar logs:', e.message);
  }
}

async function cleanup() {
  if (!ready) return;
  try {
    await pool.query('DELETE FROM api_logs WHERE ts < NOW() - INTERVAL ? DAY', [RETENTION_DAYS]);
    const [[{ n }]] = await pool.query('SELECT COUNT(*) AS n FROM api_logs');
    if (n > MAX_ROWS) await pool.query('DELETE FROM api_logs ORDER BY id ASC LIMIT ?', [n - MAX_ROWS]);
  } catch { /* ignora */ }
}

setInterval(flush, 1000).unref();
setInterval(cleanup, 60 * 60 * 1000).unref();

/* ---------------- pedidos recebidos ---------------- */

// pedidos frequentes que só ficam registados se falharem (evita encher os logs)
const QUIET = [
  /^GET \/api\/health/, /^GET \/api\/admin\/torrents$/, /^GET \/api\/admin\/jobs/, /^GET \/api\/admin\/disks$/,
  /^GET \/api\/admin\/requests\/count/, /^GET \/api\/admin\/logs/, /^GET \/api\/admin\/audit/, /^GET \/api\/admin\/migration\/status/, /^GET \/api\/admin\/media\/refresh-imdb-all/,
  /^GET \/api\/media\/[^/]+\/(image|stream|subtitle)/, /^PUT \/api\/me\/progress/, /^GET \/api\/config$/, /^OPTIONS /,
  /^GET \/api\/admin\/security\/(summary|live)/, /^GET \/api\/admin\/traffic/, /^POST \/api\/play\//,
  /^PUT \/api\/admin\/uploads\//, /^(GET|POST) \/api\/net\/(ping|down|up|status)/, /^GET \/api\/mesh\/[^/]+\/(image|stream|subtitle)/, /^GET \/api\/remote\/[^/]+\/[^/]+\/(image|stream|subtitle)/,
];

export function incomingLogger(req, res, next) {
  if (!req.originalUrl.startsWith('/api')) return next();
  const t0 = Date.now();
  const chunks = [];
  const origJson = res.json.bind(res);
  res.json = (body) => { res.locals.__body = body; return origJson(body); };
  const origSend = res.send.bind(res);
  res.send = (body) => { if (res.locals.__body === undefined && !Buffer.isBuffer(body)) res.locals.__body = body; return origSend(body); };

  res.on('finish', () => {
    const key = `${req.method} ${req.originalUrl.split('?')[0]}`;
    const ok = res.statusCode < 400;
    if (ok && QUIET.some((re) => re.test(key))) return;
    const body = res.locals.__body;
    writeLog({
      direction: 'in',
      source: req.originalUrl.startsWith('/api/admin') ? 'admin' : req.originalUrl.startsWith('/api/auth') ? 'auth' : 'site',
      method: req.method,
      url: mask(req.originalUrl),
      host: req.headers.host,
      path: req.originalUrl.split('?')[0],
      status: res.statusCode,
      ok,
      duration: Date.now() - t0,
      userId: req.user?.sub,
      username: req.user?.name,
      ip: req.ip,
      errorMessage: !ok && body && typeof body === 'object' ? body.error : null,
      details: {
        request: {
          method: req.method,
          url: mask(req.originalUrl),
          headers: pickHeaders(req.headers),
          query: mask(req.query),
          params: req.params,
          body: req.is?.('multipart/form-data') ? '[multipart: ficheiros]' : clip(req.body && Object.keys(req.body).length ? req.body : null),
          ip: req.ip,
          remote: `${req.socket?.remoteAddress}:${req.socket?.remotePort}`,
          httpVersion: req.httpVersion,
        },
        response: {
          status: res.statusCode,
          headers: pickHeaders(res.getHeaders()),
          body: clip(body),
        },
        user: req.user ? { id: req.user.sub, name: req.user.name, role: req.user.role } : null,
      },
    });
  });
  chunks.length = 0;
  next();
}

/* ---------------- pedidos de saída (axios) ---------------- */

export function instrumentAxios(instance, source) {
  if (instance.__logged) return instance;
  instance.__logged = true;
  instance.interceptors.request.use((cfg) => {
    cfg.__t0 = Date.now();
    return cfg;
  });
  const record = (cfg, res, err) => {
    if (!cfg) return;
    let u;
    try { u = new URL(axios.getUri(cfg)); } catch { u = null; }
    const host = u?.hostname || '';
    const port = u ? Number(u.port || (u.protocol === 'https:' ? 443 : 80)) : null;
    const status = res?.status ?? err?.response?.status ?? null;
    const ok = !err && status && status < 400;
    const resp = res || err?.response;
    writeLog({
      direction: 'out',
      source: source || sourceOf(host),
      method: (cfg.method || 'get').toUpperCase(),
      url: mask(u ? u.toString() : cfg.url),
      host,
      port,
      path: u?.pathname,
      status,
      ok,
      duration: cfg.__t0 ? Date.now() - cfg.__t0 : null,
      errorCode: err?.code || (!ok && status ? `HTTP_${status}` : null),
      errorMessage: err ? err.message : null,
      details: {
        request: {
          method: (cfg.method || 'get').toUpperCase(),
          url: mask(u ? u.toString() : cfg.url),
          host,
          port,
          protocol: u?.protocol,
          headers: pickHeaders(cfg.headers),
          params: mask(cfg.params),
          body: clip(cfg.data),
          timeout: cfg.timeout,
          proxy: process.env.HTTPS_PROXY || process.env.HTTP_PROXY ? 'definido por variável de ambiente' : null,
        },
        response: resp ? {
          status: resp.status,
          statusText: resp.statusText,
          headers: pickHeaders(resp.headers),
          body: clip(resp.data),
        } : null,
        dns: host ? dnsInfo.get(host) || null : null,
        error: err ? {
          code: err.code,
          message: err.message,
          errno: err.errno,
          syscall: err.syscall,
          address: err.address,
          port: err.port,
          stack: err.stack?.split('\n').slice(0, 12).join('\n'),
        } : null,
      },
    });
  };
  instance.interceptors.response.use(
    (res) => { record(res.config, res, null); return res; },
    (err) => { record(err.config, null, err); return Promise.reject(err); }
  );
  return instance;
}

// todos os pedidos feitos com o axios global ficam registados
instrumentAxios(axios);

/* ---------------- leitura ---------------- */

export async function queryLogs({ direction, ok, source, q, from, to, limit = 100, before }) {
  if (!ready) {
    let list = [...memory].reverse();
    if (direction) list = list.filter((r) => r.direction === direction);
    if (ok === '0' || ok === '1') list = list.filter((r) => String(r.ok) === ok);
    return { items: list.slice(0, limit).map(({ details, ...r }) => r), memory: true };
  }
  const where = [];
  const args = [];
  if (direction) { where.push('direction = ?'); args.push(direction); }
  if (ok === '0' || ok === '1') { where.push('ok = ?'); args.push(Number(ok)); }
  if (source) { where.push('source = ?'); args.push(source); }
  if (q) { where.push('(url LIKE ? OR error_message LIKE ? OR username LIKE ? OR host LIKE ?)'); args.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`); }
  if (from) { where.push('ts >= ?'); args.push(new Date(from)); }
  if (to) { where.push('ts <= ?'); args.push(new Date(to)); }
  if (before) { where.push('id < ?'); args.push(Number(before)); }
  const sql = `SELECT id, ts, direction, source, method, url, host, port, path, status, ok, duration_ms, user_id, username, ip, error_code, error_message
                 FROM api_logs ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT ?`;
  const [rows] = await pool.query(sql, [...args, Math.min(Number(limit) || 100, 500)]);
  return { items: rows.map((r) => ({ ...r, ok: !!r.ok })) };
}

export async function getLog(id) {
  if (String(id).startsWith('mem-')) {
    const r = memory.find((x) => x.id === id);
    return r ? { ...r, details: JSON.parse(r.details) } : null;
  }
  const [rows] = await pool.query('SELECT * FROM api_logs WHERE id = ?', [id]);
  if (!rows[0]) return null;
  const r = rows[0];
  return { ...r, ok: !!r.ok, details: typeof r.details === 'string' ? JSON.parse(r.details || '{}') : r.details };
}

export async function logStats(hours = 24) {
  const [[tot]] = await pool.query(
    `SELECT COUNT(*) AS total, SUM(ok = 0) AS errors, SUM(direction = 'out') AS outgoing, SUM(direction = 'out' AND ok = 0) AS out_errors,
            ROUND(AVG(duration_ms)) AS avg_ms
       FROM api_logs WHERE ts >= NOW() - INTERVAL ? HOUR`, [hours]);
  const [bySource] = await pool.query(
    `SELECT source, direction, COUNT(*) AS total, SUM(ok = 0) AS errors, ROUND(AVG(duration_ms)) AS avg_ms
       FROM api_logs WHERE ts >= NOW() - INTERVAL ? HOUR GROUP BY source, direction ORDER BY total DESC LIMIT 20`, [hours]);
  const [topErrors] = await pool.query(
    `SELECT COALESCE(error_code, CONCAT('HTTP_', status)) AS code, source, COUNT(*) AS n, MAX(ts) AS last, MAX(error_message) AS message
       FROM api_logs WHERE ok = 0 AND ts >= NOW() - INTERVAL ? HOUR GROUP BY code, source ORDER BY n DESC LIMIT 10`, [hours]);
  const num = (v) => Number(v) || 0;
  return {
    hours,
    total: num(tot.total), errors: num(tot.errors), outgoing: num(tot.outgoing), outErrors: num(tot.out_errors), avgMs: num(tot.avg_ms),
    bySource: bySource.map((r) => ({ ...r, total: num(r.total), errors: num(r.errors), avg_ms: num(r.avg_ms) })),
    topErrors: topErrors.map((r) => ({ ...r, n: num(r.n) })),
  };
}

export async function clearLogs() {
  await pool.query('TRUNCATE TABLE api_logs');
  memory.length = 0;
}
