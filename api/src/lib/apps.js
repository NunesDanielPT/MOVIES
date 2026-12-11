/**
 * Links das apps Android (telemóvel e TV) — sempre a última versão publicada pelo CI
 * (releases "mobile-latest" e "tv-latest" do repositório). A data/tamanho vêm da API do GitHub (cache 1 h).
 * APPS_REPO muda o repositório (ex.: um fork); APP_MOBILE_URL / APP_TV_URL forçam outros links.
 */
import axios from 'axios';

const REPO = process.env.APPS_REPO || 'NunesDanielPT/MOVIES';
const APPS = [
  { key: 'mobile', tag: 'mobile-latest', file: 'MOVIESFLIX.apk', label: 'Android (telemóvel)', env: 'APP_MOBILE_URL' },
  { key: 'tv', tag: 'tv-latest', file: 'MOVIESFLIX-TV.apk', label: 'Android TV', env: 'APP_TV_URL' },
];
let cache = { at: 0, data: null };

export async function appsInfo() {
  if (cache.data && Date.now() - cache.at < 3600e3) return cache.data;
  const data = await Promise.all(APPS.map(async (a) => {
    const url = process.env[a.env] || `https://github.com/${REPO}/releases/download/${a.tag}/${a.file}`;
    let date = null, size = null;
    if (!process.env[a.env]) {
      try {
        const { data: rel } = await axios.get(`https://api.github.com/repos/${REPO}/releases/tags/${a.tag}`, { timeout: 6000, headers: { 'User-Agent': 'MOVIESFLIX', Accept: 'application/vnd.github+json' } });
        const asset = (rel.assets || []).find((x) => x.name === a.file) || rel.assets?.[0];
        date = asset?.updated_at || rel.published_at || null;
        size = asset?.size || null;
      } catch { /* sem internet/limite do GitHub: fica só o link */ }
    }
    return { key: a.key, label: a.label, url, date, size };
  }));
  cache = { at: Date.now(), data };
  return data;
}
