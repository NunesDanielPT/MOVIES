import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Play, Info, Star, Plus, Check, Film, Inbox, ChevronRight } from 'lucide-react';
import { api, imageUrl, rating } from '../api.js';
import { useStore } from '../store.jsx';
import { Row, usePlay } from '../components/Cards.jsx';
import Avatar from '../components/Avatar.jsx';

export default function Home() {
  const { user } = useStore();
  const [home, setHome] = useState(null);
  const [cont, setCont] = useState([]);
  const [list, setList] = useState([]);
  const [error, setError] = useState('');

  useEffect(() => {
    api('/home').then((h) => (h && Array.isArray(h.rows) ? setHome(h) : setError('Resposta inválida da API'))).catch((e) => setError(e.message));
    if (user) {
      api('/me/continue').then((x) => Array.isArray(x) && setCont(x)).catch(() => {});
      api('/me/list').then((x) => Array.isArray(x) && setList(x)).catch(() => {});
    }
  }, [user]);

  async function removeContinue(card) {
    await api(`/me/continue/${card.id}`, { method: 'DELETE' }).catch(() => {});
    setCont((c) => c.filter((x) => x.key !== card.key));
  }

  if (error) return <div className="page-msg">{error}</div>;
  if (!home) return <HomeSkeleton />;

  const empty = !home.rows.length;
  // "Sugeridos para ti" e "Adicionados recentemente" aparecem antes de "A minha lista"
  const recentAt = home.rows.findIndex((r) => r.key === 'recent');
  const split = recentAt >= 0 ? recentAt + 1 : 1;

  return (
    <main className="home">
      {home.hero.length > 0 ? <Hero items={home.hero} /> : <div className="hero-spacer" />}
      <div className="rows">
        {empty && (
          <div className="page-msg">
            <Film size={42} />
            <h2>A biblioteca ainda está vazia</h2>
            <p>Os títulos aparecem aqui assim que forem adicionados no painel de administração.</p>
          </div>
        )}
        {user && <Welcome user={user} welcome={home.welcome} returning={cont.length > 0} />}
        <Row title={`Continuar a ver${user ? ` como ${user.display_name}` : ''}`} items={cont} onRemove={removeContinue} />
        {home.rows.slice(0, split).map((r) => <Row key={r.key} {...r} />)}
        <Row title="A minha lista" items={list} link="/lista" />
        {home.rows.slice(split).map((r) => <Row key={r.key} {...r} />)}
        {user && !empty && (
          <Link to="/pedidos" className="request-cta">
            <Inbox size={26} />
            <div><b>Não encontras o que procuras?</b><span>Pede o filme ou a série que queres ver — o administrador é avisado.</span></div>
            <span className="btn btn-red">Fazer um pedido<ChevronRight size={18} /></span>
          </Link>
        )}
      </div>
    </main>
  );
}

/** "Bem-vindo, Nome" + lembrete de que pode pedir títulos */
function Welcome({ user, welcome, returning }) {
  const g = welcome?.topGenres || [];
  const likes = g.length ? `Pelo que tens visto, gostas de ${g.length > 1 ? `${g.slice(0, -1).join(', ')} e ${g[g.length - 1]}` : g[0]} — tens sugestões a pensar nisso.` : 'Vê o que acabou de chegar e as nossas sugestões. Quanto mais vires, melhores ficam.';
  return (
    <section className="welcome">
      <Avatar user={user} className="avatar-lg" />
      <div className="welcome-text">
        <h2>{returning ? 'Bem-vindo de volta' : 'Bem-vindo'}, {user.display_name}</h2>
        <p>{likes}</p>
      </div>
      <Link to="/pedidos" className="welcome-req"><Inbox size={18} /><span>Falta algum filme ou série? <b>Pede aqui</b></span><ChevronRight size={16} /></Link>
    </section>
  );
}

function Hero({ items }) {
  const { openDetail, listKeys, toggleList } = useStore();
  const play = usePlay();
  const [i, setI] = useState(0);
  const item = items[i];

  useEffect(() => {
    if (items.length < 2) return;
    const id = setInterval(() => setI((x) => (x + 1) % items.length), 9000);
    return () => clearInterval(id);
  }, [items.length]);

  const inList = listKeys.has(item.key);

  return (
    <section className="hero">
      {items.map((it, j) => (
        <div key={it.key} className={`hero-bg ${j === i ? 'on' : ''}`} style={{ backgroundImage: `url(${imageUrl(it.image_id)})` }} />
      ))}
      <div className="hero-shade" />
      <div className="hero-content" key={item.key}>
        <div className="hero-kicker">{item.kind === 'series' ? 'SÉRIE' : 'FILME'}</div>
        <h1 className="hero-title">{item.title}</h1>
        <div className="hero-meta">
          {rating(item.imdbrating) && <span className="imdb"><Star size={14} fill="currentColor" />{rating(item.imdbrating)}</span>}
          {item.year && <span>{item.year}</span>}
          {item.kind === 'series' && item.seasons && <span>{item.seasons} {item.seasons === 1 ? 'temporada' : 'temporadas'}</span>}
          {item.genre && <span className="muted">{item.genre}</span>}
        </div>
        {item.plot && <p className="hero-plot">{item.plot}</p>}
        <div className="hero-actions">
          <button className="btn btn-white btn-lg" onClick={() => play(item)}><Play size={22} fill="currentColor" />Ver</button>
          <button className="btn btn-glass btn-lg" onClick={() => openDetail(item)}><Info size={22} />Mais informações</button>
          <button className="round round-lg" onClick={() => toggleList(item.key)} title="A minha lista">{inList ? <Check size={20} /> : <Plus size={20} />}</button>
        </div>
      </div>
      <img className="hero-poster" src={imageUrl(item.image_id)} alt="" key={`p-${item.key}`} />
      {items.length > 1 && (
        <div className="hero-dots">
          {items.map((it, j) => <button key={it.key} className={j === i ? 'on' : ''} onClick={() => setI(j)} aria-label={it.title} />)}
        </div>
      )}
    </section>
  );
}

function HomeSkeleton() {
  return (
    <main className="home">
      <div className="hero skeleton-hero" />
      <div className="rows">
        {[0, 1, 2].map((r) => (
          <section className="row" key={r}>
            <div className="sk sk-title" />
            <div className="row-track">{Array.from({ length: 8 }).map((_, i) => <div key={i} className="card"><div className="sk sk-card" /></div>)}</div>
          </section>
        ))}
      </div>
    </main>
  );
}
