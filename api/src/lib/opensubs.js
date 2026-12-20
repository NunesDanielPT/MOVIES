/**
 * Legendas do OpenSubtitles (API REST antiga):
 *   http://rest.opensubtitles.org/search/imdbid-{imdbid}
 * O URL, o User-Agent e as línguas são configuráveis no painel (Definições → Legendas).
 * Placeholders aceites no URL: {imdbid} (só números), {imdbid_tt} (com "tt"), {season}, {episode}, {lang}
 *
 * Limites do OpenSubtitles (para não sermos bloqueados):
 *  - todos os pedidos (pesquisas e downloads) passam por uma só fila, com 1 pedido por segundo no máximo;
 *    um 429/503 ("demasiados pedidos") põe a fila em pausa pelo tempo que o serviço pedir (Retry-After)
 *  - downloads por dia: Definições → Legendas (opensubtitles_daily_limit); as tarefas automáticas só usam
 *    metade, para sobrar para quem está no painel. A contagem fica na BD (sobrevive a reinícios).
 *  - as pesquisas ficam em cache 1 h e as legendas descarregadas ficam em memória (não contam outra vez)
 */
import axios from 'axios';
import zlib from 'node:zlib';
import fsp from 'node:fs/promises';
import { pool } from '../db.js';
import { S } from '../settings.js';
import { HttpError } from './util.js';
import { decodeText, toVttDataUri } from './subtitles.js';

const CACHE_MS = 60 * 60 * 1000;
const cache = new Map(); // url → { at, items }

const LANG_NAMES = {
  por: 'Português', pob: 'Português (Brasil)', eng: 'Inglês', spa: 'Espanhol', fre: 'Francês',
  ger: 'Alemão', ita: 'Italiano', dut: 'Neerlandês', rus: 'Russo', ara: 'Árabe', chi: 'Chinês', jpn: 'Japonês',
};

export const langName = (code, fallback) => LANG_NAMES[code] || fallback || code;

/* ------------------------------------------------------------------ ritmo e limites */

const GAP_MS = 1000;
const RL = { next: 0, pauseUntil: 0, chain: Promise.resolve() };
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const headers = () => ({ 'X-User-Agent': S.openSubsUserAgent || 'TemporaryUserAgent', 'User-Agent': S.openSubsUserAgent || 'TemporaryUserAgent' });

/** pedido ao OpenSubtitles, na fila (um de cada vez, ≥ 1 s entre pedidos); maxWait = quanto se aceita esperar */
function osGet(url, opts = {}, { maxWait = 60 * 1000 } = {}) {
  const run = RL.chain.then(async () => {
    for (let attempt = 0; ; attempt++) {
      const wait = Math.max(RL.next, RL.pauseUntil) - Date.now();
      if (wait > maxWait) throw new HttpError(429, `OpenSubtitles: limite de pedidos — tenta daqui a ${Math.ceil(wait / 1000)} s`);
      if (wait > 0) await sleep(wait);
      RL.next = Date.now() + GAP_MS;
      try {
        return await axios.get(url, { timeout: 20000, ...opts, headers: { ...headers(), ...(opts.headers || {}) } });
      } catch (e) {
        const st = e.response?.status;
        if ((st === 429 || st === 503) && attempt < 2) {
          const ra = Number(e.response?.headers?.['retry-after']);
          RL.pauseUntil = Date.now() + (Number.isFinite(ra) && ra > 0 ? ra * 1000 : 10000 * (attempt + 1));
          console.warn(`[opensubs] ${st}: em pausa ${Math.round((RL.pauseUntil - Date.now()) / 1000)} s`);
          continue;
        }
        throw e;
      }
    }
  });
  RL.chain = run.catch(() => {});
  return run;
}

/* downloads por dia (UTC), guardados em settings.opensubs_dl = {"day":"2026-12-20","n":12} */
const DL = { day: null, n: 0, blocked: false, loaded: false }; // blocked: o serviço já recusou hoje
const today = () => new Date().toISOString().slice(0, 10);
async function loadDl() {
  if (DL.loaded) return;
  DL.loaded = true;
  try {
    const [[r]] = await pool.query("SELECT v FROM settings WHERE k = 'opensubs_dl'");
    const j = r ? JSON.parse(r.v) : null;
    if (j?.day) { DL.day = j.day; DL.n = Number(j.n) || 0; DL.blocked = !!j.blocked; }
  } catch { /* sem BD (testes): só em memória */ }
}
function newDay() { if (DL.day !== today()) { DL.day = today(); DL.n = 0; DL.blocked = false; } }
async function saveDl() {
  await pool.query("INSERT INTO settings (k, v) VALUES ('opensubs_dl', ?) ON DUPLICATE KEY UPDATE v = VALUES(v)", [JSON.stringify({ day: DL.day, n: DL.n, blocked: DL.blocked || undefined })]).catch(() => {});
}
async function countDownload() { newDay(); DL.n++; await saveDl(); }
/** o OpenSubtitles disse que o limite da conta acabou: as tarefas automáticas param até amanhã (UTC) */
async function serviceRefused() { newDay(); DL.blocked = true; await saveDl(); }
/** { used, limit (0 = sem limite), left, autoLeft } — autoLeft: o que as tarefas automáticas ainda podem usar */
export async function downloadBudget() {
  await loadDl();
  newDay();
  const limit = Math.max(0, Number(S.openSubsDailyLimit) || 0);
  const out = !limit ? { used: DL.n, limit: 0, left: Infinity, autoLeft: Infinity }
    : { used: DL.n, limit, left: Math.max(0, limit - DL.n), autoLeft: Math.max(0, Math.floor(limit / 2) - DL.n) };
  if (DL.blocked) { out.autoLeft = 0; out.blocked = true; } // à mão ainda se pode tentar (o serviço é que decide)
  return out;
}

/* ------------------------------------------------------------------ hash do ficheiro */

/**
 * Hash do OpenSubtitles: tamanho + soma (64 bits) dos primeiros e últimos 64 KB.
 * Identifica o ficheiro exato (o release): uma legenda encontrada por hash foi feita para ele.
 */
export async function movieHash(file) {
  const CH = 65536;
  const fh = await fsp.open(file, 'r');
  try {
    const { size } = await fh.stat();
    if (size < CH * 2) throw new Error('ficheiro demasiado pequeno');
    const head = Buffer.alloc(CH), tail = Buffer.alloc(CH);
    await fh.read(head, 0, CH, 0);
    await fh.read(tail, 0, CH, size - CH);
    const MASK = 0xffffffffffffffffn;
    let h = BigInt(size);
    for (let i = 0; i < CH; i += 8) h = (h + head.readBigUInt64LE(i) + tail.readBigUInt64LE(i)) & MASK;
    return { hash: h.toString(16).padStart(16, '0'), size };
  } finally { await fh.close(); }
}

function buildUrl({ imdbid, season, episode, lang }) {
  const digits = String(imdbid || '').replace(/^tt/i, '').replace(/^0+/, '');
  if (!digits) throw new HttpError(400, 'Este título não tem IMDb ID');
  let tpl = (S.openSubsUrl || 'http://rest.opensubtitles.org/search/imdbid-{imdbid}').trim();
  const hasSE = tpl.includes('{season}') || tpl.includes('{episode}');
  let url = tpl
    .replace(/\{imdbid_tt\}/g, `tt${digits.padStart(7, '0')}`)
    .replace(/\{imdbid\}/g, digits)
    .replace(/\{season\}/g, season ?? '')
    .replace(/\{episode\}/g, episode ?? '')
    .replace(/\{lang\}/g, lang || '');

  // formato REST clássico (/search/chave-valor/...): acrescenta temporada/episódio/língua
  // e ordena os segmentos alfabeticamente, como a API exige
  const m = url.match(/^(.*\/search\/)([^?]*)(\?.*)?$/);
  if (m) {
    const parts = Object.fromEntries(m[2].split('/').filter(Boolean).map((seg) => {
      const i = seg.indexOf('-');
      return [seg.slice(0, i), seg.slice(i + 1)];
    }));
    if (!hasSE && season != null && episode != null) { parts.season = season; parts.episode = episode; }
    if (lang && !tpl.includes('{lang}')) parts.sublanguageid = lang;
    const path = Object.keys(parts).sort().filter((k) => parts[k] !== '' && parts[k] != null).map((k) => `${k}-${parts[k]}`).join('/');
    url = `${m[1]}${path}${m[3] || ''}`;
  }
  return url;
}

/** URL de pesquisa por hash (só no formato REST clássico /search/…); null se o URL configurado for outro */
function hashUrl({ hash, size, lang }) {
  const tpl = (S.openSubsUrl || 'http://rest.opensubtitles.org/search/imdbid-{imdbid}').trim();
  const m = tpl.match(/^(.*\/search\/)/);
  if (!m) return null;
  const parts = { moviebytesize: size, moviehash: hash, ...(lang ? { sublanguageid: lang } : {}) };
  return m[1] + Object.keys(parts).sort().map((k) => `${k}-${parts[k]}`).join('/');
}

/** pesquisa legendas; devolve lista ordenada (línguas preferidas primeiro, depois mais descarregadas) */
export async function searchSubtitles({ imdbid, season, episode, lang = null, hash = null, size = null, maxWait }) {
  const url = hash ? hashUrl({ hash, size, lang }) : buildUrl({ imdbid, season, episode, lang });
  if (!url) return [];
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.items;

  let data;
  try {
    ({ data } = await osGet(url, { timeout: 15000 }, { maxWait }));
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(502, `OpenSubtitles não respondeu (${e.response?.status || e.code || e.message})`);
  }
  if (hash && !Array.isArray(data)) data = []; // por hash: sem resultados pode vir "false"
  // por hash: só as do mesmo título (o hash pode coincidir com outro ficheiro, raramente)
  if (hash && imdbid) {
    const want = String(imdbid).replace(/^tt/i, '').replace(/^0+/, '');
    data = data.filter((x) => !x.IDMovieImdb || String(x.IDMovieImdb).replace(/^0+/, '') === want);
  }
  if (!Array.isArray(data)) throw new HttpError(502, 'Resposta inesperada do serviço de legendas');

  const prefs = S.subtitleLanguages;
  const rank = (l) => { const i = prefs.indexOf(l); return i < 0 ? 999 : i; };
  const items = data
    .filter((x) => x.SubDownloadLink || x.ZipDownloadLink)
    .filter((x) => lang ? x.SubLanguageID === lang : (!prefs.length || S.subtitleAllLanguages || prefs.includes(x.SubLanguageID)))
    .map((x) => ({
      id: String(x.IDSubtitleFile || x.IDSubtitle),
      lang: x.SubLanguageID,
      language: langName(x.SubLanguageID, x.LanguageName),
      iso: x.ISO639 || null,
      name: x.SubFileName || x.MovieReleaseName,
      release: x.MovieReleaseName || null,
      format: (x.SubFormat || 'srt').toLowerCase(),
      encoding: x.SubEncoding || null,
      downloads: Number(x.SubDownloadsCnt || 0),
      rating: Number(x.SubRating || 0),
      hearingImpaired: x.SubHearingImpaired === '1',
      season: x.SeriesSeason ? Number(x.SeriesSeason) : null,
      episode: x.SeriesEpisode ? Number(x.SeriesEpisode) : null,
      link: x.SubDownloadLink || null,
      byHash: x.MatchedBy === 'moviehash' || !!hash, // feita para este ficheiro exato
    }))
    .filter((x) => season == null || x.season == null || (x.season === Number(season) && x.episode === Number(episode)))
    .sort((a, b) => rank(a.lang) - rank(b.lang) || b.downloads - a.downloads)
    .slice(0, 60);

  cache.set(url, { at: Date.now(), items });
  return items;
}

const dlCache = new Map(); // id → { vtt, dataUri } (a mesma legenda não se descarrega duas vezes)

/**
 * Descarrega (gzip) e converte para WebVTT → { vtt (texto), dataUri }.
 * auto = tarefa automática (só usa metade do limite diário)
 */
export async function fetchSubtitle(item, { auto = false, maxWait } = {}) {
  if (!item?.link) throw new HttpError(404, 'Legenda sem link');
  if (dlCache.has(item.id)) return dlCache.get(item.id);
  const budget = await downloadBudget();
  if (!(auto ? budget.autoLeft : budget.left)) {
    throw new HttpError(429, `Limite diário de downloads do OpenSubtitles atingido (${budget.used}/${budget.limit}${auto ? ', metade para as tarefas automáticas' : ''}) — muda em Definições → Legendas`);
  }
  let buf;
  try {
    const res = await osGet(item.link, { responseType: 'arraybuffer' }, { maxWait });
    buf = Buffer.from(res.data);
  } catch (e) {
    if (e instanceof HttpError) throw e;
    const st = e.response?.status;
    if (st === 407 || st === 429) { await serviceRefused(); throw new HttpError(429, 'O OpenSubtitles recusou o download (limite do serviço atingido) — tenta mais tarde'); }
    throw new HttpError(502, `Não foi possível descarregar a legenda (${st || e.code || e.message})`);
  }
  await countDownload();
  if (buf[0] === 0x3c && /limit|quota/i.test(buf.subarray(0, 2000).toString('utf8'))) {
    await serviceRefused();
    throw new HttpError(429, 'O OpenSubtitles recusou o download (limite do serviço atingido) — tenta mais tarde');
  }
  if (buf[0] === 0x1f && buf[1] === 0x8b) buf = zlib.gunzipSync(buf);

  // respeita a codificação indicada (ex.: CP1252) quando o ficheiro não é UTF-8 válido
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    try { text = new TextDecoder((item.encoding || 'windows-1252').toLowerCase()).decode(buf); } catch { text = decodeText(buf); }
  }
  const dataUri = toVttDataUri(Buffer.from(text, 'utf8'), `x.${item.format || 'srt'}`);
  const vtt = Buffer.from(dataUri.split(',')[1], 'base64').toString('utf8');
  const out = { vtt, dataUri };
  dlCache.set(item.id, out);
  if (dlCache.size > 60) dlCache.delete(dlCache.keys().next().value);
  return out;
}

/**
 * Procura e devolve a melhor legenda na língua preferida (para importação automática).
 * Com hash (o ficheiro original): primeiro as feitas para esse ficheiro, na língua preferida.
 */
export async function bestSubtitle({ imdbid, season, episode, hash = null, size = null, release = null }) {
  const prefs = S.subtitleLanguages;
  if (hash) {
    const byHash = await searchSubtitles({ imdbid, hash, size }).catch(() => []);
    const pick = prefs.length ? prefs.map((l) => byHash.find((x) => x.lang === l && !x.hearingImpaired) || byHash.find((x) => x.lang === l)).find(Boolean) : byHash[0];
    if (pick) return { item: pick, ...(await fetchSubtitle(pick)) };
  }
  const list = await searchSubtitles({ imdbid, season, episode });
  const lang = list[0]?.lang;
  const ref = release ? releaseTokens(release) : null;
  const score = (x) => {
    let n = x.lang === lang ? 100 : 0;
    if (ref?.size) { for (const w of releaseTokens(x.release || x.name)) if (ref.has(w)) n += 3; }
    if (!x.hearingImpaired) n += 2;
    return n + Math.log10(1 + x.downloads) / 3;
  };
  const pick = list.slice().sort((a, b) => score(b) - score(a))[0];
  if (!pick) return null;
  return { item: pick, ...(await fetchSubtitle(pick)) };
}

/** palavras de um nome de release (para preferir legendas do mesmo release em todos os episódios) */
const SKIP = new Set(['s01', 'e01', 'the', 'and', 'of', 'a', 'srt', 'pt', 'por', 'eng']);
export function releaseTokens(name) {
  return new Set(String(name || '').toLowerCase().replace(/\.(srt|sub|ass|vtt)$/, '').split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1 && !/^s\d+e\d+$|^s\d+$|^e\d+$|^\d{3,4}$/.test(w) && !SKIP.has(w)));
}

/**
 * A melhor legenda numa língua: sem "para surdos" primeiro, depois a mais parecida com o release de
 * referência (o mesmo release = tempos iguais nos episódios), depois as mais descarregadas.
 */
export async function bestSubtitleFor({ imdbid, season, episode, lang, like }) {
  const list = (await searchSubtitles({ imdbid, season, episode, lang })).filter((x) => !lang || x.lang === lang);
  if (!list.length) return null;
  const ref = like ? releaseTokens(like) : null;
  const score = (x) => {
    let n = 0;
    if (ref?.size) { const t = releaseTokens(x.release || x.name); for (const w of t) if (ref.has(w)) n += 3; }
    if (!x.hearingImpaired) n += 2;
    return n + Math.log10(1 + x.downloads) / 3;
  };
  const pick = list.slice().sort((a, b) => score(b) - score(a))[0];
  return { item: pick, ...(await fetchSubtitle(pick)) };
}
