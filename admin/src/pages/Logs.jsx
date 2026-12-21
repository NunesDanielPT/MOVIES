import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ScrollText, ArrowDownLeft, ArrowUpRight, RefreshCw, Trash2, Activity, AlertTriangle, CheckCircle2, Copy, Wifi, Globe, Clock, Clapperboard,
} from 'lucide-react';
import { App, Button, Card, Input, Modal, Popconfirm, Segmented, Select, Spin, Switch, Tabs, Tag, Tooltip } from 'antd';
import { api, timeAgo } from '../api.js';
import { Empty } from '../components/ui.jsx';
import ResponsiveTable from '../components/ResponsiveTable.jsx';

const fmtSecs = (sec) => {
  const t = Math.round(Number(sec) || 0);
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), x = t % 60;
  return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(x).padStart(2, '0')}`;
};
const fmtSize = (b) => (b ? (b > 1073741824 ? `${(b / 1073741824).toFixed(2)} GB` : `${(b / 1048576).toFixed(0)} MB`) : '—');

const fmtTs = (ts) => {
  const d = new Date(ts);
  return { time: d.toLocaleTimeString('pt-PT', { hour12: false }) + '.' + String(d.getMilliseconds()).padStart(3, '0'), date: d.toLocaleDateString('pt-PT') };
};

const jobTone = (l) => (l.ok ? 'success' : l.error_code === 'CANCELADA' ? 'default' : 'error');

const LOG_COLUMNS = [
  {
    title: 'Quando', dataIndex: 'ts', width: 180,
    render: (ts) => { const t = fmtTs(ts); return <span className="mono small nowrap"><span>{t.time}</span><span className="muted log-date">{t.date}</span></span>; },
  },
  {
    title: '', detailTitle: 'Direção', dataIndex: 'direction', width: 40, align: 'center',
    render: (d) => (d === 'job' ? <Clapperboard size={16} className="dir-job" title="Conversão (ffmpeg)" /> : d === 'out' ? <ArrowUpRight size={16} className="dir-out" title="Enviado" /> : <ArrowDownLeft size={16} className="dir-in" title="Recebido" />),
  },
  { title: 'Origem', dataIndex: 'source', width: 130, ellipsis: true, render: (v) => <Tag className="antd-tag-ellipsis" title={v}>{v}</Tag> },
  {
    title: 'Pedido', key: 'req', mobile: true,
    render: (_, l) => {
      const target = l.direction === 'job' ? (l.path || '') : `${l.direction === 'out' ? `${l.host}${l.port ? `:${l.port}` : ''}` : ''}${l.path || ''}`;
      return (
        <div className="log-req">
          <span className={`method m-${(l.method || '').toLowerCase()}`}>{l.method}</span>
          <span className="mono small ellipsis" title={l.url}>{target}</span>
        </div>
      );
    },
  },
  {
    title: 'Estado', key: 'status', width: 96, align: 'center', mobile: true, mobileWidth: 120,
    render: (_, l) => (l.direction === 'job'
      ? <Tag color={jobTone(l)}>{l.ok ? 'OK' : l.error_code}</Tag>
      : l.status ? <Tag color={l.ok ? 'success' : 'error'}>{l.status}</Tag> : <Tag color="error">{l.error_code || 'falhou'}</Tag>),
  },
  {
    title: 'Duração', dataIndex: 'duration_ms', width: 90, align: 'right',
    render: (ms, l) => <span className="mono small nowrap">{ms != null ? (l.direction === 'job' ? fmtSecs(ms / 1000) : `${ms} ms`) : '—'}</span>,
  },
  { title: 'Utilizador', dataIndex: 'username', width: 110, ellipsis: true, render: (u) => <span className="small" title={u || ''}>{u || <span className="muted">—</span>}</span> },
  { title: 'Erro', dataIndex: 'error_message', width: 220, ellipsis: true, render: (m) => <span className="small" title={m || ''}>{m ? <span className="log-errmsg">{m}</span> : <span className="muted">—</span>}</span> },
];

export default function Logs() {
  const { message } = App.useApp();
  const [items, setItems] = useState(null);
  const [stats, setStats] = useState(null);
  const [filter, setFilter] = useState({ ok: '', direction: '', source: '', q: '' });
  const [auto, setAuto] = useState(false);
  const [more, setMore] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [detail, setDetail] = useState(null);
  const [diag, setDiag] = useState(null);
  const [diagLoading, setDiagLoading] = useState(false);
  const qTimer = useRef();

  const params = useCallback((extra = {}) => {
    const qs = new URLSearchParams({ limit: '100', ...extra });
    Object.entries(filter).forEach(([k, v]) => v && qs.set(k, v));
    return qs;
  }, [filter]);

  const load = useCallback(async () => {
    try {
      const r = await api(`/admin/logs?${params()}`);
      setItems(r.items);
      setMore(r.items.length >= 100);
      api('/admin/logs/stats').then(setStats).catch(() => {});
    } catch (e) { message.error(e.message); }
  }, [params, message]);

  useEffect(() => {
    clearTimeout(qTimer.current);
    qTimer.current = setTimeout(load, filter.q ? 300 : 0);
  }, [load, filter.q]);

  useEffect(() => {
    if (!auto) return undefined;
    const id = setInterval(() => document.visibilityState === 'visible' && load(), 5000);
    return () => clearInterval(id);
  }, [auto, load]);

  async function loadMore() {
    setLoadingMore(true);
    try {
      const last = items[items.length - 1];
      const r = await api(`/admin/logs?${params({ before: last.id })}`);
      setItems((l) => [...l, ...r.items]);
      setMore(r.items.length >= 100);
    } catch (e) { message.error(e.message); } finally { setLoadingMore(false); }
  }

  async function clear() {
    try {
      await api('/admin/logs', { method: 'DELETE' });
      message.success('Logs limpos');
      load();
    } catch (e) { message.error(e.message); }
  }

  async function runDiag() {
    setDiagLoading(true);
    try { setDiag(await api('/admin/diagnostics/network', { method: 'POST' })); } catch (e) { message.error(e.message); } finally { setDiagLoading(false); }
  }

  const set = (k) => (v) => setFilter((f) => ({ ...f, [k]: v?.target ? v.target.value : (v ?? '') }));
  const sources = [...new Set((stats?.bySource || []).map((s) => s.source))];

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Logs</h1>
          <p className="muted">Tudo o que a API recebe e pede a outros serviços (IMDb, API de filmes, Torznab, uTorrent, OpenSubtitles…), com headers, payloads, hosts e erros.</p>
        </div>
        <div className="head-actions">
          <Button icon={<Wifi size={16} />} loading={diagLoading} onClick={runDiag}>Diagnóstico de rede</Button>
          <Popconfirm title="Limpar todos os logs?" description="Os logs dos pedidos são apagados. A auditoria não é afetada." okText="Limpar" cancelText="Cancelar" okButtonProps={{ danger: true }} onConfirm={clear}>
            <Button danger icon={<Trash2 size={15} />}>Limpar</Button>
          </Popconfirm>
        </div>
      </div>

      {stats && (
        <div className="stats">
          <Stat icon={Activity} label="Pedidos (24 h)" value={stats.total} />
          <Stat icon={AlertTriangle} label="Com erro" value={stats.errors} tone={stats.errors ? 'error' : 'muted'} />
          <Stat icon={ArrowUpRight} label="Para serviços externos" value={stats.outgoing} tone="info" />
          <Stat icon={Globe} label="Erros externos" value={stats.outErrors} tone={stats.outErrors ? 'error' : 'muted'} />
          <Stat icon={Clock} label="Tempo médio" value={`${stats.avgMs} ms`} />
        </div>
      )}

      {diag && <DiagCard diag={diag} onClose={() => setDiag(null)} />}

      {stats?.topErrors?.length > 0 && (
        <div className="card pad top-errors">
          <div className="section-label">Erros mais frequentes (24 h)</div>
          {stats.topErrors.map((e, i) => (
            <button key={i} className="top-error" onClick={() => setFilter((f) => ({ ...f, ok: '0', source: e.source }))}>
              <Tag color="error">{e.code}</Tag>
              <Tag>{e.source}</Tag>
              <span className="grow ellipsis small">{e.message || '—'}</span>
              <span className="mono small">{e.n}×</span>
              <span className="small muted">{timeAgo(e.last)}</span>
            </button>
          ))}
        </div>
      )}

      <div className="antd-toolbar">
        <Segmented value={filter.ok} onChange={set('ok')} options={[{ value: '', label: 'Todos' }, { value: '0', label: 'Erros' }, { value: '1', label: 'Sucesso' }]} />
        <Segmented
          value={filter.direction} onChange={set('direction')}
          options={[{ value: '', label: 'Tudo' }, { value: 'in', label: 'Recebidos', icon: <ArrowDownLeft size={14} /> }, { value: 'out', label: 'Enviados', icon: <ArrowUpRight size={14} /> }, { value: 'job', label: 'Conversões', icon: <Clapperboard size={14} /> }]}
        />
        <Select className="antd-w-200" value={filter.source || undefined} onChange={set('source')} allowClear showSearch placeholder="Todas as origens" options={sources.map((x) => ({ value: x, label: x }))} />
        <Input.Search className="antd-w-280" allowClear placeholder="URL, host, erro, utilizador…" value={filter.q} onChange={set('q')} />
        <label className="antd-switch-label"><Switch size="small" checked={auto} onChange={setAuto} />Atualizar a cada 5 s</label>
        <Tooltip title="Atualizar"><Button icon={<RefreshCw size={15} />} onClick={load} /></Tooltip>
      </div>

      <div className="card table-card logs-wrap">
        <ResponsiveTable
          rowKey="id" size="small" columns={LOG_COLUMNS} dataSource={items || []} loading={!items} pagination={false}
          scroll={{ x: 1100 }} tableLayout="fixed"
          rowClassName={(l) => `antd-row-click${l.ok ? '' : ' antd-row-error'}`}
          onRow={(l) => ({ onClick: () => setDetail(l.id) })}
          locale={{ emptyText: items ? <Empty icon={ScrollText} title="Sem logs">Nada corresponde aos filtros.</Empty> : ' ' }}
        />
      </div>
      {items && more && items.length > 0 && <div className="center mt"><Button onClick={loadMore} loading={loadingMore}>Carregar mais</Button></div>}

      {detail && <LogDetail id={detail} onClose={() => setDetail(null)} />}
    </div>
  );
}

function Stat({ icon: Icon, label, value, tone = 'muted' }) {
  return (
    <div className={`stat stat-${tone}`}>
      <div className="stat-icon"><Icon size={17} /></div>
      <div><div className="stat-value">{value}</div><div className="stat-label">{label}</div></div>
    </div>
  );
}

function DiagCard({ diag, onClose }) {
  return (
    <Card className="diag mb" size="small" title={<span className="antd-card-title"><Wifi size={17} />Diagnóstico de rede</span>} extra={<Button size="small" onClick={onClose}>Fechar</Button>}>
      <table className="table">
        <thead><tr><th>Serviço</th><th>Host</th><th>DNS do sistema</th><th>DNS {diag.fallbackServers.join(' / ')}</th><th>HTTP</th></tr></thead>
        <tbody>
          {diag.results.map((r) => (
            <tr key={r.name}>
              <td><b>{r.name}</b><div className="mono small muted ellipsis diag-url" title={r.url}>{r.url}</div></td>
              <td className="mono small">{r.host}</td>
              <td className="small">{r.dns?.system?.ok ? <span className="ok"><CheckCircle2 size={13} />{r.dns.system.address.join(', ')}</span> : <span className="err"><AlertTriangle size={13} />{r.dns?.system?.error}</span>}</td>
              <td className="small">{!r.dns?.fallback ? '—' : r.dns.fallback.ok ? <span className="ok"><CheckCircle2 size={13} />{r.dns.fallback.address.join(', ')}</span> : <span className="err"><AlertTriangle size={13} />{r.dns.fallback.error}</span>}</td>
              <td className="small">{r.http?.ok ? <span className="ok"><CheckCircle2 size={13} />{r.http.status} · {r.http.ms} ms</span> : <span className="err"><AlertTriangle size={13} />{r.http?.status || r.http?.error} · {r.http?.ms} ms</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="small muted mt-s">Se o DNS do sistema falhar mas o DNS {diag.fallbackServers[0]} funcionar, a API já usa o segundo sozinha. Se os dois falharem, o contentor não tem saída para a internet (firewall/rede).</p>
    </Card>
  );
}

/** janela de detalhe (antd) com título e subtítulo */
function DetailModal({ title, sub, onClose, children }) {
  return (
    <Modal open onCancel={onClose} footer={null} width={900} title={<div><div className="antd-modal-title">{title}</div>{sub && <div className="small muted antd-modal-sub">{sub}</div>}</div>}>
      {children}
    </Modal>
  );
}

function LogDetail({ id, onClose }) {
  const { message } = App.useApp();
  const [l, setL] = useState(null);
  const [tab, setTab] = useState('resumo');
  useEffect(() => { api(`/admin/logs/${id}`).then(setL).catch((e) => { message.error(e.message); onClose(); }); /* eslint-disable-next-line */ }, [id]);

  const d = l?.details || {};
  const copy = (text) => navigator.clipboard?.writeText(typeof text === 'string' ? text : JSON.stringify(text, null, 2)).then(() => message.info('Copiado'));
  if (l?.direction === 'job') return <ConversionDetail l={l} d={d} onClose={onClose} copy={copy} />;
  const tabs = [
    { value: 'resumo', label: 'Resumo' },
    { value: 'request', label: 'Pedido' },
    { value: 'response', label: 'Resposta' },
    ...(d.error ? [{ value: 'error', label: 'Erro' }] : []),
    ...(d.dns ? [{ value: 'dns', label: 'DNS' }] : []),
    { value: 'json', label: 'JSON' },
  ];

  return (
    <DetailModal onClose={onClose} title={l ? `${l.method} ${l.direction === 'out' ? `${l.host}${l.port ? `:${l.port}` : ''}` : ''}${l.path || ''}` : 'Log'} sub={l ? `${new Date(l.ts).toLocaleString('pt-PT')} · ${l.direction === 'out' ? 'enviado pela API' : 'recebido pela API'} · ${l.source}` : ''}>
      {!l ? <div className="loading-block"><Spin /></div> : (
        <>
          <Tabs size="small" activeKey={tab} onChange={setTab} items={tabs.map((t) => ({ key: t.value, label: t.label }))} />
          <div className="mt-s">
            {tab === 'resumo' && (
              <div className="kv">
                <KV k="Estado" v={l.status ? <Tag color={l.ok ? 'success' : 'error'}>{l.status}</Tag> : <Tag color="error">sem resposta</Tag>} />
                <KV k="Direção" v={l.direction === 'out' ? 'Enviado (API → serviço externo)' : 'Recebido (browser → API)'} />
                <KV k="Origem" v={l.source} />
                <KV k="Método" v={l.method} />
                <KV k="URL" v={<span className="mono break">{l.url}</span>} copy={l.url} onCopy={copy} />
                <KV k="Host:porta" v={<span className="mono">{l.host}{l.port ? `:${l.port}` : ''}</span>} />
                <KV k="Duração" v={l.duration_ms != null ? `${l.duration_ms} ms` : '—'} />
                <KV k="Utilizador" v={l.username || '—'} />
                <KV k="IP" v={<span className="mono">{l.ip || d.request?.remote || '—'}</span>} />
                {l.error_code && <KV k="Código de erro" v={<span className="err mono">{l.error_code}</span>} />}
                {l.error_message && <KV k="Mensagem" v={<span className="err">{l.error_message}</span>} />}
              </div>
            )}
            {tab === 'request' && <Section data={d.request} onCopy={copy} />}
            {tab === 'response' && (d.response ? <Section data={d.response} onCopy={copy} /> : <p className="muted">Sem resposta (a ligação falhou antes de haver resposta).</p>)}
            {tab === 'error' && <Section data={d.error} onCopy={copy} />}
            {tab === 'dns' && <Section data={d.dns} onCopy={copy} />}
            {tab === 'json' && <Pre value={l} onCopy={copy} />}
          </div>
        </>
      )}
    </DetailModal>
  );
}

function KV({ k, v, copy, onCopy }) {
  return (
    <div className="kv-row">
      <span className="kv-k">{k}</span>
      <span className="kv-v">{v}</span>
      {copy && <Button size="small" type="text" icon={<Copy size={13} />} onClick={() => onCopy(copy)} />}
    </div>
  );
}

function Section({ data, onCopy }) {
  if (!data) return <p className="muted">Sem dados.</p>;
  const { headers, body, ...rest } = data;
  return (
    <div className="log-section">
      <div className="kv">
        {Object.entries(rest).map(([k, v]) => v != null && v !== '' && (
          <KV key={k} k={k} v={typeof v === 'object' ? <span className="mono small break">{JSON.stringify(v)}</span> : <span className="mono small break">{String(v)}</span>} />
        ))}
      </div>
      {headers && Object.keys(headers).length > 0 && (<><div className="section-label mt-s">Headers</div><Pre value={headers} onCopy={onCopy} /></>)}
      {body != null && (<><div className="section-label mt-s">Body / payload</div><Pre value={body} onCopy={onCopy} /></>)}
    </div>
  );
}

function Pre({ value, onCopy }) {
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  return (
    <div className="pre-wrap">
      <Tooltip title="Copiar"><Button className="pre-copy" size="small" type="text" icon={<Copy size={13} />} onClick={() => onCopy(text)} /></Tooltip>
      <pre className="pre">{text}</pre>
    </div>
  );
}

/** detalhe de uma conversão do ffmpeg: entrada vs. saída, tentativas, comando e mensagens do ffmpeg */
function ConversionDetail({ l, d, onClose, copy }) {
  const [tab, setTab] = useState('resumo');
  const inp = d.input || {};
  const out = d.output || {};
  const attempts = d.attempts || [];
  const short = inp.duration && out.duration && out.duration < inp.duration * 0.9;
  const tabs = [{ value: 'resumo', label: 'Resumo' }, ...attempts.map((a, i) => ({ value: `a${i}`, label: `Tentativa ${i + 1}` })), { value: 'json', label: 'JSON' }];
  const v = inp.video || {};
  return (
    <DetailModal onClose={onClose} title={l.path || 'Conversão'} sub={`${new Date(l.ts).toLocaleString('pt-PT')} · conversão ffmpeg${l.host ? ` · ${l.host}` : ''}`}>
      <Tabs size="small" activeKey={tab} onChange={setTab} items={tabs.map((t) => ({ key: t.value, label: t.label }))} />
      <div className="mt-s">
        {tab === 'resumo' && (
          <div className="kv">
            <KV k="Resultado" v={<Tag color={jobTone(l)}>{l.ok ? 'Convertido' : l.error_code}</Tag>} />
            {l.error_message && <KV k={l.ok ? 'Aviso' : 'Erro'} v={<span className={l.ok ? 'warn' : 'err'}>{l.error_message}</span>} />}
            <KV k="Duração" v={<span className={short ? 'err' : ''}><b>{inp.durationText || '—'}</b> no original → <b>{out.durationText || '—'}</b> no MP4</span>} />
            <KV k="Tamanho" v={`${fmtSize(inp.size)} → ${fmtSize(out.size)}`} />
            <KV k="Vídeo original" v={<span className="mono small">{v.codec || '?'} {v.profile ? `(${v.profile})` : ''} · {v.width}×{v.height} · {v.pix_fmt} · {v.fps} fps</span>} />
            <KV k="Áudio original" v={<span className="mono small">{(inp.audio || []).map((a) => `#${a.index} ${a.codec} ${a.channels}ch${a.language ? ` ${a.language}` : ''}`).join(' · ') || 'sem áudio'}</span>} />
            {inp.subtitles?.length > 0 && <KV k="Legendas" v={<span className="mono small">{inp.subtitles.map((x) => `#${x.index} ${x.codec}${x.language ? ` ${x.language}` : ''}`).join(' · ')}</span>} />}
            <KV k="Tempo da conversão" v={l.duration_ms != null ? fmtSecs(l.duration_ms / 1000) : '—'} />
            <KV k="Tentativas" v={attempts.map((a, i) => `${i + 1}. ${a.label} → ${a.result}${a.outDuration ? ` (${fmtSecs(a.outDuration)})` : ''}`).join('  ·  ') || '—'} />
            <KV k="Ficheiros" v={<span className="mono small break">{l.url}</span>} copy={l.url} onCopy={copy} />
          </div>
        )}
        {attempts.map((a, i) => tab === `a${i}` && (
          <div key={i} className="log-section">
            <div className="kv">
              <KV k="Como" v={a.label} />
              <KV k="Resultado" v={`${a.result}${a.exitCode != null ? ` (código ${a.exitCode})` : ''}${a.seconds != null ? ` · ${fmtSecs(a.seconds)}` : ''}`} />
              {a.outDuration != null && <KV k="Duração do MP4" v={fmtSecs(a.outDuration)} />}
            </div>
            <div className="section-label mt-s">Comando</div>
            <Pre value={a.command} onCopy={copy} />
            <div className="section-label mt-s">Mensagens do ffmpeg (stderr)</div>
            <Pre value={a.stderr || '(sem mensagens)'} onCopy={copy} />
          </div>
        ))}
        {tab === 'json' && <Pre value={l} onCopy={copy} />}
      </div>
    </DetailModal>
  );
}
