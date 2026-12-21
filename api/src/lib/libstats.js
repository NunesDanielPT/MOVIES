/**
 * Resumo da Biblioteca (topo da página Biblioteca no painel): quantos filmes/séries, espaço ocupado
 * e o que está em falta ou com erro (sem legenda, sem poster, sem som no browser, ficheiro em falta…).
 * Tudo sai da base de dados: os tamanhos são os de media.file_size (lib/sizes.js), sem ir aos discos.
 */
import { pool } from '../db.js';
import { S } from '../settings.js';
import { sizesFor } from './sizes.js';

/**
 * Cada problema: condição SQL sobre a tabela media (sem alias) e gravidade.
 *   error   → não toca / não existe
 *   warning → toca, mas falta algo importante
 *   info    → só metadados
 * A mesma condição serve para contar (aqui) e para filtrar a lista (?issue= em /admin/media e /admin/series).
 */
export const ISSUES = {
  missing:   { level: 'error', sql: 'file_size_at IS NOT NULL AND file_size IS NULL' },
  baddisk:   { level: 'error', sql: () => diskSql() },
  probe:     { level: 'error', sql: "compat LIKE 'erro:%'" },
  audio:     { level: 'error', sql: "compat LIKE '%audio:%'" },
  video:     { level: 'warning', sql: "compat LIKE '%video:%'" },
  nosub:     { level: 'warning', sql: 'subtitle IS NULL AND NOT EXISTS (SELECT 1 FROM media_subtitles s WHERE s.media_id = media.id)' },
  subsync:   { level: 'warning', sql: "subtitle IS NOT NULL AND subtitle_sync IN ('mismatch', 'unsure')" },
  dup:       { level: 'warning', sql: () => dupSql() },
  noposter:  { level: 'warning', sql: 'image IS NULL' },
  container: { level: 'info', sql: "compat LIKE '%container:%'" },
  noimdb:    { level: 'info', sql: "(imdbid IS NULL OR imdbid = '')" },
  noplot:    { level: 'info', sql: "(plot IS NULL OR plot = '')" },
  unscanned: { level: 'info', sql: 'compat IS NULL' },
  nolang:    { level: 'info', sql: 'lang IS NULL' },
};

const esc = (v) => pool.escape(v);
function diskSql() {
  const names = Object.keys(S.disks || {});
  return names.length ? `disk NOT IN (${names.map(esc).join(', ')})` : '1 = 1';
}
// filmes com o mesmo imdbid · episódios repetidos (mesma série, temporada e episódio)
function dupSql() {
  return `((type = 'movies' AND imdbid IN (SELECT imdbid FROM (SELECT imdbid FROM media WHERE type = 'movies' AND imdbid <> '' GROUP BY imdbid HAVING COUNT(*) > 1) d1))
    OR (type = 'series' AND (name, season, episode) IN (SELECT name, season, episode FROM (SELECT name, season, episode FROM media WHERE type = 'series' AND season IS NOT NULL AND episode IS NOT NULL GROUP BY name, season, episode HAVING COUNT(*) > 1) d2)))`;
}

/** condição SQL de um problema (ou null se não existir) */
export function issueWhere(key) {
  const it = ISSUES[key];
  if (!it) return null;
  return typeof it.sql === 'function' ? it.sql() : it.sql;
}

const num = (v) => Number(v) || 0;

export async function libraryStats() {
  const issueCols = Object.keys(ISSUES).map((k) => `SUM(${issueWhere(k)}) AS i_${k}`).join(',\n ');
  const [rows] = await pool.query(
    `SELECT type, COUNT(*) AS n, COUNT(DISTINCT name) AS names, COUNT(DISTINCT CONCAT(name, '|', COALESCE(season, ''))) AS seasons,
            SUM(file_size) AS bytes, SUM(file_size_at IS NULL) AS unmeasured, SUM(hits) AS hits,
            SUM(subtitle_lang IS NOT NULL AND subtitle_lang NOT IN ('por', 'pob')) AS sub_other_lang,
            ${issueCols}
       FROM media GROUP BY type`,
  );
  const byType = { movies: null, series: null };
  for (const r of rows) {
    const t = r.type === 'series' ? 'series' : 'movies';
    const issues = {};
    for (const k of Object.keys(ISSUES)) issues[k] = num(r[`i_${k}`]);
    const prev = byType[t];
    const cur = {
      count: num(r.n), names: num(r.names), seasons: num(r.seasons), bytes: num(r.bytes),
      unmeasured: num(r.unmeasured), hits: num(r.hits), subOtherLang: num(r.sub_other_lang), issues,
    };
    // tipos desconhecidos contam como filmes
    if (prev) {
      for (const k of ['count', 'names', 'seasons', 'bytes', 'unmeasured', 'hits', 'subOtherLang']) prev[k] += cur[k];
      for (const k of Object.keys(issues)) prev.issues[k] += issues[k];
    } else byType[t] = cur;
  }
  const empty = () => ({ count: 0, names: 0, seasons: 0, bytes: 0, unmeasured: 0, hits: 0, subOtherLang: 0, issues: Object.fromEntries(Object.keys(ISSUES).map((k) => [k, 0])) });
  const movies = byType.movies || empty();
  const series = byType.series || empty();

  // línguas (original): quantos filmes e episódios em cada uma, das mais comuns para as menos
  const [langRows] = await pool.query("SELECT lang, SUM(type = 'series') AS eps, SUM(type <> 'series') AS movies FROM media WHERE lang IS NOT NULL GROUP BY lang ORDER BY COUNT(*) DESC");
  const langs = langRows.map((r) => ({ lang: r.lang, movies: num(r.movies), eps: num(r.eps) }));

  // espaço por disco
  const [disks] = await pool.query('SELECT disk, COUNT(*) AS n, SUM(file_size) AS bytes FROM media GROUP BY disk ORDER BY bytes DESC');

  // títulos nunca medidos: mede em fundo (sem esperar), o total fica certo nos pedidos seguintes
  if (movies.unmeasured + series.unmeasured > 0) {
    pool.query('SELECT id FROM media WHERE file_size_at IS NULL LIMIT 400')
      .then(([ids]) => sizesFor(ids, 0))
      .catch(() => {});
  }

  // títulos (filmes + episódios) sem nenhum problema de erro/aviso
  const [[{ healthy }]] = await pool.query(
    `SELECT COUNT(*) AS healthy FROM media WHERE NOT (${Object.entries(ISSUES).filter(([, v]) => v.level !== 'info').map(([k]) => `COALESCE(${issueWhere(k)}, 0)`).join(' OR ')})`,
  );

  return {
    movies,
    series,
    total: movies.count + series.count,
    healthy: num(healthy),
    bytes: movies.bytes + series.bytes,
    unmeasured: movies.unmeasured + series.unmeasured,
    disks: disks.map((d) => ({ disk: d.disk, count: num(d.n), bytes: num(d.bytes), configured: !!S.disks?.[d.disk] })),
    langs,
    levels: Object.fromEntries(Object.entries(ISSUES).map(([k, v]) => [k, v.level])),
  };
}
