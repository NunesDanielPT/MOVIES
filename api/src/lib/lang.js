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
import { bgTask } from './jobs.js';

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
  const task = bgTask({ kind: 'imdb', label: 'Automático · Língua dos títulos novos (IMDb)', total: imdbQueue.size });
  const got = { ok: 0, unknown: 0, failed: 0 };
  for (const id of imdbQueue) {
    imdbQueue.delete(id);
    task.total(task.job.count + imdbQueue.size + 1);
    const [[t]] = await pool.query('SELECT name FROM media WHERE imdbid = ? LIMIT 1', [id]).catch(() => [[null]]);
    task.progress(task.job.progress, `${t?.name || id} (${id})`);
    try {
      const langs = await imdbLanguages(id);
      await saveImdbLang(id, langs[0] || null);
      if (langs[0]) got.ok++; else got.unknown++;
      task.step();
    } catch (e) {
      got.failed++;
      task.step();
      console.warn(`[lang] IMDb (${id}):`, e.message);
      if (retry) setTimeout(() => kickLang(id, false), 10 * 60 * 1000).unref?.();
      // sem resposta à 2.ª: o Whisper trata deste título na verificação em massa
      else { await pool.query('UPDATE media SET lang_at = NOW() WHERE imdbid = ? AND lang_at IS NULL', [id]).catch(() => {}); kickDetect(); }
    }
  }
  const summary = [got.ok && `${got.ok} com língua`, got.unknown && `${got.unknown} que o IMDb não sabe (vão para o Whisper)`, got.failed && `${got.failed} sem resposta do IMDb`].filter(Boolean).join(' · ');
  if (got.failed && !got.ok && !got.unknown) task.fail(`O IMDb não respondeu${retry ? ' (tenta outra vez daqui a 10 min)' : ''}`);
  else task.done(summary);
  imdbBusy = false;
}

/* ---------------- Whisper: verificação em massa ---------------- */

const MIN_PROB = 0.6; // abaixo disto (média das janelas de 30 s) ouve mais bocados do filme
const CLIP_S = 120;   // cada bocado: 2 min (o Whisper vê-o em 4 janelas de 30 s só com voz)
const det = { timer: null, busy: false, done: 0, noted: false, task: null, pausedUntil: 0, got: { found: 0, unsure: 0, nofile: 0 } };
const PAUSE_MS = 6 * 60 * 60 * 1000; // "Parar" em Tarefas: volta sozinha daqui a 6 h

/** títulos por detetar: sem língua, não manuais, nunca tentados; os novos esperam 15 min pela resposta do IMDb */
const PENDING_SQL = `lang IS NULL AND (lang_src IS NULL OR lang_src <> 'manual') AND lang_detect_at IS NULL
  AND (lang_at IS NOT NULL OR imdbid IS NULL OR imdbid = '' OR creation_date < NOW() - INTERVAL 15 MINUTE)`;

async function detectNext() {
  det.timer = null;
  if (det.busy) return;
  if (det.pausedUntil > Date.now()) { scheduleDetect(60 * 1000); return; }
  det.busy = true;
  let wait = 60 * 1000;
  try {
    const [{ whisperOn, whisperHealth, detectLanguage, mediaDuration }, { resolveMediaFile }] = await Promise.all([import('./whisper.js'), import('./util.js')]);
    if (!whisperOn()) { det.task?.done(`parada: o Whisper foi desligado (${det.got.found} com língua até aí)`); det.task = null; wait = 5 * 60 * 1000; return; }
    const h = await whisperHealth({ force: true }).catch(() => null);
    if (!h) { wait = 5 * 60 * 1000; return; }
    if (!h.detect) {
      if (!det.noted) { console.log('[lang] o movies-whisper é antigo (sem /detect): atualiza o contentor para detetar as línguas'); det.noted = true; }
      wait = 30 * 60 * 1000;
      return;
    }
    if (h.busy) { det.task?.progress(det.task.job.progress, 'à espera: o Whisper está a gerar uma legenda'); return; } // vê daqui a 1 min
    const [[m]] = await pool.query(`SELECT id, name, type, disk, file_path, ext, imdbid, season, episode FROM media WHERE ${PENDING_SQL} ORDER BY creation_date DESC LIMIT 1`);
    if (!m) {
      if (det.done) console.log(`[lang] verificação de línguas pelo Whisper terminada (${det.done} título(s))`);
      const g = det.got;
      det.task?.done([`${g.found} com língua`, g.unsure && `${g.unsure} sem certeza (escolher à mão)`, g.nofile && `${g.nofile} sem ficheiro`].filter(Boolean).join(' · '));
      det.task = null;
      det.done = 0;
      wait = 10 * 60 * 1000;
      return;
    }
    if (!det.task) {
      det.got = { found: 0, unsure: 0, nofile: 0 };
      // em Tarefas: uma por volta, com quantos faltam (cada série conta uma vez) e o título a ser ouvido
      const [[{ n }]] = await pool.query(`SELECT COUNT(DISTINCT IF(type = 'series', CONCAT('s|', name), id)) AS n FROM media WHERE ${PENDING_SQL}`);
      det.task = bgTask({
        kind: 'lang', label: 'Automático · Língua dos títulos pelo Whisper (2 min a meio de cada um)', total: Number(n),
        stop: () => { det.pausedUntil = Date.now() + PAUSE_MS; det.task = null; },
      });
    }
    const title = m.type === 'series' ? `${m.name} (série)` : m.name;
    const mark = (lang) => pool.query(
      // numa série serve para todos os episódios ainda sem língua (não ouve episódio a episódio)
      `UPDATE media SET lang_detect_at = NOW(), lang_src = IF(lang IS NULL AND ? IS NOT NULL, 'whisper', lang_src), lang = COALESCE(lang, ?)
        WHERE ${m.type === 'series' ? "type = 'series' AND name = ? AND (lang_src IS NULL OR lang_src <> 'manual') AND lang IS NULL" : 'id = ?'}`,
      [lang, lang, m.type === 'series' ? m.name : m.id],
    );
    const file = resolveMediaFile(m);
    let fsOk = false;
    if (file) { try { await (await import('node:fs/promises')).access(file); fsOk = true; } catch { /* */ } }
    if (!fsOk) { await mark(null); det.got.nofile++; det.task?.step(`${title}: sem ficheiro`); wait = 1000; return; } // ficheiro em falta: não volta a tentar (escolhe-se à mão)
    const dur = await mediaDuration(file);
    // 2 min a meio do título; com dúvidas, também a 25% e a 75% (nunca o início: genérico, música, logótipos)
    // (num título curto os bocados sobrepõem-se: só conta cada parte do som uma vez, senão o mesmo palpite fraco valia por três)
    const starts = (dur ? [0.5, 0.25, 0.75].map((f) => Math.max(0, Math.round(dur * f - CLIP_S / 2))) : [0])
      .filter((x, i, a) => a.findIndex((y) => Math.abs(y - x) < CLIP_S) === i);
    const votes = {};
    let best = null;
    for (const [k, start] of starts.entries()) {
      det.task?.progress(det.task.job.progress, `${title} — a ouvir 2 min ${['a meio', 'a 25%', 'a 75%'][k] || ''}`.trim());
      let r;
      try { r = await detectLanguage(file, { start, seconds: CLIP_S }); } catch (e) {
        if (e.busy) return; // uma legenda passou à frente: este título fica para depois
        if (e.whisperOff) return; // desligado a meio: o título fica para quando voltar a ser ligado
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
    if (lang) det.got.found++; else det.got.unsure++;
    det.task?.step(`${title}: ${lang ? `${lang} (${Math.round((best?.p || 0) * 100)}%)` : 'sem certeza'}`);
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
  redetectOld().catch((e) => console.warn('[lang]', e.message));
  scheduleDetect(60 * 1000); // depois do arranque, sem atrapalhar
}

// sobe quando a deteção muda: as línguas já detetadas pelo Whisper voltam a ser ouvidas (as do IMDb e as manuais ficam)
const DETECT_VERSION = '2'; // 2 = 2 min a meio do título, em janelas de 30 s
async function redetectOld() {
  const [[row]] = await pool.query("SELECT v FROM settings WHERE k = 'lang_detect_version'");
  if (row?.v === DETECT_VERSION) return;
  // as do Whisper e as que ficaram "sem certeza" (lang NULL já ouvidas); as do IMDb e as manuais ficam
  const [r] = await pool.query(`UPDATE media SET lang_src = NULL, lang = NULL, lang_detect_at = NULL
    WHERE lang_src = 'whisper' OR (lang IS NULL AND lang_detect_at IS NOT NULL AND (lang_src IS NULL OR lang_src <> 'manual'))`);
  await pool.query("INSERT INTO settings (k, v) VALUES ('lang_detect_version', ?) ON DUPLICATE KEY UPDATE v = VALUES(v)", [DETECT_VERSION]);
  if (r.affectedRows) { console.log(`[lang] deteção nova: ${r.affectedRows} título(s) com a língua do Whisper vão ser ouvidos outra vez`); invalidateCatalog(); }
}

/** o Whisper ouviu o filme todo ao gerar uma legenda: usa essa língua se ainda não houver outra */
export async function saveWhisperLang(mediaId, code) {
  const lang = normLang(code);
  if (!mediaId || !lang) return;
  await pool.query("UPDATE media SET lang = ?, lang_src = 'whisper', lang_detect_at = COALESCE(lang_detect_at, NOW()) WHERE id = ? AND lang IS NULL", [lang, mediaId]).catch(() => {});
}
