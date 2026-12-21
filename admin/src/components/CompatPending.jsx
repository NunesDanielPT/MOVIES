import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Alert, App, Button, Modal, Spin, Tag, Tooltip } from 'antd';
import { Film, Tv, Pencil, ScanSearch, HardDrive, FileWarning, Clock } from 'lucide-react';
import { api, epCode } from '../api.js';

/**
 * Os títulos sem ffprobe. A API nova (pendingList no resumo) diz quais e porquê; com a antiga
 * percorre a lista da Biblioteca aos poucos (páginas pequenas: a lista calcula o tamanho de cada
 * ficheiro e páginas grandes davam 504) e pára assim que encontra os que faltam.
 */
async function loadPending({ hasList, expected }) {
  if (hasList) return (await api('/admin/compat/pending')).items;
  const out = [];
  for (let page = 1; page <= 100; page++) {
    const d = await api(`/admin/media?limit=100&page=${page}`);
    out.push(...d.items.filter((m) => m.compat === null).map((m) => ({ ...m, reason: 'unknown' })));
    if (page >= (d.pages || 1) || (expected && out.length >= expected)) break;
  }
  return out;
}

const REASON = {
  missing: { color: 'error', icon: FileWarning, label: 'ficheiro não acessível' },
  queued: { color: 'processing', icon: Clock, label: 'na fila' },
  unknown: { color: 'default', icon: Clock, label: 'por analisar' },
};

/** Biblioteca → aviso "A analisar a biblioteca… faltam N" → "Ver quais" */
export default function CompatPending({ open, onClose, onChanged, hasList, expected }) {
  const { message } = App.useApp();
  const navigate = useNavigate();
  const [items, setItems] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState({});

  useEffect(() => {
    if (!open) return;
    setItems(null);
    setError('');
    loadPending({ hasList, expected }).then(setItems).catch((e) => setError(e.message));
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  async function analyze(m) {
    setBusy((b) => ({ ...b, [m.id]: true }));
    try {
      const r = await api(`/admin/media/${m.id}/compat`, { method: 'POST' });
      message.success(`${m.name}: ${r.compat ? `analisado — ${r.compat.replace(/,/g, ', ')}` : 'analisado, toca bem no browser'}`);
      setItems((l) => l.filter((x) => x.id !== m.id));
      onChanged?.();
    } catch (e) {
      setItems((l) => l.map((x) => (x.id === m.id ? { ...x, reason: 'missing', error: e.message } : x)));
    } finally {
      setBusy((b) => ({ ...b, [m.id]: false }));
    }
  }

  const missing = items?.filter((m) => m.reason === 'missing').length || 0;

  return (
    <Modal open={open} onCancel={onClose} footer={null} width={820} destroyOnHidden
      title={<div className="antd-modal-title">Títulos por analisar<div className="antd-modal-sub">análise de compatibilidade com o browser (áudio e vídeo, com o ffprobe)</div></div>}>
      {error && <Alert type="error" showIcon title={error} />}
      {!items && !error && <div className="loading-block"><Spin /></div>}
      {items && items.length === 0 && <Alert type="success" showIcon title="Já não falta analisar nada." />}
      {items && items.length > 0 && (
        <>
          <p className="small muted cp-intro">
            A API lê os cabeçalhos de cada ficheiro para saber se toca bem no browser. Estes ainda não foram lidos.
            {missing > 0
              ? <> <b className="text">{missing === items.length ? 'Nenhum' : `${missing} deles`} tem o ficheiro acessível</b> (ficheiro apagado ou movido, caminho errado, disco desligado ou muito lento): a análise volta a tentar de hora a hora e o aviso fica até se resolver. Abre o título para corrigir o caminho ou apaga o registo.</>
              : <> Carrega em <b className="text">Analisar agora</b> para saber logo o resultado ou o motivo.</>}
          </p>
          <div className="cp-list">
            {items.map((m) => {
              const R = REASON[m.reason] || REASON.unknown;
              const series = m.type === 'series';
              return (
                <div key={m.id} className="cp-item">
                  <div className="cp-icon">{series ? <Tv size={16} /> : <Film size={16} />}</div>
                  <div className="cp-main">
                    <div className="cp-name">{m.name}{series && m.season != null && <span className="mono muted"> {epCode(m.season, m.episode)}</span>}</div>
                    <div className="small muted cp-path">
                      <HardDrive size={12} />{m.disk || '—'}
                      <span className="mono break">{m.file || m.file_path || `(automático) ${m.id}.${m.ext || ''}`}</span>
                    </div>
                    {m.error && <div className="small err">{m.error}</div>}
                  </div>
                  <Tooltip title={m.retry_at ? `Volta a tentar às ${new Date(m.retry_at).toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' })}` : ''}>
                    <Tag color={R.color} className="antd-tag-icon antd-mb-0"><R.icon size={11} />{R.label}</Tag>
                  </Tooltip>
                  <div className="row-actions">
                    <Button size="small" loading={!!busy[m.id]} icon={<ScanSearch size={14} />} onClick={() => analyze(m)}>Analisar agora</Button>
                    <Button size="small" type="text" icon={<Pencil size={14} />} title="Editar o título" onClick={() => navigate(`/biblioteca/editar/${m.id}`)} />
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
    </Modal>
  );
}
