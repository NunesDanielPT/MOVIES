/**
 * Segurança: dispositivos (sessões revogáveis), aprovação, limites, links de vídeo assinados,
 * alertas (IPs, logins falhados) e localização aproximada dos IPs.
 * Tudo vem desligado por omissão (Definições → Segurança): sem nada ligado, o comportamento é o de antes,
 * só passa a haver registo dos dispositivos.
 */
import crypto from 'node:crypto';
import axios from 'axios';
import { pool } from '../db.js';
import { S } from '../settings.js';
import { config } from '../config.js';
import { newId, HttpError } from './util.js';
import { writeAudit } from './audit.js';
import { bgOnce } from './jobs.js';
import { notify } from './notify.js';

/* ---------------- utilitários ---------------- */

export function httpError(status, message, extra) {
  const e = new HttpError(status, message);
  if (extra) e.extra = extra;
  return e;
}

export const clientIp = (req) => String(req.ip || req.socket?.remoteAddress || '').replace(/^::ffff:/, '');

export const isPrivateIp = (ip) => !ip || /^(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|::1$|f[cd][0-9a-f]{2}:|fe80:)/i.test(ip);

const KINDS = ['web', 'android', 'tv', 'admin'];

function detectKind(req, given) {
  if (KINDS.includes(given)) return given;
  const ua = req.headers['user-agent'] || '';
  if (/okhttp|Dalvik|ExoPlayer|Android TV|AFT[A-Z]|BRAVIA/i.test(ua) && !/Mozilla/.test(ua)) return /TV|AFT|BRAVIA/i.test(ua) ? 'tv' : 'android';
  return 'web';
}

export function deviceNameFromUa(ua = '', kind = 'web') {
  if (kind === 'android') return 'APK Android';
  if (kind === 'tv') return 'APK Android TV';
  const b = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /CrOS/.test(ua) ? 'ChromeOS' : /Linux/.test(ua) ? 'Linux' : '';
  return `${b}${os ? ` · ${os}` : ''}${kind === 'admin' ? ' (painel)' : ''}`;
}

/* ---------------- caches (utilizadores e dispositivos) ---------------- */

const TTL = 20000;
const userCache = new Map(); // id → { v, t }
const devCache = new Map();  // id → { v, t }
const dirtyDevices = new Set();

export async function getUserSec(id) {
  if (!id) return null;
  const c = userCache.get(id);
  if (c && Date.now() - c.t < TTL) return c.v;
  const [[u]] = await pool.query(
    'SELECT id, username, display_name, role, active, sessions_valid_after, max_devices, max_streams, traffic_cap_gb, stream_mbps FROM users WHERE id = ?', [id]
  );
  userCache.set(id, { v: u || null, t: Date.now() });
  return u || null;
}
export const invalidateUser = (id) => userCache.delete(id);

export async function getDevice(id) {
  if (!id) return null;
  const c = devCache.get(id);
  if (c && (dirtyDevices.has(id) || Date.now() - c.t < TTL)) return c.v;
  const [[d]] = await pool.query('SELECT * FROM devices WHERE id = ?', [id]);
  if (c?.v && d && dirtyDevices.has(id)) { d.last_seen = c.v.last_seen; d.ip = c.v.ip; d.location = c.v.location; }
  devCache.set(id, { v: d || null, t: Date.now() });
  return d || null;
}
export const invalidateDevice = (id) => devCache.delete(id);

/* ---------------- localização aproximada (ip-api.com, opcional) ---------------- */

const geoCache = new Map(); // ip → { v, t }
let geoQueue = Promise.resolve();

export function locate(ip) {
  if (!ip) return Promise.resolve(null);
  if (isPrivateIp(ip)) return Promise.resolve('Rede local');
  if (!S.security.geoip) return Promise.resolve(null);
  const c = geoCache.get(ip);
  if (c && Date.now() - c.t < 7 * 864e5) return Promise.resolve(c.v);
  // em fila (o serviço grátis aceita ~45 pedidos/minuto)
  const p = geoQueue.then(async () => {
    const again = geoCache.get(ip);
    if (again && Date.now() - again.t < 7 * 864e5) return again.v;
    try {
      const r = await axios.get(`http://ip-api.com/json/${encodeURIComponent(ip)}?fields=status,country,regionName,city`, { timeout: 4000 });
      const v = r.data?.status === 'success' ? [r.data.city || r.data.regionName, r.data.country].filter(Boolean).join(', ') : null;
      geoCache.set(ip, { v, t: Date.now() });
      await new Promise((ok) => setTimeout(ok, 1400));
      return v;
    } catch {
      geoCache.set(ip, { v: null, t: Date.now() - 6.9 * 864e5 }); // tenta outra vez daqui a pouco
      return null;
    }
  });
  geoQueue = p.catch(() => null);
  return p;
}

/* ---------------- alertas ---------------- */

const alertDedupe = new Map(); // chave → até quando
let alertsUnseen = null;

/** push: enviar sempre para o Telegram (discos); os de segurança só com "notify_security" ligado */
export async function raiseAlert({ type, severity = 'warn', userId = null, username = null, deviceId = null, ip = null, message, dedupe, dedupeMs = 3600e3, act = false, push = false }) {
  if (dedupe) {
    if ((alertDedupe.get(dedupe) || 0) > Date.now()) return null;
    alertDedupe.set(dedupe, Date.now() + dedupeMs);
  }
  let action = null;
  if (act && userId) action = await applyAlertAction(userId, deviceId).catch(() => null);
  try {
    await pool.query(
      'INSERT INTO security_alerts (ts, type, severity, user_id, username, device_id, ip, message, action) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [new Date(), type, severity, userId, username, deviceId, ip, String(message).slice(0, 500), action]
    );
    alertsUnseen = null;
  } catch (e) { console.warn('[security] alerta não gravado:', e.message); }
  console.log(`[security] ${type}: ${message}${action ? ` → ${action}` : ''}`);
  if (push || S.notify.security) notify(`${message}${action ? ` → ${action}` : ''}`).catch(() => {});
  return action;
}

/** ação automática configurada para alertas graves */
async function applyAlertAction(userId, deviceId) {
  const mode = S.security.alertAction;
  const u = await getUserSec(userId);
  if (!u || u.role === 'admin' || mode === 'notify') return null;
  if (mode === 'block_device' && deviceId) {
    await setDeviceStatus(deviceId, 'blocked');
    return 'dispositivo bloqueado';
  }
  if (mode === 'block_account' || (mode === 'block_device' && !deviceId)) {
    await pool.query('UPDATE users SET active = 0 WHERE id = ?', [userId]);
    invalidateUser(userId);
    hooks.cutUser(userId);
    return 'conta bloqueada';
  }
  return null;
}

export async function countUnseenAlerts() {
  if (alertsUnseen != null) return alertsUnseen;
  const [[{ n }]] = await pool.query('SELECT COUNT(*) AS n FROM security_alerts WHERE seen = 0');
  alertsUnseen = Number(n);
  return alertsUnseen;
}
export const resetAlertCount = () => { alertsUnseen = null; };

/* ---------------- IPs por conta ---------------- */

const ipNoted = new Map(); // "uid|ip" → última escrita

export function noteIp(user, ip) {
  if (!user?.id || !ip) return;
  const key = `${user.id}|${ip}`;
  if (Date.now() - (ipNoted.get(key) || 0) < 10 * 60e3) return;
  ipNoted.set(key, Date.now());
  (async () => {
    const now = new Date();
    const loc = await locate(ip);
    const [r] = await pool.query(
      'INSERT INTO user_ips (user_id, ip, location, first_seen, last_seen) VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE last_seen = VALUES(last_seen), location = COALESCE(VALUES(location), location)',
      [user.id, ip, loc, now, now]
    );
    const isNew = r.affectedRows === 1;
    const limit = S.security.alertIpsWeek;
    if (isNew && limit > 0 && user.role !== 'admin') {
      const [[{ n }]] = await pool.query('SELECT COUNT(*) AS n FROM user_ips WHERE user_id = ? AND last_seen >= ?', [user.id, new Date(Date.now() - 7 * 864e5)]);
      if (Number(n) > limit) {
        await raiseAlert({
          type: 'ips_week', userId: user.id, username: user.username, ip,
          message: `@${user.username} usou ${n} IPs diferentes nos últimos 7 dias (limite ${limit}) — possível partilha da conta`,
          dedupe: `ipw:${user.id}`, dedupeMs: 864e5, act: true,
        });
      }
    }
  })().catch(() => {});
}

/* ---------------- dispositivos ---------------- */

/** marca atividade (gravado na BD de minuto a minuto) */
export function touchDevice(d, req) {
  const ip = clientIp(req);
  d.last_seen = new Date();
  if (ip && ip !== d.ip) {
    d.ip = ip;
    locate(ip).then((loc) => { if (loc) { d.location = loc; dirtyDevices.add(d.id); } }).catch(() => {});
  }
  dirtyDevices.add(d.id);
  const c = devCache.get(d.id);
  if (c) c.v = d; else devCache.set(d.id, { v: d, t: Date.now() });
}

async function flushDevices() {
  const ids = [...dirtyDevices];
  dirtyDevices.clear();
  for (const id of ids) {
    const d = devCache.get(id)?.v;
    if (!d) continue;
    await pool.query('UPDATE devices SET last_seen = ?, ip = ?, location = ? WHERE id = ?', [d.last_seen, d.ip, d.location, id]).catch(() => dirtyDevices.add(id));
  }
}

/**
 * Login: cria/reaproveita o dispositivo e decide se fica ativo ou à espera de aprovação.
 * Devolve { id, status }.
 */
export async function registerLogin(req, user, info = {}) {
  const ip = clientIp(req);
  const clientId = String(info?.id || req.headers['x-device-id'] || '').replace(/[^\w.:-]/g, '').slice(0, 64) || null;
  const kind = detectKind(req, info?.kind);
  const ua = String(req.headers['user-agent'] || '').slice(0, 300);
  const name = String(info?.name || deviceNameFromUa(ua, kind)).trim().slice(0, 120) || 'Dispositivo';
  const isAdmin = user.role === 'admin';
  const now = new Date();
  const loc = await Promise.race([locate(ip), new Promise((ok) => setTimeout(() => ok(null), 1500))]);

  let existing = null;
  if (clientId) {
    [[existing]] = await pool.query('SELECT * FROM devices WHERE user_id = ? AND client_id = ? ORDER BY created_at DESC LIMIT 1', [user.id, clientId]);
  }
  if (existing?.status === 'blocked' && !isAdmin) {
    throw httpError(403, 'Este dispositivo foi bloqueado pelo administrador.', { code: 'device_blocked' });
  }
  if (existing && (existing.status === 'active' || existing.status === 'pending' || isAdmin)) {
    const status = isAdmin ? 'active' : existing.status;
    await pool.query('UPDATE devices SET name = ?, kind = ?, user_agent = ?, ip = ?, location = COALESCE(?, location), last_seen = ?, status = ? WHERE id = ?',
      [name, kind, ua, ip, loc, now, status, existing.id]);
    invalidateDevice(existing.id);
    noteIp(user, ip);
    return { id: existing.id, status };
  }

  // dispositivo novo (ou cuja sessão foi terminada)
  let status = 'active';
  if (!isAdmin) {
    const sec = S.security;
    const max = user.max_devices ?? sec.maxDevices;
    const [[{ n }]] = await pool.query("SELECT COUNT(*) AS n FROM devices WHERE user_id = ? AND status = 'active'", [user.id]);
    const reached = (sec.deviceLimit || sec.approval === 'over_limit') && Number(n) >= max;
    if (sec.approval === 'always' || (sec.approval === 'over_limit' && reached)) status = 'pending';
    else if (reached) {
      if (sec.limitAction === 'replace_oldest') {
        const [old] = await pool.query("SELECT id FROM devices WHERE user_id = ? AND status = 'active' ORDER BY COALESCE(last_seen, created_at) ASC LIMIT ?", [user.id, Number(n) - max + 1]);
        for (const o of old) await setDeviceStatus(o.id, 'revoked');
      } else {
        throw httpError(403, `Atingiste o limite de ${max} dispositivo(s) nesta conta. Termina a sessão noutro dispositivo (A minha conta → Dispositivos) ou fala com o administrador.`, { code: 'device_limit' });
      }
    }
    if (status === 'pending') {
      // no máximo 5 pedidos pendentes por conta (os mais antigos saem)
      const [pend] = await pool.query("SELECT id FROM devices WHERE user_id = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 100 OFFSET 4", [user.id]);
      for (const p of pend) { await pool.query('DELETE FROM devices WHERE id = ?', [p.id]); invalidateDevice(p.id); }
    }
  }

  let id;
  if (existing) {
    id = existing.id;
    await pool.query('UPDATE devices SET name = ?, kind = ?, user_agent = ?, status = ?, ip = ?, location = ?, created_at = ?, approved_at = ?, last_seen = ? WHERE id = ?',
      [name, kind, ua, status, ip, loc, now, status === 'active' ? now : null, now, id]);
    invalidateDevice(id);
  } else {
    id = newId();
    await pool.query('INSERT INTO devices (id, user_id, client_id, name, kind, user_agent, status, ip, location, created_at, approved_at, last_seen) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [id, user.id, clientId, name, kind, ua, status, ip, loc, now, status === 'active' ? now : null, now]);
  }
  noteIp(user, ip);
  if (status === 'pending') {
    await raiseAlert({ type: 'device_pending', severity: 'info', userId: user.id, username: user.username, deviceId: id, ip, message: `@${user.username} quer entrar num dispositivo novo: ${name}${loc ? ` (${loc})` : ''}` });
    writeAudit({ req: { ...req, user: { sub: user.id, name: user.username } }, action: 'security.device_pending', label: 'Dispositivo novo à espera de aprovação', entityType: 'device', entityId: id, entityName: name, summary: `${ip}${loc ? ` · ${loc}` : ''}` });
  }
  return { id, status };
}

export async function setDeviceStatus(id, status) {
  const now = new Date();
  await pool.query('UPDATE devices SET status = ?, approved_at = CASE WHEN ? = \'active\' THEN ? ELSE approved_at END WHERE id = ?', [status, status, now, id]);
  invalidateDevice(id);
  dirtyDevices.delete(id);
  if (status === 'revoked' || status === 'blocked') hooks.cutDevice(id);
}

export async function renameDevice(id, name) {
  await pool.query('UPDATE devices SET name = ? WHERE id = ?', [String(name || '').trim().slice(0, 120) || 'Dispositivo', id]);
  invalidateDevice(id);
}

export async function deleteDevice(id) {
  await pool.query('DELETE FROM devices WHERE id = ?', [id]);
  invalidateDevice(id);
  dirtyDevices.delete(id);
  hooks.cutDevice(id);
}

export async function listDevices({ userId } = {}) {
  const [rows] = await pool.query(
    `SELECT d.*, u.username, u.display_name, u.color, u.role FROM devices d JOIN users u ON u.id = d.user_id
     ${userId ? 'WHERE d.user_id = ?' : ''}
     ORDER BY FIELD(d.status, 'pending', 'active', 'revoked', 'blocked'), COALESCE(d.last_seen, d.created_at) DESC`,
    userId ? [userId] : []
  );
  const liveDevs = hooks.liveDeviceIds();
  return rows.map((d) => {
    const c = devCache.get(d.id)?.v;
    const last = c?.last_seen && (!d.last_seen || new Date(c.last_seen) > new Date(d.last_seen)) ? c.last_seen : d.last_seen;
    return {
      id: d.id, user_id: d.user_id, username: d.username, display_name: d.display_name || d.username, color: d.color, role: d.role,
      name: d.name, kind: d.kind, status: d.status, ip: c?.ip || d.ip, location: c?.location || d.location,
      created_at: d.created_at, approved_at: d.approved_at, last_seen: last,
      online: !!last && Date.now() - new Date(last).getTime() < 3 * 60e3, watching: liveDevs.has(d.id),
    };
  });
}

/** termina todas as sessões de uma conta (exceto, opcionalmente, um dispositivo) */
export async function logoutAll(userId, keepDeviceId = null) {
  // arredondado ao segundo (o MySQL arredonda frações e o passe novo deste segundo tem de continuar válido)
  await pool.query('UPDATE users SET sessions_valid_after = ? WHERE id = ?', [new Date(Math.floor(Date.now() / 1000) * 1000), userId]);
  const [devs] = await pool.query("SELECT id FROM devices WHERE user_id = ? AND status IN ('active', 'pending')", [userId]);
  for (const d of devs) if (d.id !== keepDeviceId) await setDeviceStatus(d.id, 'revoked');
  invalidateUser(userId);
  if (!keepDeviceId) hooks.cutUser(userId);
}

/* ---------------- validação de cada pedido ---------------- */

const fail = (status, error, extra = {}) => ({ error: { status, body: { error, ...extra } } });

/**
 * Valida um token já verificado (assinatura OK): conta ativa, sessão não terminada, dispositivo ativo.
 * Devolve { user, device } ou { error: { status, body } }.
 */
export async function checkSession(payload, req) {
  const u = await getUserSec(payload.sub);
  if (!u || !u.active) return fail(401, 'Sessão inválida', { session: false });
  if (u.sessions_valid_after && payload.iat && payload.iat * 1000 < new Date(u.sessions_valid_after).getTime()) {
    return fail(401, 'A sessão foi terminada. Entra outra vez.', { session: false });
  }
  if (!payload.did) {
    if (!S.security.legacySessions && u.role !== 'admin') return fail(401, 'Sessão antiga — entra outra vez.', { session: false });
    noteIp(u, clientIp(req));
    return { user: u, device: null };
  }
  const d = await getDevice(payload.did);
  if (!d || d.user_id !== u.id || d.status === 'revoked' || (d.status === 'blocked' && u.role !== 'admin')) {
    return fail(401, 'A sessão neste dispositivo foi terminada. Entra outra vez.', { session: false });
  }
  if (d.status === 'pending' && u.role !== 'admin') {
    return fail(403, 'Este dispositivo está à espera de aprovação do administrador.', { pending: true, device: d.name });
  }
  touchDevice(d, req);
  noteIp(u, clientIp(req));
  return { user: u, device: d };
}

/* ---------------- tokens de link (vídeo/legenda/imagem) ---------------- */

const sigOf = (body) => crypto.createHmac('sha256', config.jwtSecret).update(`st.${body}`).digest('base64url').slice(0, 32);

export function signScoped(p) {
  const body = Buffer.from(JSON.stringify(p)).toString('base64url');
  return `${body}.${sigOf(body)}`;
}

export function verifyScoped(tok) {
  const [body, sig] = String(tok || '').split('.');
  if (!body || !sig) return null;
  const want = sigOf(body);
  if (sig.length !== want.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString());
    if (!p.e || p.e * 1000 < Date.now()) return null;
    return p;
  } catch { return null; }
}

const nowS = () => Math.floor(Date.now() / 1000);
/** link de um título (vídeo + legendas), preso ao utilizador e ao dispositivo */
export const mediaToken = (user, mediaId) => signScoped({ s: 'm', m: mediaId, u: user.sub, d: user.did || null, i: nowS(), e: nowS() + S.security.linkHours * 3600 });
/** chave só para posters (3 dias) */
export const imageKey = (user) => signScoped({ s: 'i', u: user.sub, d: user.did || null, i: nowS(), e: nowS() + 3 * 86400 });

/* ---------------- logins falhados ---------------- */

const failedLogins = new Map(); // ip → [timestamps]
const blockedIps = new Map();   // ip → até quando

export function checkLoginBlocked(req) {
  const ip = clientIp(req);
  const until = blockedIps.get(ip) || 0;
  if (until > Date.now()) {
    const min = Math.ceil((until - Date.now()) / 60e3);
    throw httpError(429, `Demasiadas tentativas falhadas. Tenta outra vez daqui a ${min} min.`, { code: 'login_blocked' });
  }
}

export function loginFailed(req, username) {
  const limit = S.security.alertFailedLogins;
  if (!limit) return;
  const ip = clientIp(req);
  const since = Date.now() - 15 * 60e3;
  const list = (failedLogins.get(ip) || []).filter((t) => t > since);
  list.push(Date.now());
  failedLogins.set(ip, list);
  if (list.length >= limit) {
    // IPs privados (rede local / proxy sem X-Forwarded-For) só geram alerta: bloquear podia trancar toda a gente
    const mins = S.security.failedBlockMinutes;
    const block = mins > 0 && !isPrivateIp(ip);
    if (block) blockedIps.set(ip, Date.now() + mins * 60e3);
    failedLogins.delete(ip);
    raiseAlert({
      type: 'failed_logins', ip, username: String(username || '').slice(0, 100) || null,
      message: `${list.length} logins falhados em 15 min a partir de ${ip}${username ? ` (último utilizador tentado: "${String(username).slice(0, 40)}")` : ''}${block ? ` — IP bloqueado ${mins} min` : ''}`,
      dedupe: `fl:${ip}`, dedupeMs: 15 * 60e3,
    });
  }
}

/* ---------------- ligações a outros módulos (evita imports circulares) ---------------- */

export const hooks = { cutDevice: () => {}, cutUser: () => {}, liveDeviceIds: () => new Set() };

/* ---------------- tarefas periódicas ---------------- */

async function housekeeping() {
  const sec = S.security;
  let revoked = 0;
  if (sec.inactiveDays > 0) {
    const before = new Date(Date.now() - sec.inactiveDays * 864e5);
    const [rows] = await pool.query(
      `SELECT d.id FROM devices d JOIN users u ON u.id = d.user_id
       WHERE d.status = 'active' AND u.role <> 'admin' AND COALESCE(d.last_seen, d.created_at) < ?`, [before]
    );
    for (const r of rows) await setDeviceStatus(r.id, 'revoked');
    if (rows.length) console.log(`[security] ${rows.length} dispositivo(s) inativo(s) desligado(s)`);
    revoked = rows.length;
  }
  await pool.query('DELETE FROM user_ips WHERE last_seen < ?', [new Date(Date.now() - 90 * 864e5)]);
  await pool.query('DELETE FROM security_alerts WHERE ts < ?', [new Date(Date.now() - 180 * 864e5)]);
  await pool.query("DELETE FROM devices WHERE status = 'revoked' AND COALESCE(last_seen, created_at) < ?", [new Date(Date.now() - 180 * 864e5)]);
  for (const [k, v] of alertDedupe) if (v < Date.now()) alertDedupe.delete(k);
  for (const [k, v] of blockedIps) if (v < Date.now()) blockedIps.delete(k);
  return revoked ? `${revoked} dispositivo(s) inativo(s) desligado(s)` : 'nada a desligar';
}

let started = false;
export function startSecurity() {
  if (started) return;
  started = true;
  setInterval(() => flushDevices().catch(() => {}), 60e3).unref();
  const run = () => bgOnce({ kind: 'cleanup', label: 'Automático · Limpeza de segurança (dispositivos inativos, IPs e alertas antigos)' }, housekeeping)
    .catch((e) => console.warn('[security]', e.message));
  setTimeout(run, 30e3).unref();
  setInterval(run, 3600e3).unref();
}
