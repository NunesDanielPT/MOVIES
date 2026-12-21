import { useCallback, useEffect, useMemo, useState } from 'react';
import { Sparkles, RefreshCw, ExternalLink, GitPullRequest, GitMerge, Server, Search } from 'lucide-react';
import { Alert, Button, Card, Collapse, Input, Spin, Tag, Tooltip } from 'antd';
import { api, timeAgo } from '../api.js';
import { Empty } from '../components/ui.jsx';
import Markdown from '../components/Markdown.jsx';

/**
 * Novidades: o que mudou no MOVIESFLIX, a partir dos pull requests do GitHub (com cópia na base de dados).
 * Cada alteração diz se já está neste servidor ("Instalado") ou se falta atualizar os contentores.
 */
export const SEEN_KEY = 'movies.admin.changelog.seen';
export const markSeen = (n) => {
  try { localStorage.setItem(SEEN_KEY, String(n)); } catch { /* */ }
  window.dispatchEvent(new Event('changelog-seen'));
};

const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('pt-PT', { day: 'numeric', month: 'long', year: 'numeric' }) : '');
const monthKey = (d) => {
  const t = d ? new Date(d).toLocaleDateString('pt-PT', { month: 'long', year: 'numeric' }) : '';
  return t.charAt(0).toUpperCase() + t.slice(1); // "Dezembro de 2026"
};

function StatusTag({ it }) {
  if (it.state === 'open') return <Tag color="processing" className="antd-tag-icon"><GitPullRequest size={12} />Em preparação</Tag>;
  if (it.installed === true) return <Tag color="success" className="antd-tag-icon"><Server size={12} />Instalado</Tag>;
  if (it.installed === false) {
    return (
      <Tooltip title="Já está no GitHub, mas este servidor ainda corre uma versão anterior: atualiza os contentores no Portainer.">
        <Tag color="warning" className="antd-tag-icon"><GitMerge size={12} />Por instalar</Tag>
      </Tooltip>
    );
  }
  return <Tag className="antd-tag-icon"><GitMerge size={12} />Integrado</Tag>;
}

export default function Changelog() {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState('');

  const load = useCallback(async (refresh = false) => {
    setBusy(true);
    try {
      const r = await api(`/admin/changelog${refresh ? '?refresh=1' : ''}`);
      setData(r);
      setErr('');
      const top = Math.max(0, ...r.items.filter((x) => x.state === 'merged').map((x) => x.number));
      if (top) markSeen(top);
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const items = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (data?.items || []).filter((x) => !s || `${x.title} ${x.body} #${x.number}`.toLowerCase().includes(s));
  }, [data, q]);
  const open = items.filter((x) => x.state === 'open');
  const merged = items.filter((x) => x.state === 'merged');
  const pending = (data?.items || []).filter((x) => x.installed === false && x.state === 'merged').length;

  const toItem = (it) => ({
    key: String(it.number),
    label: (
      <div className="cl-head">
        <span className="cl-title">{it.title}</span>
        <span className="cl-meta">
          <StatusTag it={it} />
          <span className="muted small">#{it.number} · {it.state === 'open' ? `aberto ${timeAgo(it.created_at)}` : fmtDate(it.merged_at)}</span>
        </span>
      </div>
    ),
    extra: it.url && (
      <Tooltip title="Abrir no GitHub">
        <a href={it.url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} className="cl-link"><ExternalLink size={14} /></a>
      </Tooltip>
    ),
    children: it.body ? <Markdown>{it.body}</Markdown> : <span className="muted small">Sem descrição.</span>,
  });

  // integrados agrupados por mês
  const months = [];
  for (const it of merged) {
    const k = monthKey(it.merged_at);
    if (!months.length || months[months.length - 1].k !== k) months.push({ k, list: [] });
    months[months.length - 1].list.push(it);
  }

  return (
    <div className="page changelog">
      <div className="page-head">
        <div>
          <h1>Novidades</h1>
          <p className="muted">O que mudou no MOVIESFLIX, a partir dos pull requests do GitHub. Fica uma cópia guardada, por isso funciona sem rede.</p>
        </div>
        <div className="head-actions">
          {data?.url && <Button icon={<ExternalLink size={16} />} href={data.url} target="_blank">Ver no GitHub</Button>}
          <Button type="primary" icon={<RefreshCw size={16} />} loading={busy} onClick={() => load(true)}>Atualizar</Button>
        </div>
      </div>

      {err && <Alert className="mb" type="error" showIcon title={err} />}
      {data?.error && (
        <Alert className="mb" type="warning" showIcon title={<span className="small">Não foi possível falar com o GitHub ({data.error}). A mostrar a cópia guardada.</span>} />
      )}

      {data && (
        <div className="cl-bar">
          <span className="small muted cl-info">
            <Server size={13} /> Este servidor: {data.running?.sha ? <b className="mono">{data.running.sha}</b> : <b>versão de desenvolvimento</b>}
            {data.running?.built && <> · de {fmtDate(data.running.built)}</>}
            {pending > 0 && <> · <span className="warn">{pending} alteração(ões) por instalar</span></>}
          </span>
          <span className="small muted cl-info">{data.fetchedAt ? `Verificado no GitHub ${timeAgo(data.fetchedAt)}` : 'Ainda não verificado no GitHub'}</span>
          <Input allowClear prefix={<Search size={14} className="muted" />} placeholder="Procurar nas novidades…" value={q} onChange={(e) => setQ(e.target.value)} className="antd-w-280" />
        </div>
      )}

      {!data ? (
        <div className="card pad center"><Spin /></div>
      ) : items.length === 0 ? (
        <div className="card"><Empty icon={Sparkles} title={q ? 'Nada encontrado' : 'Ainda sem novidades'}>{q ? 'Experimenta outras palavras.' : 'Os pull requests integrados no GitHub aparecem aqui.'}</Empty></div>
      ) : (
        <>
          {open.length > 0 && (
            <Card size="small" className="mb cl-group" title={<span className="antd-card-title"><GitPullRequest size={16} />Em preparação</span>}>
              <Collapse ghost items={open.map(toItem)} defaultActiveKey={open.map((x) => String(x.number))} />
            </Card>
          )}
          {months.map((m, i) => (
            <Card key={m.k} size="small" className="mb cl-group" title={<span className="antd-card-title cl-month">{m.k}</span>}>
              <Collapse ghost items={m.list.map(toItem)} defaultActiveKey={i === 0 && !open.length ? [String(m.list[0].number)] : []} />
            </Card>
          ))}
        </>
      )}
    </div>
  );
}
