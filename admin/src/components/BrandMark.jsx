import { useId } from 'react';

/** monograma "M" do MOVIESFLIX (o mesmo do favicon) */
export default function BrandMark({ className = 'brand-mark' }) {
  // ids únicos: o logótipo aparece mais do que uma vez (menu e barra do telemóvel, que fica escondida);
  // com ids repetidos o browser ia buscar o degradê à cópia escondida e o "M" ficava invisível
  const uid = useId().replace(/:/g, '');
  const g = `mf-g-${uid}`;
  const d = `mf-d-${uid}`;
  return (
    <svg className={className} viewBox="0 0 64 64" aria-hidden="true">
      <defs>
        <linearGradient id={g} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#ff1f2b" /><stop offset="1" stopColor="#b1060f" /></linearGradient>
        <linearGradient id={d} x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#7a0008" /><stop offset=".5" stopColor="#e50914" /><stop offset="1" stopColor="#7a0008" /></linearGradient>
      </defs>
      <rect width="64" height="64" rx="14" fill="#0b0b0b" />
      <path d="M14 10h9l9 22 9-22h9v44h-9V30l-6.5 15h-5L23 30v24h-9z" fill={`url(#${g})`} />
      <path d="M23 10 32 32 41 10 32 40z" fill={`url(#${d})`} opacity=".55" />
    </svg>
  );
}
