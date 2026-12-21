import { useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { Checkbox, Modal } from 'antd';

/** confirmação de apagar com opção de apagar também os ficheiros do disco (só dentro do <AntdProvider>) */
export default function DeleteModal({ open, title, name, fileLabel = 'Apagar também o(s) ficheiro(s) de vídeo do disco', onClose, onConfirm }) {
  const [withFile, setWithFile] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setWithFile(false); setBusy(false); } }, [open]);
  return (
    <Modal
      open={open}
      onCancel={onClose}
      title={title}
      width={460}
      okText="Apagar"
      cancelText="Cancelar"
      okButtonProps={{ danger: true, loading: busy, icon: <Trash2 size={15} /> }}
      onOk={async () => { setBusy(true); try { await onConfirm(withFile); } finally { setBusy(false); } onClose(); }}
    >
      <p className="muted"><b className="text">{name}</b> deixa de aparecer no site.</p>
      <Checkbox className="antd-check-danger" checked={withFile} onChange={(e) => setWithFile(e.target.checked)}>
        <div>{fileLabel}</div>
        <div className="small muted">Não pode ser desfeito.</div>
      </Checkbox>
    </Modal>
  );
}
