import { useEffect, useRef, useState } from 'react';
import { RefreshCw, CheckCircle2, AlertTriangle, Ban } from 'lucide-react';
import { api } from '../api.js';
import { Modal, Spinner, Progress, useToast } from './ui.jsx';

/** Biblioteca → Atualizar do IMDb (todos os títulos, em segundo plano) */
export default function ImdbBulkModal({ onClose, onDone }) {
  const toast = useToast();
  const [opts, setOpts] = useState({ fields: 'missing', posters: 'missing', type: 'all' });
  const [job, setJob] = useState(null);
  const [starting, setStarting] = useState(false);
  const timer = useRef();

  const poll = () => {
    clearInterval(timer.current);
    timer.current = setInterval(async () => {
      const j = await api('/admin/media/refresh-imdb-all').catch(() => null);
      if (!j) return;
      setJob(j);
      if (j.state !== 'running') {
        clearInterval(timer.current);
        if (j.state === 'done') toast(`IMDb: ${j.updated} título(s) atualizados`);
        onDone?.();
      }
    }, 1200);
  };

  useEffect(() => {
    api('/admin/media/refresh-imdb-all').then((j) => { if (j) { setJob(j); if (j.state === 'running') poll(); } }).catch(() => {});
    return () => clearInterval(timer.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const start = async () => {
    setStarting(true);
    try { setJob(await api('/admin/media/refresh-imdb-all', { method: 'POST', body: opts })); poll(); } catch (e) { toast(e.message, 'error'); } finally { setStarting(false); }
  };

  const running = job?.state === 'running';
  const pct = job?.total ? (job.processed / job.total) * 100 : running ? 0 : 100;
  const Opt = ({ k, v, label, hint }) => (
    <label className={`opt ${opts[k] === v ? 'active' : ''}`}>
      <input type="radio" checked={opts[k] === v} onChange={() => setOpts((o) => ({ ...o, [k]: v }))} disabled={running} />
      <span><b>{label}</b>{hint && <span className="small muted block">{hint}</span>}</span>
    </label>
  );

  return (
    <Modal open onClose={onClose} title="Atualizar do IMDb" subtitle="Rating, sinopse, géneros, ano e poster de todos os títulos — corre em segundo plano"
      footer={<>
        {running
          ? <button className="btn btn-danger-ghost" onClick={() => api('/admin/media/refresh-imdb-all/cancel', { method: 'POST' }).then(setJob)}><Ban size={15} />Parar</button>
          : <button className="btn btn-ghost" onClick={onClose}>Fechar</button>}
        <button className="btn btn-primary" disabled={running || starting} onClick={start}>{running || starting ? <Spinner /> : <RefreshCw size={15} />}{job && !running ? 'Correr de novo' : 'Atualizar'}</button>
      </>}>
      <div className="bulk-opts">
        <div className="section-label">Dados</div>
        <Opt k="fields" v="missing" label="Só preencher o que falta" hint="Não mexe no que já editaste à mão." />
        <Opt k="fields" v="all" label="Substituir tudo pelo IMDb" hint="Rating, sinopse, géneros e ano ficam iguais aos do IMDb." />
        <div className="section-label mt">Posters</div>
        <Opt k="posters" v="missing" label="Só nos títulos sem poster" />
        <Opt k="posters" v="all" label="Substituir todos os posters" />
        <Opt k="posters" v="none" label="Não mexer nos posters" />
        <div className="section-label mt">Quais</div>
        <div className="row-gap">
          <Opt k="type" v="all" label="Todos" />
          <Opt k="type" v="movies" label="Só filmes" />
          <Opt k="type" v="series" label="Só séries" />
        </div>
      </div>

      {job && (
        <div className="bulk-job mt">
          <div className="disk-bar"><Progress value={pct} state={job.state === 'error' ? 'error' : job.state === 'done' ? 'success' : 'info'} /><span className="mono small">{job.processed}/{job.total}</span></div>
          <div className="mig-counts small">
            {job.state === 'done' && <span className="ok"><CheckCircle2 size={14} />Concluído</span>}
            {job.state === 'cancelled' && <span className="muted"><Ban size={14} />Parado</span>}
            {job.state === 'error' && <span className="err"><AlertTriangle size={14} />Falhou</span>}
            <span><b>{job.updated}</b> atualizados</span>
            <span><b>{job.unchanged}</b> sem alterações</span>
            {job.failed > 0 && <span className="err"><b>{job.failed}</b> com erro</span>}
            {job.skipped > 0 && <span className="muted">{job.skipped} já estavam completos</span>}
          </div>
          {running && job.current && <div className="small muted">A tratar: {job.current}</div>}
          {job.errors?.length > 0 && <ul className="mig-errors small">{job.errors.map((e, i) => <li key={i}>{e}</li>)}</ul>}
        </div>
      )}
      <p className="small muted mt">Cada título é consultado uma vez (numa série serve para todos os episódios). Com a chave do OMDb em Definições, o rating, a sinopse e os géneros vêm primeiro do OMDb.</p>
    </Modal>
  );
}
