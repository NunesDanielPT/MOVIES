/**
 * Perfis por conta ("Quem está a ver?").
 * O perfil principal é a própria conta (id = id do utilizador, nome/foto da conta).
 * Os outros perfis têm id próprio, e esse id é guardado no lugar do user_id no progresso e na
 * "Minha lista" — assim o "Continuar a ver", a lista e as sugestões ficam separados por pessoa.
 * O site diz qual é o perfil no cabeçalho X-Profile.
 */
import { pool } from '../db.js';
import { HttpError, newId } from './util.js';

export const MAX_PROFILES = 5; // incluindo o principal
export const COLORS = ['#e50914', '#f5a623', '#2ecc71', '#3498db', '#9b59b6', '#e84393', '#16a085', '#7f8c8d'];
export const ICONS = ['smile', 'star', 'heart', 'rocket', 'ghost', 'cat', 'dog', 'gamepad', 'music', 'flame', 'crown', 'leaf'];

const owner = new Map(); // profileId → userId (cache)

/** a quem pertence o progresso/lista deste pedido: perfil escolhido (se for desta conta) ou a conta */
export async function who(req) {
  const uid = req.user?.sub;
  if (!uid) return null;
  if (req._who) return req._who;
  const pid = String(req.headers['x-profile'] || '').trim();
  let w = uid;
  if (pid && pid !== uid && /^[a-f0-9]{24}$/.test(pid)) {
    let u = owner.get(pid);
    if (u === undefined) {
      const [[row]] = await pool.query('SELECT user_id FROM profiles WHERE id = ?', [pid]);
      u = row?.user_id || null;
      owner.set(pid, u);
    }
    if (u === uid) w = pid;
  }
  req._who = w;
  return w;
}

export async function listProfiles(user) {
  const [rows] = await pool.query('SELECT id, name, color, icon, kids FROM profiles WHERE user_id = ? ORDER BY created_at', [user.id]);
  return [
    { id: user.id, name: user.display_name || user.username, color: user.color || null, icon: null, kids: false, main: true },
    ...rows.map((p) => ({ ...p, kids: !!p.kids, main: false })),
  ];
}

const clean = (b, { partial = false } = {}) => {
  const out = {};
  if (!partial || b.name !== undefined) {
    const name = String(b.name || '').trim().slice(0, 40);
    if (!name) throw new HttpError(400, 'Dá um nome ao perfil');
    out.name = name;
  }
  if (b.color !== undefined) out.color = COLORS.includes(b.color) ? b.color : COLORS[0];
  if (b.icon !== undefined) out.icon = ICONS.includes(b.icon) ? b.icon : null;
  if (b.kids !== undefined) out.kids = b.kids ? 1 : 0;
  return out;
};

export async function createProfile(userId, body) {
  const [[{ n }]] = await pool.query('SELECT COUNT(*) AS n FROM profiles WHERE user_id = ?', [userId]);
  if (Number(n) + 1 >= MAX_PROFILES) throw new HttpError(400, `No máximo ${MAX_PROFILES} perfis por conta`);
  const v = clean(body);
  const id = newId();
  const [used] = await pool.query('SELECT color FROM profiles WHERE user_id = ?', [userId]);
  const color = v.color || COLORS.find((c) => !used.some((u) => u.color === c)) || COLORS[1];
  await pool.query('INSERT INTO profiles (id, user_id, name, color, icon, kids) VALUES (?, ?, ?, ?, ?, ?)', [id, userId, v.name, color, v.icon ?? 'smile', v.kids ?? 0]);
  owner.set(id, userId);
  return { id, name: v.name, color, icon: v.icon ?? 'smile', kids: !!v.kids, main: false };
}

async function mine(userId, id) {
  const [[p]] = await pool.query('SELECT id FROM profiles WHERE id = ? AND user_id = ?', [id, userId]);
  if (!p) throw new HttpError(404, 'Perfil não encontrado (o principal muda-se em "A minha conta")');
}

export async function updateProfile(userId, id, body) {
  await mine(userId, id);
  const v = clean(body, { partial: true });
  const keys = Object.keys(v);
  if (keys.length) await pool.query(`UPDATE profiles SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [...keys.map((k) => v[k]), id]);
  return { ok: true };
}

export async function deleteProfile(userId, id) {
  await mine(userId, id);
  await pool.query('DELETE FROM watch_progress WHERE user_id = ?', [id]);
  await pool.query('DELETE FROM my_list WHERE user_id = ?', [id]);
  await pool.query('DELETE FROM profiles WHERE id = ?', [id]);
  owner.delete(id);
  return { ok: true };
}
