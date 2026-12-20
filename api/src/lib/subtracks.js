/**
 * Faixas de legenda de um título.
 * - A legenda PADRÃO fica em media.subtitle (+ media.subtitle_lang): é a que aparece ligada sozinha
 *   no site e a que as apps usam.
 * - As outras línguas ficam em media_subtitles; o leitor do site mostra-as no menu de legendas.
 */
import { pool } from '../db.js';
import { HttpError, newId } from './util.js';
import { langName } from './opensubs.js';
import { invalidateCatalog } from './cache.js';

const dataSize = (d) => Math.round((String(d || '').length * 3) / 4);
const cleanLang = (l) => (/^[a-z]{2,3}(-[a-z]{2})?$/i.test(String(l || '')) ? String(l).toLowerCase() : null);

/** lista (sem o conteúdo) — main = a padrão */
export async function listTracks(mediaId) {
  const [[m]] = await pool.query('SELECT subtitle IS NOT NULL AS has, subtitle_lang, LENGTH(subtitle) AS len FROM media WHERE id = ?', [mediaId]);
  if (!m) throw new HttpError(404, 'Título não encontrado');
  const [rows] = await pool.query('SELECT id, lang, LENGTH(data) AS len, created_at FROM media_subtitles WHERE media_id = ? ORDER BY created_at', [mediaId]);
  return {
    main: m.has ? { id: 'main', lang: m.subtitle_lang || null, name: m.subtitle_lang ? langName(m.subtitle_lang) : 'Legenda', size: Math.round((Number(m.len) * 3) / 4) } : null,
    extra: rows.map((r) => ({ id: r.id, lang: r.lang, name: r.lang ? langName(r.lang) : 'Legenda', size: Math.round((Number(r.len) * 3) / 4), created_at: r.created_at })),
  };
}

/** para o leitor: lista leve das faixas (padrão primeiro) */
export async function publicTracks(mediaId) {
  try {
    const t = await listTracks(mediaId);
    return [...(t.main ? [{ id: 'main', lang: t.main.lang, name: t.main.name, default: true }] : []), ...t.extra.map((x) => ({ id: x.id, lang: x.lang, name: x.name }))];
  } catch { return []; }
}

/** acrescenta uma língua; se o título ainda não tem legenda, fica a padrão */
export async function addTrack(mediaId, dataUri, lang) {
  lang = cleanLang(lang);
  const [[m]] = await pool.query('SELECT subtitle IS NOT NULL AS has, subtitle_lang FROM media WHERE id = ?', [mediaId]);
  if (!m) throw new HttpError(404, 'Título não encontrado');
  if (!m.has) {
    await pool.query('UPDATE media SET subtitle = ?, subtitle_lang = ?, subtitle_sync = NULL, subtitle_sync_info = NULL WHERE id = ?', [dataUri, lang, mediaId]);
    invalidateCatalog();
    return { id: 'main', lang, main: true };
  }
  // mesma língua que já existe noutra faixa extra → substitui essa
  if (lang) {
    const [[same]] = await pool.query('SELECT id FROM media_subtitles WHERE media_id = ? AND lang = ?', [mediaId, lang]);
    if (same) {
      await pool.query('UPDATE media_subtitles SET data = ? WHERE id = ?', [dataUri, same.id]);
      return { id: same.id, lang, replaced: true };
    }
  }
  const id = newId();
  await pool.query('INSERT INTO media_subtitles (id, media_id, lang, data) VALUES (?, ?, ?, ?)', [id, mediaId, lang, dataUri]);
  return { id, lang };
}

export async function trackData(mediaId, trackId) {
  const [[r]] = await pool.query('SELECT data FROM media_subtitles WHERE id = ? AND media_id = ?', [trackId, mediaId]);
  return r?.data || null;
}

export async function setMainLang(mediaId, lang) {
  await pool.query('UPDATE media SET subtitle_lang = ? WHERE id = ?', [cleanLang(lang), mediaId]);
  return { ok: true };
}

export async function setTrackLang(mediaId, trackId, lang) {
  const [r] = await pool.query('UPDATE media_subtitles SET lang = ? WHERE id = ? AND media_id = ?', [cleanLang(lang), trackId, mediaId]);
  if (!r.affectedRows) throw new HttpError(404, 'Legenda não encontrada');
  return { ok: true };
}

/** troca: esta faixa passa a padrão e a padrão de antes passa para as outras línguas */
export async function makeDefault(mediaId, trackId) {
  const [[m]] = await pool.query('SELECT subtitle, subtitle_lang FROM media WHERE id = ?', [mediaId]);
  const [[t]] = await pool.query('SELECT data, lang FROM media_subtitles WHERE id = ? AND media_id = ?', [trackId, mediaId]);
  if (!m || !t) throw new HttpError(404, 'Legenda não encontrada');
  await pool.query('UPDATE media SET subtitle = ?, subtitle_lang = ?, subtitle_sync = NULL, subtitle_sync_info = NULL WHERE id = ?', [t.data, t.lang, mediaId]);
  if (m.subtitle) await pool.query('UPDATE media_subtitles SET data = ?, lang = ? WHERE id = ?', [m.subtitle, m.subtitle_lang, trackId]);
  else await pool.query('DELETE FROM media_subtitles WHERE id = ?', [trackId]);
  invalidateCatalog();
  return { ok: true };
}

/** apaga uma faixa; apagar a padrão promove a 1.ª das outras línguas (se houver) */
export async function removeTrack(mediaId, trackId) {
  if (trackId === 'main') {
    const [[next]] = await pool.query('SELECT id, data, lang FROM media_subtitles WHERE media_id = ? ORDER BY created_at LIMIT 1', [mediaId]);
    if (next) {
      await pool.query('UPDATE media SET subtitle = ?, subtitle_lang = ?, subtitle_sync = NULL, subtitle_sync_info = NULL WHERE id = ?', [next.data, next.lang, mediaId]);
      await pool.query('DELETE FROM media_subtitles WHERE id = ?', [next.id]);
    } else await pool.query('UPDATE media SET subtitle = NULL, subtitle_lang = NULL, subtitle_sync = NULL, subtitle_sync_info = NULL WHERE id = ?', [mediaId]);
    invalidateCatalog();
    return { ok: true, promoted: next?.lang || null };
  }
  await pool.query('DELETE FROM media_subtitles WHERE id = ? AND media_id = ?', [trackId, mediaId]);
  return { ok: true };
}

export async function forgetTracks(mediaId) {
  await pool.query('DELETE FROM media_subtitles WHERE media_id = ?', [mediaId]);
}

export { dataSize };
