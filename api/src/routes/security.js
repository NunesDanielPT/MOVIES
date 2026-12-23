/**
 * Admin → Segurança (dispositivos, ao vivo, alertas) e Admin → Tráfego.
 */
import { Router } from 'express';
import { pool } from '../db.js';
import { requireAdmin } from '../middleware/auth.js';
import { auditMiddleware } from '../lib/audit.js';
import { asyncHandler, HttpError } from '../lib/util.js';
import { listDevices, setDeviceStatus, renameDevice, deleteDevice, logoutAll, countUnseenAlerts, resetAlertCount, getUserSec } from '../lib/security.js';
import { liveStreams, liveSummary, cutStream, trafficStats, trafficCsv } from '../lib/traffic.js';

const r = Router();
r.use(['/admin/security', '/admin/traffic'], requireAdmin, auditMiddleware);

/** contadores para o menu lateral */
r.get('/admin/security/summary', asyncHandler(async (req, res) => {
  const [[{ n }]] = await pool.query("SELECT COUNT(*) AS n FROM devices WHERE status = 'pending'");
  res.json({ pending: Number(n), alerts: await countUnseenAlerts(), live: liveSummary() });
}));

/* ---------- dispositivos ---------- */

r.get('/admin/security/devices', asyncHandler(async (req, res) => {
  res.json(await listDevices({ userId: req.query.user || undefined }));
}));

async function deviceOr404(id) {
  const [[d]] = await pool.query('SELECT d.*, u.username, u.role FROM devices d JOIN users u ON u.id = d.user_id WHERE d.id = ?', [id]);
  if (!d) throw new HttpError(404, 'Dispositivo não encontrado');
  return d;
}

const setStatus = (status, label) => asyncHandler(async (req, res) => {
  const d = await deviceOr404(req.params.id);
  if (d.role === 'admin' && status === 'blocked') throw new HttpError(400, 'Não podes bloquear um dispositivo de administrador');
  await setDeviceStatus(d.id, status);
  res.locals.audit = { entityId: d.id, entityName: `${d.name} (@${d.username})`, label };
  res.json({ ok: true });
});

r.post('/admin/security/devices/:id/approve', setStatus('active', 'Aprovou dispositivo'));
r.post('/admin/security/devices/:id/block', setStatus('blocked', 'Bloqueou dispositivo'));
r.post('/admin/security/devices/:id/revoke', setStatus('revoked', 'Terminou sessão de dispositivo'));

r.put('/admin/security/devices/:id', asyncHandler(async (req, res) => {
  const d = await deviceOr404(req.params.id);
  await renameDevice(d.id, req.body?.name);
  res.locals.audit = { entityId: d.id, entityName: `${d.name} (@${d.username})`, summary: `→ ${req.body?.name}` };
  res.json({ ok: true });
}));

r.delete('/admin/security/devices/:id', asyncHandler(async (req, res) => {
  const d = await deviceOr404(req.params.id);
  await deleteDevice(d.id);
  res.locals.audit = { entityId: d.id, entityName: `${d.name} (@${d.username})` };
  res.json({ ok: true });
}));

/** termina todas as sessões de um utilizador (todos os dispositivos e sessões antigas) */
r.post('/admin/security/users/:id/logout-all', asyncHandler(async (req, res) => {
  const u = await getUserSec(req.params.id);
  if (!u) throw new HttpError(404, 'Utilizador não encontrado');
  await logoutAll(u.id, u.id === req.user.sub ? req.user.did : null);
  res.locals.audit = { entityId: u.id, entityName: u.username };
  res.json({ ok: true });
}));

/* ---------- ao vivo ---------- */

r.get('/admin/security/live', (req, res) => res.json(liveStreams()));

r.post('/admin/security/live/cut', asyncHandler(async (req, res) => {
  const { key, minutes = 5, revoke = false } = req.body || {};
  const s = liveStreams().find((x) => x.key === key);
  if (!s) throw new HttpError(404, 'Esta reprodução já terminou');
  cutStream(key, Math.min(1440, Math.max(1, Number(minutes) || 5)));
  if (revoke && s.device_id) await setDeviceStatus(s.device_id, 'revoked');
  res.locals.audit = { entityName: `${s.title} · @${s.username || s.device_name}`, summary: revoke ? 'e terminou a sessão do dispositivo' : `bloqueado ${minutes} min` };
  res.json({ ok: true });
}));

/* ---------- alertas ---------- */

r.get('/admin/security/alerts', asyncHandler(async (req, res) => {
  // ?since=<id>: só os alertas novos, do mais antigo para o mais recente (notificações do browser no painel)
  if (req.query.since != null) {
    const [rows] = await pool.query('SELECT * FROM security_alerts WHERE id > ? ORDER BY id LIMIT 50', [Number(req.query.since) || 0]);
    const [[{ last }]] = await pool.query('SELECT COALESCE(MAX(id), 0) AS last FROM security_alerts');
    return res.json({ last: Number(last), items: rows.map((a) => ({ ...a, seen: !!a.seen })) });
  }
  const limit = Math.min(500, Math.max(10, Number(req.query.limit) || 100));
  const [rows] = await pool.query('SELECT * FROM security_alerts ORDER BY id DESC LIMIT ?', [limit]);
  res.json(rows.map((a) => ({ ...a, seen: !!a.seen })));
}));

r.post('/admin/security/alerts/seen', asyncHandler(async (req, res) => {
  await pool.query('UPDATE security_alerts SET seen = 1 WHERE seen = 0');
  resetAlertCount();
  res.json({ ok: true });
}));

r.delete('/admin/security/alerts', asyncHandler(async (req, res) => {
  await pool.query('DELETE FROM security_alerts');
  resetAlertCount();
  res.json({ ok: true });
}));

/* ---------- tráfego ---------- */

r.get('/admin/traffic', asyncHandler(async (req, res) => {
  res.json(await trafficStats(req.query.days));
}));

r.get('/admin/traffic/export.csv', asyncHandler(async (req, res) => {
  const csv = await trafficCsv(req.query.days);
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="trafego-${new Date().toISOString().slice(0, 10)}.csv"` });
  res.send(`﻿${csv}`);
}));

export default r;
