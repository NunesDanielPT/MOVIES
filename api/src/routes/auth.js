import { Router } from 'express';
import { pool } from '../db.js';
import { S } from '../settings.js';
import { asyncHandler, HttpError } from '../lib/util.js';
import { verifyPassword, signToken, requireUser } from '../middleware/auth.js';
import { writeAudit } from '../lib/audit.js';
import { findUserByName, createUser, getUser, publicUser, updateUser } from '../lib/users.js';

const r = Router();

// configuração pública (o front-end precisa antes do login)
r.get('/config', (req, res) => {
  res.json({ siteName: S.siteName, requireLogin: S.requireLogin, allowSignup: S.allowSignup, intro: S.intro, mesh: { enabled: S.mesh.enabled, showRemote: S.mesh.showRemote }, version: (process.env.APP_VERSION || 'dev').slice(0, 7) });
});

// login (utilizadores e administradores)
r.post('/auth/login', asyncHandler(async (req, res) => {
  const { username, password, remember = true } = req.body || {};
  const user = await findUserByName(username);
  if (!user || !(await verifyPassword(password, user.password_hash))) {
    writeAudit({ req, action: 'auth.login_failed', label: 'Tentativa de login falhada', entityType: 'user', entityName: String(username || '').slice(0, 100), ok: false, status: 401 });
    throw new HttpError(401, 'Utilizador ou palavra-passe incorretos');
  }
  if (!user.active) throw new HttpError(403, 'Conta desativada');
  if (user.role === 'admin') {
    req.user = { sub: user.id, name: user.display_name || user.username, role: user.role };
    writeAudit({ req, action: 'auth.login', label: 'Entrou', entityType: 'user', entityId: user.id, entityName: user.username, summary: remember !== false ? 'lembrar sessão' : 'sessão temporária' });
  }
  await pool.query('UPDATE users SET last_login = NOW() WHERE id = ?', [user.id]);
  res.json({ token: signToken(user, remember !== false), user: publicUser(user) });
}));

// registo (só se "allow_signup" estiver ligado nas definições)
r.post('/auth/register', asyncHandler(async (req, res) => {
  if (!S.allowSignup) throw new HttpError(403, 'O registo está desativado');
  const { username, password, display_name, remember = true } = req.body || {};
  const user = await createUser({ username, password, display_name, role: 'user' });
  res.status(201).json({ token: signToken(user, remember !== false), user: publicUser(user) });
}));

r.get('/auth/me', requireUser, asyncHandler(async (req, res) => {
  const user = await getUser(req.user.sub);
  if (!user || !user.active) throw new HttpError(401, 'Sessão inválida');
  res.json(publicUser(user));
}));

// o próprio utilizador muda nome/cor/palavra-passe
r.put('/auth/me', requireUser, asyncHandler(async (req, res) => {
  const { display_name, color, password, current_password } = req.body || {};
  if (password) {
    const [rows] = await pool.query('SELECT password_hash FROM users WHERE id = ?', [req.user.sub]);
    if (!(await verifyPassword(current_password, rows[0]?.password_hash))) throw new HttpError(400, 'Palavra-passe atual incorreta');
  }
  res.json(publicUser(await updateUser(req.user.sub, { display_name, color, password }, req.user.sub)));
}));

export default r;
