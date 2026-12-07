import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { Search, X, ChevronDown, LogOut, Shield, Inbox, LogIn, UserCog, Activity } from 'lucide-react';
import AccountModal from './AccountModal.jsx';
import { useStore } from '../store.jsx';
import { ADMIN_URL } from '../api.js';

export default function Navbar() {
  const { site, user, onLogout } = useStore();
  const navigate = useNavigate();
  const loc = useLocation();
  const [solid, setSolid] = useState(false);
  const [open, setOpen] = useState(loc.pathname === '/pesquisa');
  const [q, setQ] = useState(new URLSearchParams(loc.search).get('q') || '');
  const [menu, setMenu] = useState(false);
  const [account, setAccount] = useState(false);
  const inputRef = useRef();

  useEffect(() => {
    const onScroll = () => setSolid(window.scrollY > 40);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
  }, [open]);

  // pesquisa enquanto escreves
  useEffect(() => {
    if (!open) return;
    const id = setTimeout(() => {
      if (q.trim()) navigate(`/pesquisa?q=${encodeURIComponent(q.trim())}`, { replace: loc.pathname === '/pesquisa' });
      else if (loc.pathname === '/pesquisa') navigate('/', { replace: true });
    }, 300);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  return (
    <header className={`navbar ${solid ? 'solid' : ''}`}>
      <Link to="/" className="logo">{site.siteName}</Link>
      <nav className="nav-links">
        <NavLink to="/" end>Início</NavLink>
        <NavLink to="/series">Séries</NavLink>
        <NavLink to="/filmes">Filmes</NavLink>
        {user && <NavLink to="/lista">A minha lista</NavLink>}
        {user && <NavLink to="/pedidos">Pedidos</NavLink>}
      </nav>

      <div className="nav-right">
        <div className={`nav-search ${open ? 'open' : ''}`}>
          <button className="nav-icon" onClick={() => setOpen(true)} aria-label="Pesquisar"><Search size={20} /></button>
          <input
            ref={inputRef}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onBlur={() => !q && setOpen(false)}
            placeholder="Títulos, géneros…"
          />
          {open && q && <button className="nav-icon" onClick={() => { setQ(''); inputRef.current?.focus(); }}><X size={16} /></button>}
        </div>

        {user ? (
          <div className="profile" onMouseEnter={() => setMenu(true)} onMouseLeave={() => setMenu(false)}>
            <button className="profile-btn" onClick={() => setMenu((m) => !m)}>
              <span className="avatar" style={{ background: user.color }}>{user.display_name.slice(0, 1).toUpperCase()}</span>
              <ChevronDown size={14} className={menu ? 'flip' : ''} />
            </button>
            {menu && (
              <div className="profile-menu">
                <div className="profile-menu-head">
                  <span className="avatar" style={{ background: user.color }}>{user.display_name.slice(0, 1).toUpperCase()}</span>
                  <div><b>{user.display_name}</b><div className="muted small">@{user.username}</div></div>
                </div>
                <button onClick={() => { setMenu(false); setAccount(true); }}><UserCog size={16} />A minha conta</button>
                <Link to="/pedidos" onClick={() => setMenu(false)}><Inbox size={16} />Pedir um título</Link>
                <Link to="/rede" onClick={() => setMenu(false)}><Activity size={16} />Teste de rede</Link>
                {user.role === 'admin' && <a href={ADMIN_URL}><Shield size={16} />Administração</a>}
                <button onClick={onLogout}><LogOut size={16} />Terminar sessão</button>
              </div>
            )}
          </div>
        ) : (
          <Link className="btn btn-red btn-sm" to="/entrar"><LogIn size={15} />Entrar</Link>
        )}
      </div>
      {account && <AccountModal onClose={() => setAccount(false)} />}
    </header>
  );
}
