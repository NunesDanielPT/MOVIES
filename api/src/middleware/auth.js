import jwt from 'jsonwebtoken';
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { config } from '../config.js';
import { S } from '../settings.js';

const scrypt = promisify(crypto.scrypt);

export async function hashPassword(pass) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(String(pass), salt, 64);
  return `scrypt$${salt.toString('hex')}$${key.toString('hex')}`;
}

export async function verifyPassword(pass, stored) {
  const [alg, saltHex, keyHex] = String(stored || '').split('$');
  if (alg !== 'scrypt' || !saltHex || !keyHex) return false;
  const key = await scrypt(String(pass), Buffer.from(saltHex, 'hex'), 64);
  const expected = Buffer.from(keyHex, 'hex');
  return expected.length === key.length && crypto.timingSafeEqual(expected, key);
}

/** remember=true → sessão de 30 dias; senão 12 horas (e o browser guarda só até fechar) */
export function signToken(user, remember = true) {
  return jwt.sign(
    { sub: user.id, role: user.role, name: user.display_name || user.username },
    config.jwtSecret,
    { expiresIn: remember ? '30d' : '12h' }
  );
}

function readToken(req) {
  const h = req.headers.authorization || '';
  if (h.startsWith('Bearer ')) return h.slice(7);
  // <video>/<img>/<track> não enviam cabeçalhos → aceita ?t=
  return req.query.t || req.query.access_token || null;
}

/** preenche req.user se houver token válido (não bloqueia) */
export function optionalAuth(req, res, next) {
  const token = readToken(req);
  if (token) {
    try { req.user = jwt.verify(token, config.jwtSecret); } catch { /* ignora */ }
  }
  next();
}

/** exige utilizador se a definição "require_login" estiver ligada */
export function viewer(req, res, next) {
  optionalAuth(req, res, () => {
    if (S.requireLogin && !req.user) return res.status(401).json({ error: 'Sessão necessária', session: false });
    next();
  });
}

export function requireUser(req, res, next) {
  optionalAuth(req, res, () => {
    if (!req.user) return res.status(401).json({ error: 'Sessão necessária', session: false });
    next();
  });
}

export function requireAdmin(req, res, next) {
  optionalAuth(req, res, () => {
    if (!req.user) return res.status(401).json({ error: 'Sessão necessária', session: false });
    if (req.user.role !== 'admin') return res.status(403).json({ error: 'Apenas administradores' });
    next();
  });
}
