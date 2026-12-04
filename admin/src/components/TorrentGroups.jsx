import { useState } from 'react';
import { Check, Copy, Download, Magnet, Users, ChevronDown, ChevronUp, Database, Star } from 'lucide-react';
import { useToast } from './ui.jsx';

/** agrupa por repositório: YTS.mx primeiro, depois pelo maior número de seeds */
export function groupTorrents(list = []) {
  const map = new Map();
  for (const t of list) {
    const k = t.source || 'Outro';
    if (!map.has(k)) map.set(k, { source: k, yts: t.repo === 'yts' || /^yts/i.test(k), torrents: [], best: -1 });
    const g = map.get(k);
    g.torrents.push(t);
    g.best = Math.max(g.best, t.seeds ?? -1);
  }
  const groups = [...map.values()];
  groups.forEach((g) => g.torrents.sort((a, b) => (b.seeds ?? -1) - (a.seeds ?? -1)));
  return groups.sort((a, b) => (a.yts ? 0 : 1) - (b.yts ? 0 : 1) || b.best - a.best);
}

const PER_GROUP = 5;

export default function TorrentGroups({ torrents, onDownload, showCopy = true, existsFor }) {
  const groups = groupTorrents(torrents);
  return (
    <div className="tgroups">
      {groups.map((g, i) => <Group key={g.source} g={g} first={i === 0} onDownload={onDownload} showCopy={showCopy} existsFor={existsFor} />)}
    </div>
  );
}

function Group({ g, onDownload, showCopy, existsFor }) {
  const toast = useToast();
  const [open, setOpen] = useState(true);
  const [all, setAll] = useState(false);
  const shown = all ? g.torrents : g.torrents.slice(0, PER_GROUP);
  const copy = (t) => navigator.clipboard?.writeText(t.magnet).then(() => toast('Magnet copiado', 'info')).catch(() => {});
  return (
    <section className={`tgroup ${g.yts ? 'tgroup-yts' : ''}`}>
      <button className="tgroup-head" onClick={() => setOpen((v) => !v)}>
        <Database size={14} />
        <b>{g.source}</b>
        {g.yts && <span className="tag tag-accent"><Star size={10} fill="currentColor" />prioritário</span>}
        <span className="muted small">{g.torrents.length} torrent{g.torrents.length === 1 ? '' : 's'}{g.best >= 0 ? ` · até ${g.best} seeds` : ''}</span>
        <span className="grow" />
        {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
      </button>
      {open && (
        <div className="torrent-list">
          {shown.map((t, i) => (
            <div key={(t.hash || t.title) + i} className="torrent-row">
              {t.quality ? <span className="q-badge">{t.quality}</span> : <span className="q-badge q-none">—</span>}
              <span className="grow ellipsis small" title={t.title}>{t.title}{t.codec ? ` · ${t.codec}` : ''}{t.kind ? ` · ${t.kind}` : ''}</span>
              {existsFor?.(t) && <span className="tag tag-warn nowrap" title={existsFor(t)}>Já existe</span>}
              <span className="mono small muted nowrap">{t.sizeText}</span>
              <span className={`mono small nowrap ${t.seeds > 10 ? 'ok' : t.seeds > 0 ? '' : 'err'}`} title="seeds"><Users size={12} />{t.seeds >= 0 ? t.seeds : '?'}</span>
              {showCopy && t.magnet && <button className="icon-btn" onClick={() => copy(t)} title="Copiar magnet"><Copy size={14} /></button>}
              {t.inClient
                ? <span className="pill pill-success"><Check size={12} />No uTorrent</span>
                : <button className="btn btn-sm btn-primary" onClick={() => onDownload(t)}>{t.magnet ? <Magnet size={13} /> : <Download size={13} />}Descarregar</button>}
            </div>
          ))}
          {g.torrents.length > PER_GROUP && (
            <button className="btn btn-sm btn-ghost tgroup-more" onClick={() => setAll((v) => !v)}>
              {all ? <><ChevronUp size={14} />Mostrar menos</> : <><ChevronDown size={14} />Mais {g.torrents.length - PER_GROUP} de {g.source}</>}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
