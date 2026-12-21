/**
 * Língua de cada título, para o painel (bandeira na Biblioteca e no editor).
 *
 *   media.lang        língua original, ISO 639-1 (ex.: "fr")
 *   media.lang_src    de onde veio: "imdb" · "whisper" · "manual" (a manual nunca é substituída)
 *   media.audio_langs línguas das faixas de áudio do ficheiro, pela ordem (lib/compat.js, ffprobe)
 *
 * O IMDb só é consultado para títulos novos (ou com o IMDb ID mudado), uma vez, na altura.
 * O resto da biblioteca — e o que o IMDb não souber — fica com a língua que o Whisper detetar:
 * ouve um bocado de ~1 min do filme (sem transcrever), um título de cada vez, só quando está livre.
 * Uma legenda gerada pelo Whisper também a grava (lib/subalign.js).
 */
import { pool } from '../db.js';
import { invalidateCatalog } from './cache.js';

// ISO 639-2 (3 letras, como vêm nas faixas dos ficheiros e nas legendas) → ISO 639-1
const ISO3 = {
  eng: 'en', por: 'pt', pob: 'pt', spa: 'es', fra: 'fr', fre: 'fr', deu: 'de', ger: 'de', ita: 'it', jpn: 'ja',
  kor: 'ko', zho: 'zh', chi: 'zh', cmn: 'zh', yue: 'zh', rus: 'ru', pol: 'pl', nld: 'nl', dut: 'nl', hin: 'hi',
  tur: 'tr', ara: 'ar', swe: 'sv', nor: 'no', nob: 'no', nno: 'no', dan: 'da', fin: 'fi', ces: 'cs', cze: 'cs',
  ell: 'el', gre: 'el', heb: 'he', hun: 'hu', ron: 'ro', rum: 'ro', ukr: 'uk', tha: 'th', vie: 'vi', ind: 'id',
  msa: 'ms', may: 'ms', fas: 'fa', per: 'fa', cat: 'ca', glg: 'gl', eus: 'eu', baq: 'eu', bul: 'bg', hrv: 'hr',
  srp: 'sr', slk: 'sk', slo: 'sk', slv: 'sl', isl: 'is', ice: 'is', tam: 'ta', tel: 'te', ben: 'bn', fil: 'tl', tgl: 'tl',
};

/** qualquer código de língua (pt, por, pt-BR, PT_pt, "Portuguese"…) → ISO 639-1, ou null */
export function normLang(v) {
  const s = String(v || '').trim().toLowerCase();
  if (!s || s === 'und' || s === 'unk' || s === 'mis' || s === 'zxx' || s === 'mul' || s === 'qaa' || s === 'none') return null;
  const base = s.split(/[-_]/)[0];
  if (/^[a-z]{2}$/.test(base)) return base;
  if (ISO3[base]) return ISO3[base];
  return null;
}

/** "fr,eng,und" → "fr,en" (sem repetidos; "" se nenhuma for conhecida) */
export function normLangList(list) {
  return [...new Set((list || []).map(normLang).filter(Boolean))].join(',');
}

/* ---------------- IMDb: só títulos novos ---------------- */

const GQL = process.env.IMDB_GRAPHQL_URL || 'https://caching.graphql.imdb.com/';
const QUERY = 'query T($id: ID!) { title(id: $id) { spokenLanguages { spokenLanguages { id text } } } }';

/** línguas faladas segundo o IMDb (a primeira é a original). [] se não souber; lança se o IMDb falhar */
export async function imdbLanguages(imdbid) {
  const { default: axios } = await import('axios');
  const r = await axios.post(GQL, { query: QUERY, variables: { id: imdbid } }, {
    timeout: 15000,
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0',
      'x-imdb-client-name': 'imdb-web-next-localized',
    },
  });
  const list = r.data?.data?.title?.spokenLanguages?.spokenLanguages || [];
  return list.map((x) => normLang(x.id)).filter(Boolean);
}

/** grava a língua nos títulos com este IMDb ID que ainda não a tenham (a manual e a já detetada ficam) */
async function saveImdbLang(imdbid, lang) {
  await pool.query(
    // (lang_src antes de lang: o MariaDB aplica as atribuições por ordem)
    `UPDATE media SET lang_src = IF(lang IS NULL AND ? IS NOT NULL, 'imdb', lang_src), lang = COALESCE(lang, ?), lang_at = NOW()
      WHERE imdbid = ? AND lang_at IS NULL`,
    [lang, lang, imdbid],
  );
  if (lang) invalidateCatalog();
  else kickDetect(); // o IMDb não sabe: o Whisper trata já deste
}

const imdbQueue = new Set();
let imdbBusy = false;

/** pergunta ao IMDb a língua deste título novo (em fundo, uma vez; se falhar tenta outra vez daqui a 10 min) */
export function kickLang(imdbid, retry = true) {
  if (!imdbid || !/^tt\d+$/.test(String(imdbid))) return;
  imdbQueue.add(String(imdbid));
  if (!imdbBusy) drainImdb(retry);
}

async function drainImdb(retry) {
  imdbBusy = true;
  for (const id of imdbQueue) {
    imdbQueue.delete(id);
    try {
      const langs = await imdbLanguages(id);
      await saveImdbLang(id, langs[0] || null);
    } catch (e) {
      console.warn(`[lang] IMDb (${id}):`, e.message);
      if (retry) setTimeout(() => kickLang(id, false), 10 * 60 * 1000).unref?.();
      // sem resposta à 2.ª: o Whisper trata deste título na verificação em massa
      else { await pool.query('UPDATE media SET lang_at = NOW() WHERE imdbid = ? AND lang_at IS NULL', [id]).catch(() => {}); kickDetect(); }
    }
  }
  imdbBusy = false;
}

/* ---------------- Whisper: verificação em massa ---------------- */

const MIN_PROB = 0.6; // abaixo disto ouve outro bocado do filme
const det = { timer: null, busy: false, done: 0, noted: false };

/** títulos por detetar: sem língua, não manuais, nunca tentados; os novos esperam 15 min pela resposta do IMDb */
const PENDING_SQL = `lang IS NULL AND (lang_src IS NULL OR lang_src <> 'manual') AND lang_detect_at IS NULL
  AND (lang_at IS NOT NULL OR imdbid IS NULL OR imdbid = '' OR creation_date < NOW() - INTERVAL 15 MINUTE)`;

async function detectNext() {
  det.timer = null;
  if (det.busy) return;
  det.busy = true;
  let wait = 60 * 1000;
  try {
    const [{ whisperOn, whisperHealth, detectLanguage, mediaDuration }, { resolveMediaFile }] = await Promise.all([import('./whisper.js'), import('./util.js')]);
    if (!whisperOn()) { wait = 5 * 60 * 1000; return; }
    const h = await whisperHealth({ force: true }).catch(() => null);
    if (!h) { wait = 5 * 60 * 1000; return; }
    if (!h.detect) {
      if (!det.noted) { console.log('[lang] o movies-whisper é antigo (sem /detect): atualiza o contentor para detetar as línguas'); det.noted = true; }
      wait = 30 * 60 * 1000;
      return;
    }
    if (h.busy) return; // ocupado com uma legenda: vê daqui a 1 min
    const [[m]] = await pool.query(`SELECT id, name, type, disk, file_path, ext, imdbid, season, episode FROM media WHERE ${PENDING_SQL} ORDER BY creation_date DESC LIMIT 1`);
    if (!m) {
      if (det.done) console.log(`[lang] verificação de línguas pelo Whisper terminada (${det.done} título(s))`);
      det.done = 0;
      wait = 10 * 60 * 1000;
      return;
    }
    const mark = (lang) => pool.query(
      // numa série serve para todos os episódios ainda sem língua (não ouve episódio a episódio)
      `UPDATE media SET lang_detect_at = NOW(), lang_src = IF(lang IS NULL AND ? IS NOT NULL, 'whisper', lang_src), lang = COALESCE(lang, ?)
        WHERE ${m.type === 'series' ? "type = 'series' AND name = ? AND (lang_src IS NULL OR lang_src <> 'manual') AND lang IS NULL" : 'id = ?'}`,
      [lang, lang, m.type === 'series' ? m.name : m.id],
    );
    const file = resolveMediaFile(m);
    let fsOk = false;
    if (file) { try { await (await import('node:fs/promises')).access(file); fsOk = true; } catch { /* */ } }
    if (!fsOk) { await mark(null); wait = 1000; return; } // ficheiro em falta: não volta a tentar (escolhe-se à mão)
    const dur = await mediaDuration(file);
    // bocados a 20%, 50% e 75% do filme (o início tem muitas vezes música/genérico)
    const starts = dur ? [0.2, 0.5, 0.75].map((f) => Math.max(0, dur * f - 30)) : [0];
    const votes = {};
    let best = null;
    for (const start of starts) {
      let r;
      try { r = await detectLanguage(file, { start, seconds: 60 }); } catch (e) {
        if (e.busy) return; // uma legenda passou à frente: este título fica para depois
        if (e.old) { det.noted = false; return; }
        throw e;
      }
      const code = normLang(r.language);
      if (!code) continue;
      votes[code] = (votes[code] || 0) + r.probability;
      if (!best || r.probability > best.p) best = { code, p: r.probability };
      if (r.probability >= MIN_PROB) break; // certeza suficiente: não ouve mais
    }
    const winner = Object.entries(votes).sort((a, b) => b[1] - a[1])[0];
    const lang = winner && (best.p >= MIN_PROB || winner[1] >= 1) ? winner[0] : null; // sem certeza → fica sem língua (escolhe-se à mão)
    await mark(lang);
    if (lang) invalidateCatalog();
    det.done++;
    if (det.done === 1) console.log('[lang] a detetar a língua dos títulos com o Whisper (um de cada vez, quando está livre)…');
    if (det.done % 50 === 0) console.log(`[lang] ${det.done} título(s) com a língua detetada…`);
    wait = 3000; // há mais: pequena pausa entre títulos
  } catch (e) {
    console.warn('[lang] Whisper:', e.message);
    wait = 5 * 60 * 1000;
  } finally {
    det.busy = false;
    scheduleDetect(wait);
  }
}

function scheduleDetect(ms) {
  if (det.timer) clearTimeout(det.timer);
  det.timer = setTimeout(detectNext, ms);
}

/** acorda a verificação pelo Whisper já (ex.: o IMDb não soube a língua de um título novo) */
export function kickDetect() { if (det.timer && !det.busy) scheduleDetect(2000); }

/** liga a verificação em massa pelo Whisper (só corre com o Whisper ligado nas Definições) */
export function startLangDetector() {
  if (det.timer) return;
  scheduleDetect(60 * 1000); // depois do arranque, sem atrapalhar
}

/** o Whisper ouviu o filme todo ao gerar uma legenda: usa essa língua se ainda não houver outra */
export async function saveWhisperLang(mediaId, code) {
  const lang = normLang(code);
  if (!mediaId || !lang) return;
  await pool.query("UPDATE media SET lang = ?, lang_src = 'whisper', lang_detect_at = COALESCE(lang_detect_at, NOW()) WHERE id = ? AND lang IS NULL", [lang, mediaId]).catch(() => {});
}
