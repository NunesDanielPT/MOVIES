import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, User, KeyRound, MonitorSmartphone, Check, Monitor, Smartphone, Tv, Shield, LogOut, Camera, Trash2 } from 'lucide-react';
import { api, auth } from '../api.js';
import { useStore } from '../store.jsx';
import Avatar from './Avatar.jsx';

const COLORS = ['#e50914', '#f97316', '#f5a623', '#eab308', '#2bb673', '#14b8a6', '#06b6d4', '#3b82f6', '#6366f1', '#a855f7', '#ec4899', '#64748b'];
const KIND = { web: Monitor, android: Smartphone, tv: Tv, admin: Shield };

function ago(iso) {
  if (!iso) return '—';
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 90) return 'agora';
  if (s < 3600) return `há ${Math.round(s / 60)} min`;
  if (s < 86400) return `há ${Math.round(s / 3600)} h`;
  return `há ${Math.round(s / 86400)} dias`;
}

/** reduz/corta ao centro para um quadrado de 256 px (JPEG) — a fotografia fica leve */
function squareJpeg(file, size = 256) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const side = Math.min(img.naturalWidth, img.naturalHeight);
      const c = document.createElement('canvas');
      c.width = size; c.height = size;
      const g = c.getContext('2d');
      g.imageSmoothingQuality = 'high';
      g.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, size, size);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.86));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Não foi possível ler essa imagem')); };
    img.src = url;
  });
}

/** A minha conta: nome, cor do perfil, palavra-passe e dispositivos */
export default function AccountModal({ onClose }) {
  const { user, setUser, notify } = useStore();
  const [tab, setTab] = useState('profile');

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return createPortal(
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="account" role="dialog" aria-label="A minha conta">
        <button className="detail-close" onClick={onClose} aria-label="Fechar"><X size={20} /></button>
        <h2>A minha conta</h2>
        <div className="account-tabs">
          <button className={tab === 'profile' ? 'active' : ''} onClick={() => setTab('profile')}><User size={16} />Perfil</button>
          <button className={tab === 'password' ? 'active' : ''} onClick={() => setTab('password')}><KeyRound size={16} />Palavra-passe</button>
          <button className={tab === 'devices' ? 'active' : ''} onClick={() => setTab('devices')}><MonitorSmartphone size={16} />Dispositivos</button>
        </div>
        {tab === 'profile' && <Profile user={user} setUser={setUser} notify={notify} />}
        {tab === 'password' && <Password notify={notify} />}
        {tab === 'devices' && <Devices notify={notify} />}
      </div>
    </div>,
    document.body,
  );
}

function Profile({ user, setUser, notify }) {
  const [name, setName] = useState(user.display_name);
  const [color, setColor] = useState(user.color || COLORS[0]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const dirty = name.trim() !== user.display_name || color !== user.color;
  const [photoBusy, setPhotoBusy] = useState(false);

  async function setPhoto(file) {
    setPhotoBusy(true); setError('');
    try {
      const image = await squareJpeg(file);
      const u = await api('/auth/me/avatar', { method: 'PUT', body: { image } });
      setUser((old) => ({ ...old, ...u }));
      notify('Fotografia atualizada');
    } catch (e) { setError(e.message); } finally { setPhotoBusy(false); }
  }
  async function removePhoto() {
    setPhotoBusy(true); setError('');
    try {
      const u = await api('/auth/me/avatar', { method: 'DELETE' });
      setUser((old) => ({ ...old, ...u }));
      notify('Fotografia removida');
    } catch (e) { setError(e.message); } finally { setPhotoBusy(false); }
  }

  async function save() {
    setSaving(true); setError('');
    try {
      const u = await api('/auth/me', { method: 'PUT', body: { display_name: name.trim(), color } });
      setUser((old) => ({ ...old, ...u }));
      notify('Perfil atualizado');
    } catch (e) { setError(e.message); } finally { setSaving(false); }
  }

  return (
    <div className="account-body">
      <div className="account-preview">
        <label className="avatar-edit" title="Mudar a fotografia">
          <Avatar user={user} name={name || user.username} color={color} className="avatar-xl" />
          <span className="avatar-cam">{photoBusy ? '…' : <Camera size={16} />}</span>
          <input type="file" accept="image/*" hidden disabled={photoBusy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) setPhoto(f); }} />
        </label>
        <div>
          <b>{name || user.username}</b><div className="muted small">@{user.username}</div>
          <div className="avatar-links small">
            <label className="link-like">{user.avatar_v ? 'Mudar fotografia' : 'Pôr fotografia'}<input type="file" accept="image/*" hidden disabled={photoBusy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) setPhoto(f); }} /></label>
            {user.avatar_v && <button type="button" className="link-like" onClick={removePhoto} disabled={photoBusy}><Trash2 size={12} />Tirar</button>}
          </div>
        </div>
      </div>
      <label className="account-field">
        <span>Nome a mostrar</span>
        <input className="login-input" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
      </label>
      <div className="account-field">
        <span>Cor do perfil</span>
        <div className="color-grid">
          {COLORS.map((c) => (
            <button key={c} type="button" className={`color-swatch ${c === color ? 'active' : ''}`} style={{ background: c }} onClick={() => setColor(c)} aria-label={`Cor ${c}`}>
              {c === color && <Check size={18} />}
            </button>
          ))}
          <label className={`color-swatch color-custom ${!COLORS.includes(color) ? 'active' : ''}`} style={!COLORS.includes(color) ? { background: color } : undefined} title="Outra cor">
            <input type="color" value={color} onChange={(e) => setColor(e.target.value)} />
            {!COLORS.includes(color) ? <Check size={18} /> : '+'}
          </label>
        </div>
      </div>
      {error && <div className="login-error">{error}</div>}
      <div className="account-actions">
        <button className="btn btn-red" disabled={!dirty || saving || !name.trim()} onClick={save}>{saving ? 'A guardar…' : 'Guardar'}</button>
      </div>
    </div>
  );
}

function Password({ notify }) {
  const [f, setF] = useState({ current: '', next: '', confirm: '', others: true });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const mismatch = f.confirm && f.next !== f.confirm;

  async function save(e) {
    e.preventDefault();
    if (f.next.length < 4) return setError('A palavra-passe nova tem de ter pelo menos 4 caracteres');
    if (f.next !== f.confirm) return setError('As palavras-passe novas não coincidem');
    setSaving(true); setError('');
    try {
      const r = await api('/auth/me', { method: 'PUT', body: { password: f.next, current_password: f.current, logout_others: f.others } });
      if (r.token) auth.set(r.token, auth.remembered);
      setF({ current: '', next: '', confirm: '', others: f.others });
      notify(f.others ? 'Palavra-passe mudada · saíste dos outros dispositivos' : 'Palavra-passe mudada');
    } catch (err) { setError(err.message); } finally { setSaving(false); }
  }

  return (
    <form className="account-body" onSubmit={save}>
      <label className="account-field">
        <span>Palavra-passe atual</span>
        <input className="login-input" type="password" autoComplete="current-password" value={f.current} onChange={(e) => setF({ ...f, current: e.target.value })} />
      </label>
      <label className="account-field">
        <span>Palavra-passe nova</span>
        <input className="login-input" type="password" autoComplete="new-password" value={f.next} onChange={(e) => setF({ ...f, next: e.target.value })} />
      </label>
      <label className="account-field">
        <span>Repete a palavra-passe nova</span>
        <input className={`login-input ${mismatch ? 'invalid' : ''}`} type="password" autoComplete="new-password" value={f.confirm} onChange={(e) => setF({ ...f, confirm: e.target.value })} />
      </label>
      <label className="remember">
        <input type="checkbox" checked={f.others} onChange={(e) => setF({ ...f, others: e.target.checked })} />
        <span>Terminar a sessão em todos os outros dispositivos</span>
      </label>
      {error && <div className="login-error">{error}</div>}
      <div className="account-actions">
        <button className="btn btn-red" disabled={saving || !f.current || !f.next || !f.confirm}>{saving ? 'A mudar…' : 'Mudar palavra-passe'}</button>
      </div>
    </form>
  );
}

function Devices({ notify }) {
  const [list, setList] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(() => api('/auth/devices').then(setList).catch((e) => setError(e.message)), []);
  useEffect(() => { load(); }, [load]);

  async function end(d) {
    try {
      await api(`/auth/devices/${d.id}`, { method: 'DELETE' });
      notify(`Sessão terminada em ${d.name}`);
      load();
    } catch (e) { setError(e.message); }
  }

  if (error) return <div className="account-body"><div className="login-error">{error}</div></div>;
  if (!list) return <div className="account-body muted">A carregar…</div>;
  const shown = list.filter((d) => d.status === 'active' || d.status === 'pending');
  return (
    <div className="account-body">
      <p className="muted small">Dispositivos onde a tua conta tem sessão aberta. Se não reconheces algum, termina a sessão e muda a palavra-passe.</p>
      <ul className="device-list">
        {shown.map((d) => {
          const Icon = KIND[d.kind] || Monitor;
          return (
            <li key={d.id}>
              <span className="device-icon"><Icon size={20} /></span>
              <div className="device-info">
                <b>{d.name}</b>{d.current && <span className="device-badge">este dispositivo</span>}{d.status === 'pending' && <span className="device-badge warn">à espera</span>}
                <div className="muted small">{d.location ? `${d.location} · ` : ''}{d.current ? 'ativo agora' : `ativo ${ago(d.last_seen)}`}</div>
              </div>
              {!d.current && <button className="btn btn-sm btn-grey" onClick={() => end(d)}><LogOut size={14} />Terminar sessão</button>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
