import { Library, Network } from 'lucide-react';

/** temporada/episódio no nome de um torrent: S01E02, 1x02, "Season 1" / S01 (pack) */
export function parseEpisode(title = '') {
  const t = String(title);
  let m = t.match(/S(\d{1,2})[\s._-]?E(\d{1,3})/i) || t.match(/\b(\d{1,2})x(\d{2,3})\b/i);
  if (m) return { season: Number(m[1]), episode: Number(m[2]) };
  m = t.match(/\bS(\d{1,2})\b(?![\s._-]?E\d)/i) || t.match(/\b(?:Season|Temporada)[\s._-]?(\d{1,2})\b/i);
  if (m) return { season: Number(m[1]), episode: null, pack: true };
  return null;
}

const seasonsText = (seasons = {}) => Object.entries(seasons)
  .sort((a, b) => Number(a[0]) - Number(b[0]))
  .map(([s, eps]) => `T${s}: ${eps.length} ep`).join(' · ');

/** quem já tem um título: a tua biblioteca e/ou servidores da rede */
export function holders(item) {
  const out = [];
  if (item.library) out.push({ where: 'a tua biblioteca', local: true, ...item.library });
  else if (item.inLibrary) out.push({ where: 'a tua biblioteca', local: true, count: 1, seasons: {} });
  for (const n of item.network || []) out.push({ where: n.server, local: false, ...n });
  return out;
}

/**
 * Este torrent já existe? → texto do aviso, ou null.
 * Filme: qualquer cópia. Série: o mesmo episódio; pack de temporada → se já houver episódios dessa temporada.
 */
const places = (hs) => hs.map((h) => (h.local ? 'na tua biblioteca' : `em ${h.where}`)).join(' e ');

export function existsFor(item, torrent) {
  const hs = holders(item);
  if (!hs.length) return null;
  if (item.type !== 'series') return `Este filme já existe ${places(hs)}.`;
  const ep = parseEpisode(torrent?.title);
  if (!ep) return null;
  const who = hs.filter((h) => {
    const list = h.seasons?.[ep.season] || h.seasons?.[String(ep.season)];
    if (!list?.length) return false;
    return ep.pack ? true : list.includes(ep.episode);
  });
  if (!who.length) return null;
  const what = ep.pack ? `Já há episódios da temporada ${ep.season}` : `O episódio T${ep.season}E${String(ep.episode).padStart(2, '0')} já existe`;
  return `${what} ${places(who)}.`;
}

/** etiquetas "Na tua biblioteca" / "Na rede · Servidor" */
export function AvailabilityTags({ item }) {
  const hs = holders(item);
  if (!hs.length) return null;
  return (
    <>
      {hs.map((h) => (
        <span key={h.where} className={`tag ${h.local ? 'tag-success' : 'tag-info'}`} title={item.type === 'series' ? seasonsText(h.seasons) : ''}>
          {h.local ? <Library size={11} /> : <Network size={11} />}
          {h.local ? 'Na tua biblioteca' : `Na rede · ${h.where}`}
          {item.type === 'series' && h.count ? ` (${Object.keys(h.seasons || {}).length} T, ${h.count} ep)` : ''}
        </span>
      ))}
    </>
  );
}
