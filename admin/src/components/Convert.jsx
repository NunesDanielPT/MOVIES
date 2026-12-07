import { useCallback, useEffect, useState } from 'react';
import { Wand2, Square, Clock, CheckCircle2, AlertTriangle, RefreshCw } from 'lucide-react';
import { api } from '../api.js';
import { Progress, Spinner, useToast, useConfirm } from './ui.jsx';

export const isMp4 = (ext) => String(ext || '').replace(/^\./, '').toLowerCase() === 'mp4';

/**
 * Tarefas de conversão por título (mediaId → tarefa), atualizadas de 2 em 2 s enquanto houver alguma ativa.
 * Devolve { byMedia, refresh }.
 */
export function useConvertJobs({ always = false } = {}) {
  const [jobs, setJobs] = useState([]);
  const refresh = useCallback(() => api('/admin/jobs').then(setJobs).catch(() => {}), []);
  const active = jobs.some((j) => j.mediaId && (j.state === 'queued' || j.state === 'running'));
  useEffect(() => { refresh(); }, [refresh]);
  useEffect(() => {
    if (!active && !always) return undefined;
    const t = setInterval(() => document.visibilityState === 'visible' && refresh(), 2000);
    return () => clearInterval(t);
  }, [active, always, refresh]);
  const byMedia = {};
  // a tarefa mais recente de cada título
  for (const j of jobs) if (j.mediaId && !byMedia[j.mediaId]) byMedia[j.mediaId] = j;
  return { byMedia, refresh, jobs };
}

/** pergunta antes de reconverter (recodifica tudo com as definições atuais do ffmpeg — demora) */
export function confirmReconvert(confirm, count = 1) {
  return confirm({
    title: count > 1 ? `Reconverter ${count} títulos?` : 'Reconverter este vídeo?',
    message: 'Volta a codificar o vídeo e o áudio com as definições atuais do ffmpeg (Definições → Conversão para MP4), mesmo que já esteja em MP4. Pode demorar bastante; o ficheiro atual só é substituído no fim, se correr bem.',
    confirmLabel: 'Reconverter',
  });
}

export async function cancelJob(id, toast) {
  try {
    await api(`/admin/jobs/${id}/cancel`, { method: 'POST' });
    toast?.('Conversão parada');
  } catch (e) { toast?.(e.message, 'error'); }
}

/** estado da conversão de um título (pequeno, para listas) */
export function ConvertState({ job, onCancel }) {
  if (!job) return null;
  if (job.purpose === 'disk-move') {
    // mover para outro disco
    if (job.state === 'running') return <span className="convert-state running"><Spinner size={12} />a mover {Math.round(job.progress || 0)}%{onCancel && job.cancellable && <button className="link-btn" onClick={onCancel}>parar</button>}</span>;
    if (job.state === 'error') return <span className="convert-state err" title={job.error}><AlertTriangle size={13} />não moveu</span>;
    if (job.state === 'done') return <span className="convert-state ok"><CheckCircle2 size={13} />movido</span>;
    return null;
  }
  if (job.kind === 'file') {
    // cópia/ligação do torrent para a biblioteca
    if (job.state === 'queued') return <span className="convert-state"><Clock size={13} />na fila de cópia{onCancel && <button className="link-btn" onClick={onCancel}>cancelar</button>}</span>;
    if (job.state === 'running') return <span className="convert-state running"><Spinner size={12} />a copiar {Math.round(job.progress || 0)}%{onCancel && job.cancellable && <button className="link-btn" onClick={onCancel}>parar</button>}</span>;
    if (job.state === 'error') return <span className="convert-state err" title={job.error}><AlertTriangle size={13} />cópia falhou</span>;
    return null;
  }
  if (job.state === 'queued') {
    return <span className="convert-state"><Clock size={13} />na fila{onCancel && <button className="link-btn" onClick={onCancel}>cancelar</button>}</span>;
  }
  if (job.state === 'running') {
    return (
      <span className="convert-state running">
        <Spinner size={12} />{job.phase && job.phase !== 'a converter' ? `${job.phase.startsWith('a copiar o') ? 'a copiar MP4' : 'a copiar'} ` : ''}{(job.progress || 0).toFixed(0)}%{job.speed ? ` · ${job.speed}x` : ''}
        {onCancel && <button className="link-btn" onClick={onCancel}>parar</button>}
      </span>
    );
  }
  if (job.state === 'error') return <span className="convert-state err" title={job.error}><AlertTriangle size={13} />falhou</span>;
  if (job.state === 'done') return <span className="convert-state ok"><CheckCircle2 size={13} />convertido</span>;
  return null;
}

/**
 * Bloco do editor: ficheiro não-MP4 → botão "Converter para MP4"; durante a conversão mostra o progresso e "Parar".
 */
export function ConvertBlock({ media, onDone }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [job, setJob] = useState(media.convert_job || null);
  const [starting, setStarting] = useState(false);

  useEffect(() => { setJob(media.convert_job || null); }, [media.id, media.convert_job]);

  useEffect(() => {
    if (!job || (job.state !== 'queued' && job.state !== 'running')) return undefined;
    const t = setInterval(async () => {
      const list = await api('/admin/jobs').catch(() => null);
      const j = list?.find((x) => x.id === job.id);
      if (!j) return;
      setJob(j);
      if (j.state === 'done') { toast('Convertido para MP4'); onDone?.(); }
      if (j.state === 'error') toast(`A conversão falhou: ${j.error}`, 'error');
    }, 1500);
    return () => clearInterval(t);
  }, [job, onDone, toast]);

  async function start(force = false) {
    if (force && !(await confirmReconvert(confirm))) return;
    setStarting(true);
    try {
      const r = await api(`/admin/media/${media.id}/convert`, { method: 'POST', body: { force } });
      setJob(r.job);
      toast(r.job.state === 'queued' ? 'Na fila de conversão' : force ? 'A reconverter' : 'A converter para MP4');
    } catch (e) { toast(e.message, 'error'); } finally { setStarting(false); }
  }

  const ext = String(media.ext || '').toUpperCase();
  const busy = job && (job.state === 'queued' || job.state === 'running');

  // já em MP4: só a opção de reconverter (discreta)
  if (isMp4(media.ext) && !busy) {
    return (
      <div className="reconvert">
        <button className="btn btn-sm btn-ghost" disabled={starting || !media.file_exists} onClick={() => start(true)} title="Volta a codificar com as definições atuais do ffmpeg">
          {starting ? <Spinner size={14} /> : <RefreshCw size={14} />}Reconverter
        </button>
        {job?.state === 'done' && <span className="small ok">reconvertido</span>}
        {job?.state === 'error' && <span className="small err" title={job.error}>falhou</span>}
      </div>
    );
  }

  return (
    <div className="convert-block">
      {!busy ? (
        <>
          <div className="small">
            <b>Ficheiro .{ext.toLowerCase()}</b> — o browser e as apps podem não o conseguir tocar.
            Converte para MP4 (o vídeo só é recodificado se for preciso; o original é substituído no fim).
          </div>
          {job?.state === 'error' && <div className="small err">Última tentativa falhou: {job.error}</div>}
          {job?.state === 'cancelled' && <div className="small muted">A última conversão foi parada.</div>}
          <button className="btn btn-sm btn-primary" disabled={starting || !media.file_exists} onClick={() => start(false)}>
            {starting ? <Spinner size={14} /> : <Wand2 size={14} />}Converter para MP4
          </button>
          {!media.file_exists && <div className="small muted">O ficheiro não existe no disco.</div>}
        </>
      ) : (
        <>
          <div className="small"><b>{job.state === 'queued' ? 'Na fila de conversão…' : job.phase && job.phase !== 'a converter' ? `${job.phase[0].toUpperCase()}${job.phase.slice(1)}…` : job.force ? 'A reconverter…' : 'A converter para MP4…'}</b> {job.state === 'running' && <span className="mono">{(job.progress || 0).toFixed(1)}%{job.speed ? ` · ${job.speed}x` : ''}</span>}</div>
          {job.state === 'running' && <Progress value={job.progress || 0} state="info" />}
          {job.method && job.state === 'running' && <div className="small muted">{job.method}</div>}
          <button className="btn btn-sm btn-ghost" onClick={async () => { await cancelJob(job.id, toast); setJob({ ...job, state: 'cancelled' }); }}>
            <Square size={13} />{job.state === 'queued' ? 'Tirar da fila' : 'Parar conversão'}
          </button>
        </>
      )}
    </div>
  );
}
