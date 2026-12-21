/**
 * Quadro de ligações (Definições): a API consegue falar com cada serviço de que depende?
 *   MySQL · Redis · uTorrent · Jackett/Torznab · Whisper
 * Todos testados ao mesmo tempo, cada um com limite de tempo (a página não fica à espera de um que não responde).
 * → [{ key, name, role, target, state, detail, ms }]
 *   state: 'ok' · 'error' · 'warn' (funciona, mas com um senão) · 'off' (não configurado / desligado)
 */
import axios from 'axios';
import { pool } from '../db.js';
import { config } from '../config.js';
import { S } from '../settings.js';
import { redisStatus } from './cache.js';
import { testUTorrent } from './client.js';
import { torznabConfigured, torznabKey } from './providers.js';
import { whisperHealth } from './whisper.js';

const LIMIT_MS = 7000;

/** endereço sem utilizador/palavra-passe (redis://:pass@host → redis://host) */
const safeUrl = (u) => {
  try { const x = new URL(u); x.username = ''; x.password = ''; x.search = ''; return x.toString().replace(/\/$/, ''); } catch { return String(u || ''); }
};

const withLimit = (p) => Promise.race([p, new Promise((_, ko) => setTimeout(() => ko(new Error(`não respondeu em ${LIMIT_MS / 1000} s`)), LIMIT_MS))]);

/** erros de rede em português */
function netMsg(e) {
  const code = e.code || e.cause?.code;
  if (code === 'ECONNREFUSED') return 'ligação recusada — o serviço está a correr nesse endereço e porta?';
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'nome do servidor não encontrado (está na mesma rede Docker?)';
  if (code === 'ETIMEDOUT' || code === 'ECONNABORTED') return 'não respondeu a tempo';
  if (code === 'ECONNRESET') return 'a ligação foi cortada';
  return e.message;
}

async function timed(fn) {
  const t = Date.now();
  try {
    const r = await withLimit(fn());
    return { ...r, ms: r.ms ?? Date.now() - t };
  } catch (e) {
    return { state: 'error', detail: netMsg(e), ms: Date.now() - t };
  }
}

const checks = [
  {
    key: 'mysql', name: 'MySQL', role: 'Base de dados',
    target: () => `${config.db.host}:${config.db.port}/${config.db.database}`,
    run: async () => {
      const [[r]] = await pool.query('SELECT VERSION() AS v');
      return { state: 'ok', detail: `versão ${r.v}` };
    },
  },
  {
    key: 'redis', name: 'Redis', role: 'Cache',
    target: () => (process.env.REDIS_URL ? safeUrl(process.env.REDIS_URL) : '—'),
    run: async () => {
      const r = await redisStatus();
      if (!r.configured) return { state: 'off', detail: 'não configurado (REDIS_URL) — a cache fica na memória da API' };
      return r.ok ? { state: 'ok', detail: 'ligado', ms: r.ms } : { state: 'warn', detail: r.error };
    },
  },
  {
    key: 'utorrent', name: 'uTorrent', role: 'Downloads',
    target: () => (S.utorrent?.host ? `${S.utorrent.ssl ? 'https' : 'http'}://${S.utorrent.host}:${S.utorrent.port}` : '—'),
    run: async () => {
      if (!S.utorrent?.host) return { state: 'off', detail: 'não configurado' };
      return { state: 'ok', detail: `ligado (build ${await testUTorrent({})})` };
    },
  },
  {
    key: 'jackett', name: 'Jackett / Torznab', role: 'Pesquisa de torrents',
    target: () => (torznabConfigured() ? safeUrl(S.torznabUrl) : '—'),
    run: async () => {
      if (!torznabConfigured()) return { state: 'off', detail: 'não configurado' };
      const raw = S.torznabUrl.trim().replace(/\/+$/, '');
      const url = /\/api$/i.test(raw) ? raw : `${raw}/api`;
      const res = await axios.get(url, { params: { t: 'caps', apikey: torznabKey() || undefined }, timeout: LIMIT_MS - 500, responseType: 'text', validateStatus: () => true });
      const body = String(res.data || '');
      if (res.status === 200 && /<caps[\s>]/i.test(body)) return { state: 'ok', detail: 'ligado' };
      if (/apikey|api key|401|unauthor/i.test(body) || res.status === 401) return { state: 'error', detail: 'chave da API recusada' };
      return { state: 'error', detail: `respondeu ${res.status} sem as capacidades Torznab` };
    },
  },
  {
    key: 'whisper', name: 'Whisper', role: 'Legendas (voz)',
    target: () => S.whisper?.url || '—',
    run: async () => {
      const on = !!S.whisper?.enabled;
      if (!S.whisper?.url) return { state: 'off', detail: 'sem URL' };
      try {
        const h = await whisperHealth({ force: true });
        const dev = h.device === 'cuda' ? `gráfica NVIDIA (${h.compute_type})` : 'só processador';
        const extra = [h.loaded ? `modelo ${h.model} carregado` : null, h.busy ? 'a trabalhar' : null, h.note || null].filter(Boolean).join(' · ');
        if (!on) return { state: 'off', detail: `desligado nas definições (o contentor responde: ${dev})` };
        return { state: h.device === 'cuda' ? 'ok' : 'warn', detail: `${dev}${extra ? ` · ${extra}` : ''}` };
      } catch (e) {
        if (!on) return { state: 'off', detail: 'desligado nas definições' };
        throw e;
      }
    },
  },
];

export async function connectionsStatus() {
  return Promise.all(checks.map(async (c) => ({ key: c.key, name: c.name, role: c.role, target: c.target(), ...(await timed(c.run)) })));
}
