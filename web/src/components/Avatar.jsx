import { avatarUrl } from '../api.js';

/** fotografia de perfil ou, sem ela, a inicial na cor escolhida */
export default function Avatar({ user, name, color, className = '' }) {
  const src = avatarUrl(user);
  const label = (name || user?.display_name || user?.username || '?').slice(0, 1).toUpperCase();
  return src
    ? <span className={`avatar avatar-img ${className}`}><img src={src} alt="" /></span>
    : <span className={`avatar ${className}`} style={{ background: color || user?.color }}>{label}</span>;
}
