import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Radio, Smartphone, Monitor, Tv, Shield, Check, X, LogOut, Ban, Trash2, Pencil, Bell, BellOff, Save, Scissors,
  KeyRound, MonitorSmartphone, Gauge, AlertTriangle, Globe, Network, Activity, Info,
} from 'lucide-react';
import { App, Badge, Button, Input, InputNumber, Popconfirm, Segmented, Select, Spin, Tag } from 'antd';
import { api, timeAgo, formatBytes, formatSpeed } from '../api.js';
import { Empty } from '../components/ui.jsx';
import ResponsiveTable from '../components/ResponsiveTable.jsx';
import { AForm, AField, SwitchRow, numProps } from '../components/AntdForm.jsx';

export const KIND = {
  web: { label: 'Browser', icon: Monitor },
  android: { label: 'APK telemóvel', icon: Smartphone },
  tv: { label: 'APK TV', icon: Tv },
  admin: { label: 'Painel', icon: Shield },
  mesh: { label: 'APIMesh', icon: Network },
  anon: { label: 'Anónimo', icon: Globe },
};
export const KindTag = ({ kind }) => {
  const k = KIND[kind] || KIND.web;
  return <Tag className="antd-tag-icon"><k.icon size={12} />{k.label}</Tag>;
};

const STATUS = {
  pending: ['warning', 'À espera'],
  active: ['success', 'Ativo'],
  revoked: ['default', 'Sessão terminada'],
  blocked: ['error', 'Bloqueado'],
};

const changed = () => window.dispatchEvent(new Event('movies:security-changed'));
const Loading = () => <div className="loading-block"><Spin /></div>;
/** etiqueta de um separador com contador (só aparece quando há alguma coisa) */
const TabLabel = ({ label, count }) => <span className="seg-label">{label}{count ? <Badge count={count} size="small" /> : null}</span>;

export default function Security() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') || 'live';
  const [sum, setSum] = useState(null);
  const loadSum = useCallback(() => api('/admin/security/summary').then(setSum).catch(() => {}), []);
  useEffect(() => {
    loadSum();
    const t = setInterval(loadSum, 10000);
    window.addEventListener('movies:security-changed', loadSum);
    return () => { clearInterval(t); window.removeEventListener('movies:security-changed', loadSum); };
  }, [loadSum]);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Segurança</h1>
          <p className="muted">Quem está a ver, que dispositivos têm sessão e o que é preciso aprovar. Tudo funciona no site e nos APK.</p>
        </div>
      </div>
      <div className="mb seg-scroll">
        <Segmented
          value={tab}
          onChange={(v) => setParams({ tab: v })}
          options={[
            { value: 'live', icon: <Radio size={14} />, label: <TabLabel label="Ao vivo" count={sum?.live?.count} /> },
            { value: 'devices', icon: <MonitorSmartphone size={14} />, label: <TabLabel label="Dispositivos" count={sum?.pending} /> },
            { value: 'alerts', icon: <Bell size={14} />, label: <TabLabel label="Alertas" count={sum?.alerts} /> },
            { value: 'settings', icon: <KeyRound size={14} />, label: 'Definições' },
          ]}
        />
      </div>
      {tab === 'live' && <LiveTab />}
      {tab === 'devices' && <DevicesTable showUser />}
      {tab === 'alerts' && <AlertsTab />}
      {tab === 'settings' && <SecuritySettings />}
    </div>
  );
}

/* ---------------- Ao vivo ---------------- */

function LiveTab() {
  const { message } = App.useApp();
  const [rows, setRows] = useState(null);
  const load = useCallback(() => api('/admin/security/live').then(setRows).catch((e) => message.error(e.message)), [message]);
  useEffect(() => {
    load();
    const t = setInterval(() => document.visibilityState === 'visible' && load(), 3000);
    return () => clearInterval(t);
  }, [load]);

  async function cut(s, revoke) {
    try {
      await api('/admin/security/live/cut', { method: 'POST', body: { key: s.key, minutes: 5, revoke } });
      message.success('Reprodução cortada');
      load();
      changed();
    } catch (e) { message.error(e.message); }
  }

  if (!rows) return <Loading />;
  const total = rows.reduce((a, x) => a + x.rate, 0);
  const columns = [
    {
      title: 'Quem', key: 'who', mobile: true,
      render: (_, s) => <><b>{s.display_name || s.username || (s.kind === 'mesh' ? 'Outro servidor' : 'Anónimo')}</b>{s.username && <div className="small muted">@{s.username}</div>}</>,
    },
    { title: 'Dispositivo', key: 'device', width: 170, render: (_, s) => <><div className="small">{s.device_name}</div><KindTag kind={s.kind} /></> },
    { title: 'A ver', dataIndex: 'title', ellipsis: true, render: (t) => <span title={t}>{t}</span> },
    { title: 'IP / local', key: 'ip', width: 160, render: (_, s) => <span className="small"><span className="mono">{s.ip}</span>{s.location && <div className="muted">{s.location}</div>}</span> },
    {
      title: 'Velocidade', key: 'rate', width: 170, mobile: true, mobileWidth: 120,
      render: (_, s) => (
        <span className="small">
          {s.transferring ? <Tag color="success">{formatSpeed(s.rate)}</Tag> : <Tag>em pausa</Tag>}
          {s.speed_limit > 0 && <div className="muted">limite {Math.round(s.speed_limit / 125000)} Mbps</div>}
        </span>
      ),
    },
    { title: 'Transferido', dataIndex: 'bytes', width: 110, render: (b) => <span className="small">{formatBytes(b)}</span> },
    { title: 'Desde', dataIndex: 'started_at', width: 100, render: (t) => <span className="small muted">{timeAgo(t)}</span> },
    {
      title: '', detailTitle: 'Ações', key: 'actions', width: 90, align: 'right',
      render: (_, s) => (s.kind === 'mesh' || s.kind === 'anon' ? null : (
        <span className="row-actions">
          <Popconfirm title="Cortar esta reprodução?" description={`"${s.title}" para já e este dispositivo não consegue ver nada durante 5 minutos.`} okText="Cortar" cancelText="Cancelar" okButtonProps={{ danger: true }} onConfirm={() => cut(s, false)}>
            <Button type="text" danger size="small" icon={<Scissors size={15} />} title="Cortar (5 min)" />
          </Popconfirm>
          {s.device_id && (
            <Popconfirm title="Cortar e terminar a sessão?" description={`"${s.title}" para já e o dispositivo "${s.device_name}" tem de voltar a fazer login.`} okText="Cortar" cancelText="Cancelar" okButtonProps={{ danger: true }} onConfirm={() => cut(s, true)}>
              <Button type="text" danger size="small" icon={<LogOut size={15} />} title="Cortar e terminar a sessão do dispositivo" />
            </Popconfirm>
          )}
        </span>
      )),
    },
  ];
  return (
    <>
      <div className="stats">
        <Stat icon={Radio} label="A ver agora" value={rows.length} />
        <Stat icon={Gauge} label="Velocidade total" value={formatSpeed(total)} />
        <Stat icon={Activity} label="Transferido nestas sessões" value={formatBytes(rows.reduce((a, x) => a + x.bytes, 0))} />
      </div>
      {rows.length === 0 ? (
        <div className="card"><Empty icon={Radio} title="Ninguém está a ver agora">Atualiza sozinho a cada 3 segundos.</Empty></div>
      ) : (
        <div className="card table-card">
          <ResponsiveTable rowKey="key" size="middle" pagination={false} dataSource={rows} columns={columns} tableLayout="fixed" scroll={{ x: 1000 }} />
        </div>
      )}
    </>
  );
}

function Stat({ icon: Icon, label, value, sub }) {
  return (
    <div className="stat">
      <div className="stat-icon"><Icon size={18} /></div>
      <div><div className="stat-value">{value}</div><div className="stat-label">{label}{sub && <span className="muted"> · {sub}</span>}</div></div>
    </div>
  );
}

/* ---------------- Dispositivos ---------------- */

const DEVICE_CONFIRM = {
  revoke: (d) => ['Terminar sessão neste dispositivo?', `"${d.name}" de @${d.username} sai e tem de voltar a fazer login.`, 'Terminar sessão'],
  block: (d) => ['Bloquear este dispositivo?', `"${d.name}" de @${d.username} sai e não consegue voltar a entrar (mesmo com a palavra-passe certa).`, 'Bloquear'],
  delete: () => ['Remover este dispositivo?', 'Sai da lista. Se estava bloqueado, volta a poder pedir acesso.', 'Remover'],
};

export function DevicesTable({ userId, showUser }) {
  const { message } = App.useApp();
  const [rows, setRows] = useState(null);
  const [filter, setFilter] = useState('current');
  const [renaming, setRenaming] = useState(null);

  const load = useCallback(() => api(`/admin/security/devices${userId ? `?user=${userId}` : ''}`).then(setRows).catch((e) => message.error(e.message)), [userId, message]);
  useEffect(() => {
    load();
    const t = setInterval(() => document.visibilityState === 'visible' && load(), 10000);
    return () => clearInterval(t);
  }, [load]);

  async function act(d, action) {
    try {
      if (action === 'delete') await api(`/admin/security/devices/${d.id}`, { method: 'DELETE' });
      else await api(`/admin/security/devices/${d.id}/${action}`, { method: 'POST' });
      message.success({ approve: 'Dispositivo aprovado', revoke: 'Sessão terminada', block: 'Dispositivo bloqueado', delete: 'Dispositivo removido' }[action]);
      load();
      changed();
    } catch (e) { message.error(e.message); }
  }

  async function rename(d, name) {
    setRenaming(null);
    if (!name || name === d.name) return;
    try { await api(`/admin/security/devices/${d.id}`, { method: 'PUT', body: { name } }); load(); } catch (e) { message.error(e.message); }
  }

  // botão com confirmação (antd Popconfirm) para revogar / bloquear / remover
  const confirmBtn = (d, action, btn) => {
    const [title, description, okText] = DEVICE_CONFIRM[action](d);
    return <Popconfirm key={action} title={title} description={description} okText={okText} cancelText="Cancelar" okButtonProps={{ danger: true }} onConfirm={() => act(d, action)}>{btn}</Popconfirm>;
  };

  if (!rows) return <Loading />;
  const pending = rows.filter((d) => d.status === 'pending');
  const list = rows.filter((d) => (filter === 'pending' ? d.status === 'pending' : filter === 'current' ? d.status === 'pending' || d.status === 'active' : true));

  const columns = [
    ...(showUser ? [{
      title: 'Utilizador', key: 'user', mobile: true,
      render: (_, d) => (
        <div className="user-cell">
          <div className="avatar" style={{ background: d.color }}>{(d.display_name || '?').slice(0, 1).toUpperCase()}</div>
          <div><b>{d.display_name}</b><div className="small muted">@{d.username}{d.role === 'admin' && ' · admin'}</div></div>
        </div>
      ),
    }] : []),
    {
      title: 'Dispositivo', key: 'device', mobile: !showUser,
      render: (_, d) => (
        <>
          {renaming === d.id ? (
            <Input size="small" autoFocus defaultValue={d.name} onBlur={(e) => rename(d, e.target.value.trim())} onPressEnter={(e) => e.target.blur()} onKeyDown={(e) => e.key === 'Escape' && setRenaming(null)} />
          ) : (
            <div className="small"><b>{d.name}</b> <Button type="text" size="small" icon={<Pencil size={12} />} onClick={() => setRenaming(d.id)} title="Mudar o nome" /></div>
          )}
          <KindTag kind={d.kind} />
        </>
      ),
    },
    {
      title: 'Estado', key: 'status', width: 150, mobile: true, mobileWidth: 120,
      render: (_, d) => (
        <>
          <Tag color={STATUS[d.status]?.[0]}>{STATUS[d.status]?.[1] || d.status}</Tag>
          {d.watching && <div className="small ok">● a ver agora</div>}
          {!d.watching && d.online && d.status === 'active' && <div className="small muted">online</div>}
        </>
      ),
    },
    { title: 'IP / local', key: 'ip', width: 160, render: (_, d) => <span className="small"><span className="mono">{d.ip || '—'}</span>{d.location && <div className="muted">{d.location}</div>}</span> },
    { title: 'Última atividade', dataIndex: 'last_seen', width: 130, render: (t) => <span className="small muted">{t ? timeAgo(t) : '—'}</span> },
    { title: 'Entrou', dataIndex: 'created_at', width: 110, render: (t) => <span className="small muted">{timeAgo(t)}</span> },
    {
      title: '', detailTitle: 'Ações', key: 'actions', width: 200, align: 'right',
      render: (_, d) => (
        <span className="row-actions">
          {d.status === 'pending' && <>
            <Button size="small" type="primary" icon={<Check size={14} />} onClick={() => act(d, 'approve')}>Aprovar</Button>
            {confirmBtn(d, 'block', <Button size="small" icon={<X size={14} />} title="Recusar e bloquear">Recusar</Button>)}
          </>}
          {d.status === 'active' && confirmBtn(d, 'revoke', <Button type="text" size="small" icon={<LogOut size={15} />} title="Terminar sessão" />)}
          {d.status !== 'blocked' && d.status !== 'pending' && d.role !== 'admin' && confirmBtn(d, 'block', <Button type="text" danger size="small" icon={<Ban size={15} />} title="Bloquear dispositivo" />)}
          {(d.status === 'blocked' || d.status === 'revoked') && confirmBtn(d, 'delete', <Button type="text" danger size="small" icon={<Trash2 size={15} />} title={d.status === 'blocked' ? 'Desbloquear (remover da lista)' : 'Remover da lista'} />)}
        </span>
      ),
    },
  ];

  return (
    <>
      <div className="antd-toolbar seg-scroll">
        <Segmented
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'current', label: <TabLabel label="Com sessão" count={rows.filter((d) => d.status === 'active' || d.status === 'pending').length} /> },
            { value: 'pending', label: <TabLabel label="À espera" count={pending.length} /> },
            { value: 'all', label: <TabLabel label="Todos" count={rows.length} /> },
          ]}
        />
      </div>
      {list.length === 0 ? (
        <div className="card"><Empty icon={MonitorSmartphone} title={filter === 'pending' ? 'Nenhum dispositivo à espera' : 'Sem dispositivos'}>Cada login no site ou nos APK aparece aqui.</Empty></div>
      ) : (
        <div className="card table-card">
          <ResponsiveTable
            rowKey="id" size="middle" pagination={list.length > 50 ? { pageSize: 50, showSizeChanger: false } : false} dataSource={list} columns={columns}
            tableLayout="fixed" scroll={{ x: showUser ? 1100 : 900 }}
            rowClassName={(d) => (d.status === 'revoked' || d.status === 'blocked' ? 'antd-row-dim' : '')}
          />
        </div>
      )}
    </>
  );
}

/* ---------------- Alertas ---------------- */

const ALERT = {
  device_pending: [MonitorSmartphone, 'Dispositivo novo', 'processing'],
  concurrent_ips: [AlertTriangle, 'Dois IPs ao mesmo tempo', 'error'],
  ips_week: [Globe, 'Demasiados IPs', 'warning'],
  failed_logins: [KeyRound, 'Logins falhados', 'warning'],
  traffic_cap: [Gauge, 'Teto de tráfego', 'warning'],
};

function AlertsTab() {
  const { message } = App.useApp();
  const navigate = useNavigate();
  const [rows, setRows] = useState(null);
  const load = useCallback(() => api('/admin/security/alerts').then(setRows).catch((e) => message.error(e.message)), [message]);
  useEffect(() => { load(); }, [load]);

  async function seen() { await api('/admin/security/alerts/seen', { method: 'POST' }).catch(() => {}); load(); changed(); }
  async function clear() {
    await api('/admin/security/alerts', { method: 'DELETE' }).catch((e) => message.error(e.message));
    load(); changed();
  }

  if (!rows) return <Loading />;
  const unseen = rows.filter((a) => !a.seen).length;
  const columns = [
    { title: 'Quando', dataIndex: 'ts', width: 110, render: (ts) => <span className="small muted" title={new Date(ts).toLocaleString('pt-PT')}>{timeAgo(ts)}</span> },
    {
      title: 'Tipo', dataIndex: 'type', width: 220, mobile: true, mobileWidth: 150,
      render: (type) => { const [Icon, label, color] = ALERT[type] || [Info, type, 'default']; return <Tag color={color} className="antd-tag-icon"><Icon size={12} />{label}</Tag>; },
    },
    { title: 'O que aconteceu', dataIndex: 'message', mobile: true, render: (m) => <span className="small">{m}</span> },
    { title: 'IP', dataIndex: 'ip', width: 140, render: (ip) => <span className="small mono">{ip || '—'}</span> },
    { title: 'Ação automática', dataIndex: 'action', width: 170, render: (a) => (a ? <Tag color="error">{a}</Tag> : <span className="muted">—</span>) },
  ];
  return (
    <>
      <div className="antd-toolbar">
        <Button size="small" icon={<BellOff size={14} />} disabled={!unseen} onClick={seen}>Marcar todos como vistos</Button>
        <Popconfirm title="Apagar todos os alertas?" description="O histórico de alertas fica vazio." okText="Apagar" cancelText="Cancelar" okButtonProps={{ danger: true }} onConfirm={clear} disabled={!rows.length}>
          <Button size="small" icon={<Trash2 size={14} />} disabled={!rows.length}>Apagar todos</Button>
        </Popconfirm>
        <Button size="small" icon={<KeyRound size={14} />} onClick={() => navigate('/seguranca?tab=settings')}>Configurar alertas</Button>
      </div>
      {rows.length === 0 ? (
        <div className="card"><Empty icon={Bell} title="Sem alertas">Liga os alertas em Definições (dois IPs ao mesmo tempo, demasiados IPs, logins falhados, teto de tráfego).</Empty></div>
      ) : (
        <div className="card table-card">
          <ResponsiveTable
            rowKey="id" size="middle" pagination={rows.length > 50 ? { pageSize: 50, showSizeChanger: false } : false} dataSource={rows} columns={columns}
            tableLayout="fixed" scroll={{ x: 900 }} rowClassName={(a) => (a.seen ? 'antd-row-dim' : '')}
          />
        </div>
      )}
    </>
  );
}

/* ---------------- Definições ---------------- */

const KEYS = [
  'sec_approval', 'sec_device_limit', 'sec_max_devices', 'sec_limit_action', 'sec_stream_limit', 'sec_max_streams', 'sec_inactive_days',
  'sec_legacy_sessions', 'sec_secure_links', 'sec_link_hours', 'sec_geoip', 'sec_alert_concurrent_ips', 'sec_alert_ips_week',
  'sec_alert_failed_logins', 'sec_failed_block_minutes', 'sec_alert_action',
  'traffic_stream_mbps', 'traffic_server_mbps', 'traffic_cap_gb', 'traffic_cap_action', 'traffic_retention_days',
];

export function SecuritySettings() {
  const { message } = App.useApp();
  const navigate = useNavigate();
  const [s, setS] = useState(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => api('/admin/settings').then((d) => { setS(Object.fromEntries(KEYS.map((k) => [k, d[k]]))); setDirty(false); }).catch((e) => message.error(e.message)), [message]);
  useEffect(() => { load(); }, [load]);

  const set = (k, v) => { setS((x) => ({ ...x, [k]: v })); setDirty(true); };
  const num = (k, min, max) => numProps(s, set, k, min, max);

  async function save() {
    setSaving(true);
    try {
      await api('/admin/settings', { method: 'PUT', body: s });
      message.success('Definições de segurança guardadas');
      load();
    } catch (e) { message.error(e.message); } finally { setSaving(false); }
  }

  if (!s) return <Loading />;
  return (
    <>
      <div className="antd-toolbar">
        <span className="muted small">Tudo desligado = funciona como antes. Aplica-se na hora a site e APK.</span>
        <Button type="primary" className="ml-auto" icon={<Save size={16} />} loading={saving} disabled={!dirty} onClick={save}>Guardar</Button>
      </div>
      <AForm className="settings-grid">
        <section className="card pad">
          <h3 className="section-title"><MonitorSmartphone size={17} />Dispositivos</h3>
          <div className="form-grid">
            <AField label="Aprovar dispositivos novos" span={2} hint="Um dispositivo à espera mostra 'À espera de aprovação' e entra sozinho quando aprovares. Os administradores nunca ficam à espera.">
              <Select value={s.sec_approval} onChange={(v) => set('sec_approval', v)} options={[{ value: 'off', label: 'Desligado — entra logo' }, { value: 'over_limit', label: 'Só quando passa o limite de dispositivos' }, { value: 'always', label: 'Sempre — cada dispositivo novo precisa da minha aprovação' }]} />
            </AField>
          </div>
          <SwitchRow checked={s.sec_device_limit} onChange={(v) => set('sec_device_limit', v)} title="Limitar dispositivos por conta" desc="Conta só dispositivos com sessão ativa. Podes dar um valor diferente a cada pessoa em Utilizadores." />
          {(s.sec_device_limit || s.sec_approval === 'over_limit') && (
            <div className="form-grid">
              <AField label="Máximo de dispositivos"><InputNumber {...num('sec_max_devices', 1, 20)} /></AField>
              {s.sec_approval !== 'over_limit' && (
                <AField label="Ao passar o limite">
                  <Select value={s.sec_limit_action} onChange={(v) => set('sec_limit_action', v)} options={[{ value: 'block', label: 'Recusar o login novo' }, { value: 'replace_oldest', label: 'Terminar a sessão do mais antigo' }]} />
                </AField>
              )}
            </div>
          )}
          <div className="form-grid">
            <AField label="Terminar sessões sem uso há (dias)" hint="0 = nunca"><InputNumber {...num('sec_inactive_days', 0, 365)} /></AField>
          </div>
          <SwitchRow checked={s.sec_legacy_sessions} onChange={(v) => set('sec_legacy_sessions', v)} title="Aceitar sessões antigas" desc="Sessões abertas antes desta versão não têm dispositivo (não aparecem na lista nem se podem terminar uma a uma). Desliga quando todos tiverem voltado a entrar — quem tiver uma sessão antiga tem de fazer login outra vez." />
        </section>

        <section className="card pad">
          <h3 className="section-title"><Tv size={17} />Ecrãs e links de vídeo</h3>
          <SwitchRow checked={s.sec_stream_limit} onChange={(v) => set('sec_stream_limit', v)} title="Limitar ecrãs a ver ao mesmo tempo" desc="Como na Netflix: o ecrã a mais vê 'Há demasiados ecrãs a ver nesta conta'. Um ecrã fica livre ~90 s depois de fechar ou pausar o vídeo." />
          {s.sec_stream_limit && <div className="form-grid"><AField label="Máximo de ecrãs por conta"><InputNumber {...num('sec_max_streams', 1, 10)} /></AField></div>}
          <div className="section-label mt">Links protegidos</div>
          <SwitchRow checked={s.sec_secure_links} onChange={(v) => set('sec_secure_links', v)} title="Links de vídeo que não servem para partilhar" desc="O link do vídeo deixa de levar a sessão: vale só para aquele título, naquele dispositivo, e expira. Terminar a sessão mata o link no momento." />
          {s.sec_secure_links && <>
            <div className="form-grid"><AField label="Validade do link (horas)"><InputNumber {...num('sec_link_hours', 1, 72)} /></AField></div>
            <div className="note small"><Info size={14} />Os APK (antigos e novos) continuam a funcionar. Quem tiver o site aberto há muito tempo pode ter de recarregar a página (Ctrl+F5).</div>
          </>}
        </section>

        <section className="card pad">
          <h3 className="section-title"><Bell size={17} />Alertas</h3>
          <SwitchRow checked={s.sec_alert_concurrent_ips} onChange={(v) => set('sec_alert_concurrent_ips', v)} title="A mesma conta a ver de dois IPs ao mesmo tempo" desc="Sinal forte de conta partilhada (ou alguém em casa e no 4G ao mesmo tempo)." />
          <div className="form-grid">
            <AField label="Alertar com mais de N IPs por semana" hint="0 = desligado"><InputNumber {...num('sec_alert_ips_week', 0, 100)} /></AField>
            <AField label="Logins falhados (em 15 min) para alertar" hint="0 = desligado"><InputNumber {...num('sec_alert_failed_logins', 0, 100)} /></AField>
            {s.sec_alert_failed_logins > 0 && <AField label="Bloquear esse IP (min)" hint="0 = só alertar. IPs da rede local nunca são bloqueados."><InputNumber {...num('sec_failed_block_minutes', 0, 1440)} /></AField>}
            <AField label="Ação automática (IPs)" span={s.sec_alert_failed_logins > 0 ? 1 : 2} hint="Para 'dois IPs' e 'demasiados IPs'. Nunca se aplica a administradores.">
              <Select value={s.sec_alert_action} onChange={(v) => set('sec_alert_action', v)} options={[{ value: 'notify', label: 'Só avisar' }, { value: 'block_device', label: 'Bloquear o dispositivo' }, { value: 'block_account', label: 'Bloquear a conta' }]} />
            </AField>
          </div>
          <SwitchRow checked={s.sec_geoip} onChange={(v) => set('sec_geoip', v)} title="Mostrar cidade aproximada dos IPs" desc="Usa o serviço grátis ip-api.com (o IP é enviado para lá). Desligado: só aparece o IP e 'Rede local'." />
        </section>

        <section className="card pad">
          <h3 className="section-title"><Gauge size={17} />Tráfego</h3>
          <div className="form-grid">
            <AField label="Velocidade máx. por stream (Mbps)" hint="0 = sem limite. 8 Mbps chega para 1080p."><InputNumber {...num('traffic_stream_mbps', 0, 1000)} /></AField>
            <AField label="Velocidade máx. total do servidor (Mbps)" hint="0 = sem limite. Põe um pouco abaixo do teu upload."><InputNumber {...num('traffic_server_mbps', 0, 10000)} /></AField>
            <AField label="Teto mensal por conta (GB)" hint="0 = sem teto. Exceções em Utilizadores."><InputNumber {...num('traffic_cap_gb', 0, 100000)} /></AField>
            <AField label="Ao passar o teto">
              <Select value={s.traffic_cap_action} onChange={(v) => set('traffic_cap_action', v)} options={[{ value: 'warn', label: 'Só avisar' }, { value: 'block', label: 'Bloquear até ao próximo mês' }]} />
            </AField>
            <AField label="Guardar histórico (dias)"><InputNumber {...num('traffic_retention_days', 7, 3650)} /></AField>
          </div>
          <Button size="small" className="mt-s" icon={<Activity size={14} />} onClick={() => navigate('/trafego')}>Ver estatísticas de tráfego</Button>
        </section>
      </AForm>
    </>
  );
}
