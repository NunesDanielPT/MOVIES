import { useEffect, useState } from 'react';
import {
  Network, KeyRound, Server, Plus, Copy, Check, Trash2, Ban, RotateCcw, RefreshCw, Plug, CheckCircle2, AlertTriangle, Film, Tv,
  Save, Eye, EyeOff, Share2, Link2, Clock, Pencil, Lock, Download,
} from 'lucide-react';
import { api, API_BASE, timeAgo } from '../api.js';
import { Field, Spinner, useToast, useConfirm, Empty, Modal } from '../components/ui.jsx';

const URL_KEY = 'movies.admin.meshMyUrl';
const defaultMyUrl = () => {
  try { const saved = localStorage.getItem(URL_KEY); if (saved) return saved; } catch { /* */ }
  return /^https?:\/\//.test(API_BASE) ? API_BASE : `${window.location.origin}${API_BASE}`;
};

export default function Mesh() {
  const toast = useToast();
  const confirm = useConfirm();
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

  if (!data || !cfg) return <div className="page"><div className="loading-block"><Spinner size={22} /></div></div>;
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
          <button className="btn btn-sm btn-primary" disabled={!cfgDirty || savingCfg} onClick={saveCfg}>{savingCfg ? <Spinner size={14} /> : <Save size={14} />}Guardar</button>
        </div>
        <div className="form-grid cols-4">
          <Field label="Nome na rede" span={2} hint="Como os outros servidores te veem">
            <input className="input" value={cfg.name || ''} placeholder={data.me.name} onChange={(e) => setCfg({ ...cfg, name: e.target.value })} />
          </Field>
          <Field label="Endereço da minha API" span={2} hint="O endereço público da tua API, que vai no convite (ex.: https://api-moviesv2.dominio.pt)">
            <input className="input mono" value={myUrl} onChange={(e) => setMyUrl(e.target.value)} />
          </Field>
        </div>
        <Toggle checked={cfg.enabled} onChange={(v) => setCfg({ ...cfg, enabled: v })} title="Partilhar o meu catálogo" desc="Quem tiver um token teu vê os teus filmes e séries. Desligado, todos os tokens deixam de funcionar." />
        <Toggle checked={cfg.showRemote} onChange={(v) => setCfg({ ...cfg, showRemote: v })} title="Mostrar no meu site os títulos da rede" desc="Aparecem misturados com os teus, como se fossem teus — nas filas da página inicial, em Filmes, Séries, pesquisa, Continuar a ver e A minha lista. Se já tiveres o mesmo título, fica o teu." />
      </section>

      {/* ---------- tokens ---------- */}
      <section className="card pad mt">
        <h3 className="section-title"><KeyRound size={17} />Tokens de acesso <span className="muted small">— quem pode ver o meu catálogo</span></h3>
        <div className="mesh-new-token">
          <input className="input" placeholder="Para quem é? (ex.: Zé, servidor do Rui)" value={newToken.label} onChange={(e) => setNewToken({ ...newToken, label: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && newToken.label && createToken()} />
          <label className="check-inline"><input type="checkbox" checked={newToken.allowStream} onChange={(e) => setNewToken({ ...newToken, allowStream: e.target.checked })} /><span>Pode ver os vídeos</span></label>
          <label className="check-inline" title="Informação, capas, legendas e intro/créditos — nunca apagar, converter, mover ou ficheiros"><input type="checkbox" checked={newToken.allowEdit} onChange={(e) => setNewToken({ ...newToken, allowEdit: e.target.checked })} /><span>Pode editar</span></label>
          <label className="check-inline" title="Pode pôr downloads no teu uTorrent (ficam nos teus discos e na tua biblioteca)"><input type="checkbox" checked={newToken.allowDownload} onChange={(e) => setNewToken({ ...newToken, allowDownload: e.target.checked })} /><span>Pode descarregar</span></label>
          <button className="btn btn-primary" disabled={!newToken.label || creating} onClick={createToken}>{creating ? <Spinner /> : <Plus size={15} />}Gerar token</button>
        </div>
        {!cfg.enabled && <div className="alert alert-warn small mt-s"><AlertTriangle size={14} />A partilha está desligada — os tokens só funcionam depois de ligares "Partilhar o meu catálogo".</div>}
        {data.tokens.length === 0 ? <Empty icon={KeyRound} title="Ainda não deste acesso a ninguém">Gera um token e envia o convite à outra pessoa.</Empty> : (
          <div className="table-wrap mt">
            <table className="table mesh-table">
              <thead><tr><th>Para</th><th>Token</th><th>Permissões</th><th>Criado</th><th>Último uso</th><th className="ta-r">Usos</th><th>Estado</th><th /></tr></thead>
              <tbody>
                {data.tokens.map((t) => (
                  <tr key={t.id} className={t.revoked ? 'row-muted' : ''}>
                    <td><b>{t.label}</b>{t.created_by && <div className="small muted">por {t.created_by}</div>}</td>
                    <td className="mono small">{t.token_prefix}…</td>
                    <td>
                      <div className="mesh-perms">
                        <button className="tag tag-btn" onClick={() => tokenAction(t, 'stream')} title="Mudar">{t.allow_stream ? <><Eye size={11} />catálogo + vídeos</> : <><EyeOff size={11} />só catálogo</>}</button>
                        <button className={`tag tag-btn ${t.allow_edit ? 'tag-warn' : ''}`} onClick={() => tokenAction(t, 'edit')} title={t.allow_edit ? 'Pode editar informação, capas, legendas e intro/créditos dos teus títulos (nunca apagar nem ficheiros). Clica para tirar.' : 'Só vê. Clica para deixar editar informação, capas, legendas e intro/créditos.'}>
                          {t.allow_edit ? <><Pencil size={11} />pode editar</> : <><Lock size={11} />não edita</>}
                        </button>
                        <button className={`tag tag-btn ${t.allow_download ? 'tag-warn' : ''}`} onClick={() => tokenAction(t, 'download')} title={t.allow_download ? 'Pode pôr downloads no teu uTorrent. Clica para tirar.' : 'Não descarrega aqui. Clica para deixar pôr downloads no teu uTorrent.'}>
                          {t.allow_download ? <><Download size={11} />pode descarregar</> : <><Lock size={11} />não descarrega</>}
                        </button>
                      </div>
                    </td>
                    <td className="small muted nowrap">{timeAgo(t.created_at)}</td>
                    <td className="small">{t.last_used_at ? <>{timeAgo(t.last_used_at)}<div className="muted">{[t.last_server, t.last_ip].filter(Boolean).join(' · ')}</div></> : <span className="muted">nunca</span>}</td>
                    <td className="mono small ta-r">{t.uses}</td>
                    <td>{t.revoked ? <span className="pill pill-error">revogado</span> : <span className="pill pill-success">ativo</span>}</td>
                    <td className="ta-r nowrap">
                      {t.revoked
                        ? <button className="icon-btn" title="Reativar" onClick={() => tokenAction(t, 'restore')}><RotateCcw size={15} /></button>
                        : <button className="icon-btn" title="Revogar" onClick={() => tokenAction(t, 'revoke')}><Ban size={15} /></button>}
                      <button className="icon-btn danger" title="Apagar" onClick={() => tokenAction(t, 'delete')}><Trash2 size={15} /></button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* ---------- servidores ligados ---------- */}
      <section className="card pad mt">
        <h3 className="section-title"><Network size={17} />Servidores ligados <span className="muted small">— de quem vejo o catálogo</span></h3>
        <div className="mesh-add">
          <div className="segmented segmented-sm">
            <button className={addMode === 'invite' ? 'active' : ''} onClick={() => { setAddMode('invite'); setTest(null); }}>Convite</button>
            <button className={addMode === 'manual' ? 'active' : ''} onClick={() => { setAddMode('manual'); setTest(null); }}>Endereço + token</button>
          </div>
          <div className="form-grid cols-4 mt-s">
            {addMode === 'invite' ? (
              <Field label="Convite" span={3} hint="O texto mfx1:… que a outra pessoa te enviou">
                <input className="input mono" value={peerForm.invite} placeholder="mfx1:eyJ1Ijoi…" onChange={(e) => { setPeerForm({ ...peerForm, invite: e.target.value }); setTest(null); }} />
              </Field>
            ) : (<>
              <Field label="Endereço da API" span={2} hint="ex.: https://api-movies.dominio-do-ze.pt">
                <input className="input mono" value={peerForm.url} placeholder="https://…" onChange={(e) => { setPeerForm({ ...peerForm, url: e.target.value }); setTest(null); }} />
              </Field>
              <Field label="Token" hint="Começa por mfx_">
                <input className="input mono" value={peerForm.token} placeholder="mfx_…" onChange={(e) => { setPeerForm({ ...peerForm, token: e.target.value }); setTest(null); }} />
              </Field>
            </>)}
            <Field label="Nome (opcional)" hint="Como aparece no teu site">
              <input className="input" value={peerForm.name} placeholder={test?.info?.name || 'Servidor do Zé'} onChange={(e) => setPeerForm({ ...peerForm, name: e.target.value })} />
            </Field>
          </div>
          <div className="test-row">
            <button className="btn btn-ghost" disabled={!!busy || (addMode === 'invite' ? !peerForm.invite : !peerForm.url || !peerForm.token)} onClick={testPeer}>{busy === 'test' ? <Spinner /> : <Plug size={15} />}Testar ligação</button>
            <button className="btn btn-primary" disabled={!!busy || !test?.ok} onClick={addPeer}>{busy === 'add' ? <Spinner /> : <Plus size={15} />}Ligar</button>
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
                    {!p.enabled ? <span className="pill">desligado</span> : p.status === 'ok' ? <span className="pill pill-success">ligado</span> : p.status === 'error' ? <span className="pill pill-error">erro</span> : <span className="pill">por verificar</span>}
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
                  <button className="btn btn-sm btn-ghost" disabled={!!busy} onClick={() => peerAction(p, 'check')}>{busy === `check:${p.id}` ? <Spinner size={13} /> : <RefreshCw size={14} />}Verificar</button>
                  <button className="btn btn-sm btn-ghost" disabled={!!busy} onClick={() => peerAction(p, 'toggle')}>{p.enabled ? 'Desligar' : 'Ligar'}</button>
                  <button className="icon-btn danger" title="Remover" onClick={() => peerAction(p, 'delete')}><Trash2 size={15} /></button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <Modal open={!!created} onClose={() => setCreated(null)} title="Token criado" subtitle={`Para ${created?.label || ''} — copia agora: o token não volta a aparecer`}
        footer={<button className="btn btn-primary" onClick={() => setCreated(null)}>Feito</button>}>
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
        <button className="btn btn-sm btn-ghost" onClick={copy}>{done ? <Check size={14} /> : <Copy size={14} />}{done ? 'Copiado' : 'Copiar'}</button>
      </div>
    </div>
  );
}

function Toggle({ checked, onChange, title, desc }) {
  return (
    <label className="toggle-row">
      <span className="switch"><input type="checkbox" checked={!!checked} onChange={(e) => onChange(e.target.checked)} /><span /></span>
      <span><span className="toggle-title">{title}</span><span className="small muted block">{desc}</span></span>
    </label>
  );
}
