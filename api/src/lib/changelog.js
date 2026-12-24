/**
 * Novidades (página Novidades do painel): as alterações vêm dos pull requests do repositório no GitHub
 * (os integrados na main e os que estão a ser preparados). Fica sempre uma cópia na tabela changelog,
 * por isso a página funciona sem rede ou com o GitHub em baixo.
 *
 * O repositório é público: a API do GitHub responde sem chave, mas só 60 pedidos por hora por IP público (partilhados
 * com tudo o que sai pela mesma ligação: outros servidores, a máquina de teste…). Por isso vai-se lá sozinho só no
 * intervalo de Definições → Novidades (12 h por omissão; o botão Atualizar vai sempre), com ETag, e quando o GitHub
 * limita espera pela hora que ele indica. Com uma chave (github_token) o limite passa a 5000 por hora.
 * Outro repositório (ex.: um fork): CHANGELOG_REPO=dono/nome.
 */
import axios from 'axios';
import { pool } from '../db.js';
import { bgTask } from './jobs.js';
import { S } from '../settings.js';

export const REPO = process.env.CHANGELOG_REPO || 'NunesDanielPT/MOVIES';
const maxAge = () => (S.changelogEveryH || 12) * 3600e3;
const state = { fetchedAt: 0, etag: null, error: null, inflight: null, retryAt: 0 };

const http = axios.create({
  timeout: 10000,
  headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'moviesflix-admin' },
});

/** tira do texto o que não interessa a quem lê: rodapé do Claude Code, ligações de sessão, comentários HTML */
export function cleanBody(body) {
  let s = String(body || '').replace(/\r\n/g, '\n');
  s = s.replace(/<!--[\s\S]*?-->/g, '');
  const cut = s.search(/^.*Generated (with|by) \[Claude Code\].*$/m);
  if (cut >= 0) s = s.slice(0, cut).replace(/\n\s*-{3,}\s*$/, ''); // e o "---" que vem antes
  s = s.replace(/^\s*https:\/\/claude\.ai\/code\/\S+\s*$/gm, '');
  return s.replace(/\n{3,}/g, '\n\n').trim();
}

const toDate = (v) => (v ? new Date(v) : null);

async function save(list) {
  for (const p of list) {
    if (p.base?.ref && p.base.ref !== 'main') continue;
    if (p.state === 'closed' && !p.merged_at) {
      await pool.query('DELETE FROM changelog WHERE number = ?', [p.number]); // fechado sem integrar: não é novidade
      continue;
    }
    await pool.query(
      `INSERT INTO changelog (number, title, body, state, merged_at, created_at, updated_at, url, author, merge_sha)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE title = VALUES(title), body = VALUES(body), state = VALUES(state), merged_at = VALUES(merged_at),
         updated_at = VALUES(updated_at), url = VALUES(url), author = VALUES(author), merge_sha = VALUES(merge_sha)`,
      [p.number, String(p.title || '').slice(0, 300), cleanBody(p.body), p.merged_at ? 'merged' : 'open', toDate(p.merged_at),
        toDate(p.created_at), toDate(p.updated_at), p.html_url || null, p.user?.login || null, p.merged_at ? p.merge_commit_sha : null],
    );
  }
}

/** vai ao GitHub buscar os PRs (a 1.ª vez, até 300; depois só a 1.ª página, que vem por ordem de atualização) */
async function fetchFromGitHub() {
  const [[{ n }]] = await pool.query('SELECT COUNT(*) AS n FROM changelog');
  const pages = n ? 1 : 3;
  state.lastSaved = 0;
  for (let page = 1; page <= pages; page++) {
    const r = await http.get(`https://api.github.com/repos/${REPO}/pulls`, {
      params: { state: 'all', base: 'main', sort: 'updated', direction: 'desc', per_page: 100, page },
      headers: { ...(S.githubToken ? { Authorization: `Bearer ${S.githubToken}` } : {}), ...(page === 1 && state.etag && n ? { 'If-None-Match': state.etag } : {}) },
      validateStatus: (s) => s === 200 || s === 304,
    });
    if (r.status === 304) break; // nada mudou
    if (page === 1) state.etag = r.headers.etag || null;
    await save(r.data || []);
    state.lastSaved += (r.data || []).length;
    if (!r.data || r.data.length < 100) break;
  }
  state.fetchedAt = Date.now();
  state.error = null;
}

/** atualiza do GitHub se a cópia for mais antiga do que o intervalo (force → já). Nunca lança: o erro fica em state.error */
export function refreshChangelog({ force = false } = {}) {
  if (Date.now() < state.retryAt) return Promise.resolve(); // o GitHub limitou: nem à mão, até à hora que ele disse
  if (!force && Date.now() - state.fetchedAt < maxAge()) return Promise.resolve();
  if (!state.inflight) {
    const task = bgTask({ kind: 'github', label: `Automático · Novidades: ler os pull requests do GitHub (${REPO})` });
    state.inflight = fetchFromGitHub()
      .then(() => task.done(state.lastSaved ? `${state.lastSaved} pull request(s) atualizado(s)` : 'sem novidades'))
      .catch((e) => {
        const h = e.response?.headers || {};
        const limit = [403, 429].includes(e.response?.status) && (h['x-ratelimit-remaining'] === '0' || h['retry-after']);
        if (limit) {
          const reset = h['retry-after'] ? Date.now() + Number(h['retry-after']) * 1000 : Number(h['x-ratelimit-reset']) * 1000 || Date.now() + 3600e3;
          state.retryAt = reset + 30e3;
          const at = new Date(state.retryAt).toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit', timeZone: process.env.TZ || 'Europe/Lisbon' });
          state.error = `O GitHub limitou os pedidos deste IP (60 por hora sem chave, partilhados com o que sai pela mesma ligação). Volta a tentar às ${at}${S.githubToken ? '' : ' — com uma chave do GitHub em Definições o limite passa a 5000 por hora'}`;
        } else state.error = e.response?.status === 401 ? 'GitHub: a chave em Definições → Novidades não é válida' : `GitHub: ${e.response?.status || e.code || e.message}`;
        state.fetchedAt = Date.now() - maxAge() + 10 * 60 * 1000; // falhou: tenta outra vez daqui a 10 min, não a cada visita
        task.fail(state.error);
      })
      .finally(() => { state.inflight = null; });
  }
  return state.inflight;
}

/** versão que este servidor está a correr (vem do build da imagem: APP_VERSION = commit, BUILD_DATE = data desse commit) */
function running() {
  const sha = process.env.APP_VERSION && process.env.APP_VERSION !== 'dev' ? process.env.APP_VERSION : null;
  const built = process.env.BUILD_DATE ? new Date(process.env.BUILD_DATE) : null;
  return { sha, built: built && !Number.isNaN(built.getTime()) ? built : null };
}

/** lista para a página: integrados (mais recentes primeiro) e os que estão a ser preparados */
export async function changelog({ force = false } = {}) {
  const [[{ n }]] = await pool.query('SELECT COUNT(*) AS n FROM changelog');
  // sem cópia ainda (ou pedido à mão): espera pelo GitHub (até 10 s); senão responde já e atualiza em fundo
  if (!n || force) await Promise.race([refreshChangelog({ force: true }), new Promise((r) => setTimeout(r, 10000))]);
  else refreshChangelog();
  const [rows] = await pool.query('SELECT * FROM changelog ORDER BY state = \'open\' DESC, COALESCE(merged_at, updated_at) DESC LIMIT 300');
  const run = running();
  return {
    repo: REPO,
    url: `https://github.com/${REPO}/pulls?q=is%3Apr+is%3Amerged`,
    running: { sha: run.sha ? run.sha.slice(0, 7) : null, built: run.built },
    fetchedAt: state.fetchedAt ? new Date(state.fetchedAt) : null,
    error: state.error,
    items: rows.map((r) => ({
      number: r.number, title: r.title, body: cleanBody(r.body), state: r.state, merged_at: r.merged_at, created_at: r.created_at,
      updated_at: r.updated_at, url: r.url, author: r.author,
      // já está neste servidor? (o merge é o commit da imagem, ou é anterior à data dela) · null = não se sabe (versão dev)
      installed: r.state !== 'merged' ? false
        : run.sha && r.merge_sha && run.sha.startsWith(r.merge_sha.slice(0, 7)) ? true
          : run.built && r.merged_at ? new Date(r.merged_at).getTime() <= run.built.getTime() + 60 * 1000 : null,
    })),
  };
}
