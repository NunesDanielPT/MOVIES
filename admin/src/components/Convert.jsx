import { useCallback, useEffect, useState } from 'react';
import { Wand2, Square, Clock, CheckCircle2, AlertTriangle, RefreshCw, VolumeX, MonitorX } from 'lucide-react';
import { api } from '../api.js';
import { Button, Progress, Spin } from 'antd';
import { useToast, useConfirm } from '../antd.jsx';

const Spinner = () => <Spin size="small" className="inline-spin" />;
const StopLink = ({ onClick, children }) => <Button type="link" size="small" className="link-inline" onClick={onClick}>{children}</Button>;

export const isMp4 = (ext) => String(ext || '').replace(/^\./, '').toLowerCase() === 'mp4';

/* ---------------- compatibilidade com o browser (coluna media.compat, ver api/src/lib/compat.js) ---------------- */

const CODEC_NAMES = { ac3: 'AC3 (Dolby Digital)', eac3: 'E-AC3 (Dolby Digital Plus)', dts: 'DTS', truehd: 'Dolby TrueHD', flac: 'FLAC', opus: 'Opus', vorbis: 'Vorbis', pcm_s16le: 'PCM', mpeg4: 'MPEG-4 / XviD', msmpeg4v3: 'DivX', 'h264-10bit': 'H.264 10-bit', vc1: 'VC-1', mpeg2video: 'MPEG-2' };
const codecName = (c) => CODEC_NAMES[c] || String(c || '').toUpperCase();

/** 'audio:ac3,container:mkv' → [{ type, codec }] */
export function compatIssues(compat) {
  if (!compat) return [];
  return String(compat).split(',').filter(Boolean).map((x) => { const [type, codec = ''] = x.split(':'); return { type, codec }; });
}
/** tem algo que a conversão corrige? */
export const needsFix = (compat) => compatIssues(compat).some((x) => ['audio', 'video', 'container'].includes(x.type));
/** frase curta a explicar o problema */
export function compatText(compat) {
  const parts = compatIssues(compat).map((x) => (
    x.type === 'video' && x.codec === 'h264-wide' ? 'H.264 mais largo que 1920 — o PC toca, mas muitas TVs dão erro (converte para 1920 de largura)'
    : x.type === 'video' && x.codec === 'hev1' ? 'HEVC marcado hev1 — o iPhone/Safari não o abre (corrige-se em segundos, sem reconverter)'
    : x.type === 'audio' ? `áudio ${codecName(x.codec)} — o browser toca o vídeo sem som`
      : x.type === 'video' ? `vídeo ${codecName(x.codec)} — o browser pode não o mostrar`
        : x.type === 'container' ? `ficheiro .${x.codec} — não é MP4`
          : 'não foi possível ler o ficheiro'
  ));
  return parts.join(' · ');
}

/** etiquetas para listas: "Sem som" / "Vídeo" (o .mkv já tem a sua própria etiqueta) */
export function CompatBadge({ compat, variant = 'badge' }) {
  const issues = compatIssues(compat);
  if (!issues.length) return null;
  const cls = variant === 'tag' ? 'tag tag-warn ext-tag' : 'badge badge-warn';
  const title = `${compatText(compat)}. Clica em "Corrigir" para converter só o que falha.`;
  return (<>
    {issues.some((x) => x.type === 'audio') && <span className={cls} title={title}><VolumeX size={12} />Sem som</span>}
    {issues.some((x) => x.type === 'video') && <span className={cls} title={title}><MonitorX size={12} />Vídeo</span>}
    {issues.some((x) => x.type === 'erro') && <span className={cls} title={title}><AlertTriangle size={12} />Ilegível</span>}
  </>);
}

/**
 * Corrigir pela fila: body = { ids } | { series } | { all: true }.
 * Pergunta antes; devolve true se entrou alguma coisa na fila.
 */
export async function fixCompat(body, { confirm, toast, count, what = 'título(s)' }) {
  if (confirm && !(await confirm({
    title: `Corrigir ${count ? `${count} ` : ''}${what}?`,
    message: 'Entram na fila de conversão e são feitos um de cada vez (ou quantos estiverem em Definições → Conversão → "conversões ao mesmo tempo"), com o ffmpeg em prioridade baixa, para o disco e o CPU não irem ao máximo. Só é convertido o que falha: se for só o som (AC3/DTS), o vídeo é copiado tal como está e cada episódio demora um ou dois minutos. O ficheiro original só é substituído no fim, se correr bem.',
    confirmLabel: 'Corrigir',
  }))) return false;
  try {
    const r = await api('/admin/compat/fix', { method: 'POST', body });
    toast?.(`${r.queued} na fila para corrigir${r.skipped.length ? ` · ${r.skipped.length} ignorado(s)${r.skipped[0]?.error ? `: ${r.skipped[0].error}` : ''}` : ''}`, r.queued ? 'success' : 'info');
    return r.queued > 0;
  } catch (e) { toast?.(e.message, 'error'); return false; }
}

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
    if (job.state === 'running') return <span className="convert-state running"><Spinner />a mover {Math.round(job.progress || 0)}%{onCancel && job.cancellable && <StopLink onClick={onCancel}>parar</StopLink>}</span>;
    if (job.state === 'error') return <span className="convert-state err" title={job.error}><AlertTriangle size={13} />não moveu</span>;
    if (job.state === 'done') return <span className="convert-state ok"><CheckCircle2 size={13} />movido</span>;
    return null;
  }
  if (job.kind === 'file') {
    // cópia/ligação do torrent para a biblioteca
    if (job.state === 'queued') return <span className="convert-state"><Clock size={13} />na fila de cópia{onCancel && <StopLink onClick={onCancel}>cancelar</StopLink>}</span>;
    if (job.state === 'running') return <span className="convert-state running"><Spinner />a copiar {Math.round(job.progress || 0)}%{onCancel && job.cancellable && <StopLink onClick={onCancel}>parar</StopLink>}</span>;
    if (job.state === 'error') return <span className="convert-state err" title={job.error}><AlertTriangle size={13} />cópia falhou</span>;
    return null;
  }
  if (job.state === 'queued') {
    return <span className="convert-state"><Clock size={13} />na fila{onCancel && <StopLink onClick={onCancel}>cancelar</StopLink>}</span>;
  }
  if (job.state === 'running') {
    return (
      <span className="convert-state running">
        <Spinner />{job.phase && job.phase !== 'a converter' ? `${job.phase.startsWith('a copiar o') ? 'a copiar MP4' : 'a copiar'} ` : ''}{(job.progress || 0).toFixed(0)}%{job.speed ? ` · ${job.speed}x` : ''}
        {onCancel && <StopLink onClick={onCancel}>parar</StopLink>}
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

  // já em MP4 mas com som/vídeo que o browser não toca → corrigir (só o que falha)
  if (isMp4(media.ext) && !busy && needsFix(media.compat)) {
    return (
      <div className="convert-block">
        <div className="small"><b>Não toca bem no browser:</b> {compatText(media.compat)}.</div>
        <div className="small muted">A correção converte só o que falha (ex.: o áudio para AAC) e copia o resto tal como está.</div>
        {job?.state === 'error' && <div className="small err">Última tentativa falhou: {job.error}</div>}
        <Button size="small" type="primary" loading={starting} disabled={!media.file_exists} icon={<Wand2 size={14} />} onClick={async () => {
          setStarting(true);
          try {
            const r = await api('/admin/compat/fix', { method: 'POST', body: { ids: [media.id] } });
            if (r.jobs?.[0]) { setJob(r.jobs[0]); toast('Na fila para corrigir'); } else toast(r.skipped?.[0]?.error || 'Nada a corrigir', 'info');
          } catch (e) { toast(e.message, 'error'); } finally { setStarting(false); }
        }}>
          Corrigir
        </Button>
      </div>
    );
  }

  // já em MP4: só a opção de reconverter (discreta)
  if (isMp4(media.ext) && !busy) {
    return (
      <div className="reconvert">
        <Button size="small" loading={starting} disabled={!media.file_exists} onClick={() => start(true)} title="Volta a codificar com as definições atuais do ffmpeg" icon={<RefreshCw size={14} />}>
          Reconverter
        </Button>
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
          <Button size="small" type="primary" loading={starting} disabled={!media.file_exists} onClick={() => start(false)} icon={<Wand2 size={14} />}>
            Converter para MP4
          </Button>
          {!media.file_exists && <div className="small muted">O ficheiro não existe no disco.</div>}
        </>
      ) : (
        <>
          <div className="small"><b>{job.state === 'queued' ? 'Na fila de conversão…' : job.phase && job.phase !== 'a converter' ? `${job.phase[0].toUpperCase()}${job.phase.slice(1)}…` : job.force ? 'A reconverter…' : 'A converter para MP4…'}</b> {job.state === 'running' && <span className="mono">{(job.progress || 0).toFixed(1)}%{job.speed ? ` · ${job.speed}x` : ''}</span>}</div>
          {job.state === 'running' && <Progress percent={Math.round(job.progress || 0)} showInfo={false} size="small" status="active" />}
          {job.method && job.state === 'running' && <div className="small muted">{job.method}</div>}
          <Button size="small" onClick={async () => { await cancelJob(job.id, toast); setJob({ ...job, state: 'cancelled' }); }} icon={<Square size={13} />}>
            {job.state === 'queued' ? 'Tirar da fila' : 'Parar conversão'}
          </Button>
        </>
      )}
    </div>
  );
}
