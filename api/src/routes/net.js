/**
 * Teste de rede (site/APK): ping, download, upload e o estado geral do servidor.
 * Só números — nunca IPs, discos, caminhos ou nomes de outros utilizadores.
 * Os resultados ficam guardados para o admin (Admin → Tráfego → Testes de rede), sem IP.
 */
import os from 'node:os';
import crypto from 'node:crypto';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { Router } from 'express';
import { pool } from '../db.js';
import { S } from '../settings.js';
import { requireUser, requireAdmin } from '../middleware/auth.js';
import { asyncHandler, HttpError } from '../lib/util.js';
import { liveStreams } from '../lib/traffic.js';
import { getUserSec } from '../lib/security.js';

const r = Router();

// bloco aleatório (não comprime → o proxy/Cloudflare não "acelera" o teste)
const BLOCK = crypto.randomBytes(1 << 20);
const MAX_DOWN_MB = 50;
const MAX_UP_MB = 20;

// atraso do event loop: se o Node estiver sobrecarregado, isto sobe
const loop = monitorEventLoopDelay({ resolution: 20 });
loop.enable();

// limite simples por utilizador: no máximo ~150 MB por minuto em testes
const budget = new Map(); // userId → { t, mb }
function spend(userId, mb) {
  const now = Date.now();
  const b = budget.get(userId);
  if (!b || now - b.t > 60e3) { budget.set(userId, { t: now, mb }); return; }
  if (b.mb + mb > 150) throw new HttpError(429, 'Demasiados testes seguidos — espera um minuto');
  b.mb += mb;
}

const noStore = (res) => res.set({ 'Cache-Control': 'no-store, no-transform, max-age=0', Pragma: 'no-cache' });

r.use('/net', requireUser);

/** ping: resposta mínima */
r.get('/net/ping', (req, res) => {
  noStore(res);
  res.status(204).end();
});

/** download: N MB de dados aleatórios */
r.get('/net/down', (req, res) => {
  const mb = Math.min(MAX_DOWN_MB, Math.max(1, Math.round(Number(req.query.mb) || 5)));
  try { spend(req.user.sub, mb); } catch (e) { return res.status(e.status).json({ error: e.message }); }
  noStore(res);
  res.set({ 'Content-Type': 'application/octet-stream', 'Content-Length': String(mb * BLOCK.length), 'Content-Encoding': 'identity' });
  let left = mb;
  const write = () => {
    while (left > 0) {
      left--;
      if (!res.write(BLOCK)) { res.once('drain', write); return; }
    }
    res.end();
  };
  req.on('close', () => { left = 0; });
  write();
});

/** upload: o cliente envia até 20 MB; o servidor mede o tempo desde o primeiro byte */
r.post('/net/up', (req, res) => {
  let bytes = 0;
  let t0 = 0;
  let over = false;
  try { spend(req.user.sub, Math.min(MAX_UP_MB, Number(req.headers['content-length'] || 0) / 1e6)); } catch (e) { return res.status(e.status).json({ error: e.message }); }
  req.on('data', (c) => {
    if (!t0) t0 = Date.now();
    bytes += c.length;
    if (bytes > MAX_UP_MB * 1e6 && !over) { over = true; req.destroy(); }
  });
  req.on('end', () => {
    noStore(res);
    const ms = t0 ? Date.now() - t0 : 0;
    res.json({ bytes, ms });
  });
});

/** estado do servidor: só números agregados */
r.get('/net/status', asyncHandler(async (req, res) => {
  const cores = os.cpus()?.length || 1;
  const load = Math.round((os.loadavg()[0] / cores) * 100);
  const streams = liveStreams();
  const totalRate = streams.reduce((a, x) => a + x.rate, 0); // bytes/s
  const mine = streams.filter((x) => x.user_id === req.user.sub);
  const usec = await getUserSec(req.user.sub).catch(() => null);
  const streamMbps = (usec?.stream_mbps ?? S.traffic?.streamMbps) || 0;
  const serverMbps = S.traffic?.serverMbps || 0;
  const lagMs = Math.round(loop.mean / 1e6);
  loop.reset();
  noStore(res);
  res.json({
    time: Date.now(),
    cpuLoad: load,                                   // % (1 min, média por núcleo)
    lagMs,                                           // atraso do processo da API
    streams: streams.filter((x) => x.transferring || x.rate > 0).length, // ecrãs a ver agora (todos)
    outMbps: Math.round((totalRate * 8) / 1e5) / 10, // saída total de vídeo agora
    serverLimitMbps: serverMbps || null,             // teto de saída do servidor (se definido no painel)
    serverUsePct: serverMbps ? Math.round(((totalRate * 8) / 1e6 / serverMbps) * 100) : null,
    myStreams: mine.length,
    myMbps: Math.round((mine.reduce((a, x) => a + x.rate, 0) * 8) / 1e5) / 10, // o que estás a receber agora
    myLimitMbps: streamMbps || null,                 // limite por ecrã para ti
  });
}));

/* ---------------- resultados (para o admin) ---------------- */

const num = (v, max = 1e6) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Math.max(0, Math.min(max, Number(v))));

r.post('/net/report', asyncHandler(async (req, res) => {
  const b = req.body || {};
  const row = {
    user_id: req.user.sub,
    username: req.user.name || null,
    device_name: (req.device?.name || '').slice(0, 120) || null,
    kind: String(req.device?.kind || b.kind || 'web').slice(0, 16),
    client: String(b.client || '').slice(0, 80) || null, // ex.: "Chrome · Android"
    conn: String(b.conn || '').slice(0, 40) || null,     // ex.: "wifi", "4g" (quando o browser diz)
    ping_ms: num(b.ping?.avg, 1e5), jitter_ms: num(b.ping?.jitter, 1e5), loss_pct: num(b.ping?.loss, 100),
    down_mbps: num(b.down, 1e5), up_mbps: num(b.up, 1e5),
    inet_ping_ms: num(b.inet?.ping, 1e5), inet_down_mbps: num(b.inet?.down, 1e5),
    server_load: num(b.server?.cpuLoad, 1e4), server_out_mbps: num(b.server?.outMbps, 1e6), server_streams: num(b.server?.streams, 1e4),
    verdict: String(b.verdict || '').slice(0, 32) || null,
  };
  await pool.query('INSERT INTO net_tests SET ?, created_at = NOW()', [row]);
  if (Math.random() < 0.05) await pool.query('DELETE FROM net_tests WHERE created_at < NOW() - INTERVAL 90 DAY').catch(() => {});
  res.status(201).json({ ok: true });
}));

r.get('/admin/net-tests', requireAdmin, asyncHandler(async (req, res) => {
  const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 100));
  const [rows] = await pool.query('SELECT * FROM net_tests ORDER BY id DESC LIMIT ?', [limit]);
  res.json({ items: rows });
}));

export default r;
