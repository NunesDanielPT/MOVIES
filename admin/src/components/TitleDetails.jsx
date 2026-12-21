import { useEffect, useState } from 'react';
import { Alert, Button, Modal, Spin, Tag } from 'antd';
import { Star, Clock, Magnet, ExternalLink, Play, Film, Tv } from 'lucide-react';
import { api } from '../api.js';
import { Poster } from './ui.jsx';
import { AvailabilityTags } from './Availability.jsx';

const fmtRuntime = (m) => (m ? (m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min` : `${m} min`) : null);
const fmtVotes = (v) => (v >= 1e6 ? `${(v / 1e6).toFixed(1).replace('.', ',')} M` : v >= 1e3 ? `${Math.round(v / 1e3)} mil` : String(v));

function trailerUrl(t) {
  if (!t) return null;
  if (t.type === 'youtube') return `https://www.youtube.com/watch?v=${t.key}`;
  return t.id ? `https://www.imdb.com/video/${t.id}/` : t.url;
}

/**
 * Procurar → resumo de um título do IMDb (poster grande, sinopse, elenco…).
 * Usa a mesma ficha que as apps (GET /api/title/:imdbid, cache no servidor).
 */
export default function TitleDetails({ item, onClose, onTorrents }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!item) return undefined;
    let alive = true;
    setD(null);
    setError('');
    api(`/title/${item.imdbid}?type=${item.type || ''}`)
      .then((r) => alive && setD(r))
      .catch((e) => alive && setError(e.message));
    return () => { alive = false; };
  }, [item?.imdbid]); // eslint-disable-line react-hooks/exhaustive-deps

  const isSeries = item?.type === 'series';
  const title = d?.title || item?.title;
  const rating = d?.rating ?? (item?.imdbrating ? String(item.imdbrating).split('/')[0] : null);
  const genres = d?.genres?.length ? d.genres : (item?.genre ? item.genre.split(',').map((g) => g.trim()) : []);
  const plot = d?.plotLocal || d?.plot || item?.plot;
  const people = isSeries ? d?.creators : d?.directors;
  const trailer = trailerUrl(d?.trailer);

  return (
    <Modal open={!!item} onCancel={onClose} width={900} destroyOnHidden className="title-details-modal" footer={null}
      title={null}>
      {item && (
        <div className="td">
          {d?.backdrop && <div className="td-backdrop" style={{ backgroundImage: `url(${d.backdrop})` }} />}
          <div className="td-grid">
            <div className="td-poster"><Poster src={d?.poster || item.poster} alt={title} /></div>
            <div className="td-body">
              <h2 className="td-title">{title}</h2>
              {d?.originalTitle && <div className="small muted">{d.originalTitle}</div>}
              {d?.tagline && <div className="td-tagline">{d.tagline}</div>}
              <div className="td-meta">
                <Tag className="antd-tag-icon antd-mb-0">{isSeries ? <Tv size={12} /> : <Film size={12} />}{isSeries ? 'Série' : 'Filme'}</Tag>
                {(d?.years || item.years || item.year) && <span>{d?.years || item.years || item.year}</span>}
                {d?.runtime && <span className="td-ico"><Clock size={13} />{fmtRuntime(d.runtime)}</span>}
                {d?.certificate && <span className="td-cert">{d.certificate}</span>}
                {rating && <span className="imdb-r td-ico"><Star size={13} fill="currentColor" />{String(rating).replace('.', ',')}{d?.votes ? <span className="muted"> · {fmtVotes(d.votes)} votos</span> : null}</span>}
              </div>
              {genres.length > 0 && <div className="td-genres">{genres.map((g) => <Tag key={g} className="antd-mb-0">{g}</Tag>)}</div>}
              <div className="td-avail"><AvailabilityTags item={item} /></div>

              {!d && !error && <div className="small muted td-loading"><Spin size="small" />A carregar os detalhes do IMDb…</div>}
              {error && <Alert type="warning" showIcon title={`Sem detalhes do IMDb: ${error}`} />}
              {d?.error && !d.title && <Alert type="warning" showIcon title={`Sem detalhes do IMDb: ${d.error}`} />}

              {plot && <p className="td-plot">{plot}</p>}
              {people?.length > 0 && <div className="td-line"><span className="muted">{isSeries ? 'Criação' : 'Realização'}</span>{people.slice(0, 3).join(', ')}</div>}
              {d?.writers?.length > 0 && <div className="td-line"><span className="muted">Argumento</span>{d.writers.slice(0, 3).join(', ')}</div>}
              {isSeries && d?.episodes?.length > 0 && (
                <div className="td-line"><span className="muted">Episódios</span>{new Set(d.episodes.map((e) => e.season)).size} temporada(s) · {d.episodes.length} episódio(s)</div>
              )}

              <div className="td-actions">
                <Button type="primary" icon={<Magnet size={15} />} onClick={() => onTorrents(item)}>Procurar torrents</Button>
                {trailer && <Button icon={<Play size={15} />} href={trailer} target="_blank" rel="noreferrer">Trailer</Button>}
                <Button icon={<ExternalLink size={15} />} href={`https://www.imdb.com/title/${item.imdbid}/`} target="_blank" rel="noreferrer">IMDb</Button>
              </div>
            </div>
          </div>

          {d?.cast?.length > 0 && (
            <div className="td-cast-wrap">
              <div className="td-section">Elenco</div>
              <div className="td-cast">
                {d.cast.slice(0, 16).map((c) => (
                  <div key={c.name} className="td-person" title={c.character ? `${c.name} — ${c.character}` : c.name}>
                    {c.photo ? <img src={c.photo} alt={c.name} loading="lazy" /> : <div className="td-person-empty">{c.name.slice(0, 1)}</div>}
                    <div className="td-person-name">{c.name}</div>
                    {c.character && <div className="td-person-char">{c.character}</div>}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
