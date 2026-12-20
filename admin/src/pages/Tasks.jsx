import { useEffect, useMemo, useState } from 'react';
import { ListChecks, CheckCircle2, AlertTriangle, Clock, Square, Ban, Copy, Wand2, Captions, Clapperboard } from 'lucide-react';
import { api, timeAgo, formatBytes } from '../api.js';
import { Field, Spinner, useToast, Progress, Segmented } from '../components/ui.jsx';

const KIND = { file: { label: 'Cópia', icon: Copy }, subs: { label: 'Legenda', icon: Captions }, convert: { label: 'Conversão', icon: Wand2 }, markers: { label: 'Intro/créditos', icon: Clapperboard } };
const kindOf = (j) => (j.kind === 'file' ? 'file' : j.kind === 'subs' ? 'subs' : j.kind === 'markers' ? 'markers' : 'convert');

/** Tarefas: cópias para a biblioteca, conversões e legendas embutidas (filas separadas) */
export default function Tasks() {
  const toast = useToast();
  const [jobs, setJobs] = useState(null);
  const [s, setS] = useState(null);
  const [filter, setFilter] = useState('all');

  useEffect(() => {
    api('/admin/settings').then(setS).catch((e) => toast(e.message, 'error'));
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
      toast('Guardado');
    } catch (e) { toast(e.message, 'error'); }
  }

  async function cancelTask(j) {
    try {
      await api(`/admin/jobs/${j.id}/cancel`, { method: 'POST' });
      toast(j.state === 'queued' ? 'Tirada da fila' : 'Tarefa parada');
      api('/admin/jobs').then(setJobs).catch(() => {});
    } catch (e) { toast(e.message, 'error'); }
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

      <section className="card pad mb">
        <div className="form-grid">
          <Field label="Cópias em simultâneo" hint="Ligações (hardlink) são instantâneas; isto conta para cópias e movimentos entre discos. Com discos de rede/SSH, 1 é o mais seguro.">
            <select className="input" disabled={!s} value={String(s?.copy_concurrency || '1')} onChange={(e) => setConc('copy_concurrency', e.target.value)}>
              {['1', '2', '3', '4'].map((n) => <option key={n} value={n}>{n === '1' ? '1 de cada vez' : `${n} ao mesmo tempo`}</option>)}
            </select>
          </Field>
          <Field label="Conversões em simultâneo" hint="Mais de 1 só compensa com GPU ou muitos núcleos. As restantes opções do ffmpeg estão em Definições.">
            <select className="input" disabled={!s} value={String(s?.ffmpeg_concurrency || '1')} onChange={(e) => setConc('ffmpeg_concurrency', e.target.value)}>
              {['1', '2', '3', '4', '6', '8'].map((n) => <option key={n} value={n}>{n === '1' ? '1 de cada vez' : `${n} ao mesmo tempo`}</option>)}
            </select>
          </Field>
        </div>
      </section>

      <section className="card pad">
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
        {!jobs ? <div className="loading-block"><Spinner /></div> : list.length === 0 ? (
          <p className="small muted">{jobs.length ? 'Nada neste filtro.' : 'Sem tarefas recentes. As cópias das importações, as conversões e as legendas aparecem aqui.'}</p>
        ) : (
          <ul className="jobs">
            {list.map((j) => {
              const K = KIND[kindOf(j)];
              return (
                <li key={j.id} className={j.state}>
                  {j.state === 'done' ? <CheckCircle2 size={15} className="ok" />
                    : j.state === 'error' ? <AlertTriangle size={15} className="err" />
                      : j.state === 'cancelled' ? <Ban size={15} className="muted" />
                        : j.state === 'queued' ? <Clock size={15} className="muted" /> : <Spinner size={15} />}
                  <span className="tag job-kind" title={K.label}><K.icon size={11} />{K.label}</span>
                  <span className="grow ellipsis small" title={j.label}>{j.label}</span>
                  {j.state === 'running' && j.kind !== 'subs' && <div className="job-progress"><Progress value={j.progress} state="info" /></div>}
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
                  {j.state === 'running' && j.phase && <span className="tag">{j.phase}</span>}
                  {j.method && <span className="tag">{j.method}</span>}
                  <span className="small muted nowrap">{timeAgo(j.createdAt)}</span>
                  {j.cancellable && (
                    <button className="btn btn-sm btn-danger-ghost" onClick={() => cancelTask(j)} title={j.state === 'queued' ? 'Tirar da fila' : 'Parar'}>
                      <Square size={12} />{j.state === 'queued' ? 'Tirar da fila' : 'Parar'}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

function eta(sec) {
  if (!isFinite(sec) || sec <= 0) return '—';
  if (sec < 60) return `${Math.round(sec)} s`;
  if (sec < 3600) return `${Math.round(sec / 60)} min`;
  return `${Math.floor(sec / 3600)} h ${Math.round((sec % 3600) / 60)} min`;
}
