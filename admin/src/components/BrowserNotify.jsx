/**
 * Notificações do browser (as do sistema, que pedem "Permitir") para o painel.
 *
 *  - Funcionam enquanto houver um separador do painel aberto (mesmo escondido ou minimizado).
 *  - O browser só as permite em HTTPS (ou localhost).
 *  - A escolha fica guardada neste browser (localStorage): cada computador/telemóvel liga as suas.
 *  - <BrowserNotifier /> (no Shell) vai buscar de 30 em 30 s os alertas novos (discos e segurança) e o
 *    número de pedidos pendentes. Com o painel à frente não mostra nada (os números do menu já avisam).
 *    Vários separadores abertos: o último id visto é partilhado, por isso só um mostra cada alerta.
 *  - <BrowserNotifySettings /> é o cartão em Definições.
 */
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BellRing, Send } from 'lucide-react';
import { App, Button, Card, Checkbox, Tag } from 'antd';
import { api } from '../api.js';

const KEY = 'movies.admin.notify';
const LAST = 'movies.admin.notify.last';       // último alerta já notificado
const PENDING = 'movies.admin.notify.pending'; // pedidos pendentes da última vez
const POLL_MS = 30e3;
const ICON = `${import.meta.env.BASE_URL || '/'}favicon.svg`;
const DISK_TYPES = new Set(['disk_offline', 'disk_online']);

export const supported = () => typeof window !== 'undefined' && 'Notification' in window && window.isSecureContext;

const DEFAULTS = { on: false, disks: true, security: true, requests: true };
function readPrefs() { try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return { ...DEFAULTS }; } }
function writePrefs(p) { try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* */ } window.dispatchEvent(new Event('movies:notify-prefs')); }
const getNum = (k) => Number(localStorage.getItem(k) || 0);
const setNum = (k, v) => { try { localStorage.setItem(k, String(v)); } catch { /* */ } };

function show(title, body, { tag, onClick } = {}) {
  if (!supported() || Notification.permission !== 'granted') return null;
  try {
    const n = new Notification(title, { body, tag, icon: ICON, badge: ICON });
    n.onclick = () => { window.focus(); onClick?.(); n.close(); };
    return n;
  } catch { return null; } // Android Chrome só deixa pelo service worker
}

const ALERT_TITLE = {
  disk_offline: 'Disco indisponível',
  disk_online: 'Disco de volta',
  concurrent_ips: 'Dois IPs ao mesmo tempo',
  ips_week: 'Demasiados IPs',
  failed_logins: 'Logins falhados',
  traffic_cap: 'Teto de tráfego',
  device_pending: 'Dispositivo novo',
};

/** fica à escuta (só com as notificações ligadas e permitidas neste browser) */
export function BrowserNotifier() {
  const navigate = useNavigate();
  const [prefs, setPrefs] = useState(readPrefs);
  useEffect(() => {
    const upd = () => setPrefs(readPrefs());
    window.addEventListener('movies:notify-prefs', upd);
    window.addEventListener('storage', upd);
    return () => { window.removeEventListener('movies:notify-prefs', upd); window.removeEventListener('storage', upd); };
  }, []);

  useEffect(() => {
    if (!prefs.on || !supported() || Notification.permission !== 'granted') return undefined;
    let alive = true;
    const away = () => document.visibilityState !== 'visible' || !document.hasFocus();
    const tick = async () => {
      if (prefs.disks || prefs.security) {
        const last = getNum(LAST);
        const r = await api(`/admin/security/alerts?since=${last}`).catch(() => null);
        if (!alive || !r) return;
        // 1.ª vez neste browser: começa do fim (não mostra o histórico)
        if (!last) { setNum(LAST, r.last); return; }
        for (const a of r.items) {
          if (a.id <= getNum(LAST)) continue; // outro separador já mostrou
          setNum(LAST, a.id);
          const isDisk = DISK_TYPES.has(a.type);
          if (!(isDisk ? prefs.disks : prefs.security) || !away()) continue;
          show(ALERT_TITLE[a.type] || 'Alerta', a.message, { tag: `alert-${a.id}`, onClick: () => navigate(isDisk ? '/discos' : '/seguranca?tab=alerts') });
        }
      }
      if (prefs.requests) {
        const r = await api('/admin/requests/count').catch(() => null);
        if (!alive || !r) return;
        const first = localStorage.getItem(PENDING) == null; // 1.ª vez: só guarda o número
        const before = getNum(PENDING);
        setNum(PENDING, r.pending);
        if (!first && r.pending > before && away()) {
          const n = r.pending - before;
          show(n === 1 ? 'Pedido novo' : `${n} pedidos novos`, `${r.pending} pedido(s) por tratar em Pedidos.`, { tag: 'requests', onClick: () => navigate('/pedidos') });
        }
      }
    };
    tick();
    const t = setInterval(tick, POLL_MS);
    return () => { alive = false; clearInterval(t); };
  }, [prefs, navigate]);
  return null;
}

/** cartão em Definições */
export function BrowserNotifySettings() {
  const { message } = App.useApp();
  const [prefs, setPrefs] = useState(readPrefs);
  const [perm, setPerm] = useState(() => (supported() ? Notification.permission : 'unsupported'));
  const set = (patch) => { const p = { ...prefs, ...patch }; setPrefs(p); writePrefs(p); };

  async function enable() {
    const r = await Notification.requestPermission();
    setPerm(r);
    if (r === 'granted') { set({ on: true }); message.success('Notificações ligadas neste browser'); }
    else message.error('O browser não deixou. Para mudar, clica no cadeado ao lado do endereço → Notificações → Permitir.');
  }
  function test() {
    if (!show('MOVIESFLIX', 'Notificação de teste — está a funcionar.', { tag: 'test' })) message.error('O browser não mostrou a notificação');
  }

  const status = perm === 'unsupported'
    ? <Tag>Não disponível</Tag>
    : perm === 'denied' ? <Tag color="error">Bloqueadas</Tag>
      : perm === 'granted' && prefs.on ? <Tag color="success">Ligadas</Tag> : <Tag>Desligadas</Tag>;

  return (
    <Card title={<span className="antd-card-title"><BellRing size={17} />Notificações do browser</span>} extra={status}>
      <p className="small muted">Avisos do sistema (como os de e-mail) quando um disco fica indisponível ou volta, quando há alertas de segurança ou pedidos novos. Aparecem enquanto o painel estiver aberto num separador, mesmo escondido. Ficam ligadas só <b>neste browser</b>.</p>
      {perm === 'unsupported' ? (
        <p className="small err">{window.isSecureContext ? 'Este browser não suporta notificações.' : 'O browser só permite notificações em HTTPS: abre o painel pelo endereço https:// para as ligar.'}</p>
      ) : perm === 'denied' ? (
        <p className="small err">Bloqueaste as notificações para este site. Para mudar: clica no cadeado ao lado do endereço → Notificações → Permitir, e recarrega a página.</p>
      ) : perm !== 'granted' ? (
        <Button type="primary" icon={<BellRing size={15} />} onClick={enable}>Permitir notificações</Button>
      ) : (
        <>
          <Checkbox checked={prefs.on} onChange={(e) => set({ on: e.target.checked })}><b>Mostrar notificações neste browser</b></Checkbox>
          <div className="notify-opts">
            <Checkbox disabled={!prefs.on} checked={prefs.disks} onChange={(e) => set({ disks: e.target.checked })}>Discos indisponíveis / de volta</Checkbox>
            <Checkbox disabled={!prefs.on} checked={prefs.security} onChange={(e) => set({ security: e.target.checked })}>Alertas de segurança</Checkbox>
            <Checkbox disabled={!prefs.on} checked={prefs.requests} onChange={(e) => set({ requests: e.target.checked })}>Pedidos novos</Checkbox>
          </div>
          <Button size="small" className="mt-s" disabled={!prefs.on} icon={<Send size={14} />} onClick={test}>Notificação de teste</Button>
        </>
      )}
    </Card>
  );
}
