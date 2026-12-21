/**
 * Cache de respostas (catálogo, pesquisas no IMDb, sugestões…).
 *
 * - Com REDIS_URL definido (ex.: redis://redis:6379) usa o Redis — partilhado entre réplicas
 *   e sobrevive a reinícios da API.
 * - Sem REDIS_URL (ou se o Redis falhar) usa memória do processo, com o mesmo comportamento.
 *
 * As chaves vivem em "espaços" (ex.: "catalog"), para poder limpar um espaço inteiro de uma vez
 * quando a biblioteca muda (sem esperar pelos 30 min).
 */
const PREFIX = 'moviesflix:';
const mem = new Map(); // key → { exp, value }
let redis = null;
let redisReady = false;
let redisError = ''; // último erro (para o quadro de ligações)

async function initRedis() {
  const url = (process.env.REDIS_URL || '').trim();
  if (!url) return;
  try {
    const { createClient } = await import('redis');
    redis = createClient({ url, socket: { reconnectStrategy: (n) => Math.min(n * 500, 10_000) } });
    redis.on('ready', () => { redisReady = true; redisError = ''; console.log('[cache] Redis ligado'); });
    redis.on('end', () => { redisReady = false; });
    redis.on('error', (e) => {
      redisError = e.message;
      if (redisReady) console.warn('[cache] Redis indisponível — a usar memória:', e.message);
      redisReady = false;
    });
    await redis.connect();
  } catch (e) {
    redisError = e.message;
    console.warn('[cache] Redis não disponível — a usar memória:', e.message);
    redis = null;
  }
}
initRedis();

const memGet = (k) => {
  const e = mem.get(k);
  if (!e) return undefined;
  if (e.exp < Date.now()) { mem.delete(k); return undefined; }
  return e.value;
};

// limpeza periódica da memória (entradas expiradas)
setInterval(() => {
  const now = Date.now();
  for (const [k, e] of mem) if (e.exp < now) mem.delete(k);
}, 60_000).unref();

export async function cacheGet(key) {
  const k = PREFIX + key;
  if (redis && redisReady) {
    try {
      const v = await redis.get(k);
      return v == null ? undefined : JSON.parse(v);
    } catch { /* cai para a memória */ }
  }
  return memGet(k);
}

export async function cacheSet(key, value, ttlSeconds) {
  const k = PREFIX + key;
  if (redis && redisReady) {
    try { await redis.set(k, JSON.stringify(value), { EX: ttlSeconds }); return; } catch { /* memória */ }
  }
  mem.set(k, { exp: Date.now() + ttlSeconds * 1000, value });
}

/** apaga todas as chaves que começam por `prefix` (ex.: "catalog:") */
export async function cacheClear(prefix = '') {
  const p = PREFIX + prefix;
  for (const k of mem.keys()) if (k.startsWith(p)) mem.delete(k);
  if (redis && redisReady) {
    try {
      const keys = [];
      for await (const batch of redis.scanIterator({ MATCH: `${p}*`, COUNT: 200 })) {
        if (Array.isArray(batch)) keys.push(...batch); else keys.push(batch);
      }
      if (keys.length) await redis.del(keys);
    } catch { /* sem stress: as chaves expiram sozinhas */ }
  }
}

// pedidos iguais em simultâneo esperam pelo mesmo cálculo (evita "tempestade" na BD)
const inflight = new Map();

/** devolve da cache ou calcula com fn() e guarda por ttlSeconds */
export async function cached(key, ttlSeconds, fn) {
  const hit = await cacheGet(key);
  if (hit !== undefined) return hit;
  if (inflight.has(key)) return inflight.get(key);
  const p = (async () => {
    try {
      const value = await fn();
      if (value !== undefined) await cacheSet(key, value, ttlSeconds);
      return value;
    } finally { inflight.delete(key); }
  })();
  inflight.set(key, p);
  return p;
}

/* ---------- catálogo ---------- */

export const CATALOG_TTL = 30 * 60; // 30 min

/** a biblioteca mudou → limpa a cache do catálogo */
export function invalidateCatalog() {
  cacheClear('catalog:').catch(() => {});
}

/** para o quadro de ligações: { configured, ok, ms, error } (ping com limite de 3 s) */
export async function redisStatus() {
  const url = (process.env.REDIS_URL || '').trim();
  if (!url) return { configured: false };
  if (!redis || !redisReady) return { configured: true, ok: false, error: `sem ligação${redisError ? ` (${redisError})` : ''} — a cache está na memória da API` };
  const t = Date.now();
  try {
    await Promise.race([redis.ping(), new Promise((_, ko) => setTimeout(() => ko(new Error('não respondeu em 3 s')), 3000))]);
    return { configured: true, ok: true, ms: Date.now() - t };
  } catch (e) {
    return { configured: true, ok: false, error: e.message };
  }
}

export const cacheBackend = () => (redis && redisReady ? 'redis' : 'memory');
