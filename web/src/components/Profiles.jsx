/** Perfis: ecrã "Quem está a ver?", avatar de perfil e gestão (criar, mudar nome/cor/ícone, apagar) */
import { useState } from 'react';
import {
  Smile, Star, Heart, Rocket, Ghost, Cat, Dog, Gamepad2, Music, Flame, Crown, Leaf, Plus, Pencil, Trash2, Check, X,
} from 'lucide-react';
import { api } from '../api.js';
import Avatar from './Avatar.jsx';
import { useStore } from '../store.jsx';

export const ICON = { smile: Smile, star: Star, heart: Heart, rocket: Rocket, ghost: Ghost, cat: Cat, dog: Dog, gamepad: Gamepad2, music: Music, flame: Flame, crown: Crown, leaf: Leaf };

/** avatar de um perfil: o principal usa a foto/inicial da conta; os outros, ícone na cor escolhida */
export function ProfileAvatar({ profile, size = 32, className = '' }) {
  const { user } = useStore();
  if (!profile || profile.main) return <Avatar user={user} className={className} />;
  const I = ICON[profile.icon] || null;
  return (
    <span className={`avatar profile-av ${className}`} style={{ background: profile.color || '#555', width: size, height: size }}>
      {I ? <I size={Math.round(size * 0.58)} strokeWidth={2.2} /> : (profile.name || '?').slice(0, 1).toUpperCase()}
    </span>
  );
}

export function ProfilePicker({ onPicked }) {
  const { profiles, chooseProfile } = useStore();
  const [manage, setManage] = useState(false);
  if (manage) return <ProfileManager onClose={() => setManage(false)} />;
  return (
    <div className="who">
      <h1 className="who-title">Quem está a ver?</h1>
      <div className="who-grid">
        {profiles.list.map((p, i) => (
          <button key={p.id} className="who-card" style={{ animationDelay: `${i * 70}ms` }} onClick={() => { chooseProfile(p); onPicked?.(); }}>
            <ProfileAvatar profile={p} size={140} className="who-av" />
            <span className="who-name">{p.name}</span>
          </button>
        ))}
        {profiles.list.length < profiles.max && (
          <button className="who-card who-add" style={{ animationDelay: `${profiles.list.length * 70}ms` }} onClick={() => setManage(true)}>
            <span className="avatar who-av who-plus"><Plus size={64} /></span>
            <span className="who-name">Adicionar perfil</span>
          </button>
        )}
      </div>
      <button className="btn btn-outline who-manage" onClick={() => setManage(true)}>Gerir perfis</button>
    </div>
  );
}

export function ProfileManager({ onClose }) {
  const { profiles, reloadProfiles, profile, chooseProfile, notify } = useStore();
  const [edit, setEdit] = useState(null); // { id?, name, color, icon }
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    try {
      if (edit.id) await api(`/me/profiles/${edit.id}`, { method: 'PUT', body: { name: edit.name, color: edit.color, icon: edit.icon } });
      else await api('/me/profiles', { method: 'POST', body: { name: edit.name, color: edit.color, icon: edit.icon } });
      await reloadProfiles();
      setEdit(null);
    } catch (e) { notify(e.message); } finally { setBusy(false); }
  };
  const remove = async () => {
    if (!window.confirm(`Apagar o perfil "${edit.name}"? O "Continuar a ver" e a lista deste perfil também desaparecem.`)) return;
    setBusy(true);
    try {
      await api(`/me/profiles/${edit.id}`, { method: 'DELETE' });
      if (profile?.id === edit.id) chooseProfile(null);
      await reloadProfiles();
      setEdit(null);
    } catch (e) { notify(e.message); } finally { setBusy(false); }
  };

  if (edit) {
    return (
      <div className="who">
        <h1 className="who-title">{edit.id ? 'Editar perfil' : 'Novo perfil'}</h1>
        <div className="who-edit">
          <ProfileAvatar profile={{ ...edit, main: false }} size={120} className="who-av" />
          <div className="who-edit-form">
            <input className="input who-input" value={edit.name} maxLength={40} autoFocus placeholder="Nome" onChange={(e) => setEdit({ ...edit, name: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && edit.name.trim() && save()} />
            <div className="who-label">Cor</div>
            <div className="who-swatches">
              {profiles.colors.map((c) => (
                <button key={c} className={`who-swatch ${edit.color === c ? 'on' : ''}`} style={{ background: c }} onClick={() => setEdit({ ...edit, color: c })} aria-label={c}>{edit.color === c && <Check size={16} />}</button>
              ))}
            </div>
            <div className="who-label">Ícone</div>
            <div className="who-icons">
              {profiles.icons.map((k) => { const I = ICON[k]; return I ? <button key={k} className={`who-icon ${edit.icon === k ? 'on' : ''}`} onClick={() => setEdit({ ...edit, icon: k })}><I size={22} /></button> : null; })}
            </div>
          </div>
        </div>
        <div className="who-actions">
          <button className="btn btn-white" disabled={busy || !edit.name.trim()} onClick={save}><Check size={16} />Guardar</button>
          <button className="btn btn-outline" onClick={() => setEdit(null)}><X size={16} />Cancelar</button>
          {edit.id && <button className="btn btn-outline danger" disabled={busy} onClick={remove}><Trash2 size={16} />Apagar perfil</button>}
        </div>
      </div>
    );
  }

  return (
    <div className="who">
      <h1 className="who-title">Gerir perfis</h1>
      <div className="who-grid">
        {profiles.list.map((p) => (
          <button
            key={p.id}
            className="who-card editing"
            onClick={() => (p.main ? notify('O perfil principal é a tua conta: muda o nome e a foto em "A minha conta"') : setEdit({ id: p.id, name: p.name, color: p.color, icon: p.icon }))}
          >
            <span className="who-av-wrap">
              <ProfileAvatar profile={p} size={140} className="who-av" />
              {!p.main && <span className="who-pencil"><Pencil size={34} /></span>}
            </span>
            <span className="who-name">{p.name}{p.main && <span className="who-main">conta</span>}</span>
          </button>
        ))}
        {profiles.list.length < profiles.max && (
          <button className="who-card who-add" onClick={() => setEdit({ name: '', color: profiles.colors.find((c) => !profiles.list.some((p) => p.color === c)) || profiles.colors[0], icon: 'smile' })}>
            <span className="avatar who-av who-plus"><Plus size={64} /></span>
            <span className="who-name">Adicionar perfil</span>
          </button>
        )}
      </div>
      <button className="btn btn-white who-manage" onClick={onClose}>Concluído</button>
    </div>
  );
}
