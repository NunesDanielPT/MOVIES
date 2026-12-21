import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, CheckCircle2, AlertTriangle, Info, Loader2 } from 'lucide-react';

/* ---------------- Toasts ---------------- */

// dentro do painel (AntdProvider) estes dois contextos passam a usar o message/modal do Ant Design;
// os providers daqui só servem fora dele (ecrã de entrada)
export const ToastCtx = createContext(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const push = useCallback((message, type = 'success') => {
    const id = Math.random().toString(36).slice(2);
    setToasts((t) => [...t, { id, message, type }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), type === 'error' ? 6000 : 3500);
  }, []);
  const icons = { success: CheckCircle2, error: AlertTriangle, info: Info };
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts">
        {toasts.map((t) => {
          const Icon = icons[t.type] || Info;
          return (
            <div key={t.id} className={`toast toast-${t.type}`}>
              <Icon size={18} />
              <span>{t.message}</span>
            </div>
          );
        })}
      </div>
    </ToastCtx.Provider>
  );
}

/* ---------------- Modal ---------------- */

export function Modal({ open, onClose, title, subtitle, children, footer, size = 'md' }) {
  useEffect(() => {
    if (!open) return;
    // Esc fecha só esta janela (não a do Ant Design que estiver por baixo)
    const onKey = (e) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); e.stopPropagation(); onClose?.(); } };
    window.addEventListener('keydown', onKey, true);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey, true);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);
  if (!open) return null;
  // no <body>: assim também abre por cima das janelas do Ant Design (que têm transform e z-index 1000)
  return createPortal(
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div className={`modal modal-${size}`} role="dialog" aria-modal="true">
        <header className="modal-head">
          <div>
            <h2>{title}</h2>
            {subtitle && <p className="muted small">{subtitle}</p>}
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Fechar"><X size={18} /></button>
        </header>
        <div className="modal-body">{children}</div>
        {footer && <footer className="modal-foot">{footer}</footer>}
      </div>
    </div>,
    document.body,
  );
}

/* ---------------- Confirm ---------------- */

export const ConfirmCtx = createContext(async () => false);
export const useConfirm = () => useContext(ConfirmCtx);

export function ConfirmProvider({ children }) {
  const [state, setState] = useState(null);
  const resolver = useRef();
  const confirm = useCallback((opts) => new Promise((resolve) => {
    resolver.current = resolve;
    setState(opts);
  }), []);
  const close = (v) => { resolver.current?.(v); setState(null); };
  return (
    <ConfirmCtx.Provider value={confirm}>
      {children}
      <Modal
        open={!!state}
        onClose={() => close(false)}
        title={state?.title}
        size="sm"
        footer={<>
          <button className="btn btn-ghost" onClick={() => close(false)}>Cancelar</button>
          <button className={`btn ${state?.danger ? 'btn-danger' : 'btn-primary'}`} onClick={() => close(true)} autoFocus>
            {state?.confirmLabel || 'Confirmar'}
          </button>
        </>}
      >
        <p className="muted">{state?.message}</p>
      </Modal>
    </ConfirmCtx.Provider>
  );
}

/* ---------------- Pequenos componentes ---------------- */

export const Spinner = ({ size = 16 }) => <Loader2 size={size} className="spin" />;

export function Progress({ value, state }) {
  const v = Math.max(0, Math.min(100, value || 0));
  return (
    <div className={`progress progress-${state || 'default'}`}>
      <div className="progress-fill" style={{ width: `${v}%` }} />
    </div>
  );
}

export function Empty({ icon: Icon, title, children }) {
  return (
    <div className="empty">
      {Icon && <div className="empty-icon"><Icon size={28} /></div>}
      <h3>{title}</h3>
      {children && <p className="muted">{children}</p>}
    </div>
  );
}

export function Field({ label, hint, children, span }) {
  return (
    <label className={`field ${span ? `span-${span}` : ''}`}>
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

export function Segmented({ value, onChange, options }) {
  return (
    <div className="segmented">
      {options.map((o) => (
        <button key={o.value} type="button" className={value === o.value ? 'active' : ''} onClick={() => onChange(o.value)}>
          {o.icon && <o.icon size={15} />}
          {o.label}
          {o.count != null && <span className="seg-count">{o.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function Poster({ src, alt, className = '' }) {
  const [err, setErr] = useState(false);
  if (!src || err) return <div className={`poster poster-empty ${className}`}><span>{(alt || '?').slice(0, 1)}</span></div>;
  return <img className={`poster ${className}`} src={src} alt={alt} loading="lazy" onError={() => setErr(true)} />;
}
