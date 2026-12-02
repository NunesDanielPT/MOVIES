import { useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { Modal, Spinner } from './ui.jsx';

/** confirmação de apagar com opção de apagar também os ficheiros do disco */
export default function DeleteModal({ open, title, name, fileLabel = 'Apagar também o(s) ficheiro(s) de vídeo do disco', onClose, onConfirm }) {
  const [withFile, setWithFile] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setWithFile(false); setBusy(false); } }, [open]);
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      size="sm"
      footer={<>
        <button className="btn btn-ghost" onClick={onClose}>Cancelar</button>
        <button className="btn btn-danger" disabled={busy} onClick={async () => { setBusy(true); await onConfirm(withFile); setBusy(false); onClose(); }}>
          {busy ? <Spinner /> : <Trash2 size={15} />} Apagar
        </button>
      </>}
    >
      <p className="muted"><b className="text">{name}</b> deixa de aparecer no site.</p>
      <label className="check-row danger">
        <input type="checkbox" checked={withFile} onChange={(e) => setWithFile(e.target.checked)} />
        <div>
          <div>{fileLabel}</div>
          <div className="small muted">Não pode ser desfeito.</div>
        </div>
      </label>
    </Modal>
  );
}
