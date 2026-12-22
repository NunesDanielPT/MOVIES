/**
 * Tráfego: cada vídeo servido passa por aqui.
 *  - conta os bytes por utilizador / dispositivo / título (tabela play_sessions)
 *  - limita a velocidade por stream e a velocidade total do servidor
 *  - limita os ecrãs em simultâneo e o teto mensal de GB
 *  - mostra quem está a ver agora (Admin → Segurança → Ao vivo) e permite cortar
 */
import { Transform, pipeline } from 'node:stream';
import { pool } from '../db.js';
import { S } from '../settings.js';
import { clientIp, getUserSec, httpError, raiseAlert, locate, hooks } from './security.js';
import { bgOnce } from './jobs.js';

const GiB = 1024 ** 3;
const ACTIVE_MS = 90e3; // um ecrã conta como "a ver" até 90 s depois do último pedido/heartbeat

const live = new Map();   // chave (dispositivo|título) → entrada
const cutUntil = new Map(); // devKey → até quando está cortado
const monthUse = new Map(); // userId → { month, bytes }
const serverBucket = { tokens: 0, t: Date.now() };

const monthKey = (d = new Date()) => `${d.getUTCFullYear()}-${d.getUTCMonth()}`;
const monthStart = () => { const d = new Date(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)); };

function identity(req, mesh) {
  const ip = clientIp(req);
  if (mesh) return { ip, devKey: `mesh:${mesh.id}`, kind: 'mesh', userId: null, deviceId: null, deviceName: mesh.label || 'APIMesh' };
  const u = req.user;
  if (u?.sub) {
    const d = req.device;
    return { ip, devKey: d ? `d:${d.id}` : `u:${u.sub}:${ip}`, kind: d?.kind || 'web', userId: u.sub, deviceId: d?.id || null, deviceName: d?.name || 'Sessão antiga', role: u.role };
  }
  return { ip, devKey: `ip:${ip}`, kind: 'anon', userId: null, deviceId: null, deviceName: 'Anónimo' };
}

async function monthBytes(userId) {
  const m = monthKey();
  let c = monthUse.get(userId);
  if (!c || c.month !== m) {
    const [[r]] = await pool.query('SELECT COALESCE(SUM(bytes), 0) AS b FROM play_sessions WHERE user_id = ? AND started_at >= ?', [userId, monthStart()]);
    let pending = 0;
    for (const e of live.values()) if (e.userId === userId) pending += e.unflushed;
    c = { month: m, bytes: Number(r.b) + pending };
    monthUse.set(userId, c);
  }
  return c.bytes;
}

const capOf = (usec) => (usec?.traffic_cap_gb ?? S.traffic.capGb) || 0;
const speedOf = (usec) => ((usec?.stream_mbps ?? S.traffic.streamMbps) || 0) * 125000; // Mbps → bytes/s

async function checkCap(userId, usec) {
  const cap = capOf(usec);
  if (!cap) return;
  const used = await monthBytes(userId);
  if (used < cap * GiB) return;
  if (S.traffic.capAction === 'block') {
    raiseAlert({ type: 'traffic_cap', userId, username: usec?.username, message: `@${usec?.username} atingiu o teto mensal de ${cap} GB — bloqueado até ao próximo mês`, dedupe: `cap:${userId}:${monthKey()}`, dedupeMs: 31 * 864e5 });
    throw httpError(403, `Atingiste o limite de ${cap} GB deste mês. Fala com o administrador.`, { code: 'traffic_cap' });
  }
  raiseAlert({ type: 'traffic_cap', userId, username: usec?.username, message: `@${usec?.username} passou o teto mensal de ${cap} GB (${(used / GiB).toFixed(1)} GB usados)`, dedupe: `cap:${userId}:${monthKey()}`, dedupeMs: 31 * 864e5 });
}

/**
 * Chamado em cada pedido de vídeo (e em /api/play). Aplica os limites e devolve a entrada "ao vivo".
 * mesh = token do APIMesh quando é outro servidor a pedir.
 */
export async function beginStream(req, mediaId, { mesh } = {}) {
  const id = identity(req, mesh);
  const now = Date.now();
  if ((cutUntil.get(id.devKey) || 0) > now) {
    throw httpError(403, 'Esta reprodução foi interrompida pelo administrador.', { code: 'stream_cut' });
  }
  const key = `${id.devKey}|${mediaId}`;
  let e = live.get(key);
  const usec = id.userId ? await getUserSec(id.userId) : null;
  const exempt = !id.userId || id.role === 'admin' || usec?.role === 'admin';

  if (!exempt) await checkCap(id.userId, usec);

  if (!e) {
    if (!exempt && S.security.streamLimit) {
      const max = usec?.max_streams ?? S.security.maxStreams;
      const screens = new Set();
      for (const x of live.values()) if (x.userId === id.userId && x.devKey !== id.devKey && now - x.lastAt < ACTIVE_MS) screens.add(x.devKey);
      if (screens.size >= max) {
        throw httpError(429, `Há demasiados ecrãs a ver nesta conta (máximo ${max}). Fecha o vídeo noutro dispositivo e tenta outra vez.`, { code: 'too_many_streams' });
      }
    }
    if (!exempt && S.security.alertConcurrentIps && id.ip) {
      const other = [...live.values()].find((x) => x.userId === id.userId && x.ip && x.ip !== id.ip && x.devKey !== id.devKey && now - x.lastAt < ACTIVE_MS);
      if (other) {
        raiseAlert({
          type: 'concurrent_ips', userId: id.userId, username: usec?.username, deviceId: id.deviceId, ip: id.ip,
          message: `@${usec?.username} está a ver ao mesmo tempo de dois IPs diferentes (${other.ip} e ${id.ip}) — possível partilha da conta`,
          dedupe: `cip:${id.userId}`, act: true,
        });
      }
    }
    e = {
      key, ...id, username: usec?.username || null, displayName: usec?.display_name || usec?.username || null,
      mediaId, title: null, location: null, startedAt: new Date(), lastAt: now,
      bytes: 0, unflushed: 0, sessionId: null, responses: new Set(), samples: [], bucket: { tokens: 0, t: now }, speed: 0,
    };
    live.set(key, e);
    fillTitle(e);
    locate(id.ip).then((l) => { e.location = l; }).catch(() => {});
  }
  e.lastAt = now;
  e.ip = id.ip;
  e.speed = speedOf(usec);
  return e;
}

/** o player continua aberto (chamado pelo "guardar progresso" a cada ~10 s) */
export function heartbeat(req, mediaId) {
  const e = live.get(`${identity(req).devKey}|${mediaId}`);
  if (e) e.lastAt = Date.now();
}

/** o player fechou → liberta o ecrã logo */
export function stopStream(req, mediaId) {
  const e = live.get(`${identity(req).devKey}|${mediaId}`);
  if (e) e.lastAt = 0;
}

async function fillTitle(e) {
  try {
    if (/^[a-f0-9]{24}$/i.test(e.mediaId)) {
      const [[m]] = await pool.query('SELECT name, type, season, episode FROM media WHERE id = ?', [e.mediaId]);
      if (m) e.title = m.type === 'series' && m.season != null ? `${m.name} · T${m.season}:E${m.episode}` : m.name;
    } else {
      const { remoteLite } = await import('./mesh.js');
      const m = await remoteLite(e.mediaId).catch(() => null);
      if (m) e.title = m.kind === 'episode' || m.season != null ? `${m.title || m.name} · T${m.season}:E${m.episode}` : (m.title || m.name);
    }
  } catch { /* fica sem título */ }
  if (!e.title) e.title = e.mediaId;
}

/* ---------------- contagem + limite de velocidade ---------------- */

function take(bucket, rate, n) {
  if (!rate) return 0;
  const now = Date.now();
  const cap = Math.max(rate * 0.5, 128 * 1024);
  bucket.tokens = Math.min(cap, bucket.tokens + ((now - bucket.t) / 1000) * rate);
  bucket.t = now;
  bucket.tokens -= n;
  return bucket.tokens < 0 ? (-bucket.tokens / rate) * 1000 : 0;
}

function account(e, n) {
  e.bytes += n;
  e.unflushed += n;
  if (e.userId) {
    const c = monthUse.get(e.userId);
    if (c && c.month === monthKey()) c.bytes += n;
  }
  const now = Date.now();
  const last = e.samples[e.samples.length - 1];
  if (!last || now - last.t >= 1000) {
    e.samples.push({ t: now, b: e.bytes });
    if (e.samples.length > 12) e.samples.shift();
  }
}

class Meter extends Transform {
  constructor(e) { super(); this.e = e; }
  async _transform(chunk, enc, cb) {
    try {
      for (let off = 0; off < chunk.length; off += 65536) {
        const piece = chunk.subarray(off, off + 65536);
        const wait = Math.max(take(this.e.bucket, this.e.speed, piece.length), take(serverBucket, S.traffic.serverMbps * 125000, piece.length));
        if (wait > 5) await new Promise((ok) => setTimeout(ok, Math.min(wait, 5000)));
        if (this.destroyed) return cb();
        account(this.e, piece.length);
        this.push(piece);
      }
      cb();
    } catch (err) { cb(err); }
  }
}

/** usado em vez de src.pipe(res) para vídeo: conta, limita e permite cortar */
export function pipeOut(req, src, res) {
  const e = req?._stream;
  if (!e) { src.pipe(res); src.on('error', () => res.destroy()); return; }
  e.responses.add(res);
  res.on('close', () => { e.responses.delete(res); e.lastAt = Math.max(e.lastAt, Date.now() - 1); });
  pipeline(src, new Meter(e), res, () => {});
}

/* ---------------- gravação periódica ---------------- */

async function flush() {
  const now = Date.now();
  for (const [key, e] of live) {
    const amount = e.unflushed;
    if (amount > 0) {
      e.unflushed -= amount;
      try {
        if (!e.sessionId) {
          const [r] = await pool.query(
            'INSERT INTO play_sessions (user_id, username, device_id, device_name, kind, media_id, title, ip, location, started_at, last_at, bytes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            [e.userId, e.username, e.deviceId, e.deviceName?.slice(0, 120), e.kind, e.mediaId, (e.title || e.mediaId)?.slice(0, 300), e.ip, e.location, e.startedAt, new Date(), amount]
          );
          e.sessionId = r.insertId;
        } else {
          await pool.query('UPDATE play_sessions SET bytes = bytes + ?, last_at = ?, ip = ?, location = COALESCE(?, location), title = ? WHERE id = ?',
            [amount, new Date(), e.ip, e.location, (e.title || e.mediaId)?.slice(0, 300), e.sessionId]);
        }
      } catch (err) {
        e.unflushed += amount;
        console.warn('[traffic] não gravou:', err.message);
      }
    }
    if (now - e.lastAt > 2 * ACTIVE_MS && e.responses.size === 0 && e.unflushed === 0) live.delete(key);
  }
  for (const [k, v] of cutUntil) if (v < now) cutUntil.delete(k);
}

async function cleanup() {
  const [r] = await pool.query('DELETE FROM play_sessions WHERE started_at < ?', [new Date(Date.now() - S.traffic.retentionDays * 864e5)]);
  return `${r.affectedRows} registo(s) com mais de ${S.traffic.retentionDays} dias apagado(s)`;
}

/* ---------------- ao vivo ---------------- */

function rateOf(e) {
  const s = e.samples;
  if (s.length < 2 || Date.now() - s[s.length - 1].t > 5000) return 0;
  const a = s[0], b = s[s.length - 1];
  return b.t > a.t ? Math.round(((b.b - a.b) / (b.t - a.t)) * 1000) : 0;
}

export function liveStreams() {
  const now = Date.now();
  return [...live.values()]
    .filter((e) => e.responses.size > 0 || now - e.lastAt < ACTIVE_MS)
    .map((e) => ({
      key: e.key, user_id: e.userId, username: e.username, display_name: e.displayName, device_id: e.deviceId, device_name: e.deviceName,
      kind: e.kind, media_id: e.mediaId, title: e.title, ip: e.ip, location: e.location, started_at: e.startedAt,
      last_at: new Date(e.lastAt), bytes: e.bytes, rate: rateOf(e), speed_limit: e.speed, transferring: e.responses.size > 0,
    }))
    .sort((a, b) => b.rate - a.rate || new Date(b.started_at) - new Date(a.started_at));
}

function cutEntries(pred, minutes) {
  let n = 0;
  for (const e of live.values()) {
    if (!pred(e)) continue;
    if (minutes) cutUntil.set(e.devKey, Date.now() + minutes * 60e3);
    for (const res of e.responses) res.destroy();
    e.responses.clear();
    e.lastAt = 0;
    n++;
  }
  return n;
}

export const cutStream = (key, minutes = 5) => cutEntries((e) => e.key === key, minutes);

hooks.cutDevice = (deviceId) => cutEntries((e) => e.deviceId === deviceId, 0);
hooks.cutUser = (userId) => cutEntries((e) => e.userId === userId, 0);
hooks.liveDeviceIds = () => {
  const out = new Set();
  const now = Date.now();
  for (const e of live.values()) if (e.deviceId && (e.responses.size || now - e.lastAt < ACTIVE_MS)) out.add(e.deviceId);
  return out;
};

export function liveSummary() {
  const l = liveStreams();
  return { count: l.length, rate: l.reduce((a, x) => a + x.rate, 0) };
}

/* ---------------- estatísticas ---------------- */

export async function trafficStats(days = 30) {
  days = Math.min(365, Math.max(1, Number(days) || 30));
  const since = new Date(Date.now() - days * 864e5);
  since.setUTCHours(0, 0, 0, 0);
  const mStart = monthStart();
  const today = new Date(); today.setUTCHours(0, 0, 0, 0);

  const [daily] = await pool.query(
    'SELECT DATE_FORMAT(started_at, \'%Y-%m-%d\') AS day, kind, SUM(bytes) AS bytes, COUNT(*) AS sessions FROM play_sessions WHERE started_at >= ? GROUP BY day, kind ORDER BY day', [since]
  );
  const [users] = await pool.query(
    `SELECT p.user_id, MAX(p.username) AS username, SUM(p.bytes) AS bytes, COUNT(*) AS sessions, MAX(p.last_at) AS last_at,
       COUNT(DISTINCT p.ip) AS ips, COUNT(DISTINCT p.device_id) AS devices
     FROM play_sessions p WHERE p.started_at >= ? AND p.user_id IS NOT NULL GROUP BY p.user_id ORDER BY bytes DESC`, [since]
  );
  const [month] = await pool.query('SELECT user_id, SUM(bytes) AS bytes FROM play_sessions WHERE started_at >= ? AND user_id IS NOT NULL GROUP BY user_id', [mStart]);
  const [lastIps] = await pool.query(
    `SELECT p.user_id, p.ip, p.location FROM play_sessions p
     JOIN (SELECT user_id, MAX(id) AS id FROM play_sessions WHERE user_id IS NOT NULL GROUP BY user_id) x ON x.id = p.id`
  );
  const [uinfo] = await pool.query('SELECT id, username, display_name, color, role, active, traffic_cap_gb, stream_mbps FROM users');
  const [devices] = await pool.query(
    `SELECT device_id, MAX(device_name) AS device_name, MAX(username) AS username, kind, SUM(bytes) AS bytes, COUNT(*) AS sessions, MAX(last_at) AS last_at
     FROM play_sessions WHERE started_at >= ? GROUP BY device_id, kind ORDER BY bytes DESC LIMIT 20`, [since]
  );
  const [titles] = await pool.query(
    `SELECT media_id, MAX(title) AS title, SUM(bytes) AS bytes, COUNT(*) AS sessions, COUNT(DISTINCT COALESCE(user_id, ip)) AS viewers
     FROM play_sessions WHERE started_at >= ? GROUP BY media_id ORDER BY bytes DESC LIMIT 20`, [since]
  );
  const [hours] = await pool.query(
    'SELECT HOUR(started_at) AS h, COUNT(*) AS sessions, SUM(bytes) AS bytes FROM play_sessions WHERE started_at >= ? GROUP BY h', [since]
  );
  const [[tot]] = await pool.query(
    `SELECT COALESCE(SUM(CASE WHEN started_at >= ? THEN bytes END), 0) AS today,
            COALESCE(SUM(CASE WHEN started_at >= ? THEN bytes END), 0) AS month,
            COALESCE(SUM(CASE WHEN started_at >= ? THEN bytes END), 0) AS period,
            COALESCE(SUM(bytes), 0) AS total
     FROM play_sessions`, [today, mStart, since]
  );

  // bytes ainda em memória (últimos ~20 s) entram nos totais
  let pend = 0;
  for (const e of live.values()) pend += e.unflushed;

  const monthBy = Object.fromEntries(month.map((r) => [r.user_id, Number(r.bytes)]));
  const lastBy = Object.fromEntries(lastIps.map((r) => [r.user_id, r]));
  const statBy = Object.fromEntries(users.map((r) => [r.user_id, r]));
  const userRows = uinfo.map((u) => {
    const st = statBy[u.id] || {};
    const cap = (u.traffic_cap_gb ?? S.traffic.capGb) || 0;
    const m = monthBy[u.id] || 0;
    return {
      user_id: u.id, username: u.username, display_name: u.display_name || u.username, color: u.color, role: u.role, active: !!u.active,
      bytes: Number(st.bytes || 0), month_bytes: m, sessions: Number(st.sessions || 0), ips: Number(st.ips || 0), devices: Number(st.devices || 0),
      last_at: st.last_at || null, last_ip: lastBy[u.id]?.ip || null, last_location: lastBy[u.id]?.location || null,
      cap_gb: cap, cap_pct: cap ? Math.round((m / (cap * GiB)) * 100) : null,
      stream_mbps: (u.stream_mbps ?? S.traffic.streamMbps) || 0, custom_cap: u.traffic_cap_gb != null, custom_speed: u.stream_mbps != null,
    };
  }).sort((a, b) => b.bytes - a.bytes || b.month_bytes - a.month_bytes);

  // série diária completa (dias sem tráfego = 0)
  const byDay = {};
  for (const r of daily) {
    byDay[r.day] ??= { day: r.day, bytes: 0, sessions: 0, web: 0, android: 0, tv: 0, mesh: 0, anon: 0, admin: 0 };
    const k = byDay[r.day];
    k.bytes += Number(r.bytes); k.sessions += Number(r.sessions);
    k[r.kind] = (k[r.kind] || 0) + Number(r.bytes);
  }
  const series = [];
  for (let d = new Date(since); d <= new Date(); d = new Date(d.getTime() + 864e5)) {
    const key = d.toISOString().slice(0, 10);
    series.push(byDay[key] || { day: key, bytes: 0, sessions: 0, web: 0, android: 0, tv: 0, mesh: 0, anon: 0, admin: 0 });
  }

  const hourArr = Array.from({ length: 24 }, (_, h) => ({ h, sessions: 0, bytes: 0 }));
  for (const r of hours) hourArr[Number(r.h)] = { h: Number(r.h), sessions: Number(r.sessions), bytes: Number(r.bytes) };

  return {
    days,
    totals: { today: Number(tot.today) + pend, month: Number(tot.month) + pend, period: Number(tot.period) + pend, total: Number(tot.total) + pend },
    live: liveSummary(),
    daily: series,
    users: userRows,
    devices: devices.map((d) => ({ ...d, bytes: Number(d.bytes), sessions: Number(d.sessions) })),
    titles: titles.map((t) => ({ ...t, bytes: Number(t.bytes), sessions: Number(t.sessions), viewers: Number(t.viewers) })),
    hours: hourArr, // hora em UTC
    limits: { stream_mbps: S.traffic.streamMbps, server_mbps: S.traffic.serverMbps, cap_gb: S.traffic.capGb, cap_action: S.traffic.capAction },
  };
}

export async function trafficCsv(days = 30) {
  const since = new Date(Date.now() - Math.min(365, Math.max(1, Number(days) || 30)) * 864e5);
  const [rows] = await pool.query(
    'SELECT started_at, last_at, username, device_name, kind, title, ip, location, bytes FROM play_sessions WHERE started_at >= ? ORDER BY started_at DESC', [since]
  );
  const esc = (v) => { const s = v == null ? '' : v instanceof Date ? v.toISOString() : String(v); return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const head = 'inicio;fim;utilizador;dispositivo;tipo;titulo;ip;local;bytes;MB';
  return [head, ...rows.map((r) => [r.started_at, r.last_at, r.username, r.device_name, r.kind, r.title, r.ip, r.location, r.bytes, (Number(r.bytes) / 1048576).toFixed(1)].map(esc).join(';'))].join('\n');
}

let started = false;
export function startTraffic() {
  if (started) return;
  started = true;
  setInterval(() => flush().catch((e) => console.warn('[traffic]', e.message)), 20e3).unref();
  const run = () => bgOnce({ kind: 'cleanup', label: 'Automático · Limpeza do histórico de visualizações antigo' }, cleanup).catch(() => {});
  setTimeout(run, 60e3).unref();
  setInterval(run, 6 * 3600e3).unref();
}
