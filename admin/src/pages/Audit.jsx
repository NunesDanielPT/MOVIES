import { useCallback, useEffect, useRef, useState } from 'react';
import { ShieldCheck, RefreshCw, ArrowRight, AlertTriangle, Copy } from 'lucide-react';
import { App, Button, Card, Descriptions, Input, Modal, Select, Table, Tag, Tooltip } from 'antd';
import { api, timeAgo } from '../api.js';
import { Empty } from '../components/ui.jsx';
import ResponsiveTable from '../components/ResponsiveTable.jsx';

const ENTITY = { media: 'Título', series: 'Série', torrent: 'Torrent', request: 'Pedido', user: 'Utilizador', settings: 'Definições', disk: 'Disco', search: 'Pesquisa', migration: 'Migração', logs: 'Logs', system: 'Sistema' };

export default function Audit() {
  const { message } = App.useApp();
  const [items, setItems] = useState(null);
  const [facets, setFacets] = useState({ users: [], actions: [] });
  const [f, setF] = useState({ user: '', action: '', q: '' });
  const [more, setMore] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [detail, setDetail] = useState(null);
  const qTimer = useRef();

  const params = useCallback((extra = {}) => {
    const qs = new URLSearchParams({ limit: '100', ...extra });
    Object.entries(f).forEach(([k, v]) => v && qs.set(k, v));
    return qs;
  }, [f]);

  const load = useCallback(async () => {
    try {
      const r = await api(`/admin/audit?${params()}`);
      setItems(r);
      setMore(r.length >= 100);
    } catch (e) { message.error(e.message); }
  }, [params, message]);

  useEffect(() => { api('/admin/audit/facets').then(setFacets).catch(() => {}); }, []);
  useEffect(() => {
    clearTimeout(qTimer.current);
    qTimer.current = setTimeout(load, f.q ? 300 : 0);
  }, [load, f.q]);

  async function loadMore() {
    setLoadingMore(true);
    try {
      const r = await api(`/admin/audit?${params({ before: items[items.length - 1].id })}`);
      setItems((l) => [...l, ...r]);
      setMore(r.length >= 100);
    } catch (e) { message.error(e.message); } finally { setLoadingMore(false); }
  }

  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v?.target ? v.target.value : (v ?? '') }));

  const columns = [
    {
      title: 'Quando', dataIndex: 'ts', width: 170,
      render: (ts) => <div className="small"><div>{new Date(ts).toLocaleString('pt-PT')}</div><div className="muted">{timeAgo(ts)}</div></div>,
    },
    {
      title: 'Utilizador', dataIndex: 'username', width: 150,
      render: (u, a) => <div className="small"><b>{u || '—'}</b>{a.ip && <div className="muted mono">{a.ip}</div>}</div>,
    },
    {
      title: 'Ação', dataIndex: 'label', width: 220, mobile: true,
      render: (label, a) => <div className="small"><b>{label}</b><div className="mono muted">{a.action}</div></div>,
    },
    {
      title: 'Sobre', key: 'entity', width: 240,
      render: (_, a) => (
        <span className="small">
          {a.entity_type && <Tag>{ENTITY[a.entity_type] || a.entity_type}</Tag>}
          {a.entity_name || <span className="mono muted">{a.entity_id || ''}</span>}
        </span>
      ),
    },
    {
      title: 'Resumo', key: 'summary', ellipsis: true,
      render: (_, a) => (!a.summary && !a.changes?.changes?.length ? null : (
        <div className="small audit-sum">
          {a.summary && <div className="ellipsis" title={a.summary}>{a.summary}</div>}
          {a.changes?.changes?.length > 0 && <div className="muted ellipsis">{a.changes.changes.slice(0, 3).map((c) => c.field).join(', ')}{a.changes.changes.length > 3 ? '…' : ''} alterado(s)</div>}
        </div>
      )),
    },
    {
      title: 'Resultado', dataIndex: 'ok', width: 110, align: 'center', mobile: true, mobileWidth: 96,
      render: (ok, a) => (ok ? <Tag color="success">{a.status || 'ok'}</Tag> : <Tag color="error">{a.status || 'erro'}</Tag>),
    },
  ];

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Auditoria</h1>
          <p className="muted">Cada passo dado no painel de administração: quem, quando, o quê e o que mudou (antes → depois).</p>
        </div>
      </div>

      <div className="antd-toolbar">
        <Select
          className="antd-w-200" value={f.user || undefined} onChange={set('user')} allowClear showSearch
          placeholder="Todos os utilizadores" options={facets.users.map((u) => ({ value: u, label: u }))}
        />
        <Select
          className="antd-w-280" value={f.action || undefined} onChange={set('action')} allowClear showSearch optionFilterProp="label"
          placeholder="Todas as ações" options={facets.actions.map((a) => ({ value: a.action, label: `${a.label} (${a.n})` }))}
        />
        <Input.Search className="antd-w-280" allowClear placeholder="Título, utilizador, resumo…" value={f.q} onChange={set('q')} />
        <Tooltip title="Atualizar"><Button icon={<RefreshCw size={15} />} onClick={load} /></Tooltip>
      </div>

      <Card className="table-card">
        <ResponsiveTable
          rowKey="id" size="middle" columns={columns} dataSource={items || []} loading={!items} pagination={false}
          scroll={{ x: 1000 }} tableLayout="fixed"
          rowClassName={(a) => `antd-row-click${a.ok ? '' : ' antd-row-error'}`}
          onRow={(a) => ({ onClick: () => setDetail(a) })}
          locale={{ emptyText: items ? <Empty icon={ShieldCheck} title="Sem registos">As ações feitas no painel aparecem aqui.</Empty> : ' ' }}
        />
      </Card>
      {items && more && items.length > 0 && <div className="center mt"><Button onClick={loadMore} loading={loadingMore}>Carregar mais</Button></div>}
      {detail && <AuditDetail a={detail} onClose={() => setDetail(null)} />}
    </div>
  );
}

function show(v) {
  if (v === null || v === undefined || v === '') return <span className="muted">—</span>;
  if (typeof v === 'object') return <span className="mono small break">{JSON.stringify(v)}</span>;
  return <span className="break">{String(v)}</span>;
}

function AuditDetail({ a, onClose }) {
  const { message } = App.useApp();
  const changes = a.changes?.changes;
  const copy = () => navigator.clipboard?.writeText(JSON.stringify(a, null, 2)).then(() => message.info('Copiado'));
  return (
    <Modal
      open onCancel={onClose} footer={null} width={880}
      title={<div><div>{a.label}</div><div className="small muted antd-modal-sub">{`${new Date(a.ts).toLocaleString('pt-PT')} · ${a.username || '—'}${a.ip ? ` · ${a.ip}` : ''} · ${a.action}`}</div></div>}
    >
      <Descriptions
        column={1} size="small" bordered
        items={[
          { key: 'about', label: 'Sobre', children: <span>{ENTITY[a.entity_type] || a.entity_type || '—'} {a.entity_name && <b>{a.entity_name}</b>} {a.entity_id && <span className="mono small muted">{a.entity_id}</span>}</span> },
          ...(a.summary ? [{ key: 'sum', label: 'Resumo', children: a.summary }] : []),
          { key: 'res', label: 'Resultado', children: a.ok ? <span className="ok">sucesso ({a.status || 200})</span> : <span className="err"><AlertTriangle size={13} />falhou ({a.status})</span> },
        ]}
      />

      {changes?.length > 0 && (
        <>
          <div className="section-label mt">O que mudou</div>
          <Table
            rowKey="field" size="small" pagination={false} dataSource={changes}
            columns={[
              { title: 'Campo', dataIndex: 'field', width: 180, render: (v) => <b className="mono small">{v}</b> },
              { title: 'Antes', dataIndex: 'before', render: (v) => <span className="small chg-before">{show(v)}</span> },
              { title: '', key: 'arrow', width: 34, render: () => <ArrowRight size={14} className="muted" /> },
              { title: 'Depois', dataIndex: 'after', render: (v) => <span className="small chg-after">{show(v)}</span> },
            ]}
          />
        </>
      )}
      {a.changes && !changes && (a.changes.before || a.changes.after) && (
        <>
          <div className="section-label mt">Dados</div>
          <pre className="pre">{JSON.stringify(a.changes, null, 2)}</pre>
        </>
      )}
      {a.meta && (
        <>
          <div className="section-label mt">Pedido (body / query / resultado)</div>
          <div className="pre-wrap">
            <Tooltip title="Copiar tudo"><Button className="pre-copy" size="small" type="text" icon={<Copy size={13} />} onClick={copy} /></Tooltip>
            <pre className="pre">{JSON.stringify(a.meta, null, 2)}</pre>
          </div>
        </>
      )}
    </Modal>
  );
}
