/**
 * Sugestões por utilizador, a partir do que ele vê.
 *  - o que viu (quanto viu e há quanto tempo) e o que pôs na "Minha lista" dão peso aos géneros
 *  - cada título por ver recebe pontos pelos géneros em comum, + um pouco pela nota IMDb e popularidade
 *  - "Porque viste X": parecidos (géneros em comum) com o último título que viu
 * Tudo calculado na hora a partir da BD — nada de serviços externos.
 */
import { pool } from '../db.js';

/** géneros do IMDb → português (o resto fica como vem) */
const PT = {
  action: 'Ação', adventure: 'Aventura', animation: 'Animação', biography: 'Biografia', comedy: 'Comédia', crime: 'Crime',
  documentary: 'Documentário', drama: 'Drama', family: 'Família', fantasy: 'Fantasia', 'film-noir': 'Film noir', history: 'História',
  horror: 'Terror', music: 'Música', musical: 'Musical', mystery: 'Mistério', romance: 'Romance', 'sci-fi': 'Ficção científica',
  'science fiction': 'Ficção científica', sport: 'Desporto', thriller: 'Suspense', war: 'Guerra', western: 'Western',
  'reality-tv': 'Reality shows', 'talk-show': 'Talk shows', news: 'Notícias', 'game-show': 'Concursos', short: 'Curtas',
};
export const genrePt = (g) => PT[String(g || '').trim().toLowerCase()] || String(g || '').trim();
export const genresOf = (c) => [...new Set(String(c?.genre || '').split(',').map((g) => g.trim()).filter(Boolean).map((g) => g.toLowerCase()))];

const ratingOf = (c) => parseFloat(String(c.imdbrating || '').split('/')[0]) || 0;
const DAY = 864e5;

/** o histórico do utilizador, agrupado por título (série = todos os episódios juntos) */
async function history(userId) {
  const [rows] = await pool.query(
    `SELECT w.position, w.duration, w.updated_at, m.id, m.type, m.name, m.genre
       FROM watch_progress w JOIN media m ON m.id = w.media_id
      WHERE w.user_id = ? ORDER BY w.updated_at DESC LIMIT 400`, [userId]);
  const [list] = await pool.query('SELECT item_key, created_at FROM my_list WHERE user_id = ?', [userId]);
  const titles = new Map(); // key → { key, genre, weight, last, done }
  const now = Date.now();
  for (const r of rows) {
    const key = r.type === 'series' ? `s:${r.name}` : `m:${r.id}`;
    const frac = r.duration > 0 ? Math.min(1, r.position / r.duration) : 0.2;
    const age = (now - new Date(r.updated_at).getTime()) / DAY;
    const w = (0.25 + frac) * Math.exp(-age / 90); // vale mais o que viu quase todo e há pouco tempo
    const t = titles.get(key) || { key, name: r.name, genre: r.genre, weight: 0, last: 0, done: false, watched: true };
    t.weight = Math.min(3, t.weight + w);           // uma série longa não abafa o resto
    t.last = Math.max(t.last, new Date(r.updated_at).getTime());
    if (r.type !== 'series' && frac > 0.9) t.done = true;
    titles.set(key, t);
  }
  return { titles, list: list.map((x) => x.item_key) };
}

/**
 * Filas pessoais para a página inicial.
 * catalog = todos os cartões (filmes + séries) já montados para o /home.
 */
export async function personalRows(userId, catalog) {
  const { titles, list } = await history(userId);
  const byKey = new Map(catalog.map((c) => [c.key, c]));

  // afinidade por género
  const aff = {};
  const add = (genre, w) => {
    const gs = genresOf({ genre });
    for (const g of gs) aff[g] = (aff[g] || 0) + w / Math.sqrt(gs.length);
  };
  for (const t of titles.values()) add(t.genre, t.weight);
  for (const k of list) { const c = byKey.get(k); if (c) add(c.genre, 0.8); }

  const total = Object.values(aff).reduce((a, x) => a + x, 0);
  const topGenres = Object.entries(aff).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([g]) => genrePt(g));
  const seen = new Set(titles.keys());
  const inList = new Set(list);

  const maxHits = Math.max(1, ...catalog.map((c) => c.hits || 0));
  const score = (c) => {
    const gs = genresOf(c);
    const g = total ? gs.reduce((a, x) => a + (aff[x] || 0), 0) / total / Math.sqrt(Math.max(1, gs.length)) : 0;
    const fresh = c.added ? Math.exp(-(Date.now() - new Date(c.added).getTime()) / DAY / 60) : 0;
    return g * 3 + (ratingOf(c) / 10) * 0.35 + (Math.log1p(c.hits || 0) / Math.log1p(maxHits)) * 0.2 + fresh * 0.15;
  };

  const rows = [];
  const candidates = catalog.filter((c) => !seen.has(c.key));
  if (titles.size || list.length) {
    const forYou = candidates.filter((c) => !inList.has(c.key)).map((c) => ({ c, s: score(c) })).sort((a, b) => b.s - a.s).slice(0, 30).map((x) => x.c);
    if (forYou.length) rows.push({ key: 'foryou', title: 'Sugeridos para ti', items: forYou });

    // "Porque viste …": o último título visto com géneros
    const last = [...titles.values()].filter((t) => t.genre).sort((a, b) => b.last - a.last)[0];
    if (last) {
      const lg = new Set(genresOf(last));
      const similar = candidates
        .map((c) => ({ c, n: genresOf(c).filter((g) => lg.has(g)).length }))
        .filter((x) => x.n > 0)
        .sort((a, b) => b.n - a.n || ratingOf(b.c) - ratingOf(a.c))
        .slice(0, 20)
        .map((x) => x.c);
      if (similar.length >= 3) rows.push({ key: 'because', title: `Porque viste ${last.name}`, items: similar });
    }
  } else {
    // ainda sem histórico: os melhores e mais vistos, para começar
    const start = [...candidates].sort((a, b) => (ratingOf(b) + Math.log1p(b.hits || 0)) - (ratingOf(a) + Math.log1p(a.hits || 0))).slice(0, 30);
    if (start.length) rows.push({ key: 'foryou', title: 'Sugestões para começar', items: start });
  }
  return { rows, topGenres };
}
