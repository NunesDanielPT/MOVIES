import { useEffect, useRef, useState } from 'react';
import { Save, Trash2, Pencil, Captions, Eye, RefreshCw, Wand2 } from 'lucide-react';
import { useConvertJobs, isMp4, ConvertState, cancelJob, confirmReconvert } from '../components/Convert.jsx';
import { api, imageUrl, epCode, timeAgo } from '../api.js';
import { Modal, Field, Spinner, useToast, useConfirm, Poster } from '../components/ui.jsx';
import ImdbPicker from '../components/ImdbPicker.jsx';
import MediaEditor from './MediaEditor.jsx';
import DeleteModal from '../components/DeleteModal.jsx';

export default function SeriesModal({ name, onClose, onChanged }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [s, setS] = useState(null);
  const [form, setForm] = useState(null);
  const [season, setSeason] = useState(null);
  const [posterUrl, setPosterUrl] = useState('');
  const [showImdb, setShowImdb] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editingEp, setEditingEp] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [bust, setBust] = useState(Date.now());
  const { byMedia, refresh: refreshJobs, jobs } = useConvertJobs();
  const doneCount = jobs.filter((j) => j.mediaId && j.state === 'done').length;
  const lastDone = useRef(null);
  useEffect(() => {
    // terminou uma conversão → recarrega (o episódio passa a .mp4)
    if (lastDone.current !== null && doneCount > lastDone.current) load().catch(() => {});
    lastDone.current = doneCount;
    /* eslint-disable-next-line */
  }, [doneCount]);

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
  const busyJob = (e) => ['queued', 'running'].includes(byMedia[e.id]?.state);
  const toConvert = (current?.episodes || []).filter((e) => !isMp4(e.ext) && !busyJob(e));
  const allToConvert = (s?.seasons || []).flatMap((x) => x.episodes).filter((e) => !isMp4(e.ext) && !busyJob(e));

  const seasonMp4 = (current?.episodes || []).filter((e) => isMp4(e.ext) && !busyJob(e));
  async function convert(list, force = false) {
    if (force && !(await confirmReconvert(confirm, list.length))) return;
    try {
      const r = await api('/admin/media/convert', { method: 'POST', body: { ids: list.map((e) => e.id), force } });
      toast(`${r.queued} episódio(s) na fila de conversão${r.skipped.length ? ` · ${r.skipped.length} ignorado(s): ${r.skipped[0].error}` : ''}`);
      refreshJobs();
    } catch (e) { toast(e.message, 'error'); }
  }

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
            {(toConvert.length > 0 || allToConvert.length > 0) && (
              <div className="convert-block convert-bar">
                <span className="small"><b>{allToConvert.length}</b> episódio(s) não estão em MP4 (o browser e as apps podem não os tocar). A conversão é feita na biblioteca, um de cada vez.</span>
                <div className="row-actions">
                  {toConvert.length > 0 && <button className="btn btn-sm btn-primary" onClick={() => convert(toConvert)}><Wand2 size={14} />Converter temporada {season} ({toConvert.length})</button>}
                  {allToConvert.length > toConvert.length && <button className="btn btn-sm btn-ghost" onClick={() => convert(allToConvert)}><Wand2 size={14} />Converter todos ({allToConvert.length})</button>}
                </div>
              </div>
            )}
            {seasonMp4.length > 1 && (
              <div className="reconvert reconvert-season">
                <button className="btn btn-sm btn-ghost" onClick={() => convert(seasonMp4, true)} title="Volta a codificar com as definições atuais do ffmpeg"><RefreshCw size={14} />Reconverter temporada {season} ({seasonMp4.length})</button>
              </div>
            )}
            <div className="ep-list">
              {current?.episodes.map((e) => (
                <div key={e.id} className="ep-item">
                  <span className="mono ep-code">{epCode(e.season, e.episode)}</span>
                  <span className="grow small muted">
                    {isMp4(e.ext) ? '.mp4' : <span className="tag tag-warn">.{e.ext}</span>} · {e.disk} · {timeAgo(e.creation_date)}
                    <ConvertState job={byMedia[e.id]} onCancel={() => cancelJob(byMedia[e.id].id, toast).then(refreshJobs)} />
                  </span>
                  {!busyJob(e) && (isMp4(e.ext)
                    ? <button className="icon-btn" onClick={() => convert([e], true)} title="Reconverter com as definições atuais do ffmpeg"><RefreshCw size={15} /></button>
                    : <button className="icon-btn" onClick={() => convert([e])} title="Converter para MP4"><Wand2 size={15} /></button>)}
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
