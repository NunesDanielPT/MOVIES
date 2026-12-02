import { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { Grid } from '../components/Cards.jsx';

export default function Browse({ type }) {
  const [items, setItems] = useState(null);
  const [sort, setSort] = useState('recent');
  const [genre, setGenre] = useState('');

  useEffect(() => {
    setItems(null);
    api(`/browse?type=${type}&sort=${sort}`).then(setItems).catch(() => setItems([]));
  }, [type, sort]);

  useEffect(() => { setGenre(''); }, [type]);

  const genres = useMemo(() => {
    const count = {};
    (items || []).forEach((c) => (c.genre || '').split(',').map((g) => g.trim()).filter(Boolean).forEach((g) => { count[g] = (count[g] || 0) + 1; }));
    return Object.entries(count).sort((a, b) => b[1] - a[1]).map(([g]) => g);
  }, [items]);

  const shown = (items || []).filter((c) => !genre || (c.genre || '').includes(genre));

  return (
    <main className="page">
      <div className="page-top">
        <h1>{type === 'series' ? 'Séries' : 'Filmes'}</h1>
        <select className="select" value={genre} onChange={(e) => setGenre(e.target.value)}>
          <option value="">Todos os géneros</option>
          {genres.map((g) => <option key={g} value={g}>{g}</option>)}
        </select>
        <select className="select ml-auto" value={sort} onChange={(e) => setSort(e.target.value)}>
          <option value="recent">Adicionados recentemente</option>
          <option value="name">A–Z</option>
          <option value="year">Ano de lançamento</option>
          <option value="hits">Mais vistos</option>
          {type === 'movies' && <option value="rating">Rating IMDb</option>}
        </select>
      </div>
      {!items ? <div className="grid">{Array.from({ length: 18 }).map((_, i) => <div key={i} className="card"><div className="sk sk-card" /></div>)}</div>
        : shown.length === 0 ? <div className="page-msg"><p>Nada por aqui ainda.</p></div>
          : <Grid items={shown} />}
    </main>
  );
}
