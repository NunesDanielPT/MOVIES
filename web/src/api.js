// endereço da API: config.js (gerado no contentor a partir de API_URL) → VITE_API_URL → mesmo domínio
const RUNTIME = (typeof window !== 'undefined' && window.__MOVIES_CONFIG__) || {};
function apiBase() {
  const raw = String(RUNTIME.apiUrl || import.meta.env.VITE_API_URL || '').trim().replace(/\/+$/, '');
  if (!raw) return '/api';
  let url = raw;
  // "api.dominio.pt" sem http(s):// → assume o mesmo protocolo do site (senão o browser trata como caminho relativo)
  if (!/^https?:\/\//i.test(url) && !url.startsWith('/')) url = `${window.location.protocol}//${url.replace(/^\/+/, '')}`;
  return /\/api$/.test(url) ? url : `${url}/api`;
}
const BASE = apiBase();
/** a API está noutro domínio/subdomínio? (o <video> precisa de crossOrigin para as legendas) */
export const API_IS_CROSS_ORIGIN = /^https?:\/\//.test(BASE) && new URL(BASE).origin !== window.location.origin;
export const SITE_URL = RUNTIME.siteUrl || '/';
export const ADMIN_URL = RUNTIME.adminUrl || '/admin/';
const KEY = 'movies.token';

// "Lembrar sessão": localStorage (fica depois de fechar o browser) ou sessionStorage (só esta janela)
const store = (s) => { try { return window[s]; } catch { return null; } };
export const auth = {
  get token() { return store('localStorage')?.getItem(KEY) || store('sessionStorage')?.getItem(KEY) || null; },
  get remembered() { return !!store('localStorage')?.getItem(KEY); },
  set(token, remember = true) {
    store('localStorage')?.removeItem(KEY);
    store('sessionStorage')?.removeItem(KEY);
    store(remember ? 'localStorage' : 'sessionStorage')?.setItem(KEY, token);
  },
  clear() { store('localStorage')?.removeItem(KEY); store('sessionStorage')?.removeItem(KEY); },
};

let onUnauthorized = () => {};
export const setUnauthorizedHandler = (fn) => { onUnauthorized = fn; };

export async function api(path, { method = 'GET', body, keepalive } = {}) {
  const headers = {};
  if (auth.token) headers.Authorization = `Bearer ${auth.token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${BASE}${path}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined, keepalive });
  const text = await res.text();
  let data;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  // recebeu uma página HTML em vez da API → API_URL errado ou proxy a apontar para o sítio errado
  if (typeof data === 'string' && /^\s*</.test(data)) {
    throw new Error(`A API não respondeu (${res.status}) em ${BASE} — verifica o API_URL do movies-web e o proxy da API`);
  }
  // só termina a sessão quando é a própria sessão que é recusada (não um serviço externo)
  if (res.status === 401 && !path.startsWith('/auth/login') && (path.startsWith('/auth') || !data || typeof data !== 'object' || data.session === false)) {
    auth.clear();
    onUnauthorized();
  }
  if (!res.ok) throw new Error((data && data.error) || `Erro ${res.status}`);
  return data;
}

const tq = () => (auth.token ? `?t=${encodeURIComponent(auth.token)}` : '');
export const imageUrl = (id) => (id ? `${BASE}/media/${id}/image${tq()}` : null);
export const streamUrl = (id) => `${BASE}/media/${id}/stream${tq()}`;
export const subtitleUrl = (id) => `${BASE}/media/${id}/subtitle.vtt${tq()}`;
export const onlineSubtitleUrl = (id, subId) => `${BASE}/media/${id}/subtitles/${subId}.vtt${tq()}`;

export const pad2 = (n) => String(n ?? 0).padStart(2, '0');
export const epCode = (s, e) => `T${s}:E${e}`;
export const rating = (r) => (r ? r.split('/')[0] : null);

export function fmtTime(s) {
  s = Math.max(0, Math.round(s || 0));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h ? `${h} h ${m} min` : `${m} min`;
}
