import { pool } from '../db.js';
import { config } from '../config.js';
import { newId, HttpError } from './util.js';
import { hashPassword } from '../middleware/auth.js';
import { invalidateUser, logoutAll, hooks } from './security.js';

const COLORS = ['#e50914', '#f5a623', '#2bb673', '#3b82f6', '#a855f7', '#ec4899', '#14b8a6', '#f97316'];
const FIELDS = 'id, username, display_name, role, color, active, created_at, last_login, max_devices, max_streams, traffic_cap_gb, stream_mbps, avatar_at';

export const publicUser = (u) => u && ({
  id: u.id,
  username: u.username,
  display_name: u.display_name || u.username,
  role: u.role,
  color: u.color,
  // versão da fotografia (muda quando o utilizador a troca) — o site pede /users/:id/avatar?v=…
  avatar_v: u.avatar_at ? new Date(u.avatar_at).getTime() : null,
  active: !!u.active,
  created_at: u.created_at,
  last_login: u.last_login,
  max_devices: u.max_devices ?? null,
  max_streams: u.max_streams ?? null,
  traffic_cap_gb: u.traffic_cap_gb ?? null,
  stream_mbps: u.stream_mbps ?? null,
});

/** cria o primeiro administrador a partir de ADMIN_USER/ADMIN_PASS se não existir nenhum */
export async function ensureAdmin() {
  const [[{ n }]] = await pool.query("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'");
  if (n > 0) return;
  await createUser({ username: config.adminUser, password: config.adminPass, role: 'admin', display_name: 'Administrador' });
  console.log(`[users] administrador "${config.adminUser}" criado`);
}

export async function listUsers() {
  const [rows] = await pool.query(
    `SELECT ${FIELDS},
       (SELECT COUNT(*) FROM watch_progress w WHERE w.user_id = users.id OR w.user_id IN (SELECT p.id FROM profiles p WHERE p.user_id = users.id)) AS watched,
       (SELECT MAX(updated_at) FROM watch_progress w WHERE w.user_id = users.id OR w.user_id IN (SELECT p.id FROM profiles p WHERE p.user_id = users.id)) AS last_watch
     FROM users ORDER BY role, username`
  );
  return rows.map((r) => ({ ...publicUser(r), watched: Number(r.watched), last_watch: r.last_watch }));
}

export async function findUserByName(username) {
  const [rows] = await pool.query('SELECT * FROM users WHERE username = ?', [String(username || '').trim().toLowerCase()]);
  return rows[0] || null;
}

export async function getUser(id) {
  const [rows] = await pool.query(`SELECT ${FIELDS} FROM users WHERE id = ?`, [id]);
  return rows[0] || null;
}

export async function createUser({ username, password, role = 'user', display_name, color, active = true }) {
  username = String(username || '').trim().toLowerCase();
  if (!/^[a-z0-9._-]{2,32}$/.test(username)) throw new HttpError(400, 'Utilizador: 2–32 caracteres (letras, números, . _ -)');
  if (!password || String(password).length < 4) throw new HttpError(400, 'Palavra-passe com pelo menos 4 caracteres');
  if (await findUserByName(username)) throw new HttpError(409, 'Esse utilizador já existe');
  const id = newId();
  await pool.query(
    'INSERT INTO users (id, username, display_name, password_hash, role, color, active) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [id, username, display_name || username, await hashPassword(password), role === 'admin' ? 'admin' : 'user',
      color || COLORS[Math.floor(Math.random() * COLORS.length)], active ? 1 : 0]
  );
  return getUser(id);
}

const optInt = (v) => (v === '' || v === null ? null : Math.max(0, Math.round(Number(v)) || 0));

export async function updateUser(id, { display_name, password, role, color, active, max_devices, max_streams, traffic_cap_gb, stream_mbps }, actingUserId) {
  const user = await getUser(id);
  if (!user) throw new HttpError(404, 'Utilizador não encontrado');
  const demoting = (role && role !== 'admin' && user.role === 'admin') || (active === false && user.role === 'admin');
  if (demoting) {
    if (id === actingUserId) throw new HttpError(400, 'Não podes retirar o teu próprio acesso de administrador');
    const [[{ n }]] = await pool.query("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND active = 1");
    if (n <= 1) throw new HttpError(400, 'Tem de existir pelo menos um administrador ativo');
  }
  const sets = [];
  const args = [];
  if (display_name !== undefined) { sets.push('display_name = ?'); args.push(display_name); }
  if (color !== undefined) { sets.push('color = ?'); args.push(color); }
  if (role !== undefined) { sets.push('role = ?'); args.push(role === 'admin' ? 'admin' : 'user'); }
  if (active !== undefined) { sets.push('active = ?'); args.push(active ? 1 : 0); }
  // limites por utilizador (vazio = usar o valor global)
  for (const [k, v] of Object.entries({ max_devices, max_streams, traffic_cap_gb, stream_mbps })) {
    if (v !== undefined) { sets.push(`${k} = ?`); args.push(optInt(v)); }
  }
  if (password) {
    if (String(password).length < 4) throw new HttpError(400, 'Palavra-passe com pelo menos 4 caracteres');
    sets.push('password_hash = ?'); args.push(await hashPassword(password));
  }
  if (sets.length) await pool.query(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`, [...args, id]);
  invalidateUser(id);
  // o admin mudou a palavra-passe de outra pessoa → termina todas as sessões dela
  if (password && actingUserId && actingUserId !== id) await logoutAll(id);
  if (active === false) hooks.cutUser(id);
  return getUser(id);
}

export async function deleteUser(id, actingUserId) {
  if (id === actingUserId) throw new HttpError(400, 'Não podes apagar a tua própria conta');
  const user = await getUser(id);
  if (!user) throw new HttpError(404, 'Utilizador não encontrado');
  if (user.role === 'admin') {
    const [[{ n }]] = await pool.query("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'");
    if (n <= 1) throw new HttpError(400, 'Não podes apagar o último administrador');
  }
  await pool.query('DELETE FROM watch_progress WHERE user_id = ? OR user_id IN (SELECT p.id FROM profiles p WHERE p.user_id = ?)', [id, id]);
  await pool.query('DELETE FROM my_list WHERE user_id = ? OR user_id IN (SELECT p.id FROM profiles p WHERE p.user_id = ?)', [id, id]);
  await pool.query('DELETE FROM profiles WHERE user_id = ?', [id]);
  await pool.query('DELETE FROM devices WHERE user_id = ?', [id]);
  await pool.query('DELETE FROM users WHERE id = ?', [id]);
  invalidateUser(id);
  hooks.cutUser(id);
}
