import { useEffect, useState } from 'react';
import { Search, Star, Check } from 'lucide-react';
import { api } from '../api.js';
import { Alert, Button, Input, Spin } from 'antd';

/**
 * Pesquisa no IMDb (endpoint de sugestões; OMDb opcional para rating/sinopse) e devolve o detalhe do título escolhido:
 * { imdbid, title, year, type, imdbrating, poster, plot, genre }
 */
export default function ImdbPicker({ initialQuery = '', initialYear, type, selectedId, onPick }) {
  const [q, setQ] = useState(initialQuery);
  const [year, setYear] = useState(initialYear || '');
  const [results, setResults] = useState(null);
  const [loading, setLoading] = useState(false);
  const [picking, setPicking] = useState(null);
  const [error, setError] = useState('');

  async function search(e) {
    e?.preventDefault();
    if (!q.trim()) return;
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ q: q.trim() });
      if (year) params.set('year', year);
      if (type) params.set('type', type);
      let r = await api(`/admin/imdb/search?${params}`);
      if (!r.length && year) {
        params.delete('year');
        r = await api(`/admin/imdb/search?${params}`);
      }
      setResults(r);
    } catch (err) {
      setError(err.message);
      setResults(null);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (initialQuery) search();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type]);

  async function pick(r) {
    setPicking(r.imdbid);
    try {
      onPick(await api(`/admin/imdb/${r.imdbid}`));
    } catch (err) {
      setError(err.message);
    } finally {
      setPicking(null);
    }
  }

  return (
    <div className="imdb-picker">
      <form className="imdb-search" onSubmit={search}>
        <Input className="grow" prefix={<Search size={15} className="muted" />} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Título no IMDb ou tt1234567" allowClear />
        <Input className="w-year" inputMode="numeric" value={year} onChange={(e) => setYear(e.target.value.replace(/\D/g, '').slice(0, 4))} placeholder="Ano" />
        <Button htmlType="submit" loading={loading}>Procurar</Button>
      </form>
      {error && <Alert className="antd-mb" type="warning" showIcon title={error} />}
      {results && (
        results.length === 0 ? <p className="muted small">Sem resultados.</p> : (
          <div className="imdb-results">
            {results.map((r) => (
              <button
                type="button"
                key={r.imdbid}
                className={`imdb-result ${selectedId === r.imdbid ? 'selected' : ''}`}
                onClick={() => pick(r)}
              >
                {r.poster ? <img src={r.poster} alt="" loading="lazy" /> : <div className="imdb-noimg">{r.title.slice(0, 1)}</div>}
                <div className="imdb-result-text">
                  <div className="imdb-title">{r.title}</div>
                  <div className="small muted ellipsis">{r.years || r.year || '—'} · {r.type === 'series' ? 'Série' : 'Filme'}{r.stars ? ` · ${r.stars}` : ''}</div>
                </div>
                {picking === r.imdbid ? <Spin size="small" /> : selectedId === r.imdbid ? <Check size={16} className="ok" /> : <Star size={14} className="muted" />}
              </button>
            ))}
          </div>
        )
      )}
    </div>
  );
}
