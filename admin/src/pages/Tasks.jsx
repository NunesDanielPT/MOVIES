import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, AlertTriangle, Clock, Square, Ban, Copy, Wand2, Captions, Clapperboard, ScanSearch, Languages, Film, GitPullRequest, Eraser, AudioLines, HardDrive } from 'lucide-react';
import { App, Button, Card, Empty, Form, Popconfirm, Progress, Segmented, Select, Spin, Tag } from 'antd';
import { api, timeAgo, formatBytes } from '../api.js';
import ResponsiveTable from '../components/ResponsiveTable.jsx';

const KIND = {
  file: { label: 'Cópia', icon: Copy },
  subs: { label: 'Legenda', icon: Captions },
  whisper: { label: 'Legenda · Whisper', icon: AudioLines },
  convert: { label: 'Conversão', icon: Wand2 },
  markers: { label: 'Intro/créditos', icon: Clapperboard },
  compat: { label: 'Análise', icon: ScanSearch },
  lang: { label: 'Língua · Whisper', icon: Languages },
  imdb: { label: 'IMDb', icon: Film },
  github: { label: 'GitHub', icon: GitPullRequest },
  cleanup: { label: 'Limpeza', icon: Eraser },
  disks: { label: 'Discos', icon: HardDrive },
};
const kindOf = (j) => (j.kind === 'subs' && /whisper/i.test(j.label || '') ? 'whisper' : KIND[j.kind] ? j.kind : 'convert');

/** Tarefas: cópias para a biblioteca, conversões e legendas embutidas (filas separadas) */
export default function Tasks() {
  const { message } = App.useApp();
  const [jobs, setJobs] = useState(null);
  const [s, setS] = useState(null);
  const [filter, setFilter] = useState('all');

  useEffect(() => {
    api('/admin/settings').then(setS).catch((e) => message.error(e.message));
    const tick = () => document.visibilityState === 'visible' && api('/admin/jobs').then(setJobs).catch(() => {});
    tick();
    const id = setInterval(tick, 3000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function setConc(key, value) {
    setS((x) => ({ ...x, [key]: value }));
    try {
      await api('/admin/settings', { method: 'PUT', body: { [key]: value } });
      message.success('Guardado');
    } catch (e) { message.error(e.message); }
  }

  async function cancelTask(j) {
    try {
      await api(`/admin/jobs/${j.id}/cancel`, { method: 'POST' });
      message.success(j.state === 'queued' ? 'Tirada da fila' : 'Tarefa parada');
      api('/admin/jobs').then(setJobs).catch(() => {});
    } catch (e) { message.error(e.message); }
  }

  const counts = useMemo(() => {
    const c = { running: 0, queued: 0, done: 0, error: 0 };
    for (const j of jobs || []) {
      if (j.state === 'running') c.running++;
      else if (j.state === 'queued') c.queued++;
      else if (j.state === 'done') c.done++;
      else if (j.state === 'error') c.error++;
    }
    return c;
  }, [jobs]);

  // posição na fila de cópias (pela ordem de chegada)
  const pos = useMemo(() => {
    const o = {};
    (jobs || []).filter((j) => j.kind === 'file' && j.state === 'queued').sort((a, b) => a.createdAt.localeCompare(b.createdAt)).forEach((j, i) => { o[j.id] = i + 1; });
    return o;
  }, [jobs]);
  const list = (jobs || []).filter((j) => filter === 'all'
    || (filter === 'active' && (j.state === 'running' || j.state === 'queued'))
    || (filter === 'done' && j.state === 'done')
    || (filter === 'auto' && isAuto(j))
    || (filter === 'error' && (j.state === 'error' || j.state === 'cancelled')));

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Tarefas</h1>
          <p className="muted">Tudo o que corre em segundo plano: cópias para a biblioteca, conversões, legendas (embutidas, online e geradas pelo Whisper), intro/créditos e os trabalhos automáticos — análise da biblioteca, língua dos títulos (IMDb e Whisper), Novidades do GitHub e limpezas. Podes parar a que está a correr ou tirar uma da fila; o ficheiro original fica intacto. Os automáticos parados voltam sozinhos mais tarde.</p>
        </div>
      </div>

      <Card className="mb">
        <Form layout="vertical" component="div" className="antd-grid-2">
          <Form.Item label="Cópias em simultâneo" extra="Ligações (hardlink) são instantâneas; isto conta para cópias e movimentos entre discos. Com discos de rede/SSH, 1 é o mais seguro." className="antd-mb-0">
            <Select disabled={!s} value={String(s?.copy_concurrency || '1')} onChange={(v) => setConc('copy_concurrency', v)} options={concOptions(['1', '2', '3', '4'])} />
          </Form.Item>
          <Form.Item label="Conversões em simultâneo" extra="Mais de 1 só compensa com GPU ou muitos núcleos. As restantes opções do ffmpeg estão em Definições." className="antd-mb-0">
            <Select disabled={!s} value={String(s?.ffmpeg_concurrency || '1')} onChange={(v) => setConc('ffmpeg_concurrency', v)} options={concOptions(['1', '2', '3', '4', '6', '8'])} />
          </Form.Item>
        </Form>
      </Card>

      <Card>
        <div className="chart-head seg-scroll">
          <Segmented
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'all', label: `Todas (${jobs?.length || 0})` },
              { value: 'active', label: `A decorrer / na fila (${counts.running + counts.queued})` },
              { value: 'done', label: `Concluídas (${counts.done})` },
              { value: 'auto', label: `Automáticas (${(jobs || []).filter(isAuto).length})` },
            { value: 'error', label: `Erros / paradas (${(jobs || []).length - counts.running - counts.queued - counts.done})` },
            ]}
          />
        </div>
        {!jobs ? <div className="loading-block"><Spin /></div> : list.length === 0 ? (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={jobs.length ? 'Nada neste filtro.' : 'Sem tarefas recentes. As cópias das importações, as conversões e as legendas aparecem aqui.'} />
        ) : (
          <ResponsiveTable
            rowKey="id" size="small" pagination={false} dataSource={list} tableLayout="fixed"
            rowClassName={(j) => `job-row-${j.state}`}
            columns={jobColumns({ pos, cancelTask })}
          />
        )}
      </Card>
    </div>
  );
}

const STATE_ICON = {
  done: <CheckCircle2 size={15} className="ok" />,
  error: <AlertTriangle size={15} className="err" />,
  cancelled: <Ban size={15} className="muted" />,
  queued: <Clock size={15} className="muted" />,
};

const isAuto = (j) => /^Automático/.test(j.label || '');

const queuedText = (j, pos) => (j.kind === 'file' ? `na fila de cópia${pos[j.id] ? ` · ${pos[j.id]}.º` : ''}` : j.kind === 'subs' ? 'na fila de legendas' : j.kind === 'markers' ? 'na fila da deteção' : 'na fila de conversão');

/** barra de progresso pequena + estado em texto (é a coluna que fica visível no telemóvel) */
function JobProgress({ j, pos }) {
  // legenda embutida (sem progresso) e trabalhos sem passos (GitHub, limpezas): só "a correr"
  if (j.state === 'running' && !j.progress && (j.kind === 'subs' || j.bg)) return <span className="small muted">{j.kind === 'subs' && !j.phase ? 'a ler o ficheiro…' : 'a correr…'}</span>;
  if (j.state === 'running') {
    const pct = Math.min(100, j.progress || 0);
    return (
      <div className="job-prog">
        <Progress percent={pct} showInfo={false} size="small" strokeColor="#4ea1ff" />
        <span className="small mono">{j.bg && j.steps ? `${j.count}/${j.steps}` : `${pct.toFixed(j.kind === 'file' ? 0 : 1)}%`}</span>
      </div>
    );
  }
  if (j.state === 'done') return <div className="job-prog"><Progress percent={100} showInfo={false} size="small" status="success" /><span className="small ok">feita</span></div>;
  if (j.state === 'queued') return <span className="small muted nowrap" title={queuedText(j, pos)}>na fila{pos[j.id] ? ` · ${pos[j.id]}.º` : ''}</span>;
  if (j.state === 'cancelled') return <span className="small muted">parada</span>;
  return <span className="small err">erro</span>;
}

function jobColumns({ pos, cancelTask }) {
  return [
    {
      title: 'Tarefa', key: 'label', mobile: true,
      render: (_, j) => (
        <div className="job-label">
          {STATE_ICON[j.state] || <Spin size="small" />}
          <span className="ellipsis small" title={j.label}>{j.label}</span>
        </div>
      ),
    },
    { title: 'Progresso', key: 'progress', width: 190, mobile: true, mobileWidth: 116, render: (_, j) => <JobProgress j={j} pos={pos} /> },
    {
      title: 'Tipo', key: 'kind', width: 140,
      render: (_, j) => { const K = KIND[kindOf(j)]; return <Tag className="antd-tag-icon"><K.icon size={11} />{K.label}</Tag>; },
    },
    {
      title: 'Detalhes', key: 'details', width: 260,
      render: (_, j) => {
        const bits = [
          j.state === 'running' && j.speed ? <span key="sp" className="small mono muted">{j.speed}x</span> : null,
          j.state === 'running' && j.kind === 'file' && j.total ? (
            <span key="by" className="small mono muted" title={`${formatBytes(j.bytes || 0)} de ${formatBytes(j.total)}`}>
              {formatBytes(j.bytes || 0)} / {formatBytes(j.total)}{j.rate ? ` · ${formatBytes(j.rate)}/s · faltam ${eta((j.total - (j.bytes || 0)) / j.rate)}` : ''}
            </span>
          ) : null,
          j.state === 'error' && j.error ? <span key="er" className="err small" title={j.error}>{j.error}</span> : null,
          j.warning ? <span key="wa" className="small warn" title={j.warning}><AlertTriangle size={13} />{j.warning}</span> : null,
          j.state === 'running' && j.phase ? <Tag key="ph" className="job-tag-wrap" title={j.phase}>{j.phase}</Tag> : null,
          j.method ? <Tag key="me" className="job-tag-wrap" title={j.method}>{j.method}</Tag> : null,
        ].filter(Boolean);
        return bits.length ? <div className="job-details">{bits}</div> : null;
      },
    },
    { title: 'Quando', key: 'when', width: 110, render: (_, j) => <span className="small muted nowrap" title={new Date(j.createdAt).toLocaleString('pt-PT')}>{timeAgo(j.createdAt)}</span> },
    {
      title: '', detailTitle: 'Ações', key: 'actions', width: 140, align: 'right',
      render: (_, j) => (!j.cancellable ? null : j.state === 'queued' ? (
        <Button size="small" danger icon={<Square size={12} />} onClick={() => cancelTask(j)}>Tirar da fila</Button>
      ) : (
        <Popconfirm title="Parar esta tarefa?" description="O ficheiro original fica intacto." okText="Parar" cancelText="Cancelar" okButtonProps={{ danger: true }} onConfirm={() => cancelTask(j)}>
          <Button size="small" danger icon={<Square size={12} />}>Parar</Button>
        </Popconfirm>
      )),
    },
  ];
}

const concOptions = (ns) => ns.map((n) => ({ value: n, label: n === '1' ? '1 de cada vez' : `${n} ao mesmo tempo` }));

function eta(sec) {
  if (!isFinite(sec) || sec <= 0) return '—';
  if (sec < 60) return `${Math.round(sec)} s`;
  if (sec < 3600) return `${Math.round(sec / 60)} min`;
  return `${Math.floor(sec / 3600)} h ${Math.round((sec % 3600) / 60)} min`;
}
