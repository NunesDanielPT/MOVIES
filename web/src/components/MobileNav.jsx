import { NavLink } from 'react-router-dom';
import { Home, Tv, Film, Plus, Inbox, LogIn } from 'lucide-react';
import { useStore } from '../store.jsx';

/** barra de navegação inferior para telemóvel (o menu de cima não cabe) */
export default function MobileNav() {
  const { user } = useStore();
  return (
    <nav className="mobile-nav" aria-label="Navegação">
      <NavLink to="/" end><Home size={22} /><span>Início</span></NavLink>
      <NavLink to="/series"><Tv size={22} /><span>Séries</span></NavLink>
      <NavLink to="/filmes"><Film size={22} /><span>Filmes</span></NavLink>
      {user ? (
        <>
          <NavLink to="/lista"><Plus size={22} /><span>Lista</span></NavLink>
          <NavLink to="/pedidos"><Inbox size={22} /><span>Pedidos</span></NavLink>
        </>
      ) : (
        <NavLink to="/entrar"><LogIn size={22} /><span>Entrar</span></NavLink>
      )}
    </nav>
  );
}
