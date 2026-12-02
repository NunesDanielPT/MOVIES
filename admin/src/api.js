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
const KEY = 'movies.admin.token';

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

export async function api(path, { method = 'GET', body, form, signal } = {}) {
  const headers = {};
  if (auth.token) headers.Authorization = `Bearer ${auth.token}`;
  let payload;
  if (form) payload = form;
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(`${BASE}${path}`, { method, headers, body: payload, signal });
  const text = await res.text();
  let data;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  // recebeu uma página HTML em vez da API → API_URL errado ou proxy a apontar para o sítio errado
  if (typeof data === 'string' && /^\s*</.test(data)) {
    throw new Error(`A API não respondeu (${res.status}) em ${BASE} — verifica o API_URL do movies-web e o proxy da API`);
  }
  if (res.status === 401 && !path.startsWith('/auth')) {
    auth.clear();
    onUnauthorized();
  }
  if (!res.ok) throw new Error((data && data.error) || `Erro ${res.status}`);
  return data;
}

const tq = () => (auth.token ? `t=${encodeURIComponent(auth.token)}` : '');
export const imageUrl = (id, bust) => `${BASE}/media/${id}/image?${tq()}${bust ? `&v=${bust}` : ''}`;
export const streamUrl = (id) => `${BASE}/media/${id}/stream?${tq()}`;
export const subtitleUrl = (id) => `${BASE}/media/${id}/subtitle.vtt?${tq()}`;

export function formatBytes(n, p = 1) {
  n = Number(n) || 0;
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return i === 0 ? `${n} B` : `${n.toFixed(p)} ${u[i]}`;
}

export const formatSpeed = (n) => (n > 0 ? `${formatBytes(n)}/s` : '—');

export function formatEta(s) {
  if (s == null || s < 0 || s >= 8640000) return '∞';
  if (s === 0) return '—';
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  if (m) return `${m}m ${s % 60}s`;
  return `${s}s`;
}

export const pad2 = (n) => String(n ?? 0).padStart(2, '0');
export const epCode = (s, e) => `S${pad2(s)}E${pad2(e)}`;

export function timeAgo(iso) {
  if (!iso) return '';
  const diff = (Date.now() - new Date(iso).getTime()) / 1000;
  if (diff < 60) return 'agora';
  if (diff < 3600) return `há ${Math.floor(diff / 60)} min`;
  if (diff < 86400) return `há ${Math.floor(diff / 3600)} h`;
  if (diff < 86400 * 30) return `há ${Math.floor(diff / 86400)} dias`;
  return new Date(iso).toLocaleDateString('pt-PT');
}
