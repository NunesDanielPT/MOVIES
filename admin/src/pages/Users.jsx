import { useCallback, useEffect, useState } from 'react';
import { UserPlus, Pencil, Trash2, Shield, User, Save } from 'lucide-react';
import { api, timeAgo } from '../api.js';
import { Modal, Field, Spinner, useToast, useConfirm, Segmented } from '../components/ui.jsx';
import { useSite } from '../App.jsx';

const COLORS = ['#e50914', '#f5a623', '#2bb673', '#3b82f6', '#a855f7', '#ec4899', '#14b8a6', '#f97316'];

export default function Users() {
  const toast = useToast();
  const confirm = useConfirm();
  const { me } = useSite();
  const [users, setUsers] = useState(null);
  const [editing, setEditing] = useState(null);

  const load = useCallback(() => api('/admin/users').then(setUsers).catch((e) => toast(e.message, 'error')), [toast]);
  useEffect(() => { load(); }, [load]);

  async function remove(u) {
    if (!(await confirm({ title: 'Apagar utilizador?', message: `A conta "${u.username}", o histórico e a lista vão ser apagados.`, confirmLabel: 'Apagar', danger: true }))) return;
    try {
      await api(`/admin/users/${u.id}`, { method: 'DELETE' });
      toast('Utilizador apagado');
      load();
    } catch (e) { toast(e.message, 'error'); }
  }

  async function toggle(u) {
    try {
      await api(`/admin/users/${u.id}`, { method: 'PUT', body: { active: !u.active } });
      load();
    } catch (e) { toast(e.message, 'error'); }
  }

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Utilizadores</h1>
          <p className="muted">Contas que entram no site. Os administradores também entram aqui no painel.</p>
        </div>
        <button className="btn btn-primary" onClick={() => setEditing({})}><UserPlus size={16} />Novo utilizador</button>
      </div>

      {!users ? <div className="loading-block"><Spinner size={22} /></div> : (
        <div className="card table-card">
          <table className="table">
            <thead>
              <tr><th>Utilizador</th><th>Função</th><th>Visto</th><th>Último acesso</th><th>Ativo</th><th /></tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id} className={u.active ? '' : 'dimmed'}>
                  <td>
                    <div className="user-cell">
                      <div className="avatar" style={{ background: u.color }}>{u.display_name.slice(0, 1).toUpperCase()}</div>
                      <div>
                        <div><b>{u.display_name}</b> {u.id === me?.id && <span className="tag">tu</span>}</div>
                        <div className="small muted">@{u.username}</div>
                      </div>
                    </div>
                  </td>
                  <td>{u.role === 'admin' ? <span className="pill pill-accent"><Shield size={12} />Admin</span> : <span className="pill pill-muted"><User size={12} />Utilizador</span>}</td>
                  <td className="small">{u.watched} título(s){u.last_watch && <div className="muted">{timeAgo(u.last_watch)}</div>}</td>
                  <td className="small muted">{u.last_login ? timeAgo(u.last_login) : 'nunca'}</td>
                  <td><label className="switch"><input type="checkbox" checked={u.active} onChange={() => toggle(u)} disabled={u.id === me?.id} /><span /></label></td>
                  <td>
                    <div className="row-actions">
                      <button className="icon-btn" onClick={() => setEditing(u)} title="Editar"><Pencil size={15} /></button>
                      <button className="icon-btn danger" onClick={() => remove(u)} disabled={u.id === me?.id} title="Apagar"><Trash2 size={15} /></button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {editing && <UserModal user={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
    </div>
  );
}

function UserModal({ user, onClose, onSaved }) {
  const toast = useToast();
  const isNew = !user.id;
  const [f, setF] = useState({
    username: user.username || '', display_name: user.display_name || '', password: '',
    role: user.role || 'user', color: user.color || COLORS[Math.floor(Math.random() * COLORS.length)],
  });
  const [saving, setSaving] = useState(false);

  async function save() {
    setSaving(true);
    try {
      if (isNew) await api('/admin/users', { method: 'POST', body: f });
      else {
        const body = { display_name: f.display_name, role: f.role, color: f.color };
        if (f.password) body.password = f.password;
        await api(`/admin/users/${user.id}`, { method: 'PUT', body });
      }
      toast(isNew ? 'Utilizador criado' : 'Guardado');
      onSaved();
    } catch (e) { toast(e.message, 'error'); } finally { setSaving(false); }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={isNew ? 'Novo utilizador' : `Editar @${user.username}`}
      footer={<>
        <button className="btn btn-ghost" onClick={onClose}>Cancelar</button>
        <button className="btn btn-primary" disabled={saving || (isNew && (!f.username || !f.password))} onClick={save}>{saving ? <Spinner /> : <Save size={16} />} Guardar</button>
      </>}
    >
      <div className="user-preview">
        <div className="avatar avatar-lg" style={{ background: f.color }}>{(f.display_name || f.username || '?').slice(0, 1).toUpperCase()}</div>
        <div className="colors">
          {COLORS.map((c) => <button key={c} type="button" className={`color-dot ${c === f.color ? 'active' : ''}`} style={{ background: c }} onClick={() => setF({ ...f, color: c })} />)}
        </div>
      </div>
      <div className="form-grid">
        <Field label="Utilizador (login)"><input className="input" value={f.username} disabled={!isNew} onChange={(e) => setF({ ...f, username: e.target.value.toLowerCase() })} /></Field>
        <Field label="Nome a mostrar"><input className="input" value={f.display_name} onChange={(e) => setF({ ...f, display_name: e.target.value })} /></Field>
        <Field label={isNew ? 'Palavra-passe' : 'Nova palavra-passe'} hint={isNew ? null : 'Deixa vazio para manter'}>
          <input className="input" type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} autoComplete="new-password" />
        </Field>
        <Field label="Função">
          <Segmented value={f.role} onChange={(role) => setF({ ...f, role })} options={[{ value: 'user', label: 'Utilizador' }, { value: 'admin', label: 'Admin' }]} />
        </Field>
      </div>
    </Modal>
  );
}
