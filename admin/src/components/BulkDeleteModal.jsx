import { useEffect, useState } from 'react';
import { Trash2, Film, Tv, CheckCircle2, AlertTriangle } from 'lucide-react';
import { api, formatBytes, epCode } from '../api.js';
import { Modal, Spinner, useToast } from './ui.jsx';

/**
 * Confirmação de apagar vários títulos: mostra cada filme/episódio e o caminho do ficheiro
 * que vai ser apagado (e se existe no disco). selection = { ids: [], series: [] }
 */
export default function BulkDeleteModal({ selection, onClose, onDone }) {
  const toast = useToast();
  const [preview, setPreview] = useState(null);
  const [files, setFiles] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api('/admin/media/delete-preview', { method: 'POST', body: selection })
      .then(setPreview)
      .catch((e) => { toast(e.message, 'error'); onClose(); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function confirm() {
    setBusy(true);
    try {
      const r = await api('/admin/media/delete', { method: 'POST', body: { ...selection, files } });
      toast(`${r.deleted} título(s) apagados${files ? ` · ${r.filesDeleted} ficheiro(s) removidos do disco` : ''}`);
      if (r.errors?.length) toast(r.errors.slice(0, 3).join(' · '), 'error');
      onDone();
    } catch (e) {
      toast(e.message, 'error');
      setBusy(false);
    }
  }

  // agrupa os episódios por série
  const groups = [];
  (preview?.items || []).forEach((it) => {
    const key = it.type === 'series' ? `s:${it.name}` : `m:${it.id}`;
    let g = groups.find((x) => x.key === key);
    if (!g) { g = { key, name: it.name, type: it.type, year: it.year, items: [] }; groups.push(g); }
    g.items.push(it);
  });

  const missing = preview ? preview.total - preview.files : 0;

  return (
    <Modal
      open
      onClose={busy ? undefined : onClose}
      size="lg"
      title="Confirmar eliminação"
      subtitle={preview ? `${groups.length} título(s) · ${preview.total} registo(s)${files ? ` · ${preview.files} ficheiro(s), ${formatBytes(preview.bytes)}` : ''}` : 'A preparar a lista…'}
      footer={preview && <>
        <label className="check-inline mr-auto danger-text">
          <input type="checkbox" checked={files} onChange={(e) => setFiles(e.target.checked)} />
          <span>Apagar também os ficheiros do disco</span>
        </label>
        <button className="btn btn-ghost" onClick={onClose} disabled={busy}>Cancelar</button>
        <button className="btn btn-danger" onClick={confirm} disabled={busy}>
          {busy ? <Spinner /> : <Trash2 size={15} />}
          Apagar {preview.total} registo(s){files && preview.files ? ` e ${preview.files} ficheiro(s)` : ''}
        </button>
      </>}
    >
      {!preview ? <div className="loading-block"><Spinner size={22} /></div> : (
        <>
          <div className={`alert ${files ? 'alert-error' : 'alert-warn'} small`}>
            <AlertTriangle size={15} />
            {files
              ? <span>Os registos saem do site e os ficheiros abaixo são <b>apagados do disco</b>. Não pode ser desfeito.</span>
              : <span>Só os registos saem do site — os ficheiros ficam no disco.</span>}
          </div>
          {missing > 0 && files && <p className="small muted">{missing} ficheiro(s) já não existem no disco — só o registo é apagado.</p>}
          <div className="del-list">
            {groups.map((g) => (
              <div key={g.key} className="del-group">
                <div className="del-title">
                  {g.type === 'series' ? <Tv size={15} /> : <Film size={15} />}
                  <b>{g.name}</b>
                  {g.year && <span className="muted">{g.year}</span>}
                  {g.type === 'series' && <span className="tag">{g.items.length} episódio(s)</span>}
                </div>
                {g.items.map((it) => (
                  <div key={it.id} className={`del-path ${it.exists ? '' : 'gone'}`}>
                    {g.type === 'series' && <span className="mono ep">{epCode(it.season, it.episode)}</span>}
                    {it.exists ? <CheckCircle2 size={13} className={files ? 'err' : 'muted'} /> : <AlertTriangle size={13} className="muted" />}
                    <span className="mono small grow break">{it.path || `disco "${it.disk}" não configurado`}</span>
                    <span className="small muted">{it.exists ? formatBytes(it.size) : 'não existe'}</span>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </>
      )}
    </Modal>
  );
}
