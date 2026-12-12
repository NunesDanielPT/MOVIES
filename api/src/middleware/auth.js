import jwt from 'jsonwebtoken';
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { config } from '../config.js';
import { S } from '../settings.js';
import { checkSession, verifyScoped } from '../lib/security.js';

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

/** remember=true → sessão de 30 dias; senão 12 horas (e o browser guarda só até fechar). did = dispositivo */
export function signToken(user, remember = true, did = null) {
  return jwt.sign(
    { sub: user.id, role: user.role, name: user.display_name || user.username, ...(did ? { did } : {}) },
    config.jwtSecret,
    { expiresIn: remember ? '30d' : '12h' }
  );
}

/**
 * Lê e valida a sessão do pedido:
 *  - Authorization: Bearer <token>  (site, painel, APK)
 *  - ?st=<link> / ?k=<chave>        (links de vídeo/legenda/poster assinados, só para aquele recurso)
 *  - ?t=<token>                     (<video>/<img> sem cabeçalhos — desligado com "links protegidos", exceto admin)
 * Preenche req.user / req.device, ou req.sessionError com o motivo.
 */
async function resolveAuth(req) {
  if (req._authDone) return;
  req._authDone = true;
  const h = req.headers.authorization || '';
  let token = h.startsWith('Bearer ') ? h.slice(7) : null;
  let fromQuery = false;
  if (!token) {
    const st = req.query.st || req.query.k;
    if (st) return resolveScoped(req, String(st));
    token = req.query.t || req.query.access_token || null;
    fromQuery = !!token;
  }
  if (!token) return;
  let p;
  try { p = jwt.verify(String(token), config.jwtSecret); } catch { return; }
  // links protegidos: a sessão deixa de valer em links de vídeo/legenda copiáveis (os posters continuam — APK antigos)
  if (fromQuery && S.security.secureLinks && p.role !== 'admin' && !/\/media\/[^/]+\/image$/.test(req.originalUrl.split('?')[0])) {
    req.sessionError = { status: 401, body: { error: 'Link protegido: abre o título a partir do site ou da app.', code: 'secure_links' } };
    return;
  }
  const r = await checkSession(p, req);
  if (r.error) { req.sessionError = r.error; return; }
  req.user = { ...p, role: r.user.role, name: r.user.display_name || r.user.username, username: r.user.username };
  req.device = r.device;
}

// link assinado → só serve para o recurso para que foi criado
const SCOPED_PATH = /\/media\/([^/]+)\/(image|stream|thumbs\.jpg|subtitle\.vtt|subtitle\/[^/]+\.vtt|subtitles\/[^/]+\.vtt)$/;

async function resolveScoped(req, tok) {
  const p = verifyScoped(tok);
  const deny = (error, code) => { req.sessionError = { status: 401, body: { error, code } }; };
  if (!p) return deny('Este link expirou — volta a abrir o título.', 'link_expired');
  const m = req.originalUrl.split('?')[0].match(SCOPED_PATH);
  if (!m) return deny('Link inválido para este pedido.', 'link_scope');
  if (p.s === 'i' && m[2] !== 'image') return deny('Link inválido para este pedido.', 'link_scope');
  if (p.s === 'm' && decodeURIComponent(m[1]) !== p.m) return deny('Link inválido para este título.', 'link_scope');
  const r = await checkSession({ sub: p.u, did: p.d, iat: p.i }, req);
  if (r.error) { req.sessionError = { status: r.error.status, body: { ...r.error.body, session: undefined } }; return; }
  req.user = { sub: p.u, did: p.d, role: r.user.role, name: r.user.display_name || r.user.username, username: r.user.username, scoped: p.s };
  req.device = r.device;
}

function deny(req, res) {
  const e = req.sessionError;
  if (e) return res.status(e.status).json(e.body);
  return res.status(401).json({ error: 'Sessão necessária', session: false });
}

/** preenche req.user se houver token válido (não bloqueia) */
export function optionalAuth(req, res, next) {
  resolveAuth(req).then(() => next(), next);
}

/** exige utilizador se a definição "require_login" estiver ligada */
export function viewer(req, res, next) {
  optionalAuth(req, res, () => {
    if (S.requireLogin && !req.user) return deny(req, res);
    // um pedido com sessão terminada/pendente não passa a anónimo em silêncio
    if (!req.user && req.sessionError?.body?.pending) return deny(req, res);
    next();
  });
}

export function requireUser(req, res, next) {
  optionalAuth(req, res, () => {
    if (!req.user || req.user.scoped) return deny(req, res);
    next();
  });
}

export function requireAdmin(req, res, next) {
  optionalAuth(req, res, () => {
    if (!req.user || req.user.scoped) return deny(req, res);
    if (req.user.role !== 'admin') return res.status(403).json({ error: 'Apenas administradores' });
    next();
  });
}
