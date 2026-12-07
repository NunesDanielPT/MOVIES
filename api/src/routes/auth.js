import { Router } from 'express';
import { pool } from '../db.js';
import { S } from '../settings.js';
import { asyncHandler, HttpError } from '../lib/util.js';
import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { verifyPassword, signToken, requireUser } from '../middleware/auth.js';
import { registerLogin, checkLoginBlocked, loginFailed, listDevices, setDeviceStatus, logoutAll, imageKey, invalidateUser } from '../lib/security.js';
import { writeAudit } from '../lib/audit.js';
import { findUserByName, createUser, getUser, publicUser, updateUser } from '../lib/users.js';

const r = Router();

// configuração pública (o front-end precisa antes do login)
r.get('/config', (req, res) => {
  res.json({
    siteName: S.siteName, requireLogin: S.requireLogin, allowSignup: S.allowSignup, intro: S.intro, player: S.player,
    mesh: { enabled: S.mesh.enabled, showRemote: S.mesh.showRemote }, version: (process.env.APP_VERSION || 'dev').slice(0, 7),
    security: { secureLinks: S.security.secureLinks, play: true },
  });
});

// login (utilizadores e administradores)
r.post('/auth/login', asyncHandler(async (req, res) => {
  const { username, password, remember = true, device } = req.body || {};
  checkLoginBlocked(req);
  const user = await findUserByName(username);
  if (!user || !(await verifyPassword(password, user.password_hash))) {
    loginFailed(req, username);
    writeAudit({ req, action: 'auth.login_failed', label: 'Tentativa de login falhada', entityType: 'user', entityName: String(username || '').slice(0, 100), ok: false, status: 401 });
    throw new HttpError(401, 'Utilizador ou palavra-passe incorretos');
  }
  if (!user.active) throw new HttpError(403, 'Conta desativada');
  if (user.role === 'admin') {
    req.user = { sub: user.id, name: user.display_name || user.username, role: user.role };
    writeAudit({ req, action: 'auth.login', label: 'Entrou', entityType: 'user', entityId: user.id, entityName: user.username, summary: remember !== false ? 'lembrar sessão' : 'sessão temporária' });
  }
  const dev = await registerLogin(req, user, device);
  await pool.query('UPDATE users SET last_login = NOW() WHERE id = ?', [user.id]);
  res.json({ token: signToken(user, remember !== false, dev.id), user: publicUser(user), device: dev, pending: dev.status === 'pending' });
}));

// registo (só se "allow_signup" estiver ligado nas definições)
r.post('/auth/register', asyncHandler(async (req, res) => {
  if (!S.allowSignup) throw new HttpError(403, 'O registo está desativado');
  const { username, password, display_name, remember = true } = req.body || {};
  const created = await createUser({ username, password, display_name, role: 'user' });
  const user = await findUserByName(created.username);
  const dev = await registerLogin(req, user, req.body?.device);
  res.status(201).json({ token: signToken(user, remember !== false, dev.id), user: publicUser(user), device: dev, pending: dev.status === 'pending' });
}));

r.get('/auth/me', requireUser, asyncHandler(async (req, res) => {
  const user = await getUser(req.user.sub);
  if (!user || !user.active) throw new HttpError(401, 'Sessão inválida');
  res.json({
    ...publicUser(user),
    device: req.device ? { id: req.device.id, name: req.device.name, kind: req.device.kind } : null,
    media_key: S.security.secureLinks ? imageKey(req.user) : null,
  });
}));

// chave para os posters (links protegidos); dura 3 dias
r.get('/auth/media-key', requireUser, (req, res) => {
  res.json({ k: S.security.secureLinks ? imageKey(req.user) : null });
});

// os meus dispositivos
r.get('/auth/devices', requireUser, asyncHandler(async (req, res) => {
  const list = await listDevices({ userId: req.user.sub });
  res.json(list.filter((d) => d.status !== 'blocked' || d.id === req.user.did).map((d) => ({
    id: d.id, name: d.name, kind: d.kind, status: d.status, location: d.location, last_seen: d.last_seen, created_at: d.created_at,
    online: d.online, current: d.id === req.user.did,
  })));
}));

// terminar sessão noutro dispositivo meu
r.delete('/auth/devices/:id', requireUser, asyncHandler(async (req, res) => {
  const list = await listDevices({ userId: req.user.sub });
  const d = list.find((x) => x.id === req.params.id);
  if (!d) throw new HttpError(404, 'Dispositivo não encontrado');
  if (d.status === 'blocked') throw new HttpError(400, 'Este dispositivo foi bloqueado pelo administrador');
  await setDeviceStatus(d.id, 'revoked');
  res.json({ ok: true });
}));

// terminar a sessão neste dispositivo (funciona mesmo à espera de aprovação)
r.post('/auth/logout', asyncHandler(async (req, res) => {
  const h = req.headers.authorization || '';
  try {
    const p = jwt.verify(h.startsWith('Bearer ') ? h.slice(7) : '', config.jwtSecret);
    if (p.did) {
      const list = await listDevices({ userId: p.sub });
      const d = list.find((x) => x.id === p.did);
      if (d && (d.status === 'active' || d.status === 'pending')) {
        await setDeviceStatus(d.id, 'revoked');
      }
    }
  } catch { /* token inválido: nada a fazer */ }
  res.json({ ok: true });
}));

// o próprio utilizador muda nome/cor/palavra-passe
r.put('/auth/me', requireUser, asyncHandler(async (req, res) => {
  const { display_name, color, password, current_password, logout_others } = req.body || {};
  if (password) {
    const [rows] = await pool.query('SELECT password_hash FROM users WHERE id = ?', [req.user.sub]);
    if (!(await verifyPassword(current_password, rows[0]?.password_hash))) throw new HttpError(400, 'Palavra-passe atual incorreta');
  }
  if (color !== undefined && color !== null && !/^#[0-9a-f]{6}$/i.test(String(color))) throw new HttpError(400, 'Cor inválida');
  if (display_name !== undefined && !String(display_name).trim()) throw new HttpError(400, 'O nome não pode ficar vazio');
  const updated = await updateUser(req.user.sub, { display_name: display_name !== undefined ? String(display_name).trim().slice(0, 100) : undefined, color, password }, req.user.sub);
  let token;
  if (password) {
    writeAudit({ req, action: 'auth.password_change', label: 'Mudou a própria palavra-passe', entityType: 'user', entityId: req.user.sub, entityName: updated.username, summary: logout_others ? 'terminou as outras sessões' : null });
    if (logout_others) {
      await logoutAll(req.user.sub, req.user.did || null);
      // este dispositivo continua: passe novo (o antigo deixou de valer)
      const [[full]] = await pool.query('SELECT * FROM users WHERE id = ?', [req.user.sub]);
      token = signToken(full, true, req.user.did || null);
    }
  }
  invalidateUser(req.user.sub);
  res.json({ ...publicUser(updated), ...(token ? { token } : {}) });
}));

export default r;
