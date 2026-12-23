/**
 * "Descarregar onde?" — quando outros servidores do APIMesh deixam descarregar lá
 * ("Pode descarregar" no token que te deram), cada download pergunta em que máquina fica.
 * Sem servidores com essa permissão, vai direto para este servidor (como sempre).
 *
 *   const pickTarget = useDownloadTarget();
 *   const peer = await pickTarget({ title });  // null = cancelou · '' = este servidor · id = servidor da rede
 */
import { createContext, useCallback, useContext, useRef, useState } from 'react';
import { Server, HardDrive } from 'lucide-react';
import { api } from '../api.js';
import { Button, Modal } from 'antd';
import { useToast } from '../antd.jsx';

const Ctx = createContext(async () => '');
export const useDownloadTarget = () => useContext(Ctx);

const LAST = 'admin.downloadTarget';
let cached = { at: 0, list: null };

async function loadTargets() {
  if (cached.list && Date.now() - cached.at < 15 * 1000) return cached.list;
  try {
    const d = await api('/admin/mesh/download-targets');
    cached = { at: Date.now(), list: d };
    return d;
  } catch (e) {
    // não guarda o erro: na próxima tenta outra vez (e avisa, em vez de descarregar aqui calado)
    console.warn('[descarregar onde?]', e);
    return { peers: [], error: e.message };
  }
}
/** depois de mudar permissões no APIMesh */
export const forgetTargets = () => { cached = { at: 0, list: null }; };

export function DownloadTargetProvider({ children }) {
  const [state, setState] = useState(null);
  const resolver = useRef();
  const toast = useToast();

  const pick = useCallback(async ({ title } = {}) => {
    const d = await loadTargets();
    if (d.error) toast(`Não consegui ver as máquinas da rede (${d.error}) — vai para este servidor`, 'error');
    if (!d.peers?.length) return '';
    return new Promise((resolve) => {
      resolver.current = resolve;
      setState({ title, me: d.me, peers: d.peers });
    });
  }, []);

  const close = (v) => {
    if (v !== null) { try { localStorage.setItem(LAST, v); } catch { /* sem storage */ } }
    resolver.current?.(v);
    setState(null);
  };
  let last = '';
  try { last = localStorage.getItem(LAST) || ''; } catch { /* sem storage */ }

  const opt = (id, name, sub, Icon, ok = true) => (
    <Button key={id || 'local'} block size="large" className={`target-opt ${last === id ? 'last' : ''}`} disabled={!ok} onClick={() => close(id)} autoFocus={last === id}
      type={last === id ? 'primary' : 'default'} ghost={last === id} icon={<Icon size={18} />}>
      <span className="grow"><b>{name}</b><span className="small muted">{sub}</span></span>
    </Button>
  );

  return (
    <Ctx.Provider value={pick}>
      {children}
      <Modal open={!!state} onCancel={() => close(null)} title="Descarregar onde?" footer={null} width={460} destroyOnHidden zIndex={1300}>
        {state && (
          <div className="target-list">
            {state.title && <p className="small muted" style={{ margin: '0 0 4px' }}>{state.title}</p>}
            {opt('', state.me || 'Este servidor', 'este servidor — uTorrent e discos daqui', HardDrive)}
            {state.peers.map((p) => opt(p.id, p.name, p.status === 'ok' ? 'na rede (APIMesh) — fica na biblioteca dele' : `na rede · ${p.last_error ? 'com erro na última verificação' : 'por verificar'}`, Server))}
          </div>
        )}
      </Modal>
    </Ctx.Provider>
  );
}
