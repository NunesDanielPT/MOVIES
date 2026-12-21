/**
 * Utilizadores — PILOTO em Ant Design (tabela com pesquisa/filtros/ordenação, formulário com validação).
 * A versão anterior continua em /utilizadores-classico (pages/UsersClassic.jsx) para comparar.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { App, Avatar, Button, Form, Input, InputNumber, Modal, Popconfirm, Segmented, Space, Switch, Tag, Tooltip, Typography } from 'antd';
import { UserPlus, Pencil, Trash2, Shield, User, MonitorSmartphone, LogOut, Search } from 'lucide-react';
import ResponsiveTable from '../components/ResponsiveTable.jsx';
import { DevicesTable } from './Security.jsx';
import { api, timeAgo } from '../api.js';
import { useSite } from '../App.jsx';

const COLORS = ['#e50914', '#f5a623', '#2bb673', '#3b82f6', '#a855f7', '#ec4899', '#14b8a6', '#f97316'];
const fullDate = (x) => (x ? new Date(x).toLocaleString('pt-PT') : '');
const initial = (u) => (u.display_name || u.username || '?').slice(0, 1).toUpperCase();

export default function Users() {
  const { message } = App.useApp();
  const { me } = useSite();
  const [users, setUsers] = useState(null);
  const [editing, setEditing] = useState(null);
  const [devicesOf, setDevicesOf] = useState(null);
  const [q, setQ] = useState('');
  const [role, setRole] = useState('all');
  const [busy, setBusy] = useState({}); // id → a mudar "ativo"

  const load = useCallback(() => api('/admin/users').then(setUsers).catch((e) => message.error(e.message)), [message]);
  useEffect(() => { load(); }, [load]);

  async function remove(u) {
    try {
      await api(`/admin/users/${u.id}`, { method: 'DELETE' });
      message.success('Utilizador apagado');
      load();
    } catch (e) { message.error(e.message); }
  }

  async function logoutAll(u) {
    try {
      await api(`/admin/security/users/${u.id}/logout-all`, { method: 'POST' });
      message.success('Sessões terminadas');
    } catch (e) { message.error(e.message); }
  }

  async function toggle(u) {
    setBusy((b) => ({ ...b, [u.id]: true }));
    try {
      await api(`/admin/users/${u.id}`, { method: 'PUT', body: { active: !u.active } });
      await load();
    } catch (e) { message.error(e.message); }
    finally { setBusy((b) => ({ ...b, [u.id]: false })); }
  }

  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (users || []).filter((u) => (role === 'all' || u.role === role)
      && (!s || u.username.toLowerCase().includes(s) || (u.display_name || '').toLowerCase().includes(s)));
  }, [users, q, role]);

  const columns = [
    {
      title: 'Utilizador', key: 'user', mobile: true,
      sorter: (a, b) => (a.display_name || '').localeCompare(b.display_name || '', 'pt'),
      render: (_, u) => (
        <Space size={12}>
          <Avatar style={{ background: u.color, fontWeight: 800 }}>{initial(u)}</Avatar>
          <div>
            <div><b>{u.display_name}</b> {u.id === me?.id && <Tag variant="filled" color="red" style={{ marginLeft: 4 }}>tu</Tag>}</div>
            <Typography.Text type="secondary" style={{ fontSize: 12.5 }}>@{u.username}</Typography.Text>
          </div>
        </Space>
      ),
    },
    {
      title: 'Função', dataIndex: 'role', key: 'role', width: 140,
      render: (r) => (r === 'admin'
        ? <Tag color="red" icon={<Shield size={12} style={{ marginRight: 4, verticalAlign: -1 }} />}>Admin</Tag>
        : <Tag icon={<User size={12} style={{ marginRight: 4, verticalAlign: -1 }} />}>Utilizador</Tag>),
    },
    {
      title: 'Visto', dataIndex: 'watched', key: 'watched', width: 150,
      sorter: (a, b) => (a.watched || 0) - (b.watched || 0),
      render: (n, u) => (
        <div style={{ fontSize: 13 }}>
          {n} título(s)
          {u.last_watch && <div><Tooltip title={fullDate(u.last_watch)}><Typography.Text type="secondary" style={{ fontSize: 12.5 }}>{timeAgo(u.last_watch)}</Typography.Text></Tooltip></div>}
        </div>
      ),
    },
    {
      title: 'Último acesso', dataIndex: 'last_login', key: 'last_login', width: 160,
      sorter: (a, b) => new Date(a.last_login || 0) - new Date(b.last_login || 0),
      defaultSortOrder: 'descend',
      render: (x) => (x ? <Tooltip title={fullDate(x)}><Typography.Text type="secondary">{timeAgo(x)}</Typography.Text></Tooltip> : <Typography.Text type="secondary">nunca</Typography.Text>),
    },
    {
      title: 'Ativo', dataIndex: 'active', key: 'active', width: 90, mobile: true, mobileWidth: 64,
      render: (a, u) => (
        <Tooltip title={u.id === me?.id ? 'Não te podes desativar a ti próprio' : a ? 'Pode entrar no site' : 'Bloqueado: não consegue entrar'}>
          <Switch size="small" checked={!!a} loading={!!busy[u.id]} disabled={u.id === me?.id} onChange={() => toggle(u)} />
        </Tooltip>
      ),
    },
    {
      title: '', detailTitle: 'Ações', key: 'actions', width: 170, align: 'right',
      render: (_, u) => {
        const self = u.id === me?.id;
        return (
          <Space size={2}>
            <Tooltip title="Dispositivos"><Button type="text" icon={<MonitorSmartphone size={15} />} onClick={() => setDevicesOf(u)} /></Tooltip>
            <Popconfirm disabled={self} title="Terminar todas as sessões?" description={`@${u.username} sai em todos os dispositivos (site e APK).`} okText="Terminar" okButtonProps={{ danger: true }} cancelText="Cancelar" onConfirm={() => logoutAll(u)}>
              <Button type="text" disabled={self} title={self ? undefined : 'Terminar todas as sessões'} icon={<LogOut size={15} />} />
            </Popconfirm>
            <Tooltip title="Editar"><Button type="text" icon={<Pencil size={15} />} onClick={() => setEditing(u)} /></Tooltip>
            <Popconfirm disabled={self} title="Apagar utilizador?" description={`A conta "${u.username}", o histórico e a lista vão ser apagados.`} okText="Apagar" okButtonProps={{ danger: true }} cancelText="Cancelar" onConfirm={() => remove(u)}>
              <Button type="text" danger disabled={self} title={self ? undefined : 'Apagar'} icon={<Trash2 size={15} />} />
            </Popconfirm>
          </Space>
        );
      },
    },
  ];

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Utilizadores</h1>
          <p className="muted">Contas que entram no site. Os administradores também entram aqui no painel. <Link to="/utilizadores-classico" className="link small">Ver a versão clássica</Link></p>
        </div>
        <Button type="primary" size="large" icon={<UserPlus size={16} />} onClick={() => setEditing({})}>Novo utilizador</Button>
      </div>

      <div className="antd-toolbar">
        <Input allowClear prefix={<Search size={15} style={{ opacity: 0.6 }} />} placeholder="Procurar por nome ou utilizador" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 320 }} />
        <Segmented value={role} onChange={setRole} options={[{ value: 'all', label: 'Todos' }, { value: 'admin', label: 'Admins' }, { value: 'user', label: 'Utilizadores' }]} />
        <Typography.Text type="secondary" style={{ marginLeft: 'auto' }}>{users ? `${rows.length} de ${users.length}` : ''}</Typography.Text>
      </div>

      <ResponsiveTable
        rowKey="id"
        loading={!users}
        dataSource={rows}
        columns={columns}
        rowClassName={(u) => (u.active ? '' : 'antd-row-dim')}
        pagination={rows.length > 20 ? { pageSize: 20, showSizeChanger: false } : false}
        scroll={{ x: 820 }}
        locale={{ emptyText: q || role !== 'all' ? 'Nenhum utilizador com esses filtros' : 'Ainda não há utilizadores' }}
      />

      <Modal open={!!devicesOf} width={960} footer={null} onCancel={() => setDevicesOf(null)} destroyOnHidden
        title={devicesOf ? `Dispositivos de @${devicesOf.username}` : ''}>
        <Typography.Paragraph type="secondary">Cada login no site ou nos APK. Termina sessões, bloqueia ou aprova pedidos.</Typography.Paragraph>
        {devicesOf && <DevicesTable userId={devicesOf.id} />}
      </Modal>
      {editing && <UserModal user={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
    </div>
  );
}

/** escolher a cor do avatar (controlo para o Form) */
function ColorSwatches({ value, onChange, letter }) {
  return (
    <Space size={14} align="center">
      <Avatar size={52} style={{ background: value, fontWeight: 800, fontSize: 22 }}>{letter}</Avatar>
      <Space size={8} wrap>
        {COLORS.map((c) => (
          <button key={c} type="button" aria-label={c} className={`color-dot ${c === value ? 'active' : ''}`} style={{ background: c }} onClick={() => onChange?.(c)} />
        ))}
      </Space>
    </Space>
  );
}

const LIMITS = [['max_devices', 'Máx. dispositivos'], ['max_streams', 'Máx. ecrãs ao mesmo tempo'], ['traffic_cap_gb', 'Teto mensal (GB)'], ['stream_mbps', 'Velocidade máx. (Mbps)']];
const blank = (v) => (v === null || v === undefined ? '' : v); // vazio = usar o valor global de Segurança

function UserModal({ user, onClose, onSaved }) {
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const isNew = !user.id;
  const [saving, setSaving] = useState(false);
  const role = Form.useWatch('role', form);
  const password = Form.useWatch('password', form);
  const name = Form.useWatch('display_name', form);
  const username = Form.useWatch('username', form);

  const initialValues = {
    username: user.username || '', display_name: user.display_name || '', password: '',
    role: user.role || 'user', color: user.color || COLORS[Math.floor(Math.random() * COLORS.length)],
    ...Object.fromEntries(LIMITS.map(([k]) => [k, user[k] === '' || user[k] == null ? null : Number(user[k])])),
  };

  async function save() {
    let f;
    try { f = await form.validateFields(); } catch { return; }
    const limits = Object.fromEntries(LIMITS.map(([k]) => [k, blank(f[k])]));
    setSaving(true);
    try {
      if (isNew) {
        const created = await api('/admin/users', { method: 'POST', body: { ...f, ...limits } });
        if (Object.values(limits).some((v) => v !== '')) await api(`/admin/users/${created.id}`, { method: 'PUT', body: limits });
      } else {
        const body = { display_name: f.display_name, role: f.role, color: f.color, ...limits };
        if (f.password) body.password = f.password;
        await api(`/admin/users/${user.id}`, { method: 'PUT', body });
      }
      message.success(isNew ? 'Utilizador criado' : 'Guardado');
      onSaved();
    } catch (e) { message.error(e.message); } finally { setSaving(false); }
  }

  return (
    <Modal open width={620} onCancel={onClose} onOk={save} okText="Guardar" cancelText="Cancelar" confirmLoading={saving} destroyOnHidden
      title={isNew ? 'Novo utilizador' : `Editar @${user.username}`}>
      <Form form={form} layout="vertical" initialValues={initialValues} requiredMark={false} onFinish={save} style={{ marginTop: 16 }}>
        <Form.Item name="color" style={{ marginBottom: 20 }}>
          <ColorSwatches letter={(name || username || '?').slice(0, 1).toUpperCase()} />
        </Form.Item>
        <div className="antd-grid-2">
          <Form.Item label="Utilizador (login)" name="username" normalize={(v) => (v || '').toLowerCase().trim()}
            rules={isNew ? [{ required: true, message: 'Escolhe o nome de login' }, { pattern: /^[a-z0-9._-]{2,32}$/, message: '2–32 caracteres: letras, números, ponto, hífen e _' }] : []}>
            <Input disabled={!isNew} autoComplete="off" />
          </Form.Item>
          <Form.Item label="Nome a mostrar" name="display_name">
            <Input placeholder="igual ao utilizador" />
          </Form.Item>
          <Form.Item label={isNew ? 'Palavra-passe' : 'Nova palavra-passe'} name="password"
            extra={isNew ? null : 'Deixa vazio para manter'}
            rules={[...(isNew ? [{ required: true, message: 'Escreve uma palavra-passe' }] : []), { min: 4, message: 'Pelo menos 4 caracteres' }]}>
            <Input.Password autoComplete="new-password" />
          </Form.Item>
          <Form.Item label="Função" name="role">
            <Segmented block options={[{ value: 'user', label: 'Utilizador' }, { value: 'admin', label: 'Admin' }]} />
          </Form.Item>
        </div>
        {!isNew && password && user.role !== 'admin' && <Typography.Paragraph type="secondary">Ao mudar a palavra-passe, a pessoa sai em todos os dispositivos.</Typography.Paragraph>}
        {role !== 'admin' && <>
          <Typography.Text strong>Limites só desta pessoa </Typography.Text>
          <Typography.Text type="secondary">(vazio = usar o valor de Segurança · 0 = sem limite)</Typography.Text>
          <div className="antd-grid-2" style={{ marginTop: 12 }}>
            {LIMITS.map(([k, label]) => (
              <Form.Item key={k} label={label} name={k}>
                <InputNumber min={0} placeholder="global" style={{ width: '100%' }} />
              </Form.Item>
            ))}
          </div>
        </>}
      </Form>
    </Modal>
  );
}
