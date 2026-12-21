/**
 * Língua de cada título, para o painel (bandeira na Biblioteca e no editor).
 *
 *   media.lang        língua original, ISO 639-1 (ex.: "fr")
 *   media.lang_src    de onde veio: "imdb" · "whisper" · "manual" (a manual nunca é substituída)
 *   media.audio_langs línguas das faixas de áudio do ficheiro, pela ordem (lib/compat.js, ffprobe)
 *
 * O IMDb é consultado em segundo plano, devagar, para os títulos com IMDb ID e sem língua
 * (uma vez por IMDb ID: numa série serve para todos os episódios). Se o IMDb não souber,
 * fica a que o Whisper detetar quando gera uma legenda (lib/subalign.js).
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

/* ---------------- IMDb ---------------- */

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

/** grava a língua em todos os títulos com este IMDb ID que não a tenham escolhida à mão */
async function saveImdbLang(imdbid, lang) {
  await pool.query(
    `UPDATE media SET lang = COALESCE(?, IF(lang_src = 'whisper', lang, NULL)), lang_src = IF(? IS NULL, IF(lang_src = 'whisper', 'whisper', NULL), 'imdb'), lang_at = NOW()
      WHERE imdbid = ? AND (lang_src IS NULL OR lang_src <> 'manual')`,
    [lang, lang, imdbid],
  );
  // os escolhidos à mão também ficam marcados como consultados (não voltam à fila)
  await pool.query("UPDATE media SET lang_at = NOW() WHERE imdbid = ? AND lang_src = 'manual' AND lang_at IS NULL", [imdbid]);
  if (lang) invalidateCatalog();
}

const filler = { timer: null, busy: false, done: 0, failures: 0 };
const RETRY_DAYS = 30; // o IMDb não sabia: volta a perguntar daqui a um mês

async function fillNext() {
  filler.timer = null;
  if (filler.busy) return;
  filler.busy = true;
  let wait = 60 * 1000;
  try {
    const [[row]] = await pool.query(
      `SELECT imdbid FROM media
        WHERE imdbid IS NOT NULL AND imdbid <> '' AND (lang_src IS NULL OR lang_src = 'whisper')
          AND (lang_at IS NULL OR (lang IS NULL AND lang_at < NOW() - INTERVAL ${RETRY_DAYS} DAY) OR (lang_src = 'whisper' AND lang_at < NOW() - INTERVAL ${RETRY_DAYS} DAY))
        ORDER BY lang_at IS NOT NULL, creation_date DESC LIMIT 1`,
    );
    if (row) {
      try {
        const langs = await imdbLanguages(row.imdbid);
        await saveImdbLang(row.imdbid, langs[0] || null);
        filler.done++;
        filler.failures = 0;
        if (filler.done % 100 === 0) console.log(`[lang] ${filler.done} título(s) com a língua do IMDb…`);
        wait = 1500; // há mais: um pedido a cada 1,5 s
      } catch (e) {
        // IMDb em baixo / sem rede: espera cada vez mais (até 30 min) e tenta o mesmo depois
        filler.failures++;
        wait = Math.min(30 * 60 * 1000, 30 * 1000 * 2 ** Math.min(filler.failures, 6));
        if (filler.failures <= 3) console.warn('[lang] IMDb:', e.message);
      }
    }
  } catch (e) {
    console.warn('[lang]', e.message);
  }
  filler.busy = false;
  schedule(wait);
}

function schedule(ms) {
  if (filler.timer) clearTimeout(filler.timer);
  filler.timer = setTimeout(fillNext, ms);
}

/** acorda o preenchimento já (ex.: título novo ou IMDb ID mudado) */
export function kickLang() { if (!filler.busy) schedule(500); }

export function startLangFiller() {
  if (filler.timer) return;
  schedule(20 * 1000); // depois do arranque, sem atrapalhar
}

/** o Whisper ouviu o filme: usa essa língua se ainda não houver outra (IMDb ou manual ganham) */
export async function saveWhisperLang(mediaId, code) {
  const lang = normLang(code);
  if (!mediaId || !lang) return;
  await pool.query("UPDATE media SET lang = ?, lang_src = 'whisper' WHERE id = ? AND lang IS NULL", [lang, mediaId]).catch(() => {});
}
