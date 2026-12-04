import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, auth, deviceInfo } from '../api.js';

export default function Login({ site, onLogin, embedded }) {
  const navigate = useNavigate();
  const [mode, setMode] = useState('login');
  const [f, setF] = useState({ username: '', password: '', display_name: '' });
  const [remember, setRemember] = useState(true);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const r = await api(mode === 'login' ? '/auth/login' : '/auth/register', { method: 'POST', body: { ...f, remember, device: deviceInfo() } });
      auth.set(r.token, remember);
      onLogin(r.user, r);
      if (embedded) navigate('/');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="login-page">
      <div className="login-bg" />
      <header className="login-header"><span className="logo">{site.siteName}</span></header>
      <form className="login-box" onSubmit={submit}>
        <h1>{mode === 'login' ? 'Iniciar sessão' : 'Criar conta'}</h1>
        {site.apiError && <div className="login-error">{site.apiError}</div>}
        {mode === 'signup' && (
          <input className="login-input" placeholder="Nome" value={f.display_name} onChange={(e) => setF({ ...f, display_name: e.target.value })} />
        )}
        <input className="login-input" placeholder="Utilizador" autoComplete="username" value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} autoFocus />
        <input className="login-input" placeholder="Palavra-passe" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
        {error && <div className="login-error">{error}</div>}
        <label className="remember">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
          <span>Lembrar sessão</span>
        </label>
        <button className="btn btn-red btn-lg" disabled={loading || !f.username || !f.password}>{loading ? 'A entrar…' : mode === 'login' ? 'Entrar' : 'Criar conta'}</button>
        {site.allowSignup && (
          <p className="login-switch">
            {mode === 'login' ? <>Primeira vez aqui? <button type="button" onClick={() => setMode('signup')}>Cria uma conta.</button></>
              : <>Já tens conta? <button type="button" onClick={() => setMode('login')}>Inicia sessão.</button></>}
          </p>
        )}
        {!site.allowSignup && <p className="login-hint">Pede uma conta ao administrador.</p>}
      </form>
    </div>
  );
}
