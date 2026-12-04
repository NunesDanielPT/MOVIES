import { useEffect, useState } from 'react';
import { Clock, LogOut } from 'lucide-react';
import { api } from '../api.js';

/** dispositivo novo à espera que o administrador o aprove (verifica sozinho de 5 em 5 segundos) */
export default function Pending({ site, device, onApproved, onCancel }) {
  const [checks, setChecks] = useState(0);
  useEffect(() => {
    let alive = true;
    const t = setInterval(async () => {
      try {
        const me = await api('/auth/me');
        if (alive) onApproved(me);
      } catch { if (alive) setChecks((c) => c + 1); }
    }, 5000);
    return () => { alive = false; clearInterval(t); };
  }, [onApproved]);

  return (
    <div className="login-page">
      <div className="login-bg" />
      <header className="login-header"><span className="logo">{site.siteName}</span></header>
      <div className="login-box pending-box">
        <div className="pending-icon"><Clock size={34} /></div>
        <h1>À espera de aprovação</h1>
        <p>Este dispositivo{device ? <> (<b>{device}</b>)</> : ''} é novo nesta conta. O administrador tem de o aprovar antes de poderes ver.</p>
        <p className="muted small">Assim que for aprovado, entras sozinho — não precisas de fazer nada.</p>
        <div className="pending-dots" aria-hidden><span /><span /><span /></div>
        {checks > 60 && <p className="muted small">Está a demorar? Fala com quem te deu a conta.</p>}
        <button className="btn btn-grey" onClick={onCancel}><LogOut size={16} />Cancelar e sair</button>
      </div>
    </div>
  );
}
