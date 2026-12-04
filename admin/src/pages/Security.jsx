import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Radio, Smartphone, Monitor, Tv, Shield, Check, X, LogOut, Ban, Trash2, Pencil, Bell, BellOff, Save, Scissors,
  KeyRound, MonitorSmartphone, Gauge, AlertTriangle, Globe, Network, Activity, Info,
} from 'lucide-react';
import { api, timeAgo, formatBytes, formatSpeed } from '../api.js';
import { Spinner, useToast, useConfirm, Segmented, Field, Empty } from '../components/ui.jsx';
import { Toggle } from './Settings.jsx';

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
  return <span className="tag"><k.icon size={12} />{k.label}</span>;
};

const STATUS = {
  pending: ['pill-warn', 'À espera'],
  active: ['pill-success', 'Ativo'],
  revoked: ['pill-muted', 'Sessão terminada'],
  blocked: ['pill-error', 'Bloqueado'],
};

const changed = () => window.dispatchEvent(new Event('movies:security-changed'));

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
      <div className="mb">
        <Segmented
          value={tab}
          onChange={(v) => setParams({ tab: v })}
          options={[
            { value: 'live', label: 'Ao vivo', icon: Radio, count: sum?.live?.count || null },
            { value: 'devices', label: 'Dispositivos', icon: MonitorSmartphone, count: sum?.pending || null },
            { value: 'alerts', label: 'Alertas', icon: Bell, count: sum?.alerts || null },
            { value: 'settings', label: 'Definições', icon: KeyRound },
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
  const toast = useToast();
  const confirm = useConfirm();
  const [rows, setRows] = useState(null);
  const load = useCallback(() => api('/admin/security/live').then(setRows).catch((e) => toast(e.message, 'error')), [toast]);
  useEffect(() => {
    load();
    const t = setInterval(() => document.visibilityState === 'visible' && load(), 3000);
    return () => clearInterval(t);
  }, [load]);

  async function cut(s, revoke) {
    const ok = await confirm({
      title: revoke ? 'Cortar e terminar a sessão?' : 'Cortar esta reprodução?',
      message: revoke
        ? `"${s.title}" para já e o dispositivo "${s.device_name}" tem de voltar a fazer login.`
        : `"${s.title}" para já e este dispositivo não consegue ver nada durante 5 minutos.`,
      confirmLabel: 'Cortar', danger: true,
    });
    if (!ok) return;
    try {
      await api('/admin/security/live/cut', { method: 'POST', body: { key: s.key, minutes: 5, revoke } });
      toast('Reprodução cortada');
      load();
      changed();
    } catch (e) { toast(e.message, 'error'); }
  }

  if (!rows) return <div className="loading-block"><Spinner size={22} /></div>;
  const total = rows.reduce((a, x) => a + x.rate, 0);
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
          <table className="table">
            <thead><tr><th>Quem</th><th>Dispositivo</th><th>A ver</th><th>IP / local</th><th>Velocidade</th><th>Transferido</th><th>Desde</th><th /></tr></thead>
            <tbody>
              {rows.map((s) => (
                <tr key={s.key}>
                  <td><b>{s.display_name || s.username || (s.kind === 'mesh' ? 'Outro servidor' : 'Anónimo')}</b>{s.username && <div className="small muted">@{s.username}</div>}</td>
                  <td><div className="small">{s.device_name}</div><KindTag kind={s.kind} /></td>
                  <td className="ellipsis" style={{ maxWidth: 260 }} title={s.title}>{s.title}</td>
                  <td className="small"><span className="mono">{s.ip}</span>{s.location && <div className="muted">{s.location}</div>}</td>
                  <td className="small">
                    {s.transferring ? <span className="pill pill-success"><span className="pill-dot" />{formatSpeed(s.rate)}</span> : <span className="pill pill-muted">em pausa / buffer cheio</span>}
                    {s.speed_limit > 0 && <div className="muted">limite {Math.round(s.speed_limit / 125000)} Mbps</div>}
                  </td>
                  <td className="small">{formatBytes(s.bytes)}</td>
                  <td className="small muted">{timeAgo(s.started_at)}</td>
                  <td>
                    {s.kind !== 'mesh' && s.kind !== 'anon' && (
                      <div className="row-actions">
                        <button className="icon-btn danger" onClick={() => cut(s, false)} title="Cortar (5 min)"><Scissors size={15} /></button>
                        {s.device_id && <button className="icon-btn danger" onClick={() => cut(s, true)} title="Cortar e terminar a sessão do dispositivo"><LogOut size={15} /></button>}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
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

export function DevicesTable({ userId, showUser }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [rows, setRows] = useState(null);
  const [filter, setFilter] = useState('current');
  const [renaming, setRenaming] = useState(null);

  const load = useCallback(() => api(`/admin/security/devices${userId ? `?user=${userId}` : ''}`).then(setRows).catch((e) => toast(e.message, 'error')), [userId, toast]);
  useEffect(() => {
    load();
    const t = setInterval(() => document.visibilityState === 'visible' && load(), 10000);
    return () => clearInterval(t);
  }, [load]);

  async function act(d, action) {
    const texts = {
      revoke: ['Terminar sessão neste dispositivo?', `"${d.name}" de @${d.username} sai e tem de voltar a fazer login.`, 'Terminar sessão'],
      block: ['Bloquear este dispositivo?', `"${d.name}" de @${d.username} sai e não consegue voltar a entrar (mesmo com a palavra-passe certa).`, 'Bloquear'],
      delete: ['Remover este dispositivo?', 'Sai da lista. Se estava bloqueado, volta a poder pedir acesso.', 'Remover'],
    };
    if (texts[action] && !(await confirm({ title: texts[action][0], message: texts[action][1], confirmLabel: texts[action][2], danger: true }))) return;
    try {
      if (action === 'delete') await api(`/admin/security/devices/${d.id}`, { method: 'DELETE' });
      else await api(`/admin/security/devices/${d.id}/${action}`, { method: 'POST' });
      toast({ approve: 'Dispositivo aprovado', revoke: 'Sessão terminada', block: 'Dispositivo bloqueado', delete: 'Dispositivo removido' }[action]);
      load();
      changed();
    } catch (e) { toast(e.message, 'error'); }
  }

  async function rename(d, name) {
    setRenaming(null);
    if (!name || name === d.name) return;
    try { await api(`/admin/security/devices/${d.id}`, { method: 'PUT', body: { name } }); load(); } catch (e) { toast(e.message, 'error'); }
  }

  if (!rows) return <div className="loading-block"><Spinner size={22} /></div>;
  const pending = rows.filter((d) => d.status === 'pending');
  const list = rows.filter((d) => (filter === 'pending' ? d.status === 'pending' : filter === 'current' ? d.status === 'pending' || d.status === 'active' : true));

  return (
    <>
      <div className="toolbar mb">
        <Segmented
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'current', label: 'Com sessão', count: rows.filter((d) => d.status === 'active' || d.status === 'pending').length },
            { value: 'pending', label: 'À espera', count: pending.length || null },
            { value: 'all', label: 'Todos', count: rows.length },
          ]}
        />
      </div>
      {list.length === 0 ? (
        <div className="card"><Empty icon={MonitorSmartphone} title={filter === 'pending' ? 'Nenhum dispositivo à espera' : 'Sem dispositivos'}>Cada login no site ou nos APK aparece aqui.</Empty></div>
      ) : (
        <div className="card table-card">
          <table className="table">
            <thead><tr>{showUser && <th>Utilizador</th>}<th>Dispositivo</th><th>Estado</th><th>IP / local</th><th>Última atividade</th><th>Entrou</th><th /></tr></thead>
            <tbody>
              {list.map((d) => (
                <tr key={d.id} className={d.status === 'revoked' || d.status === 'blocked' ? 'dimmed' : ''}>
                  {showUser && (
                    <td>
                      <div className="user-cell">
                        <div className="avatar" style={{ background: d.color }}>{(d.display_name || '?').slice(0, 1).toUpperCase()}</div>
                        <div><b>{d.display_name}</b><div className="small muted">@{d.username}{d.role === 'admin' && ' · admin'}</div></div>
                      </div>
                    </td>
                  )}
                  <td>
                    {renaming === d.id ? (
                      <input className="input input-sm" autoFocus defaultValue={d.name} onBlur={(e) => rename(d, e.target.value.trim())} onKeyDown={(e) => { if (e.key === 'Enter') e.target.blur(); if (e.key === 'Escape') setRenaming(null); }} />
                    ) : (
                      <div className="small"><b>{d.name}</b> <button className="icon-btn icon-btn-xs" onClick={() => setRenaming(d.id)} title="Mudar o nome"><Pencil size={12} /></button></div>
                    )}
                    <KindTag kind={d.kind} />
                  </td>
                  <td>
                    <span className={`pill ${STATUS[d.status]?.[0]}`}>{STATUS[d.status]?.[1] || d.status}</span>
                    {d.watching && <div className="small" style={{ color: 'var(--success)' }}>● a ver agora</div>}
                    {!d.watching && d.online && d.status === 'active' && <div className="small muted">online</div>}
                  </td>
                  <td className="small"><span className="mono">{d.ip || '—'}</span>{d.location && <div className="muted">{d.location}</div>}</td>
                  <td className="small muted">{d.last_seen ? timeAgo(d.last_seen) : '—'}</td>
                  <td className="small muted">{timeAgo(d.created_at)}</td>
                  <td>
                    <div className="row-actions">
                      {d.status === 'pending' && <>
                        <button className="btn btn-sm btn-primary" onClick={() => act(d, 'approve')}><Check size={14} />Aprovar</button>
                        <button className="btn btn-sm btn-ghost" onClick={() => act(d, 'block')} title="Recusar e bloquear"><X size={14} />Recusar</button>
                      </>}
                      {d.status === 'active' && <button className="icon-btn" onClick={() => act(d, 'revoke')} title="Terminar sessão"><LogOut size={15} /></button>}
                      {d.status !== 'blocked' && d.status !== 'pending' && d.role !== 'admin' && <button className="icon-btn danger" onClick={() => act(d, 'block')} title="Bloquear dispositivo"><Ban size={15} /></button>}
                      {(d.status === 'blocked' || d.status === 'revoked') && <button className="icon-btn danger" onClick={() => act(d, 'delete')} title={d.status === 'blocked' ? 'Desbloquear (remover da lista)' : 'Remover da lista'}><Trash2 size={15} /></button>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

/* ---------------- Alertas ---------------- */

const ALERT = {
  device_pending: [MonitorSmartphone, 'Dispositivo novo', 'info'],
  concurrent_ips: [AlertTriangle, 'Dois IPs ao mesmo tempo', 'error'],
  ips_week: [Globe, 'Demasiados IPs', 'warn'],
  failed_logins: [KeyRound, 'Logins falhados', 'warn'],
  traffic_cap: [Gauge, 'Teto de tráfego', 'warn'],
};

function AlertsTab() {
  const toast = useToast();
  const confirm = useConfirm();
  const [rows, setRows] = useState(null);
  const load = useCallback(() => api('/admin/security/alerts').then(setRows).catch((e) => toast(e.message, 'error')), [toast]);
  useEffect(() => { load(); }, [load]);

  async function seen() { await api('/admin/security/alerts/seen', { method: 'POST' }).catch(() => {}); load(); changed(); }
  async function clear() {
    if (!(await confirm({ title: 'Apagar todos os alertas?', message: 'O histórico de alertas fica vazio.', confirmLabel: 'Apagar', danger: true }))) return;
    await api('/admin/security/alerts', { method: 'DELETE' }).catch((e) => toast(e.message, 'error'));
    load(); changed();
  }

  if (!rows) return <div className="loading-block"><Spinner size={22} /></div>;
  const unseen = rows.filter((a) => !a.seen).length;
  return (
    <>
      <div className="toolbar mb">
        <button className="btn btn-sm btn-ghost" disabled={!unseen} onClick={seen}><BellOff size={14} />Marcar todos como vistos</button>
        <button className="btn btn-sm btn-ghost" disabled={!rows.length} onClick={clear}><Trash2 size={14} />Apagar todos</button>
        <Link className="btn btn-sm btn-ghost" to="/seguranca?tab=settings"><KeyRound size={14} />Configurar alertas</Link>
      </div>
      {rows.length === 0 ? (
        <div className="card"><Empty icon={Bell} title="Sem alertas">Liga os alertas em Definições (dois IPs ao mesmo tempo, demasiados IPs, logins falhados, teto de tráfego).</Empty></div>
      ) : (
        <div className="card table-card">
          <table className="table">
            <thead><tr><th>Quando</th><th>Tipo</th><th>O que aconteceu</th><th>IP</th><th>Ação automática</th></tr></thead>
            <tbody>
              {rows.map((a) => {
                const [Icon, label, tone] = ALERT[a.type] || [Info, a.type, 'muted'];
                return (
                  <tr key={a.id} className={a.seen ? 'dimmed' : ''}>
                    <td className="small muted" title={new Date(a.ts).toLocaleString('pt-PT')}>{timeAgo(a.ts)}</td>
                    <td><span className={`pill pill-${tone}`}><Icon size={12} />{label}</span></td>
                    <td className="small">{a.message}</td>
                    <td className="small mono">{a.ip || '—'}</td>
                    <td className="small">{a.action ? <span className="pill pill-error">{a.action}</span> : <span className="muted">—</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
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
  const toast = useToast();
  const [s, setS] = useState(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => api('/admin/settings').then((d) => { setS(Object.fromEntries(KEYS.map((k) => [k, d[k]]))); setDirty(false); }).catch((e) => toast(e.message, 'error')), [toast]);
  useEffect(() => { load(); }, [load]);

  const set = (k, v) => { setS((x) => ({ ...x, [k]: v })); setDirty(true); };
  const num = (k, min = 0, max) => ({
    type: 'number', min, max, className: 'input', value: s?.[k] ?? 0,
    onChange: (e) => set(k, e.target.value === '' ? '' : Number(e.target.value)),
  });

  async function save() {
    setSaving(true);
    try {
      await api('/admin/settings', { method: 'PUT', body: s });
      toast('Definições de segurança guardadas');
      load();
    } catch (e) { toast(e.message, 'error'); } finally { setSaving(false); }
  }

  if (!s) return <div className="loading-block"><Spinner size={22} /></div>;
  return (
    <>
      <div className="toolbar mb">
        <span className="muted small">Tudo desligado = funciona como antes. Aplica-se na hora a site e APK.</span>
        <button className="btn btn-primary ml-auto" disabled={saving || !dirty} onClick={save}>{saving ? <Spinner /> : <Save size={16} />} Guardar</button>
      </div>
      <div className="settings-grid">
        <section className="card pad">
          <h3 className="section-title"><MonitorSmartphone size={17} />Dispositivos</h3>
          <div className="form-grid">
            <Field label="Aprovar dispositivos novos" span={2} hint="Um dispositivo à espera mostra 'À espera de aprovação' e entra sozinho quando aprovares. Os administradores nunca ficam à espera.">
              <select className="input" value={s.sec_approval} onChange={(e) => set('sec_approval', e.target.value)}>
                <option value="off">Desligado — entra logo</option>
                <option value="over_limit">Só quando passa o limite de dispositivos</option>
                <option value="always">Sempre — cada dispositivo novo precisa da minha aprovação</option>
              </select>
            </Field>
          </div>
          <Toggle checked={s.sec_device_limit} onChange={(v) => set('sec_device_limit', v)} title="Limitar dispositivos por conta" desc="Conta só dispositivos com sessão ativa. Podes dar um valor diferente a cada pessoa em Utilizadores." />
          {(s.sec_device_limit || s.sec_approval === 'over_limit') && (
            <div className="form-grid">
              <Field label="Máximo de dispositivos"><input {...num('sec_max_devices', 1, 20)} /></Field>
              {s.sec_approval !== 'over_limit' && (
                <Field label="Ao passar o limite">
                  <select className="input" value={s.sec_limit_action} onChange={(e) => set('sec_limit_action', e.target.value)}>
                    <option value="block">Recusar o login novo</option>
                    <option value="replace_oldest">Terminar a sessão do mais antigo</option>
                  </select>
                </Field>
              )}
            </div>
          )}
          <div className="form-grid">
            <Field label="Terminar sessões sem uso há (dias)" hint="0 = nunca"><input {...num('sec_inactive_days', 0, 365)} /></Field>
          </div>
          <Toggle checked={s.sec_legacy_sessions} onChange={(v) => set('sec_legacy_sessions', v)} title="Aceitar sessões antigas" desc="Sessões abertas antes desta versão não têm dispositivo (não aparecem na lista nem se podem terminar uma a uma). Desliga quando todos tiverem voltado a entrar — quem tiver uma sessão antiga tem de fazer login outra vez." />
        </section>

        <section className="card pad">
          <h3 className="section-title"><Tv size={17} />Ecrãs e links de vídeo</h3>
          <Toggle checked={s.sec_stream_limit} onChange={(v) => set('sec_stream_limit', v)} title="Limitar ecrãs a ver ao mesmo tempo" desc="Como na Netflix: o ecrã a mais vê 'Há demasiados ecrãs a ver nesta conta'. Um ecrã fica livre ~90 s depois de fechar ou pausar o vídeo." />
          {s.sec_stream_limit && <div className="form-grid"><Field label="Máximo de ecrãs por conta"><input {...num('sec_max_streams', 1, 10)} /></Field></div>}
          <div className="section-label mt">Links protegidos</div>
          <Toggle checked={s.sec_secure_links} onChange={(v) => set('sec_secure_links', v)} title="Links de vídeo que não servem para partilhar" desc="O link do vídeo deixa de levar a sessão: vale só para aquele título, naquele dispositivo, e expira. Terminar a sessão mata o link no momento." />
          {s.sec_secure_links && <>
            <div className="form-grid"><Field label="Validade do link (horas)"><input {...num('sec_link_hours', 1, 72)} /></Field></div>
            <div className="note note-warn small"><AlertTriangle size={14} />Quem tiver o APK antigo deixa de conseguir ver vídeos até instalar o novo. Liga só depois de toda a gente atualizar.</div>
          </>}
        </section>

        <section className="card pad">
          <h3 className="section-title"><Bell size={17} />Alertas</h3>
          <Toggle checked={s.sec_alert_concurrent_ips} onChange={(v) => set('sec_alert_concurrent_ips', v)} title="A mesma conta a ver de dois IPs ao mesmo tempo" desc="Sinal forte de conta partilhada (ou alguém em casa e no 4G ao mesmo tempo)." />
          <div className="form-grid">
            <Field label="Alertar com mais de N IPs por semana" hint="0 = desligado"><input {...num('sec_alert_ips_week', 0, 100)} /></Field>
            <Field label="Logins falhados (em 15 min) para alertar" hint="0 = desligado"><input {...num('sec_alert_failed_logins', 0, 100)} /></Field>
            {s.sec_alert_failed_logins > 0 && <Field label="Bloquear esse IP (min)" hint="0 = só alertar. IPs da rede local nunca são bloqueados."><input {...num('sec_failed_block_minutes', 0, 1440)} /></Field>}
            <Field label="Ação automática (IPs)" span={s.sec_alert_failed_logins > 0 ? 1 : 2} hint="Para 'dois IPs' e 'demasiados IPs'. Nunca se aplica a administradores.">
              <select className="input" value={s.sec_alert_action} onChange={(e) => set('sec_alert_action', e.target.value)}>
                <option value="notify">Só avisar</option>
                <option value="block_device">Bloquear o dispositivo</option>
                <option value="block_account">Bloquear a conta</option>
              </select>
            </Field>
          </div>
          <Toggle checked={s.sec_geoip} onChange={(v) => set('sec_geoip', v)} title="Mostrar cidade aproximada dos IPs" desc="Usa o serviço grátis ip-api.com (o IP é enviado para lá). Desligado: só aparece o IP e 'Rede local'." />
        </section>

        <section className="card pad">
          <h3 className="section-title"><Gauge size={17} />Tráfego</h3>
          <div className="form-grid">
            <Field label="Velocidade máx. por stream (Mbps)" hint="0 = sem limite. 8 Mbps chega para 1080p."><input {...num('traffic_stream_mbps', 0, 1000)} /></Field>
            <Field label="Velocidade máx. total do servidor (Mbps)" hint="0 = sem limite. Põe um pouco abaixo do teu upload."><input {...num('traffic_server_mbps', 0, 10000)} /></Field>
            <Field label="Teto mensal por conta (GB)" hint="0 = sem teto. Exceções em Utilizadores."><input {...num('traffic_cap_gb', 0, 100000)} /></Field>
            <Field label="Ao passar o teto">
              <select className="input" value={s.traffic_cap_action} onChange={(e) => set('traffic_cap_action', e.target.value)}>
                <option value="warn">Só avisar</option>
                <option value="block">Bloquear até ao próximo mês</option>
              </select>
            </Field>
            <Field label="Guardar histórico (dias)"><input {...num('traffic_retention_days', 7, 3650)} /></Field>
          </div>
          <Link className="btn btn-sm btn-ghost mt-s" to="/trafego"><Activity size={14} />Ver estatísticas de tráfego</Link>
        </section>
      </div>
    </>
  );
}
