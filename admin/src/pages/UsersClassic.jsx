import { useCallback, useEffect, useState } from 'react';
import { UserPlus, Pencil, Trash2, Shield, User, Save, MonitorSmartphone, LogOut } from 'lucide-react';
import { DevicesTable } from './Security.jsx';
import { api, timeAgo } from '../api.js';
import { Modal, Field, Spinner, useToast, useConfirm, Segmented } from '../components/ui.jsx';
import { useSite } from '../App.jsx';

const COLORS = ['#e50914', '#f5a623', '#2bb673', '#3b82f6', '#a855f7', '#ec4899', '#14b8a6', '#f97316'];

export default function UsersClassic() {
  const toast = useToast();
  const confirm = useConfirm();
  const { me } = useSite();
  const [users, setUsers] = useState(null);
  const [editing, setEditing] = useState(null);
  const [devicesOf, setDevicesOf] = useState(null);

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

  async function logoutAll(u) {
    if (!(await confirm({ title: 'Terminar todas as sessões?', message: `@${u.username} sai em todos os dispositivos (site e APK) e tem de voltar a fazer login.`, confirmLabel: 'Terminar sessões', danger: true }))) return;
    try {
      await api(`/admin/security/users/${u.id}/logout-all`, { method: 'POST' });
      toast('Sessões terminadas');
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
                      <button className="icon-btn" onClick={() => setDevicesOf(u)} title="Dispositivos"><MonitorSmartphone size={15} /></button>
                      <button className="icon-btn" onClick={() => logoutAll(u)} disabled={u.id === me?.id} title="Terminar todas as sessões"><LogOut size={15} /></button>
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

      {devicesOf && (
        <Modal open size="lg" onClose={() => setDevicesOf(null)} title={`Dispositivos de @${devicesOf.username}`} subtitle="Cada login no site ou nos APK. Termina sessões, bloqueia ou aprova pedidos.">
          <DevicesTable userId={devicesOf.id} />
        </Modal>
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
    max_devices: user.max_devices ?? '', max_streams: user.max_streams ?? '', traffic_cap_gb: user.traffic_cap_gb ?? '', stream_mbps: user.stream_mbps ?? '',
  });
  const limits = { max_devices: f.max_devices, max_streams: f.max_streams, traffic_cap_gb: f.traffic_cap_gb, stream_mbps: f.stream_mbps };
  const [saving, setSaving] = useState(false);

  async function save() {
    setSaving(true);
    try {
      if (isNew) {
        const created = await api('/admin/users', { method: 'POST', body: f });
        if (Object.values(limits).some((v) => v !== '')) await api(`/admin/users/${created.id}`, { method: 'PUT', body: limits });
      } else {
        const body = { display_name: f.display_name, role: f.role, color: f.color, ...limits };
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
      {!isNew && f.password && user.role !== 'admin' && <p className="small muted">Ao mudar a palavra-passe, a pessoa sai em todos os dispositivos.</p>}
      {f.role !== 'admin' && <>
        <div className="section-label mt">Limites só desta pessoa <span className="muted">(vazio = usar o valor de Segurança · 0 = sem limite)</span></div>
        <div className="form-grid">
          {[['max_devices', 'Máx. dispositivos'], ['max_streams', 'Máx. ecrãs ao mesmo tempo'], ['traffic_cap_gb', 'Teto mensal (GB)'], ['stream_mbps', 'Velocidade máx. (Mbps)']].map(([k, label]) => (
            <Field key={k} label={label}>
              <input className="input" type="number" min="0" placeholder="global" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
            </Field>
          ))}
        </div>
      </>}
    </Modal>
  );
}
