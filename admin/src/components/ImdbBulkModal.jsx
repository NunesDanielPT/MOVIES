import { useEffect, useRef, useState } from 'react';
import { RefreshCw, CheckCircle2, AlertTriangle, Ban } from 'lucide-react';
import { api } from '../api.js';
import { Alert, Button, Modal, Progress, Radio } from 'antd';
import { useToast } from '../antd.jsx';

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
  // um grupo de opções (Radio do Ant Design): cada opção com título e, se houver, uma explicação
  const Group = ({ k, items, row }) => (
    <Radio.Group className={`bulk-radio ${row ? 'row' : ''}`} value={opts[k]} disabled={running}
      onChange={(e) => setOpts((o) => ({ ...o, [k]: e.target.value }))}>
      {items.map(([v, label, hint]) => (
        <Radio key={v} value={v} className={opts[k] === v ? 'active' : ''}>
          <b>{label}</b>{hint && <span className="small muted block">{hint}</span>}
        </Radio>
      ))}
    </Radio.Group>
  );

  return (
    <Modal open onCancel={onClose} width={620}
      title={<div className="antd-modal-title">Atualizar do IMDb<div className="antd-modal-sub">Rating, sinopse, géneros, ano e poster de todos os títulos — corre em segundo plano</div></div>}
      footer={<>
        {running
          ? <Button danger onClick={() => api('/admin/media/refresh-imdb-all/cancel', { method: 'POST' }).then(setJob)} icon={<Ban size={15} />}>Parar</Button>
          : <Button onClick={onClose}>Fechar</Button>}
        <Button type="primary" loading={running || starting} onClick={start} icon={<RefreshCw size={15} />}>{job && !running ? 'Correr de novo' : 'Atualizar'}</Button>
      </>}>
      <div className="bulk-opts">
        <div className="section-label">Dados</div>
        <Group k="fields" items={[['missing', 'Só preencher o que falta', 'Não mexe no que já editaste à mão.'], ['all', 'Substituir tudo pelo IMDb', 'Rating, sinopse, géneros e ano ficam iguais aos do IMDb.']]} />
        <div className="section-label mt">Posters</div>
        <Group k="posters" items={[['missing', 'Só nos títulos sem poster'], ['all', 'Substituir todos os posters'], ['none', 'Não mexer nos posters']]} />
        <div className="section-label mt">Quais</div>
        <Group k="type" row items={[['all', 'Todos'], ['movies', 'Só filmes'], ['series', 'Só séries']]} />
      </div>

      {job && (
        <div className="bulk-job mt">
          <div className="disk-bar"><Progress percent={Math.round(pct)} showInfo={false} status={job.state === 'error' ? 'exception' : job.state === 'done' ? 'success' : 'active'} /><span className="mono small">{job.processed}/{job.total}</span></div>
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
          {job.errors?.length > 0 && <Alert type="error" showIcon title={`${job.errors.length} erro(s)`} description={<ul className="mig-errors small">{job.errors.map((e, i) => <li key={i}>{e}</li>)}</ul>} />}
        </div>
      )}
      <p className="small muted mt">Cada título é consultado uma vez (numa série serve para todos os episódios). Com a chave do OMDb em Definições, o rating, a sinopse e os géneros vêm primeiro do OMDb.</p>
    </Modal>
  );
}
