import { useEffect, useMemo, useState } from 'react';
import { Film, Tv, FolderInput, FileVideo, AlertTriangle } from 'lucide-react';
import { api, formatBytes } from '../api.js';
import { Modal, Field, Segmented, Spinner, useToast } from '../components/ui.jsx';
import ImdbPicker from '../components/ImdbPicker.jsx';

const MODES = [
  { value: 'hardlink', label: 'Ligar (hardlink)', hint: 'Não ocupa espaço extra e o torrent continua a semear. Se for outro disco, copia.' },
  { value: 'copy', label: 'Copiar', hint: 'Duplica o ficheiro para a pasta da biblioteca.' },
  { value: 'move', label: 'Mover', hint: 'Tira o ficheiro da pasta do torrent (deixa de semear).' },
];

export default function ImportModal({ torrent, onClose, onDone }) {
  const toast = useToast();
  const [detail, setDetail] = useState(null);
  const [sys, setSys] = useState(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const [type, setType] = useState('movies');
  const [meta, setMeta] = useState({ name: '', year: '', imdbid: '', imdbrating: '', plot: '', genre: '', poster: '' });
  const [disk, setDisk] = useState('');
  const [mode, setMode] = useState('hardlink');
  const [convert, setConvert] = useState(false); // pôr na fila de conversão depois de copiar
  const [fileIndex, setFileIndex] = useState('');
  const [subIndex, setSubIndex] = useState('');
  const [episodes, setEpisodes] = useState([]);

  useEffect(() => {
    Promise.all([api(`/admin/torrents/${torrent.hash}`), api('/admin/settings')])
      .then(([d, s]) => {
        setDetail(d);
        setSys(s);
        setType(d.suggestedType);
        if (d.meta) {
          setMeta({
            name: d.meta.title || d.parsed.title, year: d.meta.year || d.parsed.year || '', imdbid: d.meta.imdbid || '',
            imdbrating: d.meta.imdbrating || '', plot: d.meta.plot || '', genre: d.meta.genre || '', poster: d.meta.poster || '',
          });
        } else {
          setMeta((m) => ({ ...m, name: d.parsed.title, year: d.parsed.year || '' }));
        }
        const disks = Object.keys(s.disks || {});
        setDisk(s.default_disk && disks.includes(s.default_disk) ? s.default_disk : disks[0] || '');
        setMode(s.default_import_mode && s.default_import_mode !== 'none' ? s.default_import_mode : 'hardlink');
        const videos = d.files.filter((f) => f.isVideo).sort((a, b) => b.size - a.size);
        setFileIndex(videos[0]?.index ?? '');
        const subs = d.files.filter((f) => f.isSubtitle);
        const pt = subs.find((f) => /\b(por|pt|pt-?br|portug)/i.test(f.name)) || subs[0];
        setSubIndex(pt ? pt.index : '');
        setEpisodes(
          d.files.filter((f) => f.isVideo).sort((a, b) => (a.season - b.season) || (a.episode - b.episode) || a.name.localeCompare(b.name))
            .map((f) => ({ fileIndex: f.index, name: f.name, size: f.size, progress: f.progress, season: f.season ?? '', episode: f.episode ?? '', include: f.episode != null && f.progress >= 100 }))
        );
      })
      .catch((e) => setError(e.message));
  }, [torrent.hash]);

  const videos = useMemo(() => (detail?.files || []).filter((f) => f.isVideo).sort((a, b) => b.size - a.size), [detail]);
  const subs = useMemo(() => (detail?.files || []).filter((f) => f.isSubtitle), [detail]);
  const selectedEps = episodes.filter((e) => e.include);

  const pick = (t) => setMeta((m) => ({
    name: t.title, year: t.year || m.year, imdbid: t.imdbid, imdbrating: t.imdbrating || m.imdbrating,
    plot: t.plot || m.plot, genre: t.genre || m.genre, poster: t.poster || m.poster,
  }));

  const pad = (n) => String(n ?? 0).padStart(2, '0');
  // a biblioteca fica com a extensão do ficheiro do torrent (igual à API)
  const extOf = (f) => (/\.([a-z0-9]+)$/i.exec(f?.name || '')?.[1] || 'mp4').toLowerCase();
  const destName = (season, episode, file) => {
    const ext = extOf(file);
    const tpl = (type === 'series' ? sys?.episode_path_pattern : sys?.movie_path_pattern) || (type === 'series' ? 'series/{imdbid}_s{season}_e{episode}.mp4' : 'movies/{imdbid}.mp4');
    const out = tpl.replace(/\{imdbid\}/g, meta.imdbid || 'tt???????').replace(/\{season\}/g, pad(season)).replace(/\{episode\}/g, pad(episode))
      .replace(/\{name\}/g, meta.name || '').replace(/\{year\}/g, meta.year || '').replace(/\{ext\}/g, ext);
    return !tpl.includes('{ext}') && ext !== 'mp4' ? out.replace(/\.mp4$/i, `.${ext}`) : out;
  };
  const imdbOk = /^tt\d{5,}$/.test(String(meta.imdbid || '').trim());
  const selVideo = videos.find((f) => String(f.index) === String(fileIndex));
  const needsConvert = (f) => f && extOf(f) !== 'mp4';

  const setEp = (i, patch) => setEpisodes((list) => list.map((e, j) => (j === i ? { ...e, ...patch } : e)));

  async function submit() {
    setSaving(true);
    try {
      const body = {
        type, disk, mode, convert,
        name: meta.name, year: meta.year || null, imdbid: meta.imdbid || null, imdbrating: meta.imdbrating || null,
        plot: meta.plot || null, genre: meta.genre || null, imageUrl: meta.poster || null,
      };
      if (type === 'movies') {
        body.fileIndex = Number(fileIndex);
        body.subtitleFileIndex = subIndex === '' ? null : Number(subIndex);
      } else {
        body.episodes = selectedEps.map((e) => ({ fileIndex: e.fileIndex, season: Number(e.season), episode: Number(e.episode) }));
      }
      const r = await api(`/admin/torrents/${torrent.hash}/import`, { method: 'POST', body });
      toast(`${type === 'series' ? `${r.created} episódio(s) adicionados à biblioteca` : 'Filme adicionado à biblioteca'}${convert ? ' · os que não estão em MP4 entram na fila de conversão quando acabar a cópia' : ''}`);
      if (r.errors?.length) toast(r.errors.map((e) => `${e.item}: ${e.error}`).join(' · '), 'error');
      onDone();
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setSaving(false);
    }
  }

  const canSubmit = imdbOk && meta.name && disk && (type === 'movies' ? fileIndex !== '' : selectedEps.length > 0 && selectedEps.every((e) => e.season !== '' && e.episode !== ''));

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title="Guardar na biblioteca"
      subtitle={torrent.name}
      footer={<>
        <span className="muted small mr-auto">{type === 'series' ? `${selectedEps.length} episódio(s) selecionado(s)` : ''}</span>
        <button className="btn btn-ghost" onClick={onClose}>Cancelar</button>
        <button className="btn btn-primary" disabled={!canSubmit || saving} onClick={submit}>
          {saving ? <Spinner /> : <FolderInput size={16} />} Guardar na biblioteca
        </button>
      </>}
    >
      {error ? <div className="alert alert-error"><AlertTriangle size={16} />{error}</div> : !detail ? (
        <div className="loading-block"><Spinner size={22} /></div>
      ) : (
        <div className="import-grid">
          <section>
            <div className="section-label">Tipo</div>
            <Segmented
              value={type}
              onChange={setType}
              options={[{ value: 'movies', label: 'Filme', icon: Film }, { value: 'series', label: 'Série', icon: Tv }]}
            />

            <div className="section-label mt">Procurar no IMDb</div>
            {detail.meta?.imdbid && <div className="alert alert-ok small">Dados do IMDb guardados quando o torrent foi adicionado — já estão preenchidos.</div>}
            <ImdbPicker initialQuery={detail.meta?.title || detail.parsed.title} initialYear={detail.meta?.year || detail.parsed.year} type={type} selectedId={meta.imdbid} onPick={pick} />
          </section>

          <section>
            <div className="meta-preview">
              <div className="meta-poster">
                {meta.poster ? <img className="poster" src={meta.poster} alt={meta.name} /> : <div className="poster poster-empty"><span>{(meta.name || '?').slice(0, 1)}</span></div>}
                {meta.imdbrating && <span className="meta-poster-rating">★ {String(meta.imdbrating).replace('/10', '')}</span>}
                {meta.year && <span className="meta-poster-year">{meta.year}</span>}
              </div>
              <div className="form-grid">
                <Field label={type === 'series' ? 'Nome da série' : 'Nome'} span={2}>
                  <input className="input" value={meta.name} onChange={(e) => setMeta({ ...meta, name: e.target.value })} />
                </Field>
                <Field label="Ano"><input className="input" value={meta.year} onChange={(e) => setMeta({ ...meta, year: e.target.value })} /></Field>
                <Field label="Rating IMDb"><input className="input" value={meta.imdbrating} placeholder="7.5/10" onChange={(e) => setMeta({ ...meta, imdbrating: e.target.value })} /></Field>
                <Field label="IMDb ID (obrigatório)" hint={imdbOk ? null : 'Escolhe no IMDb à esquerda ou escreve o tt…'}>
                  <input className={`input ${imdbOk ? '' : 'input-error'}`} value={meta.imdbid} placeholder="tt…" onChange={(e) => setMeta({ ...meta, imdbid: e.target.value.trim() })} />
                </Field>
                <Field label="Géneros"><input className="input" value={meta.genre} onChange={(e) => setMeta({ ...meta, genre: e.target.value })} /></Field>
              </div>
            </div>

            <div className="form-grid mt">
              <Field label="Disco">
                <select className="input" value={disk} onChange={(e) => setDisk(e.target.value)}>
                  {Object.entries(sys?.disks || {}).map(([k, v]) => <option key={k} value={k}>{k} — {v}</option>)}
                </select>
              </Field>
              <Field label="Ficheiro" hint={MODES.find((m) => m.value === mode)?.hint}>
                <select className="input" value={mode} onChange={(e) => setMode(e.target.value)}>
                  {MODES.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                </select>
              </Field>
            </div>

            <label className="toggle-row convert-switch mt">
              <span className="switch"><input type="checkbox" checked={convert} onChange={(e) => setConvert(e.target.checked)} /><span /></span>
              <span>
                <span className="toggle-title">Pôr na fila de conversão para MP4</span>
                <span className="small muted block">{convert ? 'Depois de copiado para a biblioteca, cada ficheiro que não esteja em MP4 entra na fila (o do torrent nunca é alterado).' : 'Desligado: fica com a extensão original (ex.: .mkv); podes converter mais tarde na Biblioteca.'}</span>
              </span>
            </label>

            {type === 'movies' ? (
              <div className="form-grid mt">
                <Field label="Vídeo" span={2}>
                  <select className="input" value={fileIndex} onChange={(e) => setFileIndex(e.target.value)}>
                    {videos.map((f) => <option key={f.index} value={f.index}>{f.basename} · {formatBytes(f.size)}{f.progress < 100 ? ` · ${f.progress}%` : ''}</option>)}
                  </select>
                </Field>
                <div className="dest-preview span-2">
                  <span className="muted small">Fica como</span> <span className="mono">{destName(null, null, selVideo)}</span>
                  {needsConvert(selVideo) && <span className="tag tag-warn" title="O ficheiro do torrent não é alterado.">{convert ? `.${extOf(selVideo)} → fila de conversão` : `fica .${extOf(selVideo)} — converte depois na Biblioteca`}</span>}
                </div>
                <Field label="Legenda" span={2} hint="Convertida para WebVTT e guardada em base64. Sem legenda, procura no OpenSubtitles (se ligado).">
                  <select className="input" value={subIndex} onChange={(e) => setSubIndex(e.target.value)}>
                    <option value="">Sem legenda</option>
                    {subs.map((f) => <option key={f.index} value={f.index}>{f.basename}</option>)}
                  </select>
                </Field>
              </div>
            ) : (
              <div className="episodes-table mt">
                <div className="ep-head">
                  <input type="checkbox" checked={episodes.length > 0 && episodes.every((e) => e.include)} onChange={(e) => setEpisodes((l) => l.map((x) => ({ ...x, include: e.target.checked && x.progress >= 100 })))} />
                  <span>Ficheiro</span><span>T</span><span>E</span>
                </div>
                {episodes.map((e, i) => (
                  <div key={e.fileIndex} className={`ep-row ${e.include ? '' : 'off'}`}>
                    <input type="checkbox" checked={e.include} disabled={e.progress < 100} onChange={(ev) => setEp(i, { include: ev.target.checked })} />
                    <span className="ep-file" title={e.name}>
                      <FileVideo size={14} className="muted" />
                      <span className="ellipsis">{e.name.split('/').pop()}</span>
                      {e.progress < 100 && <span className="tag">{e.progress}%</span>}
                    </span>
                    <input className="input input-xs" value={e.season} onChange={(ev) => setEp(i, { season: ev.target.value.replace(/\D/g, '') })} />
                    <input className="input input-xs" value={e.episode} onChange={(ev) => setEp(i, { episode: ev.target.value.replace(/\D/g, '') })} />
                  </div>
                ))}
                {selectedEps.length > 0 && (
                  <p className="small muted mt-s">
                    Ficam como <span className="mono">{destName(selectedEps[0].season, selectedEps[0].episode, selectedEps[0])}</span>
                    {selectedEps.some((e) => needsConvert(e)) && <> · <span className="tag tag-warn" title="Os ficheiros do torrent não são alterados.">{convert ? 'os que não são MP4 vão para a fila de conversão' : 'ficam com a extensão original — converte depois na Biblioteca'}</span></>}. Legendas com o mesmo SxxEyy no torrent são associadas sozinhas.
                  </p>
                )}
              </div>
            )}
          </section>
        </div>
      )}
    </Modal>
  );
}
