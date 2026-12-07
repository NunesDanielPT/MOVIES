/**
 * Auditoria: regista cada ação feita no painel de administração (quem, quando, o quê, antes/depois).
 * Um middleware regista automaticamente todos os pedidos que alteram dados (POST/PUT/DELETE) e as pesquisas;
 * as rotas podem acrescentar detalhe com res.locals.audit = { summary, before, after, entityId, entityName }.
 */
import { pool } from '../db.js';
import { mask } from './httplog.js';

// "MÉTODO /rota" → [ação, descrição, tipo de entidade]
const ACTIONS = {
  'PUT /admin/media/:id/markers': ['media.markers', 'Marcou a intro/créditos', 'media'],
  'POST /admin/media/:id/subtitle/shift': ['media.subtitle_shift', 'Ajustou a sincronização da legenda', 'media'],
  'POST /admin/media/move': ['media.move_disk', 'Moveu títulos para outro disco', 'media'],
  'POST /admin/media/:id/convert': ['media.convert', 'Converteu para MP4', 'media'],
  'POST /admin/media/convert': ['media.convert_bulk', 'Pôs títulos na fila de conversão', 'media'],
  'POST /admin/jobs/:id/cancel': ['jobs.cancel', 'Parou uma tarefa', 'job'],
  'POST /admin/security/devices/:id/approve': ['security.device_approve', 'Aprovou dispositivo', 'device'],
  'POST /admin/security/devices/:id/block': ['security.device_block', 'Bloqueou dispositivo', 'device'],
  'POST /admin/security/devices/:id/revoke': ['security.device_revoke', 'Terminou sessão de dispositivo', 'device'],
  'PUT /admin/security/devices/:id': ['security.device_rename', 'Renomeou dispositivo', 'device'],
  'DELETE /admin/security/devices/:id': ['security.device_delete', 'Removeu dispositivo', 'device'],
  'POST /admin/security/users/:id/logout-all': ['security.logout_all', 'Terminou todas as sessões de um utilizador', 'user'],
  'POST /admin/security/live/cut': ['security.stream_cut', 'Cortou uma reprodução', 'stream'],
  'DELETE /admin/security/alerts': ['security.alerts_clear', 'Limpou os alertas de segurança', 'security'],
  'POST /admin/media': ['media.create', 'Adicionou título à biblioteca', 'media'],
  'POST /admin/mesh/tokens': ['mesh.token_create', 'Criou um token do APIMesh', 'mesh'],
  'PUT /admin/mesh/tokens/:id': ['mesh.token_update', 'Alterou um token do APIMesh', 'mesh'],
  'DELETE /admin/mesh/tokens/:id': ['mesh.token_delete', 'Apagou um token do APIMesh', 'mesh'],
  'POST /admin/mesh/peers': ['mesh.peer_add', 'Ligou a um servidor do APIMesh', 'mesh'],
  'PUT /admin/mesh/peers/:id': ['mesh.peer_update', 'Alterou um servidor do APIMesh', 'mesh'],
  'DELETE /admin/mesh/peers/:id': ['mesh.peer_delete', 'Removeu um servidor do APIMesh', 'mesh'],
  'POST /admin/mesh/peers/:id/check': ['mesh.peer_check', 'Verificou um servidor do APIMesh', 'mesh'],
  'POST /admin/media/refresh-imdb-all': ['media.refresh_imdb_all', 'Atualizou todos do IMDb', 'media'],
  'POST /admin/media/refresh-imdb-all/cancel': ['media.refresh_imdb_all_cancel', 'Cancelou a atualização do IMDb', 'media'],
  'POST /admin/uploads': ['media.upload', 'Começou a enviar um vídeo', 'media'],
  'POST /admin/uploads/:id/complete': ['media.upload_done', 'Terminou o envio de um vídeo', 'media'],
  'DELETE /admin/uploads/:id': ['media.upload_cancel', 'Cancelou o envio de um vídeo', 'media'],
  'PUT /admin/media/:id': ['media.update', 'Editou título', 'media'],
  'DELETE /admin/media/:id': ['media.delete', 'Apagou título', 'media'],
  'POST /admin/media/delete': ['media.bulk_delete', 'Apagou títulos em lote', 'media'],
  'POST /admin/media/:id/subtitle': ['media.subtitle_upload', 'Carregou legenda', 'media'],
  'DELETE /admin/media/:id/subtitle': ['media.subtitle_delete', 'Removeu legenda', 'media'],
  'POST /admin/media/:id/opensubtitles/:subId': ['media.subtitle_opensubs', 'Guardou legenda do OpenSubtitles', 'media'],
  'POST /admin/media/:id/image': ['media.image', 'Mudou o poster', 'media'],
  'POST /admin/media/:id/refresh-imdb': ['media.refresh_imdb', 'Atualizou dados do IMDb', 'media'],
  'POST /admin/subtitles/auto': ['subtitles.auto', 'Procurou legendas em lote', 'media'],
  'PUT /admin/series/:name': ['series.update', 'Editou série', 'series'],
  'DELETE /admin/series/:name': ['series.delete', 'Apagou série', 'series'],
  'POST /admin/torrents/add-url': ['torrent.add_url', 'Adicionou torrent (magnet/URL)', 'torrent'],
  'POST /admin/torrents/add-file': ['torrent.add_file', 'Adicionou ficheiro .torrent', 'torrent'],
  'POST /admin/torrents/bulk': ['torrent.bulk', 'Ação em lote nos torrents', 'torrent'],
  'POST /admin/torrents/:hash/:action(start|stop|pause|unpause|forcestart|recheck|resume)': ['torrent.action', 'Ação num torrent', 'torrent'],
  'PUT /admin/torrents/:hash/files/priority': ['torrent.priority', 'Mudou prioridade de ficheiros', 'torrent'],
  'PUT /admin/torrents/:hash/label': ['torrent.label', 'Mudou label do torrent', 'torrent'],
  'DELETE /admin/torrents/:hash': ['torrent.delete', 'Removeu torrent', 'torrent'],
  'POST /admin/torrents/:hash/import': ['torrent.import', 'Importou torrent para a biblioteca', 'torrent'],
  'GET /admin/discover/search': ['search.torrents', 'Pesquisou (IMDb + torrents)', 'search'],
  'GET /admin/discover/movies': ['search.movies', 'Pesquisou filmes (API de filmes)', 'search'],
  'GET /admin/discover/torznab': ['search.torznab', 'Pesquisou no Torznab', 'search'],
  'GET /admin/imdb/search': ['search.imdb', 'Pesquisou no IMDb', 'search'],
  'POST /admin/discover/download': ['torrent.download', 'Enviou torrent para o uTorrent', 'torrent'],
  'POST /admin/requests': ['request.create', 'Adicionou aos pedidos', 'request'],
  'PUT /admin/requests/:id': ['request.update', 'Mudou estado de pedido', 'request'],
  'DELETE /admin/requests/:id': ['request.delete', 'Apagou pedido', 'request'],
  'POST /admin/requests/check': ['request.check', 'Verificou pedidos (IMDb + torrents)', 'request'],
  'POST /admin/users': ['user.create', 'Criou utilizador', 'user'],
  'PUT /admin/users/:id': ['user.update', 'Editou utilizador', 'user'],
  'DELETE /admin/users/:id': ['user.delete', 'Apagou utilizador', 'user'],
  'PUT /admin/settings': ['settings.update', 'Alterou definições', 'settings'],
  'POST /admin/settings/test-utorrent': ['settings.test_utorrent', 'Testou ligação ao uTorrent', 'settings'],
  'PUT /admin/disks/torrent': ['disk.torrent_dir', 'Alterou a pasta dos torrents', 'disk'],
  'POST /admin/migration/connect': ['migration.connect', 'Ligou a uma BD de origem', 'migration'],
  'POST /admin/migration/upload': ['migration.upload', 'Enviou um ficheiro SQLite', 'migration'],
  'POST /admin/migration/preview': ['migration.preview', 'Pré-visualizou a migração', 'migration'],
  'POST /admin/migration/import': ['migration.import', 'Iniciou a migração', 'migration'],
  'POST /admin/migration/cancel': ['migration.cancel', 'Cancelou a migração', 'migration'],
  'DELETE /admin/logs': ['logs.clear', 'Limpou os logs', 'logs'],
  'POST /admin/diagnostics/network': ['diagnostics.network', 'Correu diagnóstico de rede', 'system'],
};

export async function writeAudit({ req, action, label, entityType, entityId, entityName, summary, before, after, meta, ok = true, status }) {
  try {
    await pool.query(
      `INSERT INTO audit_log (ts, user_id, username, ip, action, label, entity_type, entity_id, entity_name, summary, ok, status, changes, meta)
       VALUES (NOW(3), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        req?.user?.sub || null, req?.user?.name || null, req?.ip || null,
        action, label || null, entityType || null,
        entityId != null ? String(entityId).slice(0, 255) : null,
        entityName ? String(entityName).slice(0, 255) : null,
        summary ? String(summary).slice(0, 1000) : null,
        ok ? 1 : 0, status || null,
        before !== undefined || after !== undefined ? JSON.stringify(diff(before, after)) : null,
        meta ? JSON.stringify(mask(meta)) : null,
      ]
    );
  } catch (e) {
    if (e.code !== 'ER_NO_SUCH_TABLE') console.warn('[audit]', e.message);
  }
}

/** só os campos que mudaram (base64 resumido) */
export function diff(before, after) {
  const short = (v) => (typeof v === 'string' && v.startsWith('data:') ? `[${v.slice(5, v.indexOf(';')) || 'ficheiro'} base64, ${Math.round(v.length / 1024)} KB]` : v);
  if (!before || !after || typeof before !== 'object' || typeof after !== 'object') {
    return { before: mask(before ?? null), after: mask(after ?? null) };
  }
  const changes = [];
  for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
    let a = before[k];
    let b = after[k];
    if (a instanceof Date) a = a.toISOString();
    if (b instanceof Date) b = b.toISOString();
    if (JSON.stringify(a ?? null) === JSON.stringify(b ?? null)) continue;
    const secret = /pass|secret|key|token/i.test(k);
    changes.push({ field: k, before: secret ? (a ? '•••' : '') : short(a ?? null), after: secret ? (b ? '•••' : '') : short(b ?? null) });
  }
  return { changes };
}

/** middleware: corre depois de requireAdmin; regista no fim de cada pedido */
export function auditMiddleware(req, res, next) {
  res.on('finish', () => {
    const route = req.route?.path;
    if (!route) return;
    const key = `${req.method} ${route}`;
    const def = ACTIONS[key];
    if (!def) return;
    if (req.method === 'GET' && res.statusCode >= 400) return;
    const extra = res.locals.audit || {};
    const p = req.params || {};
    const body = req.body && Object.keys(req.body).length ? req.body : undefined;
    const label = extra.label || (def[0] === 'torrent.action' ? `Torrent: ${p.action}` : def[1]);
    writeAudit({
      req,
      action: def[0],
      label,
      entityType: def[2],
      entityId: extra.entityId ?? p.id ?? p.hash ?? p.name ?? null,
      entityName: extra.entityName ?? p.name ?? null,
      summary: extra.summary || (req.method === 'GET' ? `"${req.query.q || ''}"${req.query.type ? ` (${req.query.type})` : ''}` : null),
      before: extra.before,
      after: extra.after,
      meta: { body: body && JSON.parse(JSON.stringify(body, (k, v) => (typeof v === 'string' && v.length > 300 ? `${v.slice(0, 80)}…` : v))), query: req.query, params: p, result: extra.result },
      ok: res.statusCode < 400,
      status: res.statusCode,
    });
  });
  next();
}

export async function queryAudit({ q, action, user, entity, limit = 100, before }) {
  const where = [];
  const args = [];
  if (action) { where.push('action LIKE ?'); args.push(`${action}%`); }
  if (user) { where.push('username = ?'); args.push(user); }
  if (entity) { where.push('(entity_id = ? OR entity_name = ?)'); args.push(entity, entity); }
  if (q) { where.push('(label LIKE ? OR summary LIKE ? OR entity_name LIKE ? OR username LIKE ? OR entity_id LIKE ?)'); args.push(...Array(5).fill(`%${q}%`)); }
  if (before) { where.push('id < ?'); args.push(Number(before)); }
  const [rows] = await pool.query(
    `SELECT id, ts, user_id, username, ip, action, label, entity_type, entity_id, entity_name, summary, ok, status, changes, meta
       FROM audit_log ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT ?`,
    [...args, Math.min(Number(limit) || 100, 500)]
  );
  const parse = (v) => { if (!v) return null; if (typeof v === 'object') return v; try { return JSON.parse(v); } catch { return v; } };
  return rows.map((r) => ({ ...r, ok: !!r.ok, changes: parse(r.changes), meta: parse(r.meta) }));
}

export async function auditFacets() {
  const [users] = await pool.query('SELECT DISTINCT username FROM audit_log WHERE username IS NOT NULL ORDER BY username');
  const [actions] = await pool.query('SELECT action, MAX(label) AS label, COUNT(*) AS n FROM audit_log GROUP BY action ORDER BY n DESC');
  return { users: users.map((u) => u.username), actions };
}
