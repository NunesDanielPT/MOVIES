import { useCallback, useEffect, useState } from 'react';
import { HardDrive, ArrowDown, ArrowUp, Activity, Plus, Trash2, Save, CheckCircle2, AlertTriangle, FolderSearch, Star, Film, Tv, Download, Link2, Copy, Settings2, Network, Server, RefreshCw } from 'lucide-react';
import { Link } from 'react-router-dom';
import { api, formatBytes, formatSpeed, timeAgo } from '../api.js';
import { Alert, App, Button, Card, Col, Flex, Form, Input, Modal, Progress, Radio, Row, Spin, Statistic, Tag, Typography } from 'antd';
import { SwitchRow } from '../components/AntdForm.jsx';
import BigStat, { StatRow } from '../components/BigStat.jsx';

const { Text } = Typography;
// cartões dos discos: 1 por linha, 2 em ecrãs largos
const DISK_COL = { xs: 24, xxl: 12 };

const toneColor = (pct) => (pct > 90 ? '#ff4d5e' : pct > 75 ? '#f5b638' : '#4ea1ff');
/** barra de espaço usado com a percentagem ao lado */
const SpaceBar = ({ pct }) => <div className="disk-bar"><Progress percent={Math.min(100, pct)} showInfo={false} size="small" strokeColor={toneColor(pct)} /><span className="mono small">{pct.toFixed(1)}%</span></div>;

export default function Disks() {
  const { message } = App.useApp();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [editingTorrent, setEditingTorrent] = useState(false);

  const [mesh, setMesh] = useState(null); // discos dos outros servidores (APIMesh)
  const [checking, setChecking] = useState(false);
  async function checkNow() {
    setChecking(true);
    try {
      const h = await api('/admin/disks/watch/check', { method: 'POST' });
      message.success(h.offline.length ? `Indisponível: ${h.offline.join(', ')} · a confirmar os ficheiros em Tarefas` : 'Todos os discos respondem · a confirmar os ficheiros em Tarefas');
      load();
    } catch (e) { message.error(e.message); } finally { setChecking(false); }
  }

  const load = useCallback(() => api('/admin/disks').then((d) => { setData(d); setError(''); }).catch((e) => setError(e.message)), []);
  const loadMesh = useCallback(() => api('/admin/mesh/disks').then((d) => setMesh(d.peers)).catch(() => setMesh([])), []);

  useEffect(() => {
    load();
    loadMesh();
    const id = setInterval(() => document.visibilityState === 'visible' && load(), 2000);
    const id2 = setInterval(() => document.visibilityState === 'visible' && loadMesh(), 5000);
    return () => { clearInterval(id); clearInterval(id2); };
  }, [load, loadMesh]);

  if (error && !data) return <div className="page"><Alert type="error" showIcon title={error} /></div>;
  if (!data) return <div className="page"><div className="loading-block"><Spin /></div></div>;

  const online = data.disks.filter((d) => d.online);
  // discos no mesmo dispositivo físico contam uma vez nos totais
  const seen = new Set();
  const totals = online.reduce((t, d) => {
    if (seen.has(d.device)) return t;
    seen.add(d.device);
    return { total: t.total + d.total, used: t.used + d.used, free: t.free + d.free, read: t.read + (d.readSpeed || 0), write: t.write + (d.writeSpeed || 0) };
  }, { total: 0, used: 0, free: 0, read: 0, write: 0 });

  // rede: cada servidor conta os seus dispositivos uma vez
  const net = (mesh || []).filter((p) => p.ok).reduce((t, p) => {
    const seenP = new Set();
    for (const d of p.disks.filter((x) => x.online)) {
      if (seenP.has(d.device)) continue;
      seenP.add(d.device);
      t.total += d.total || 0; t.used += d.used || 0; t.free += d.free || 0; t.read += d.readSpeed || 0; t.write += d.writeSpeed || 0; t.disks++;
    }
    return t;
  }, { total: 0, used: 0, free: 0, read: 0, write: 0, disks: 0 });
  const hasNet = net.disks > 0;
  const all = { total: totals.total + net.total, used: totals.used + net.used, free: totals.free + net.free, read: totals.read + net.read, write: totals.write + net.write };
  const split = (a, b) => (hasNet ? `${formatBytes(a)} + ${formatBytes(b)}` : '');

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Discos</h1>
          <p className="muted">Espaço, leitura e escrita em tempo real de cada disco da biblioteca.</p>
        </div>
        <Flex gap={8} wrap>
          <Button icon={<RefreshCw size={16} />} loading={checking} onClick={checkNow} title="Vê já se os discos respondem e confirma os ficheiros dos títulos (em Tarefas)">Verificar agora</Button>
          <Button type="primary" icon={<FolderSearch size={16} />} onClick={() => setEditing(true)}>Configurar discos</Button>
        </Flex>
      </div>

      <StatRow>
        <BigStat icon={hasNet ? Network : HardDrive} label={hasNet ? 'Total (aqui + rede)' : 'Capacidade total'} value={formatBytes(all.total)} sub={split(totals.total, net.total)} />
        <BigStat icon={HardDrive} label="Em uso" value={formatBytes(all.used)} sub={all.total ? `${Math.round((all.used / all.total) * 100)}%` : ''} />
        <BigStat icon={HardDrive} label="Livre" value={formatBytes(all.free)} sub={split(totals.free, net.free)} tone={all.total && all.free / all.total < 0.1 ? 'error' : 'success'} />
        <BigStat icon={ArrowDown} label="Leitura agora" value={formatSpeed(all.read)} sub={hasNet ? `aqui ${formatSpeed(totals.read)}` : ''} tone="info" mono />
        <BigStat icon={ArrowUp} label="Escrita agora" value={formatSpeed(all.write)} sub={hasNet ? `aqui ${formatSpeed(totals.write)}` : ''} tone="accent" mono />
      </StatRow>

      {data.orphan.length > 0 && (
        <Alert className="mb" type="warning" showIcon title={<>Há títulos em discos que não estão configurados: {data.orphan.map((o) => <b key={o.disk}>&nbsp;{o.disk} ({o.movies} filmes, {o.episodes} episódios)</b>)}. Adiciona-os em “Configurar discos”.</>} />
      )}

      <h2 className="section-h">Pasta dos torrents descarregados</h2>
      <TorrentCard t={data.torrent} onEdit={() => setEditingTorrent(true)} />

      <h2 className="section-h">Discos da biblioteca</h2>
      {data.health && !data.health.enabled && (
        <Alert className="mb" type="info" showIcon title={<>A vigilância dos discos está desligada — liga-a em <Link to="/definicoes" className="link">Definições → Discos e notificações</Link> para receber avisos quando um disco desaparece.</>} />
      )}
      <Row gutter={[16, 16]}>
        {data.disks.map((d) => <Col key={d.name} {...DISK_COL}><DiskCard d={d} isDefault={d.name === data.defaultDisk} h={data.health?.disks.find((x) => x.name === d.name)} /></Col>)}
      </Row>

      {mesh?.length > 0 && (
        <>
          <h2 className="section-h"><Network size={17} /> Discos da rede (APIMesh)</h2>
          {mesh.map((p) => (
            <div key={p.id} className="mesh-disks">
              <Flex align="center" gap={8} wrap className="mesh-disks-head">
                <Server size={16} /><b>{p.name}</b>
                {p.ok ? (
                  <Text type="secondary" className="small">
                    {p.disks.length} disco(s) · {formatBytes(p.disks.filter((d) => d.online).reduce((a, d) => a + (d.free || 0), 0))} livres de {formatBytes(p.disks.filter((d) => d.online).reduce((a, d) => a + (d.total || 0), 0))} · {p.latency} ms
                  </Text>
                ) : <Text type="danger" className="small"><AlertTriangle size={13} /> {p.error}</Text>}
              </Flex>
              {p.ok && <Row gutter={[16, 16]}>{p.disks.map((d) => <Col key={d.name} {...DISK_COL}><DiskCard d={d} remote /></Col>)}</Row>}
            </div>
          ))}
        </>
      )}

      {editing && <DiskEditor onClose={() => setEditing(false)} onSaved={() => { setEditing(false); message.success('Discos guardados'); load(); }} />}
      {editingTorrent && <TorrentEditor t={data.torrent} onClose={() => setEditingTorrent(false)} onSaved={(msg) => { setEditingTorrent(false); message.success(msg); load(); }} />}
    </div>
  );
}

/** título do cartão: ícone colorido + nome + linha por baixo */
function DiskTitle({ icon: Icon, tone = 'info', name, sub }) {
  return (
    <Flex align="center" gap={12} className="disk-title">
      <span className={`disk-icon ${tone}`}><Icon size={20} /></span>
      <span className="disk-title-text">
        <span className="disk-name">{name}</span>
        {sub && <span className="disk-sub">{sub}</span>}
      </span>
    </Flex>
  );
}

/** leitura / escrita / ocupação: 3 números lado a lado (Statistic do Ant Design) */
function IoStats({ items }) {
  return (
    <Row gutter={[10, 10]} className="disk-io">
      {items.map((x) => (
        <Col key={x.label} xs={24} sm={8}>
          <Card size="small" className="io-card">
            <Statistic title={<span className="io-label"><x.icon size={13} />{x.label}</span>} value={x.value} className={x.mono === false ? '' : 'io-mono'} />
            {x.sub && <div className="io-total small muted" title={x.sub}>{x.sub}</div>}
          </Card>
        </Col>
      ))}
    </Row>
  );
}

function TorrentCard({ t, onEdit }) {
  const ut = t.utorrent || {};
  const pct = t.total ? (t.used / t.total) * 100 : 0;
  return (
    <Card
      className={`disk-card torrent-card mb ${t.online ? '' : 'offline'}`}
      title={<DiskTitle icon={Download} tone={t.online ? 'tor' : 'err'} name="Downloads do uTorrent" sub={<span className="mono">{t.root || 'não configurada'}{t.clientDir && t.clientDir !== t.root ? <>  ·  no uTorrent: {t.clientDir}</> : null}</span>} />}
      extra={<Button size="small" icon={<Settings2 size={14} />} onClick={onEdit}>Configurar</Button>}
    >

      {!t.root ? (
        <Text type="secondary" className="small">Indica a pasta onde o uTorrent guarda os downloads. A API usa-a para encontrar os ficheiros ao importar, e podes aplicá-la diretamente no uTorrent.</Text>
      ) : !t.online ? (
        <Alert type="error" showIcon title={t.error} />
      ) : (
        <>
          <div className="disk-space">
            <div className="disk-space-nums">
              <span><b>{formatBytes(t.used)}</b> <span className="muted">usados no disco</span>{t.entries != null && <span className="muted"> · {t.entries} item(s) na pasta</span>}</span>
              <span className="muted">{formatBytes(t.free)} livres de {formatBytes(t.total)}</span>
            </div>
            <SpaceBar pct={pct} />
          </div>
          <IoStats items={[
            { icon: ArrowDown, label: 'Leitura', value: t.readSpeed != null ? formatSpeed(t.readSpeed) : 'n/d' },
            { icon: ArrowUp, label: 'Escrita', value: t.writeSpeed != null ? formatSpeed(t.writeSpeed) : 'n/d' },
            { icon: Activity, label: 'Escrita na pasta', mono: false, value: t.writable ? 'sim' : 'não', sub: t.writable ? 'a API consegue gravar aqui' : 'a API não consegue gravar aqui' },
          ]} />
          <div className="disk-foot small">
            {t.hardlinkDisks.length > 0 && <span className="ok"><Link2 size={13} />Hardlink (sem gastar espaço): {t.hardlinkDisks.join(', ')}</span>}
            {t.copyDisks.length > 0 && <span className="muted"><Copy size={13} />Cópia (outro disco): {t.copyDisks.join(', ')}</span>}
          </div>
        </>
      )}
      <div className="disk-foot small muted">
        {ut.online
          ? <span>uTorrent: descarrega para <span className="mono">{ut.activeDir || 'pasta por defeito do uTorrent'}</span>{ut.completedDir ? <> · move os concluídos para <span className="mono">{ut.completedDir}</span></> : null}</span>
          : <span className="err"><AlertTriangle size={13} />uTorrent desligado — {ut.error}</span>}
      </div>
    </Card>
  );
}

function TorrentEditor({ t, onClose, onSaved }) {
  const { message } = App.useApp();
  const [dir, setDir] = useState(t.root || '');
  const [clientDir, setClientDir] = useState(t.clientDir && t.clientDir !== t.root ? t.clientDir : '');
  const [apply, setApply] = useState(true);
  const [check, setCheck] = useState(null);
  const [saving, setSaving] = useState(false);
  const [mounts, setMounts] = useState([]);

  useEffect(() => { api('/admin/disks/mounts').then(setMounts).catch(() => {}); }, []);

  async function test() {
    setCheck({ loading: true });
    setCheck(await api(`/admin/disks/check?path=${encodeURIComponent(dir)}`).catch((e) => ({ ok: false, error: e.message })));
  }

  async function save() {
    setSaving(true);
    try {
      const r = await api('/admin/disks/torrent', { method: 'PUT', body: { dir: dir.trim(), clientDir: clientDir.trim(), applyToClient: apply } });
      if (r.client && !r.client.ok) message.error(`Guardado, mas o uTorrent recusou: ${r.client.error}`);
      onSaved(r.client?.ok ? `Pasta guardada e aplicada no uTorrent (${r.client.dir})` : 'Pasta dos torrents guardada');
    } catch (e) { message.error(e.message); } finally { setSaving(false); }
  }

  return (
    <Modal
      open
      onCancel={onClose}
      width={640}
      title={<ModalTitle title="Pasta dos torrents descarregados" sub="Onde o uTorrent guarda os downloads — a API vai buscar lá os ficheiros para os importar." />}
      okText="Guardar" cancelText="Cancelar" onOk={save}
      okButtonProps={{ loading: saving, icon: <Save size={16} /> }}
    >
      <Form layout="vertical" component="div">
        <Form.Item label="Pasta (dentro do contentor da API)"
          extra={<>Tem de estar montada no <span className="mono">movies-api</span> (volumes do stack). Se estiver dentro de um disco da biblioteca, a importação usa hardlinks e não gasta espaço.</>}>
          <Flex gap={8}>
            <Input className="mono" value={dir} placeholder="/media/jupiter/torrents" onChange={(e) => { setDir(e.target.value); setCheck(null); }} onBlur={() => dir && test()} />
            <Button onClick={test} disabled={!dir} loading={!!check?.loading}>Testar</Button>
          </Flex>
          <CheckResult c={check} okText={(c) => `Existe · ${formatBytes(c.free)} livres de ${formatBytes(c.total)}`} />
        </Form.Item>
        <Form.Item label="Caminho como o uTorrent a vê (opcional)"
          extra={<>Só se for diferente — ex.: uTorrent no Windows <span className="mono">D:\Torrents</span> ou noutro contentor com outro caminho. A API traduz um para o outro sozinha.</>}>
          <Input className="mono" value={clientDir} placeholder={dir || 'igual ao de cima'} onChange={(e) => setClientDir(e.target.value)} />
        </Form.Item>
      </Form>
      <SwitchRow checked={apply} onChange={setApply} title="Configurar também no uTorrent" desc="Define esta pasta como destino dos downloads novos no uTorrent (os torrents que já existem não mudam de sítio)." />

      {mounts.length > 0 && (
        <>
          <div className="section-label mt">Pastas montadas no contentor</div>
          <Mounts mounts={mounts} onPick={(m) => { setDir(m.path); setCheck(null); }} />
        </>
      )}
    </Modal>
  );
}

/** vigia dos discos: títulos sem ficheiro e quando foi a última confirmação */
function DiskWatchInfo({ h }) {
  if (!h) return null;
  if (h.missing > 0) {
    return (
      <Alert type="warning" showIcon
        title={`${h.missing} título(s) sem ficheiro neste disco`}
        description={<>{h.missingSample.join(', ')}{h.missing > h.missingSample.length ? '…' : ''}</>}
        action={<Link to="/biblioteca?issue=missing" className="link small nowrap">Ver na Biblioteca →</Link>} />
    );
  }
  if (!h.scannedAt) return null;
  return <Text type="success" className="small check-result"><CheckCircle2 size={13} />Todos os ficheiros existem · confirmado {timeAgo(h.scannedAt)}</Text>;
}

function DiskCard({ d, isDefault, remote, h }) {
  if (!d.online) {
    return (
      <Card className="disk-card offline" title={<DiskTitle icon={HardDrive} tone="err" name={d.name} sub={<span className="mono">{d.root}</span>} />} extra={<Tag color="error">Indisponível</Tag>}>
        <Alert type="error" showIcon title={d.error}
          description={!remote ? <>Confirma que a pasta está montada no contentor <span className="mono">movies-api</span> (volumes do stack) e que o caminho é o mesmo.</> : null} />
      </Card>
    );
  }
  const pct = d.total ? (d.used / d.total) * 100 : 0;
  return (
    <Card
      className="disk-card"
      title={<DiskTitle icon={HardDrive} name={<>{d.name} {isDefault && <Tag color="red" className="antd-tag-icon"><Star size={10} fill="currentColor" />por defeito</Tag>}</>}
        sub={remote ? 'disco de outro servidor' : <span className="mono">{d.root}</span>} />}
      extra={(!remote || d.fstype) && <Tag className="mono" title={d.source ? `${d.fstype} · ${d.source}` : 'Dispositivo'}>{remote ? d.fstype : d.ioSource === 'app' ? (d.fstype || 'rede') : (d.deviceName || d.device)}</Tag>}
    >

      <div className="disk-space">
        <div className="disk-space-nums">
          <span><b>{formatBytes(d.used)}</b> <span className="muted">usados</span></span>
          <span className="muted">{formatBytes(d.free)} livres de {formatBytes(d.total)}</span>
        </div>
        <SpaceBar pct={pct} />
      </div>

      <IoStats items={[
        { icon: ArrowDown, label: 'Leitura', value: d.readSpeed != null ? formatSpeed(d.readSpeed) : 'n/d', sub: d.totalRead != null ? `${formatBytes(d.totalRead)} desde o arranque` : '' },
        { icon: ArrowUp, label: 'Escrita', value: d.writeSpeed != null ? formatSpeed(d.writeSpeed) : 'n/d', sub: d.totalWritten != null ? `${formatBytes(d.totalWritten)} desde o arranque` : '' },
        { icon: Activity, label: 'Ocupação', value: d.busy != null ? `${d.busy.toFixed(0)}%` : 'n/d', sub: d.ioSource === 'app' ? 'não disponível em discos de rede' : 'tempo do disco ocupado' },
      ]} />

      {d.ioSource === 'app' && (
        <Text type="secondary" className="small disk-app-io">
          Disco de rede{d.fstype ? ` (${d.fstype})` : ''}: o sistema não dá a leitura/escrita deste disco, por isso aqui aparece o que a MOVIESFLIX lê e escreve nele (vídeos a tocar, cópias e conversões).
        </Text>
      )}
      <Sparkline history={d.history} app={d.ioSource === 'app'} />
      <DiskWatchInfo h={h} />

      <div className="disk-foot small muted">
        <span><Film size={13} /> {d.library.movies} filmes</span>
        <span><Tv size={13} /> {d.library.series} séries · {d.library.episodes} episódios</span>
        {d.sharedWith?.length > 0 && <span>mesmo disco físico que: {d.sharedWith.join(', ')}</span>}
      </div>
    </Card>
  );
}

/** gráfico de leitura (azul) e escrita (vermelho) dos últimos 2 minutos */
function Sparkline({ history, app }) {
  const W = 600, H = 70;
  if (!history?.length) return <div className="spark-empty small muted">{app ? 'Ainda sem atividade da MOVIESFLIX neste disco.' : 'Sem estatísticas de leitura/escrita para este dispositivo.'}</div>;
  const max = Math.max(1024 * 1024, ...history.map((h) => Math.max(h.read, h.write)));
  const pts = (key) => history.map((h, i) => `${(i / Math.max(1, history.length - 1)) * W},${H - (h[key] / max) * (H - 4) - 2}`).join(' ');
  const area = (key) => `0,${H} ${pts(key)} ${W},${H}`;
  return (
    <div className="spark">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
        <polygon points={area('read')} className="spark-read-area" />
        <polyline points={pts('read')} className="spark-read" />
        <polygon points={area('write')} className="spark-write-area" />
        <polyline points={pts('write')} className="spark-write" />
      </svg>
      <div className="spark-legend small muted">
        <span><i className="dot-read" />leitura</span><span><i className="dot-write" />escrita</span>
        <span className="ml-auto">pico {formatSpeed(max)} · últimos 2 min</span>
      </div>
    </div>
  );
}

/* ---------------- editor de caminhos ---------------- */

function DiskEditor({ onClose, onSaved }) {
  const { message } = App.useApp();
  const [rows, setRows] = useState(null);
  const [def, setDef] = useState('');
  const [checks, setChecks] = useState({});
  const [mounts, setMounts] = useState([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api('/admin/settings').then((s) => {
      setRows(Object.entries(s.disks || {}).map(([name, path]) => ({ name, path })));
      setDef(s.default_disk || Object.keys(s.disks || {})[0] || '');
    });
    api('/admin/disks/mounts').then(setMounts).catch(() => {});
  }, []);

  const set = (i, patch) => setRows((l) => l.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  async function check(i) {
    const p = rows[i].path;
    setChecks((c) => ({ ...c, [i]: { loading: true } }));
    const r = await api(`/admin/disks/check?path=${encodeURIComponent(p)}`).catch((e) => ({ ok: false, error: e.message }));
    setChecks((c) => ({ ...c, [i]: r }));
  }

  async function save() {
    const clean = rows.filter((r) => r.name.trim() && r.path.trim());
    const names = clean.map((r) => r.name.trim());
    if (new Set(names).size !== names.length) return message.error('Há nomes de disco repetidos');
    setSaving(true);
    try {
      await api('/admin/settings', {
        method: 'PUT',
        body: { disks: Object.fromEntries(clean.map((r) => [r.name.trim(), r.path.trim()])), default_disk: names.includes(def) ? def : names[0] || '' },
      });
      onSaved();
    } catch (e) {
      message.error(e.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open
      onCancel={onClose}
      width={880}
      title={<ModalTitle title="Configurar caminhos dos discos" sub="O nome é o que fica no campo “disk” de cada título; o caminho é a pasta dentro do contentor da API." />}
      okText="Guardar" cancelText="Cancelar" onOk={save}
      okButtonProps={{ loading: saving, disabled: !rows, icon: <Save size={16} /> }}
    >
      {!rows ? <div className="loading-block"><Spin /></div> : (
        <>
          <div className="disk-edit">
            <div className="disk-row head small muted"><span>Nome</span><span>Caminho</span><span>Por defeito</span><span /><span /></div>
            {rows.map((r, i) => {
              const c = checks[i];
              return (
                <div key={i} className="disk-row">
                  <Input value={r.name} placeholder="ex.: earth" onChange={(e) => set(i, { name: e.target.value.replace(/[^a-z0-9_-]/gi, '') })} />
                  <div className="path-cell">
                    <Input className="mono" value={r.path} placeholder="/srv/media/library" onChange={(e) => { set(i, { path: e.target.value }); setChecks((x) => ({ ...x, [i]: null })); }} onBlur={() => r.path && check(i)} />
                    <CheckResult c={c} okText={(x) => `${formatBytes(x.free)} livres de ${formatBytes(x.total)}`} />
                  </div>
                  <Radio checked={def === r.name} onChange={() => setDef(r.name)}><span className="small">defeito</span></Radio>
                  <Button size="small" onClick={() => check(i)} disabled={!r.path} loading={!!c?.loading}>Testar</Button>
                  <Button type="text" danger size="small" icon={<Trash2 size={15} />} onClick={() => setRows((l) => l.filter((_, j) => j !== i))} title="Remover" />
                </div>
              );
            })}
          </div>
          <Button size="small" className="mt-s" icon={<Plus size={14} />} onClick={() => setRows((l) => [...l, { name: '', path: '/' }])}>Adicionar disco</Button>

          <div className="section-label mt">Pastas montadas no contentor</div>
          <Text type="secondary" className="small block">Clica para usar como caminho de um disco novo. Se a pasta que queres não aparece, falta acrescentá-la aos <span className="mono">volumes</span> do serviço <span className="mono">movies-api</span> no stack (montada no mesmo caminho do servidor) e fazer <i>Update the stack</i>.</Text>
          <Mounts mounts={mounts} onPick={(m) => setRows((l) => [...l, { name: m.path.split('/').filter(Boolean).pop() || 'disco', path: m.path }])} />
        </>
      )}
    </Modal>
  );
}

/** resultado do botão Testar de um caminho */
function CheckResult({ c, okText }) {
  if (!c || c.loading) return null;
  return c.ok
    ? <Text type="success" className="small check-result"><CheckCircle2 size={13} />{okText(c)}</Text>
    : <Text type="danger" className="small check-result"><AlertTriangle size={13} />{c.error}</Text>;
}

/** pastas montadas no contentor: um clique usa a pasta */
function Mounts({ mounts, onPick }) {
  return (
    <Flex vertical gap={6} className="mounts mt-s">
      {mounts.map((m) => (
        <Button key={m.path} block className="mount" onClick={() => onPick(m)}>
          <HardDrive size={15} className="muted" />
          <span className="mono small grow ellipsis">{m.path}</span>
          <Tag>{m.fstype}</Tag>
          {m.usage && <span className="small muted nowrap">{formatBytes(m.usage.free)} livres</span>}
        </Button>
      ))}
    </Flex>
  );
}

function ModalTitle({ title, sub }) {
  return <div><div>{title}</div>{sub && <div className="small muted antd-modal-sub">{sub}</div>}</div>;
}
