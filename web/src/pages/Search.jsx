import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { Grid, GridSkeleton } from '../components/Cards.jsx';
import { useStore } from '../store.jsx';

export default function Search() {
  const [params] = useSearchParams();
  const q = params.get('q') || '';
  const { user } = useStore();
  const [items, setItems] = useState(null);

  useEffect(() => {
    if (!q) return setItems([]);
    setItems(null);
    api(`/search?q=${encodeURIComponent(q)}`).then(setItems).catch(() => setItems([]));
  }, [q]);

  return (
    <main className="page">
      <div className="page-top"><h1 className="muted-h">Resultados para <span>“{q}”</span></h1></div>
      {!items ? <GridSkeleton /> : items.length === 0 ? (
        <div className="page-msg">
          <p>Não encontrámos nada para “{q}”.</p>
          {user && <Link className="btn btn-red" to={`/pedidos?q=${encodeURIComponent(q)}`}>Pedir este título</Link>}
        </div>
      ) : <Grid items={items} />}
    </main>
  );
}
