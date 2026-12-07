import { useRef } from 'react';

/**
 * Seleção com intervalo, como no explorador do Windows:
 * clique normal marca/desmarca um; Shift ou Ctrl + clique marca tudo desde o último clicado até este.
 * keys = chaves pela ordem em que aparecem; setSelected = setter de um Set.
 */
export function useRangeSelect(keys, setSelected) {
  const last = useRef(null);
  return (k, e) => {
    const range = e && (e.shiftKey || e.ctrlKey || e.metaKey);
    const from = last.current != null ? keys.indexOf(last.current) : -1;
    const to = keys.indexOf(k);
    if (range && from >= 0 && to >= 0 && from !== to) {
      const [a, b] = from < to ? [from, to] : [to, from];
      const span = keys.slice(a, b + 1);
      setSelected((s) => { const n = new Set(s); span.forEach((x) => n.add(x)); return n; });
    } else {
      setSelected((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });
    }
    last.current = k;
  };
}

/** evita que Shift+clique selecione o texto da tabela */
export const noTextSelect = (e) => { if (e.shiftKey || e.ctrlKey || e.metaKey) e.preventDefault(); };
