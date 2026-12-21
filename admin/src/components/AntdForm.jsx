/**
 * Peças de formulário em Ant Design para as páginas de definições (só dentro do <AntdProvider>).
 *   <AForm>  — formulário vertical sem <form> (guarda-se com um botão, não com Enter)
 *   <AField label hint span> — rótulo + campo + ajuda; span={2} ocupa as duas colunas de .form-grid
 *   <SwitchRow checked onChange title desc> — interruptor com título e descrição
 *   numProps(s, set, key, min, max) — props para um <InputNumber> ligado a um objeto de definições
 */
import { Form, Switch } from 'antd';

export function AForm({ children, className }) {
  return <Form layout="vertical" component="div" className={`aform ${className || ''}`}>{children}</Form>;
}

export function AField({ label, hint, span, children, className = '' }) {
  return (
    <Form.Item label={label} extra={hint} className={`aform-item ${span ? `span-${span}` : ''} ${className}`}>
      {children}
    </Form.Item>
  );
}

export function SwitchRow({ checked, onChange, title, desc, disabled }) {
  return (
    <label className={`aswitch-row ${disabled ? 'disabled' : ''}`}>
      <Switch size="small" checked={!!checked} disabled={disabled} onChange={onChange} />
      <span>
        <span className="toggle-title">{title}</span>
        {desc && <span className="small muted block">{desc}</span>}
      </span>
    </label>
  );
}

export const numProps = (s, set, k, min = 0, max) => ({
  min, max, value: s?.[k] ?? 0, style: { width: '100%' },
  onChange: (v) => set(k, v ?? ''),
});
