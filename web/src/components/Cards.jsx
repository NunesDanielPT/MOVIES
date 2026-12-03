import { useRef, useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Play, Plus, Check, ChevronDown, ChevronLeft, ChevronRight, Star, X } from 'lucide-react';
import { imageUrl, rating, api } from '../api.js';
import { useStore } from '../store.jsx';

/** imagem com fallback elegante (título em letras grandes) */
export function Art({ id, title, className = '' }) {
  const [err, setErr] = useState(false);
  const src = imageUrl(id);
  if (!src || err) {
    return <div className={`art art-fallback ${className}`}><span>{title}</span></div>;
  }
  return <img className={`art ${className}`} src={src} alt={title} loading="lazy" onError={() => setErr(true)} />;
}

/** abre o player certo para um cartão (filme → filme; série → 1.º episódio / episódio em curso) */
export function usePlay() {
  const navigate = useNavigate();
  return async (card) => {
    if (card.kind === 'movie' || card.kind === 'episode') return navigate(`/ver/${card.id}`);
    if (card.first_id) return navigate(`/ver/${card.first_id}`);
    const s = await api(`/series/${encodeURIComponent(card.series_key || card.name)}`);
    navigate(`/ver/${s.seasons[0].episodes[0].id}`);
  };
}

export function Card({ card, rank, progress, onRemove }) {
  const { openDetail, listKeys, toggleList } = useStore();
  const play = usePlay();
  const inList = listKeys.has(card.key);
  const pct = progress ?? (card.duration ? (card.position / card.duration) * 100 : null);

  return (
    <div className={`card ${rank ? 'card-ranked' : ''}`}>
      {rank && <span className="rank-num">{rank}</span>}
      <div className="card-inner" onClick={() => openDetail(card)}>
        <Art id={card.image_id} title={card.title} />
        {card.kind === 'series' && <span className="card-flag">SÉRIE</span>}
        {card.peer && <span className="card-peer" title={`Na rede: ${card.peer}`}>{card.peer}</span>}
        {pct != null && <div className="card-progress"><div style={{ width: `${Math.min(100, pct)}%` }} /></div>}
        <div className="card-hover">
          <div className="card-actions">
            <button className="round round-white" onClick={(e) => { e.stopPropagation(); play(card); }} title="Ver"><Play size={16} fill="currentColor" /></button>
            {card.kind !== 'episode' && (
              <button className="round" onClick={(e) => { e.stopPropagation(); toggleList(card.key); }} title={inList ? 'Remover da lista' : 'Adicionar à lista'}>
                {inList ? <Check size={16} /> : <Plus size={16} />}
              </button>
            )}
            {onRemove && <button className="round" onClick={(e) => { e.stopPropagation(); onRemove(card); }} title="Remover de Continuar a ver"><X size={16} /></button>}
            <button className="round ml-auto" onClick={(e) => { e.stopPropagation(); openDetail(card); }} title="Mais informações"><ChevronDown size={16} /></button>
          </div>
          <div className="card-title">{card.title}</div>
          <div className="card-meta">
            {rating(card.imdbrating) && <span className="imdb"><Star size={11} fill="currentColor" />{rating(card.imdbrating)}</span>}
            {card.kind === 'episode' ? <span>T{card.season}:E{card.episode}</span> : card.year && <span>{card.year}</span>}
            {card.kind === 'series' && card.seasons && <span>{card.seasons} {card.seasons === 1 ? 'temporada' : 'temporadas'}</span>}
          </div>
          {card.genre && <div className="card-genres">{card.genre.split(',').slice(0, 3).map((g) => g.trim()).join(' • ')}</div>}
        </div>
      </div>
    </div>
  );
}

export function Row({ title, items, ranked, link, onRemove }) {
  const ref = useRef();
  const [edges, setEdges] = useState({ left: false, right: true });

  const update = () => {
    const el = ref.current;
    if (!el) return;
    setEdges({ left: el.scrollLeft > 10, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 10 });
  };
  useEffect(update, [items]);

  const scroll = (dir) => {
    const el = ref.current;
    el.scrollBy({ left: dir * el.clientWidth * 0.85, behavior: 'smooth' });
  };

  if (!items?.length) return null;
  return (
    <section className="row">
      <h2 className="row-title">
        {link ? <Link to={link}>{title}<span className="row-more">Ver tudo <ChevronRight size={14} /></span></Link> : title}
      </h2>
      <div className="row-wrap">
        {edges.left && <button className="row-arrow left" onClick={() => scroll(-1)} aria-label="Anterior"><ChevronLeft size={34} /></button>}
        <div className={`row-track ${ranked ? 'ranked' : ''}`} ref={ref} onScroll={update}>
          {items.map((c, i) => <Card key={c.key + i} card={c} rank={ranked ? i + 1 : null} onRemove={onRemove} />)}
        </div>
        {edges.right && <button className="row-arrow right" onClick={() => scroll(1)} aria-label="Seguinte"><ChevronRight size={34} /></button>}
      </div>
    </section>
  );
}

export function Grid({ items }) {
  return (
    <div className="grid">
      {items.map((c) => <Card key={c.key} card={c} />)}
    </div>
  );
}
