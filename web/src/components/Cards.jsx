import { useRef, useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Play, Plus, Check, ChevronDown, ChevronLeft, ChevronRight, Star, X } from 'lucide-react';
import { imageUrl, rating, api } from '../api.js';
import { useStore } from '../store.jsx';

/** imagem com fallback elegante (título em letras grandes) */
export function Art({ id, title, className = '' }) {
  const [err, setErr] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const src = imageUrl(id);
  if (!src || err) {
    return <div className={`art art-fallback ${className}`}><span>{title}</span></div>;
  }
  // fica com o "brilho" de carregamento até a imagem chegar, depois aparece suavemente
  return (
    <img
      className={`art ${loaded ? 'art-in' : 'art-wait'} ${className}`}
      src={src} alt={title} loading="lazy" draggable={false}
      onLoad={() => setLoaded(true)} onError={() => setErr(true)}
      ref={(el) => { if (el?.complete && el.naturalWidth && !loaded) setLoaded(true); }}
    />
  );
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

export function Card({ card, rank, progress, onRemove, style }) {
  const { openDetail, listKeys, toggleList } = useStore();
  const play = usePlay();
  const inList = listKeys.has(card.key);
  const pct = progress ?? (card.duration ? (card.position / card.duration) * 100 : null);

  return (
    <div className={`card ${rank ? 'card-ranked' : ''}`} style={style}>
      {rank && <span className="rank-num">{rank}</span>}
      <div className="card-inner" onClick={() => openDetail(card)}>
        <Art id={card.image_id} title={card.title} />
        {card.kind === 'series' && <span className="card-flag">SÉRIE</span>}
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

/**
 * Arrastar com o rato para deslizar a fila (como no telemóvel), com inércia.
 * O toque já é nativo; aqui só tratamos rato/caneta. Um arrasto não abre a capa.
 */
function useDragScroll(ref, active) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let down = false, dragging = false, startX = 0, startLeft = 0;
    let lastX = 0, lastT = 0, vel = 0, raf = 0, suppressClick = false;

    const stopMomentum = () => { cancelAnimationFrame(raf); raf = 0; el.classList.remove('dragging'); };
    const onDown = (e) => {
      if (e.pointerType === 'touch' || e.button !== 0) return;
      stopMomentum();
      down = true; dragging = false;
      startX = lastX = e.clientX; startLeft = el.scrollLeft;
      lastT = performance.now(); vel = 0;
    };
    const onMove = (e) => {
      if (!down) return;
      const dx = e.clientX - startX;
      if (!dragging) {
        if (Math.abs(dx) < 6) return;
        dragging = true;
        el.classList.add('dragging');
        try { el.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      }
      e.preventDefault();
      el.scrollLeft = startLeft - dx;
      const now = performance.now();
      const dt = Math.max(1, now - lastT);
      vel = 0.8 * ((lastX - e.clientX) / dt) + 0.2 * vel; // px/ms
      lastX = e.clientX; lastT = now;
    };
    const onUp = (e) => {
      if (!down) return;
      down = false;
      if (!dragging) return;
      suppressClick = true;
      setTimeout(() => { suppressClick = false; }, 0);
      try { el.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
      if (performance.now() - lastT > 80) vel = 0;
      const glide = () => {
        if (Math.abs(vel) < 0.02) { el.classList.remove('dragging'); raf = 0; return; }
        el.scrollLeft += vel * 16;
        vel *= 0.94;
        raf = requestAnimationFrame(glide);
      };
      raf = requestAnimationFrame(glide);
    };
    const onClick = (e) => {
      if (suppressClick) { e.preventDefault(); e.stopPropagation(); suppressClick = false; }
    };
    const onWheel = () => stopMomentum();

    el.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    el.addEventListener('click', onClick, true);
    el.addEventListener('wheel', onWheel, { passive: true });
    el.addEventListener('dragstart', (e) => e.preventDefault());
    return () => {
      stopMomentum();
      el.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      el.removeEventListener('click', onClick, true);
      el.removeEventListener('wheel', onWheel);
    };
  }, [ref, active]);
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
  useDragScroll(ref, items?.length > 0);
  const shown = useReveal();

  const scroll = (dir) => {
    const el = ref.current;
    el.scrollBy({ left: dir * el.clientWidth * 0.85, behavior: 'smooth' });
  };

  if (!items?.length) return null;
  return (
    <section className={`row reveal ${shown.on ? 'on' : ''}`} ref={shown.ref}>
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

/** grelha "a carregar" (esqueletos com brilho) */
export function GridSkeleton({ n = 18 }) {
  return <div className="grid">{Array.from({ length: n }).map((_, i) => <div key={i} className="card"><div className="sk sk-card" style={{ animationDelay: `${(i % 6) * 80}ms` }} /></div>)}</div>;
}

/** a secção entra suavemente quando chega ao ecrã */
function useReveal() {
  const [on, setOn] = useState(false);
  const ref = useRef();
  useEffect(() => {
    const el = ref.current;
    if (!el || on) return undefined;
    if (!('IntersectionObserver' in window)) { setOn(true); return undefined; }
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { setOn(true); io.disconnect(); } }, { rootMargin: '0px 0px -60px 0px' });
    io.observe(el);
    return () => io.disconnect();
  });
  return { on, ref };
}

export function Grid({ items }) {
  return (
    <div className="grid grid-in">
      {items.map((c, i) => <Card key={c.key} card={c} style={i < 30 ? { animationDelay: `${i * 25}ms` } : undefined} />)}
    </div>
  );
}
