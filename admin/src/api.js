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
export const API_BASE = BASE;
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

/** identificador deste browser (para a lista de dispositivos) */
export function deviceInfo() {
  let id = null;
  try {
    id = localStorage.getItem('movies.deviceId');
    if (!id) { id = `w-${crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36)}`; localStorage.setItem('movies.deviceId', id); }
  } catch { /* sem localStorage */ }
  return { id, kind: 'admin' };
}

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
  let res;
  try {
    res = await fetch(`${BASE}${path}`, { method, headers, body: payload, signal });
  } catch (e) {
    if (e?.name === 'AbortError') throw e;
    // sem resposta legível: API em baixo, ou o proxy/Cloudflare respondeu por ela (sem CORS)
    throw new Error(`Sem resposta da API (${BASE}). Pode estar em baixo, ou o proxy/Cloudflare bloqueou ou substituiu a resposta.`);
  }
  const text = await res.text();
  let data;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  // recebeu uma página HTML em vez da API → API_URL errado ou proxy a apontar para o sítio errado
  if (typeof data === 'string' && /^\s*</.test(data)) {
    throw new Error(`A API não respondeu (${res.status}) em ${BASE} — verifica o API_URL do movies-web e o proxy da API`);
  }
  // só termina a sessão quando é a própria sessão que é recusada (não um serviço externo)
  if (res.status === 401 && !path.startsWith('/auth') && (!data || typeof data !== 'object' || data.session === false)) {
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

/**
 * Envia um vídeo para um título, por partes (passa por proxies com limite de tamanho e
 * repete só a parte que falhar). onProgress({ sent, total, speed }).
 */
export async function uploadVideo(mediaId, file, { replace = false, convert = false, onProgress, signal } = {}) {
  const start = await api('/admin/uploads', { method: 'POST', body: { mediaId, filename: file.name, size: file.size, replace, convert }, signal });
  const { id, chunkSize } = start;
  let offset = 0;
  const t0 = Date.now();
  try {
    while (offset < file.size) {
      if (signal?.aborted) throw new DOMException('Cancelado', 'AbortError');
      const end = Math.min(file.size, offset + chunkSize);
      let tries = 0;
      for (;;) {
        try {
          const headers = { 'Content-Type': 'application/octet-stream' };
          if (auth.token) headers.Authorization = `Bearer ${auth.token}`;
          const res = await fetch(`${BASE}/admin/uploads/${id}?offset=${offset}`, { method: 'PUT', headers, body: file.slice(offset, end), signal });
          const data = await res.json().catch(() => ({}));
          if (res.status === 413) throw Object.assign(new Error('O proxy recusou a parte (413). Aumenta o client_max_body_size do proxy da API para pelo menos 40M.'), { fatal: true });
          if (!res.ok) throw Object.assign(new Error(data.error || `Erro ${res.status}`), { fatal: res.status === 404 || res.status === 409 });
          offset = data.received;
          break;
        } catch (e) {
          if (e.name === 'AbortError' || e.fatal || ++tries >= 4) throw e;
          await new Promise((r) => setTimeout(r, 1500 * tries));
        }
      }
      const secs = (Date.now() - t0) / 1000;
      onProgress?.({ sent: offset, total: file.size, speed: secs > 0 ? offset / secs : 0 });
    }
    return await api(`/admin/uploads/${id}/complete`, { method: 'POST', signal });
  } catch (e) {
    api(`/admin/uploads/${id}`, { method: 'DELETE' }).catch(() => {});
    throw e;
  }
}

/** temporada/episódio a partir do nome do ficheiro (S01E02, 1x02, _s01_e02, Season 1 Episode 2…) */
export function parseEpisodeName(raw) {
  const s = String(raw || '').replace(/\.[^.]+$/, '');
  let m = s.match(/S(\d{1,2})[ ._-]*E(\d{1,3})/i);
  if (m) return { season: Number(m[1]), episode: Number(m[2]) };
  m = s.match(/(?:^|[^a-z0-9])(\d{1,2})x(\d{1,3})(?:[^0-9]|$)/i);
  if (m) return { season: Number(m[1]), episode: Number(m[2]) };
  const sm = s.match(/(?:season|temporada|temp|s)[ ._-]*(\d{1,2})(?![0-9])/i);
  const em = s.match(/(?:episode|epis[oó]dio|ep|e)[ ._-]*(\d{1,3})(?![0-9])/i);
  if (sm && em) return { season: Number(sm[1]), episode: Number(em[1]) };
  if (em) return { season: null, episode: Number(em[1]) };
  return { season: null, episode: null };
}
