import { useEffect, useState } from 'react';
import { Save, Trash2, Pencil, Captions, Eye, RefreshCw } from 'lucide-react';
import { api, imageUrl, epCode, timeAgo } from '../api.js';
import { Modal, Field, Spinner, useToast, Poster } from '../components/ui.jsx';
import ImdbPicker from '../components/ImdbPicker.jsx';
import MediaEditor from './MediaEditor.jsx';
import DeleteModal from '../components/DeleteModal.jsx';

export default function SeriesModal({ name, onClose, onChanged }) {
  const toast = useToast();
  const [s, setS] = useState(null);
  const [form, setForm] = useState(null);
  const [season, setSeason] = useState(null);
  const [posterUrl, setPosterUrl] = useState('');
  const [showImdb, setShowImdb] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editingEp, setEditingEp] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [bust, setBust] = useState(Date.now());

  const load = async () => {
    const d = await api(`/admin/series/${encodeURIComponent(name)}`);
    setS(d);
    setForm({ name: d.name, imdbid: d.imdbid || '', imdbrating: d.imdbrating || '', year: d.year || '', genre: d.genre || '', plot: d.plot || '' });
    setSeason((cur) => (cur != null && d.seasons.some((x) => x.season === cur) ? cur : d.seasons[0]?.season));
  };

  useEffect(() => { load().catch((e) => toast(e.message, 'error')); /* eslint-disable-next-line */ }, [name]);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function save() {
    setSaving(true);
    try {
      const body = { ...form };
      if (posterUrl) body.imageUrl = posterUrl;
      const r = await api(`/admin/series/${encodeURIComponent(name)}`, { method: 'PUT', body });
      toast(`Série atualizada (${r.updated} episódios)`);
      setPosterUrl('');
      setBust(Date.now());
      onChanged(form.name !== name ? form.name : undefined);
      if (form.name === name) await load();
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setSaving(false);
    }
  }

  async function removeSeries(withFile) {
    try {
      const r = await api(`/admin/series/${encodeURIComponent(name)}${withFile ? '?file=1' : ''}`, { method: 'DELETE' });
      toast(`${r.deleted} episódio(s) apagados`);
      onChanged(null);
    } catch (e) { toast(e.message, 'error'); }
  }

  const pick = (t) => {
    setForm((f) => ({ ...f, imdbid: t.imdbid, imdbrating: t.imdbrating || '', year: t.year || '', genre: t.genre || '', plot: t.plot || '' }));
    if (t.poster) setPosterUrl(t.poster);
    setShowImdb(false);
  };

  const current = s?.seasons.find((x) => x.season === season);

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={name}
      subtitle={s ? `${s.seasons.length} temporada(s) · ${s.episodes} episódio(s)` : ''}
      footer={form && <>
        <button className="btn btn-danger-ghost mr-auto" onClick={() => setDeleting(true)}><Trash2 size={15} />Apagar série</button>
        <button className="btn btn-ghost" onClick={onClose}>Fechar</button>
        <button className="btn btn-primary" disabled={saving || !form.name} onClick={save}>{saving ? <Spinner /> : <Save size={16} />} Guardar série</button>
      </>}
    >
      {!s || !form ? <div className="loading-block"><Spinner size={22} /></div> : (
        <div className="editor">
          <aside className="editor-side">
            <div className="editor-poster"><Poster src={posterUrl || (s.cover_id ? imageUrl(s.cover_id, bust) : null)} alt={s.name} /></div>
            <div className="btn-col">
              <button className="btn btn-sm btn-ghost" onClick={() => setShowImdb((v) => !v)}><RefreshCw size={14} />Procurar no IMDb</button>
              <input className="input input-sm" placeholder="ou URL do poster" value={posterUrl} onChange={(e) => setPosterUrl(e.target.value)} />
            </div>
            <p className="small muted">As alterações aqui aplicam-se a todos os episódios (e renomeiam os ficheiros se mudares o nome).</p>
          </aside>

          <div className="editor-main">
            {showImdb && <div className="card pad mb"><ImdbPicker initialQuery={form.name} type="series" selectedId={form.imdbid} onPick={pick} /></div>}
            <div className="form-grid cols-4">
              <Field label="Nome da série" span={2}><input className="input" value={form.name} onChange={set('name')} /></Field>
              <Field label="IMDb ID"><input className="input" value={form.imdbid} onChange={set('imdbid')} /></Field>
              <Field label="Rating"><input className="input" value={form.imdbrating} onChange={set('imdbrating')} /></Field>
              <Field label="Ano"><input className="input" value={form.year} onChange={set('year')} /></Field>
              <Field label="Géneros" span={3}><input className="input" value={form.genre} onChange={set('genre')} /></Field>
              <Field label="Sinopse" span={4}><textarea className="input" rows={2} value={form.plot} onChange={set('plot')} /></Field>
            </div>

            <div className="season-tabs">
              {s.seasons.map((x) => (
                <button key={x.season} className={x.season === season ? 'active' : ''} onClick={() => setSeason(x.season)}>
                  Temporada {x.season} <span className="seg-count">{x.episodes.length}</span>
                </button>
              ))}
            </div>
            <div className="ep-list">
              {current?.episodes.map((e) => (
                <div key={e.id} className="ep-item">
                  <span className="mono ep-code">{epCode(e.season, e.episode)}</span>
                  <span className="grow small muted">.{e.ext} · {e.disk} · {timeAgo(e.creation_date)}</span>
                  {e.has_subtitle ? <span className="badge" title="Legenda"><Captions size={12} /></span> : <span className="badge dim" title="Sem legenda"><Captions size={12} /></span>}
                  <span className="badge" title="Visualizações"><Eye size={12} />{e.hits}</span>
                  <button className="icon-btn" onClick={() => setEditingEp(e.id)} title="Editar episódio"><Pencil size={15} /></button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
      {editingEp && (
        <MediaEditor id={editingEp} onClose={() => setEditingEp(null)} onSaved={() => { setEditingEp(null); load(); onChanged(); }} />
      )}
      <DeleteModal open={deleting} title="Apagar série" name={`${name} (todos os episódios)`} onClose={() => setDeleting(false)} onConfirm={removeSeries} />
    </Modal>
  );
}
