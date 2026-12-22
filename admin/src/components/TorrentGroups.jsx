import { useState } from 'react';
import { Check, Copy, Download, Magnet, Users, ChevronDown, ChevronUp, Database, Star } from 'lucide-react';
import { Button, Tag, Tooltip } from 'antd';
import { useToast } from '../antd.jsx';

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
        {g.yts && <Tag color="red" className="antd-tag-icon antd-mb-0"><Star size={10} fill="currentColor" />prioritário</Tag>}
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
              {existsFor?.(t) && <Tooltip title={existsFor(t)}><Tag color="warning" className="nowrap antd-mb-0">Já existe</Tag></Tooltip>}
              <span className="mono small muted nowrap">{t.sizeText}</span>
              <span className={`mono small nowrap ${t.seeds > 10 ? 'ok' : t.seeds > 0 ? '' : 'err'}`} title="seeds"><Users size={12} />{t.seeds >= 0 ? t.seeds : '?'}</span>
              {showCopy && t.magnet && <Tooltip title="Copiar magnet"><Button size="small" type="text" onClick={() => copy(t)} icon={<Copy size={14} />} aria-label="Copiar magnet" /></Tooltip>}
              {t.inClient
                ? <Tag color="success" className="antd-tag-icon antd-mb-0"><Check size={12} />No uTorrent</Tag>
                : <Button size="small" type="primary" onClick={() => onDownload(t)} icon={t.magnet ? <Magnet size={13} /> : <Download size={13} />}>Descarregar</Button>}
            </div>
          ))}
          {g.torrents.length > PER_GROUP && (
            <Button size="small" type="text" className="tgroup-more" onClick={() => setAll((v) => !v)} icon={all ? <ChevronUp size={14} /> : <ChevronDown size={14} />}>
              {all ? 'Mostrar menos' : `Mais ${g.torrents.length - PER_GROUP} de ${g.source}`}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
