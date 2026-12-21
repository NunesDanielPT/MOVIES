import { useEffect, useMemo, useState } from 'react';
import { ListChecks, CheckCircle2, AlertTriangle, Clock, Square, Ban, Copy, Wand2, Captions, Clapperboard } from 'lucide-react';
import { App, Button, Card, Empty, Form, Popconfirm, Progress, Segmented, Select, Spin, Tag } from 'antd';
import { api, timeAgo, formatBytes } from '../api.js';

const KIND = { file: { label: 'Cópia', icon: Copy }, subs: { label: 'Legenda', icon: Captions }, convert: { label: 'Conversão', icon: Wand2 }, markers: { label: 'Intro/créditos', icon: Clapperboard } };
const kindOf = (j) => (j.kind === 'file' ? 'file' : j.kind === 'subs' ? 'subs' : j.kind === 'markers' ? 'markers' : 'convert');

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
    || (filter === 'error' && (j.state === 'error' || j.state === 'cancelled')));

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Tarefas</h1>
          <p className="muted">Cópias/movimentos para a biblioteca (importações dos torrents, mudanças de disco), extração das legendas embutidas (.mkv, uma de cada vez) e conversões para MP4 — cada uma na sua fila. Podes parar a que está a correr ou tirar uma da fila; o ficheiro original fica intacto.</p>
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
        <div className="chart-head">
          <Segmented
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'all', label: `Todas (${jobs?.length || 0})` },
              { value: 'active', label: `A decorrer / na fila (${counts.running + counts.queued})` },
              { value: 'done', label: `Concluídas (${counts.done})` },
              { value: 'error', label: `Erros / paradas (${(jobs || []).length - counts.running - counts.queued - counts.done})` },
            ]}
          />
        </div>
        {!jobs ? <div className="loading-block"><Spin /></div> : list.length === 0 ? (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={jobs.length ? 'Nada neste filtro.' : 'Sem tarefas recentes. As cópias das importações, as conversões e as legendas aparecem aqui.'} />
        ) : (
          <ul className="jobs">
            {list.map((j) => {
              const K = KIND[kindOf(j)];
              return (
                <li key={j.id} className={j.state}>
                  {j.state === 'done' ? <CheckCircle2 size={15} className="ok" />
                    : j.state === 'error' ? <AlertTriangle size={15} className="err" />
                      : j.state === 'cancelled' ? <Ban size={15} className="muted" />
                        : j.state === 'queued' ? <Clock size={15} className="muted" /> : <Spin size="small" />}
                  <Tag className="job-kind antd-tag-icon" title={K.label}><K.icon size={11} />{K.label}</Tag>
                  <span className="grow ellipsis small" title={j.label}>{j.label}</span>
                  {j.state === 'running' && j.kind !== 'subs' && <div className="job-progress"><Progress percent={Math.min(100, j.progress || 0)} showInfo={false} size="small" strokeColor="#4ea1ff" /></div>}
                  {j.state === 'running' && j.kind === 'subs' && <span className="small muted">a ler o ficheiro…</span>}
                  {j.state === 'running' && j.kind !== 'subs' && <span className="small mono">{(j.progress || 0).toFixed(j.kind === 'file' ? 0 : 1)}%</span>}
                  {j.state === 'running' && j.speed ? <span className="small mono muted">{j.speed}x</span> : null}
                  {j.state === 'running' && j.kind === 'file' && j.total ? (
                    <span className="small mono muted nowrap" title={`${formatBytes(j.bytes || 0)} de ${formatBytes(j.total)}`}>
                      {formatBytes(j.bytes || 0)} / {formatBytes(j.total)}{j.rate ? ` · ${formatBytes(j.rate)}/s · faltam ${eta((j.total - (j.bytes || 0)) / j.rate)}` : ''}
                    </span>
                  ) : null}
                  {j.state === 'queued' && <span className="small muted">{j.kind === 'file' ? `na fila de cópia${pos[j.id] ? ` · ${pos[j.id]}.º` : ''}` : j.kind === 'subs' ? 'na fila de legendas' : j.kind === 'markers' ? 'na fila da deteção' : 'na fila de conversão'}</span>}
                  {j.state === 'cancelled' && <span className="small muted">parada</span>}
                  {j.state === 'error' && <span className="err small ellipsis" title={j.error}>{j.error}</span>}
                  {j.warning && <span className="small warn ellipsis" title={j.warning}><AlertTriangle size={13} />{j.warning}</span>}
                  {j.state === 'running' && j.phase && <Tag>{j.phase}</Tag>}
                  {j.method && <Tag>{j.method}</Tag>}
                  <span className="small muted nowrap">{timeAgo(j.createdAt)}</span>
                  {j.cancellable && (j.state === 'queued' ? (
                    <Button size="small" danger icon={<Square size={12} />} onClick={() => cancelTask(j)}>Tirar da fila</Button>
                  ) : (
                    <Popconfirm title="Parar esta tarefa?" description="O ficheiro original fica intacto." okText="Parar" cancelText="Cancelar" okButtonProps={{ danger: true }} onConfirm={() => cancelTask(j)}>
                      <Button size="small" danger icon={<Square size={12} />}>Parar</Button>
                    </Popconfirm>
                  ))}
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}

const concOptions = (ns) => ns.map((n) => ({ value: n, label: n === '1' ? '1 de cada vez' : `${n} ao mesmo tempo` }));

function eta(sec) {
  if (!isFinite(sec) || sec <= 0) return '—';
  if (sec < 60) return `${Math.round(sec)} s`;
  if (sec < 3600) return `${Math.round(sec / 60)} min`;
  return `${Math.floor(sec / 3600)} h ${Math.round((sec % 3600) / 60)} min`;
}
