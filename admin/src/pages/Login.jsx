import { useState } from 'react';
import { Play, LogIn } from 'lucide-react';
import { api, auth } from '../api.js';
import { Spinner } from '../components/ui.jsx';
import { useSite } from '../App.jsx';

export default function Login({ onLogin }) {
  const { siteName } = useSite();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [remember, setRemember] = useState(true);
  const [loading, setLoading] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const { token, user } = await api('/auth/login', { method: 'POST', body: { username, password, remember } });
      if (user.role !== 'admin') throw new Error('Esta conta não tem acesso de administrador');
      auth.set(token, remember);
      onLogin(user);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="login">
      <div className="login-glow" />
      <form className="login-card" onSubmit={submit}>
        <div className="brand brand-lg">
          <div className="brand-mark"><Play size={16} fill="currentColor" /></div>
          <span className="brand-name">{siteName}</span>
        </div>
        <p className="muted">Painel de administração</p>
        <label className="field">
          <span className="field-label">Utilizador</span>
          <input className="input" value={username} onChange={(e) => setUsername(e.target.value)} autoFocus autoComplete="username" />
        </label>
        <label className="field">
          <span className="field-label">Palavra-passe</span>
          <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
        </label>
        <label className="check-inline">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
          <span>Lembrar sessão</span>
        </label>
        {error && <div className="alert alert-error">{error}</div>}
        <button className="btn btn-primary btn-block" disabled={loading || !username || !password}>
          {loading ? <Spinner /> : <LogIn size={16} />} Entrar
        </button>
      </form>
    </div>
  );
}
