import { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { api } from '../api.js';
import { useStore } from '../store.jsx';
import { Grid, GridSkeleton } from '../components/Cards.jsx';

export default function MyList() {
  const { listKeys } = useStore();
  const [items, setItems] = useState(null);

  useEffect(() => { api('/me/list').then(setItems).catch(() => setItems([])); }, []);

  const shown = (items || []).filter((c) => listKeys.has(c.key));

  return (
    <main className="page">
      <div className="page-top"><h1>A minha lista</h1></div>
      {!items ? <GridSkeleton /> : shown.length === 0 ? (
        <div className="page-msg">
          <div className="round round-lg"><Plus size={22} /></div>
          <h2>A tua lista está vazia</h2>
          <p>Usa o botão + em qualquer filme ou série para os guardares aqui.</p>
        </div>
      ) : <Grid items={shown} />}
    </main>
  );
}
