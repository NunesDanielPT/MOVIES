/**
 * Pôr um torrent no uTorrent deste servidor com a informação do título (para a importação
 * automática saber o que é). Usado pelo painel (Procurar/Pedidos) e pelo APIMesh (/mesh/download).
 */
import { pool } from '../db.js';
import { ut } from './client.js';
import { HttpError } from './util.js';

export async function addDownload({ magnet, url, label, meta, requestId } = {}) {
  const link = magnet || url;
  if (!link) throw new HttpError(400, 'Sem magnet/URL');
  if (!/^(magnet:|https?:\/\/)/i.test(String(link))) throw new HttpError(400, 'Link inválido (só magnet: ou http/https)');
  const added = await ut().addLink(link);
  const hash = added.hash;
  if (hash && meta) {
    await pool.query(
      `REPLACE INTO torrent_meta (hash, type, imdbid, title, year, imdbrating, poster, genre, plot, season)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [hash, meta.type === 'series' ? 'series' : 'movies', meta.imdbid || null, meta.title || null, meta.year || null,
        meta.imdbrating || null, meta.poster || null, meta.genre || null, meta.plot || null, meta.season || null]
    );
  }
  if (hash && label) setTimeout(() => ut().setProperties(hash, { label }).catch(() => {}), 1500);
  // descarregado a partir de um pedido → passa a "aprovado"
  if (requestId) await pool.query("UPDATE requests SET status = 'approved' WHERE id = ? AND status = 'pending'", [requestId]);
  return { hash };
}
