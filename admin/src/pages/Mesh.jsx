import { useEffect, useState } from 'react';
import {
  Network, KeyRound, Server, Plus, Copy, Check, Trash2, Ban, RotateCcw, RefreshCw, Plug, CheckCircle2, AlertTriangle, Film, Tv,
  Save, Eye, EyeOff, Share2, Link2, Clock, Pencil, Lock, Download,
} from 'lucide-react';
import { api, API_BASE, timeAgo } from '../api.js';
import { Alert, App, Button, Checkbox, Input, Modal, Segmented, Spin, Tag, Tooltip } from 'antd';
import { Empty } from '../components/ui.jsx';
import ResponsiveTable from '../components/ResponsiveTable.jsx';
import { AForm, AField, SwitchRow as Toggle } from '../components/AntdForm.jsx';

const URL_KEY = 'movies.admin.meshMyUrl';
const defaultMyUrl = () => {
  try { const saved = localStorage.getItem(URL_KEY); if (saved) return saved; } catch { /* */ }
  return /^https?:\/\//.test(API_BASE) ? API_BASE : `${window.location.origin}${API_BASE}`;
};

export default function Mesh() {
  const { message, modal } = App.useApp();
  const toast = (text, type = 'success') => message[type === 'error' ? 'error' : 'success'](text);
  const confirm = ({ title, message: content, confirmLabel, danger }) => modal.confirm({
    title, content, okText: confirmLabel, cancelText: 'Cancelar', okButtonProps: { danger: !!danger },
  });
  const [data, setData] = useState(null);
  const [cfg, setCfg] = useState(null);
  const [savingCfg, setSavingCfg] = useState(false);
  const [myUrl, setMyUrl] = useState(defaultMyUrl);
  const [newToken, setNewToken] = useState({ label: '', allowStream: true, allowEdit: false, allowDownload: false });
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState(null);
  const [addMode, setAddMode] = useState('invite');
  const [peerForm, setPeerForm] = useState({ invite: '', url: '', token: '', name: '' });
  const [test, setTest] = useState(null);
  const [busy, setBusy] = useState('');

  const load = () => api('/admin/mesh').then((d) => { setData(d); setCfg((c) => c || d.settings); }).catch((e) => toast(e.message, 'error'));
  useEffect(() => { load(); /* eslint-disable-next-line */ }, []);

  const saveCfg = async () => {
    setSavingCfg(true);
    try {
      await api('/admin/settings', { method: 'PUT', body: { mesh_enabled: cfg.enabled, mesh_show_remote: cfg.showRemote, mesh_name: cfg.name } });
      try { localStorage.setItem(URL_KEY, myUrl); } catch { /* */ }
      toast('APIMesh guardado');
      load();
    } catch (e) { toast(e.message, 'error'); } finally { setSavingCfg(false); }
  };

  const createToken = async () => {
    setCreating(true);
    try {
      const t = await api('/admin/mesh/tokens', { method: 'POST', body: { ...newToken, myUrl } });
      setCreated(t);
      setNewToken({ label: '', allowStream: true, allowEdit: false, allowDownload: false });
      load();
    } catch (e) { toast(e.message, 'error'); } finally { setCreating(false); }
  };

  const tokenAction = async (t, action) => {
    if (action === 'delete' && !(await confirm({ title: 'Apagar token?', message: `"${t.label}" deixa de conseguir ver o teu catálogo.`, confirmLabel: 'Apagar', danger: true }))) return;
    if (action === 'edit' && !t.allow_edit && !(await confirm({
      title: `Deixar "${t.label}" editar os teus títulos?`,
      message: 'Esse servidor passa a poder mudar a informação (nome, sinopse, ano, géneros, nota), as capas, as legendas e a intro/créditos dos teus filmes e séries. Nunca pode apagar, converter, mover nem mexer em ficheiros ou pastas. Tudo o que fizer fica na tua Auditoria.',
      confirmLabel: 'Deixar editar',
    }))) return;
    if (action === 'download' && !t.allow_download && !(await confirm({
      title: `Deixar "${t.label}" descarregar no teu servidor?`,
      message: 'Na página Procurar/Pedidos desse servidor passa a aparecer a opção de pôr o download no TEU uTorrent: o ficheiro fica nos teus discos e entra na tua biblioteca. Não pode apagar, mover nem mexer nos teus ficheiros. Cada download fica na tua Auditoria.',
      confirmLabel: 'Deixar descarregar',
    }))) return;
    if (action === 'revoke' && !(await confirm({ title: 'Revogar token?', message: `"${t.label}" deixa de conseguir ver o teu catálogo (podes reativar depois).`, confirmLabel: 'Revogar', danger: true }))) return;
    try {
      if (action === 'delete') await api(`/admin/mesh/tokens/${t.id}`, { method: 'DELETE' });
      else await api(`/admin/mesh/tokens/${t.id}`, { method: 'PUT', body: action === 'stream' ? { allowStream: !t.allow_stream } : action === 'edit' ? { allowEdit: !t.allow_edit } : action === 'download' ? { allowDownload: !t.allow_download } : { revoked: action === 'revoke' } });
      load();
    } catch (e) { toast(e.message, 'error'); }
  };

  const peerBody = () => (addMode === 'invite' ? { invite: peerForm.invite.trim(), name: peerForm.name } : { url: peerForm.url, token: peerForm.token.trim(), name: peerForm.name });
  const testPeer = async () => {
    setBusy('test');
    setTest(null);
    try { setTest(await api('/admin/mesh/test', { method: 'POST', body: peerBody() })); } catch (e) { setTest({ ok: false, error: e.message }); } finally { setBusy(''); }
  };
  const addPeer = async () => {
    setBusy('add');
    try {
      const p = await api('/admin/mesh/peers', { method: 'POST', body: peerBody() });
      toast(`Ligado a ${p.name}`);
      setPeerForm({ invite: '', url: '', token: '', name: '' });
      setTest(null);
      load();
    } catch (e) { toast(e.message, 'error'); } finally { setBusy(''); }
  };
  const peerAction = async (p, action) => {
    if (action === 'delete' && !(await confirm({ title: `Remover ${p.name}?`, message: 'Os títulos deste servidor deixam de aparecer no teu site.', confirmLabel: 'Remover', danger: true }))) return;
    setBusy(`${action}:${p.id}`);
    try {
      if (action === 'delete') await api(`/admin/mesh/peers/${p.id}`, { method: 'DELETE' });
      else if (action === 'toggle') await api(`/admin/mesh/peers/${p.id}`, { method: 'PUT', body: { enabled: !p.enabled } });
      else if (action === 'check') {
        const r = await api(`/admin/mesh/peers/${p.id}/check`, { method: 'POST' });
        toast(r.ok ? `${p.name}: ligado (${r.latency} ms, ${r.catalog?.items ?? 0} títulos)` : `${p.name}: ${r.error}`, r.ok ? 'success' : 'error');
      }
      load();
    } catch (e) { toast(e.message, 'error'); } finally { setBusy(''); }
  };

  if (!data || !cfg) return <div className="page"><div className="loading-block"><Spin /></div></div>;
  const cfgDirty = cfg.enabled !== data.settings.enabled || cfg.showRemote !== data.settings.showRemote || (cfg.name || '') !== (data.settings.name || '') || myUrl !== defaultMyUrl();
  const remoteTotal = data.peers.reduce((a, p) => a + (p.movies || 0) + (p.series || 0), 0);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>APIMesh</h1>
          <p className="muted">Rede entre servidores MOVIESFLIX: partilha o teu catálogo com quem tiver um token teu e vê no teu site os filmes e séries dos servidores a que te ligas.</p>
        </div>
      </div>

      <div className="mesh-diagram card pad">
        <div className="mesh-node me"><Server size={20} /><b>{cfg.name || data.me.name}</b><span className="small muted">{data.me.movies} filmes · {data.me.series} séries</span></div>
        <div className="mesh-links">
          <span className={`mesh-link ${cfg.enabled ? 'on' : ''}`}><Share2 size={13} />{cfg.enabled ? `a partilhar · ${data.tokens.filter((t) => !t.revoked).length} token(s)` : 'partilha desligada'}</span>
          <span className={`mesh-link ${data.peers.some((p) => p.enabled) ? 'on' : ''}`}><Link2 size={13} />{data.peers.filter((p) => p.enabled).length} servidor(es) ligados · {remoteTotal} títulos</span>
        </div>
        <div className="mesh-peers-mini">
          {data.peers.length === 0 ? <span className="small muted">Nenhum servidor ligado</span> : data.peers.map((p) => (
            <div key={p.id} className={`mesh-node ${p.status === 'ok' && p.enabled ? 'ok' : p.enabled ? 'bad' : 'off'}`}><Server size={16} /><b>{p.name}</b><span className="small muted">{p.movies ?? 0} filmes · {p.series ?? 0} séries</span></div>
          ))}
        </div>
      </div>

      {/* ---------- este servidor ---------- */}
      <section className="card pad mt">
        <div className="card-head">
          <h3><Server size={17} />Este servidor</h3>
          <Button type="primary" size="small" disabled={!cfgDirty} loading={savingCfg} onClick={saveCfg} icon={<Save size={14} />}>Guardar</Button>
        </div>
        <AForm><div className="form-grid cols-4">
          <AField label="Nome na rede" span={2} hint="Como os outros servidores te veem">
            <Input value={cfg.name || ''} placeholder={data.me.name} onChange={(e) => setCfg({ ...cfg, name: e.target.value })} />
          </AField>
          <AField label="Endereço da minha API" span={2} hint="O endereço público da tua API, que vai no convite (ex.: https://api-moviesv2.dominio.pt)">
            <Input className="mono" value={myUrl} onChange={(e) => setMyUrl(e.target.value)} />
          </AField>
        </div></AForm>
        <Toggle checked={cfg.enabled} onChange={(v) => setCfg({ ...cfg, enabled: v })} title="Partilhar o meu catálogo" desc="Quem tiver um token teu vê os teus filmes e séries. Desligado, todos os tokens deixam de funcionar." />
        <Toggle checked={cfg.showRemote} onChange={(v) => setCfg({ ...cfg, showRemote: v })} title="Mostrar no meu site os títulos da rede" desc="Aparecem misturados com os teus, como se fossem teus — nas filas da página inicial, em Filmes, Séries, pesquisa, Continuar a ver e A minha lista. Se já tiveres o mesmo título, fica o teu." />
      </section>

      {/* ---------- tokens ---------- */}
      <section className="card pad mt">
        <h3 className="section-title"><KeyRound size={17} />Tokens de acesso <span className="muted small">— quem pode ver o meu catálogo</span></h3>
        <div className="mesh-new-token">
          <Input placeholder="Para quem é? (ex.: Zé, servidor do Rui)" value={newToken.label} onChange={(e) => setNewToken({ ...newToken, label: e.target.value })} onPressEnter={() => newToken.label && createToken()} />
          <Checkbox checked={newToken.allowStream} onChange={(e) => setNewToken({ ...newToken, allowStream: e.target.checked })}>Pode ver os vídeos</Checkbox>
          <Tooltip title="Informação, capas, legendas e intro/créditos — nunca apagar, converter, mover ou ficheiros"><Checkbox checked={newToken.allowEdit} onChange={(e) => setNewToken({ ...newToken, allowEdit: e.target.checked })}>Pode editar</Checkbox></Tooltip>
          <Tooltip title="Pode pôr downloads no teu uTorrent (ficam nos teus discos e na tua biblioteca)"><Checkbox checked={newToken.allowDownload} onChange={(e) => setNewToken({ ...newToken, allowDownload: e.target.checked })}>Pode descarregar</Checkbox></Tooltip>
          <Button type="primary" disabled={!newToken.label} loading={creating} onClick={createToken} icon={<Plus size={15} />}>Gerar token</Button>
        </div>
        {!cfg.enabled && <Alert className="mt-s" type="warning" showIcon title='A partilha está desligada — os tokens só funcionam depois de ligares "Partilhar o meu catálogo".' />}
        {data.tokens.length === 0 ? <Empty icon={KeyRound} title="Ainda não deste acesso a ninguém">Gera um token e envia o convite à outra pessoa.</Empty> : (
          <div className="mt"><ResponsiveTable size="middle" rowKey="id" dataSource={data.tokens} pagination={false} columns={tokenColumns(tokenAction)} rowClassName={(t) => (t.revoked ? 'row-muted' : '')} /></div>
        )}
      </section>

      {/* ---------- servidores ligados ---------- */}
      <section className="card pad mt">
        <h3 className="section-title"><Network size={17} />Servidores ligados <span className="muted small">— de quem vejo o catálogo</span></h3>
        <div className="mesh-add">
          <Segmented size="small" value={addMode} onChange={(v) => { setAddMode(v); setTest(null); }} options={[{ value: 'invite', label: 'Convite' }, { value: 'manual', label: 'Endereço + token' }]} />
          <AForm><div className="form-grid cols-4 mt-s">
            {addMode === 'invite' ? (
              <AField label="Convite" span={3} hint="O texto mfx1:… que a outra pessoa te enviou">
                <Input className="mono" value={peerForm.invite} placeholder="mfx1:eyJ1Ijoi…" onChange={(e) => { setPeerForm({ ...peerForm, invite: e.target.value }); setTest(null); }} />
              </AField>
            ) : (<>
              <AField label="Endereço da API" span={2} hint="ex.: https://api-movies.dominio-do-ze.pt">
                <Input className="mono" value={peerForm.url} placeholder="https://…" onChange={(e) => { setPeerForm({ ...peerForm, url: e.target.value }); setTest(null); }} />
              </AField>
              <AField label="Token" hint="Começa por mfx_">
                <Input className="mono" value={peerForm.token} placeholder="mfx_…" onChange={(e) => { setPeerForm({ ...peerForm, token: e.target.value }); setTest(null); }} />
              </AField>
            </>)}
            <AField label="Nome (opcional)" hint="Como aparece no teu site">
              <Input value={peerForm.name} placeholder={test?.info?.name || 'Servidor do Zé'} onChange={(e) => setPeerForm({ ...peerForm, name: e.target.value })} />
            </AField>
          </div></AForm>
          <div className="test-row">
            <Button disabled={(!!busy && busy !== 'test') || (addMode === 'invite' ? !peerForm.invite : !peerForm.url || !peerForm.token)} loading={busy === 'test'} onClick={testPeer} icon={<Plug size={15} />}>Testar ligação</Button>
            <Button type="primary" disabled={(!!busy && busy !== 'add') || !test?.ok} loading={busy === 'add'} onClick={addPeer} icon={<Plus size={15} />}>Ligar</Button>
            {test && (test.ok
              ? <span className="ok small"><CheckCircle2 size={14} /><b>{test.info.name}</b> · {test.info.movies} filmes, {test.info.series} séries · {test.latency} ms{test.info.stream === false ? ' · só catálogo' : ''}</span>
              : <span className="err small"><AlertTriangle size={14} />{test.error}</span>)}
          </div>
        </div>

        {data.peers.length === 0 ? <Empty icon={Network} title="Ainda não estás ligado a ninguém">Pede um convite a quem também tem MOVIESFLIX e cola-o acima.</Empty> : (
          <div className="mesh-peer-list mt">
            {data.peers.map((p) => (
              <div key={p.id} className={`mesh-peer ${!p.enabled ? 'off' : p.status === 'ok' ? 'ok' : p.status === 'error' ? 'bad' : ''}`}>
                <div className="mesh-peer-main">
                  <div className="mesh-peer-title">
                    <Server size={16} />
                    <b>{p.name}</b>
                    {!p.enabled ? <Tag>desligado</Tag> : p.status === 'ok' ? <Tag color="success">ligado</Tag> : p.status === 'error' ? <Tag color="error">erro</Tag> : <Tag>por verificar</Tag>}
                    {p.remote_name && p.remote_name !== p.name && <span className="small muted">({p.remote_name})</span>}
                  </div>
                  <div className="small muted mono ellipsis">{p.url}</div>
                  <div className="mesh-peer-stats small">
                    <span><Film size={13} />{p.movies ?? '—'} filmes</span>
                    <span><Tv size={13} />{p.series ?? '—'} séries · {p.episodes ?? '—'} episódios</span>
                    {p.latency_ms != null && <span>{p.latency_ms} ms</span>}
                    {p.can_edit ? <span className="ok" title="O dono deixa-te editar a informação, capas, legendas e intro/créditos dos títulos dele (na Biblioteca → Rede)"><Pencil size={13} />podes editar</span> : <span className="muted" title="O dono deste servidor ainda não te deu permissão para editar (no APIMesh dele: 'Pode editar' no token que te deu). Depois carrega em Verificar."><Lock size={13} />só ver</span>}
                    {p.can_download ? <span className="ok" title="O dono deixa-te pôr downloads no uTorrent dele (em Procurar e Pedidos escolhes a máquina)"><Download size={13} />podes descarregar</span> : null}
                    {p.last_checked && <span><Clock size={13} />{timeAgo(p.last_checked)}</span>}
                    {p.cached && <span className="muted">em cache: {p.cached.items} títulos</span>}
                  </div>
                  {p.last_error && p.status === 'error' && <div className="small err">{p.last_error}</div>}
                </div>
                <div className="mesh-peer-actions">
                  <Button size="small" disabled={!!busy && busy !== `check:${p.id}`} loading={busy === `check:${p.id}`} onClick={() => peerAction(p, 'check')} icon={<RefreshCw size={14} />}>Verificar</Button>
                  <Button size="small" disabled={!!busy} loading={busy === `toggle:${p.id}`} onClick={() => peerAction(p, 'toggle')}>{p.enabled ? 'Desligar' : 'Ligar'}</Button>
                  <Button size="small" type="text" danger title="Remover" onClick={() => peerAction(p, 'delete')} icon={<Trash2 size={15} />} />
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <Modal open={!!created} onCancel={() => setCreated(null)} width={640}
        title={<div className="antd-modal-title">Token criado<div className="antd-modal-sub">Para {created?.label || ''} — copia agora: o token não volta a aparecer</div></div>}
        footer={<Button type="primary" onClick={() => setCreated(null)}>Feito</Button>}>
        {created && (
          <div className="mesh-created">
            {created.invite && <CopyBox label="Convite (o mais simples — a outra pessoa cola isto em APIMesh → Servidores ligados)" value={created.invite} />}
            <CopyBox label="Endereço da minha API" value={myUrl} />
            <CopyBox label="Token" value={created.token} />
            <p className="small muted">Se o endereço estiver errado, corrige-o em "Este servidor" e gera outro token. A outra pessoa precisa de conseguir chegar à tua API pela internet.</p>
          </div>
        )}
      </Modal>
    </div>
  );
}

function CopyBox({ label, value }) {
  const [done, setDone] = useState(false);
  const copy = () => navigator.clipboard?.writeText(value).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); }).catch(() => {});
  return (
    <div className="copy-box">
      <div className="small muted">{label}</div>
      <div className="copy-row">
        <code className="mono">{value}</code>
        <Button size="small" onClick={copy} icon={done ? <Check size={14} /> : <Copy size={14} />}>{done ? 'Copiado' : 'Copiar'}</Button>
      </div>
    </div>
  );
}

function tokenColumns(tokenAction) {
  return [
    { title: 'Para', key: 'label', mobile: true, render: (_, t) => <><b>{t.label}</b>{t.created_by && <div className="small muted">por {t.created_by}</div>}</> },
    { title: 'Token', key: 'prefix', render: (_, t) => <span className="mono small">{t.token_prefix}…</span> },
    {
      title: 'Permissões', key: 'perms', render: (_, t) => (
        <div className="mesh-perms">
          <Tooltip title="Mudar"><Tag className="antd-tag-icon tag-click" onClick={() => tokenAction(t, 'stream')}>{t.allow_stream ? <><Eye size={11} />catálogo + vídeos</> : <><EyeOff size={11} />só catálogo</>}</Tag></Tooltip>
          <Tooltip title={t.allow_edit ? 'Pode editar informação, capas, legendas e intro/créditos dos teus títulos (nunca apagar nem ficheiros). Clica para tirar.' : 'Só vê. Clica para deixar editar informação, capas, legendas e intro/créditos.'}>
            <Tag className="antd-tag-icon tag-click" color={t.allow_edit ? 'warning' : undefined} onClick={() => tokenAction(t, 'edit')}>{t.allow_edit ? <><Pencil size={11} />pode editar</> : <><Lock size={11} />não edita</>}</Tag>
          </Tooltip>
          <Tooltip title={t.allow_download ? 'Pode pôr downloads no teu uTorrent. Clica para tirar.' : 'Não descarrega aqui. Clica para deixar pôr downloads no teu uTorrent.'}>
            <Tag className="antd-tag-icon tag-click" color={t.allow_download ? 'warning' : undefined} onClick={() => tokenAction(t, 'download')}>{t.allow_download ? <><Download size={11} />pode descarregar</> : <><Lock size={11} />não descarrega</>}</Tag>
          </Tooltip>
        </div>
      ),
    },
    { title: 'Criado', key: 'created', render: (_, t) => <span className="small muted nowrap">{timeAgo(t.created_at)}</span> },
    { title: 'Último uso', key: 'used', render: (_, t) => <span className="small">{t.last_used_at ? <>{timeAgo(t.last_used_at)}<div className="muted">{[t.last_server, t.last_ip].filter(Boolean).join(' · ')}</div></> : <span className="muted">nunca</span>}</span> },
    { title: 'Usos', dataIndex: 'uses', key: 'uses', align: 'right', render: (v) => <span className="mono small">{v}</span> },
    { title: 'Estado', key: 'state', mobile: true, mobileWidth: 92, render: (_, t) => (t.revoked ? <Tag color="error">revogado</Tag> : <Tag color="success">ativo</Tag>) },
    {
      title: '', detailTitle: 'Ações', key: 'actions', align: 'right', width: 90, render: (_, t) => (
        <span className="row-actions">
          {t.revoked
            ? <Button type="text" size="small" title="Reativar" onClick={() => tokenAction(t, 'restore')} icon={<RotateCcw size={15} />} />
            : <Button type="text" size="small" title="Revogar" onClick={() => tokenAction(t, 'revoke')} icon={<Ban size={15} />} />}
          <Button type="text" size="small" danger title="Apagar" onClick={() => tokenAction(t, 'delete')} icon={<Trash2 size={15} />} />
        </span>
      ),
    },
  ];
}
