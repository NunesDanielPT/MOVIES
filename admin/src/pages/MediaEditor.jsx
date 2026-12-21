import { useEffect, useRef, useState } from 'react';
import { Save, Trash2, Upload, RefreshCw, Captions, X, FileVideo, CheckCircle2, AlertTriangle, Play, Link2, Search, CloudUpload, Ban, Film, Tv, Wand2, Clock, HardDrive, Network, Scissors, AudioLines, Plus, Star } from 'lucide-react';
import { api, API_BASE, auth, imageUrl, streamUrl, subtitleUrl, API_IS_CROSS_ORIGIN, uploadVideo, formatBytes, parseEpisodeName, epCode } from '../api.js';
import { Modal, Field, Spinner, useToast, Poster, Progress, Segmented } from '../components/ui.jsx';
import DeleteModal from '../components/DeleteModal.jsx';
import ImdbPicker from '../components/ImdbPicker.jsx';
import { ConvertBlock } from '../components/Convert.jsx';
import SubtitleSync from '../components/SubtitleSync.jsx';
import MarkersEditor from '../components/MarkersEditor.jsx';

const SUB_LANGS = [['por', 'Português'], ['pob', 'Português (BR)'], ['eng', 'Inglês'], ['spa', 'Espanhol'], ['fre', 'Francês'], ['ita', 'Italiano'], ['ger', 'Alemão'], ['dut', 'Neerlandês'], ['jpn', 'Japonês']];

const fmtClock = (v) => { const t = Math.round(v); const h = Math.floor(t / 3600), mm = Math.floor((t % 3600) / 60), ss = t % 60; return `${h ? `${h}:` : ''}${String(mm).padStart(h ? 2 : 1, '0')}:${String(ss).padStart(2, '0')}`; };

const EMPTY = { name: '', ext: 'mp4', imdbid: '', type: 'movies', disk: '', hits: 0, imdbrating: '', year: '', season: '', episode: '', plot: '', genre: '', file_path: '', creation_date: '' };

export default function MediaEditor({ id, defaultType = 'movies', onClose, onSaved }) {
  const toast = useToast();
  const [deleting, setDeleting] = useState(false);
  const [osList, setOsList] = useState(null);
  const [osLoading, setOsLoading] = useState(false);
  const [osSaving, setOsSaving] = useState(null);
  const [m, setM] = useState(null);
  const [form, setForm] = useState(null);
  const [disks, setDisks] = useState({});
  const [saving, setSaving] = useState(false);
  const [showImdb, setShowImdb] = useState(false);
  const [posterUrl, setPosterUrl] = useState('');
  const [preview, setPreview] = useState(false);
  const [bust, setBust] = useState(Date.now());
  const subRef = useRef();
  const imgRef = useRef();
  const vidRef = useRef();
  const abortRef = useRef();
  const [video, setVideo] = useState(null); // ficheiro escolhido para enviar
  const [up, setUp] = useState(null); // { phase: 'upload'|'convert'|'done'|'error', sent, total, speed, progress, method, error }
  const [dragOver, setDragOver] = useState(false);
  const [convert, setConvert] = useState(false); // pôr na fila de conversão depois de enviar
  const [eps, setEps] = useState([]); // série nova: [{ key, file, season, episode, status, sent, error }]
  const [epsBusy, setEpsBusy] = useState(false);
  const isNewSeries = !id && form?.type === 'series';
  // título de outro servidor do APIMesh (o dono deixou editar): só informação, capa, legendas
  const R = !!m?.remote;
  const busy = epsBusy || (up && (up.phase === 'upload' || up.phase === 'convert'));

  const load = async () => {
    const s = await api('/admin/settings');
    setDisks(s.disks || {});
    if (!id) {
      setForm({ ...EMPTY, type: defaultType, disk: s.default_disk || Object.keys(s.disks || {})[0] || '' });
      return;
    }
    const d = await api(`/admin/media/${id}`);
    setM(d);
    setForm({
      ...EMPTY,
      ...Object.fromEntries(Object.keys(EMPTY).map((k) => [k, d[k] ?? ''])),
      creation_date: d.creation_date ? d.creation_date.slice(0, 16) : '',
    });
  };

  useEffect(() => { load().catch((e) => toast(e.message, 'error')); /* eslint-disable-next-line */ }, [id]);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function save() {
    setSaving(true);
    let mediaId = id;
    try {
      const body = { ...form };
      if (body.type !== 'series') { body.season = null; body.episode = null; }
      if (posterUrl) body.imageUrl = posterUrl;
      if (!body.creation_date) delete body.creation_date;
      if (isNewSeries && eps.length) { await saveEpisodes(body); return; }
      if (video) {
        // a extensão passa a ser a do ficheiro enviado; num título existente quem a muda é o fim do envio
        if (id) { delete body.ext; delete body.file_path; } else { body.ext = fileExt(video); body.file_path = ''; }
      }
      if (R) {
        const rb = { name: body.name, year: body.year, imdbrating: body.imdbrating, genre: body.genre, plot: body.plot };
        if (posterUrl) rb.imageUrl = posterUrl;
        await api(`/admin/media/${id}`, { method: 'PUT', body: rb });
        toast(`Guardado em ${m.peer_name}`);
        onSaved();
        return;
      }
      if (id) {
        const r = await api(`/admin/media/${id}`, { method: 'PUT', body });
        if (r.renamed) toast('Ficheiro renomeado no disco', 'info');
        if (!video) toast('Guardado');
      } else {
        const created = await api('/admin/media', { method: 'POST', body });
        mediaId = created.id;
        if (!video) toast('Adicionado à biblioteca');
      }
      if (video) await sendVideo(mediaId);
      else onSaved();
    } catch (e) {
      toast(e.message, 'error');
      // o título foi criado mas o vídeo falhou → passa a editar esse título (para tentar de novo)
      if (!id && mediaId) onSaved(mediaId);
    } finally {
      setSaving(false);
    }
  }

  async function sendVideo(mediaId) {
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setUp({ phase: 'upload', sent: 0, total: video.size, speed: 0 });
    try {
      const r = await uploadVideo(mediaId, video, {
        replace: true,
        convert,
        signal: ctrl.signal,
        onProgress: (p) => setUp((u) => ({ ...u, ...p })),
      });
      setUp({ phase: 'done', total: video.size, sent: video.size, path: r.path, queued: r.queued });
      toast(r.queued ? `Vídeo guardado como ${r.path.split('/').pop()} · na fila de conversão` : `Vídeo guardado como ${r.path.split('/').pop()}`);
      setTimeout(() => onSaved(), 700);
    } catch (e) {
      if (e.name === 'AbortError') { setUp(null); toast('Envio cancelado', 'info'); return; }
      setUp((u) => ({ ...u, phase: 'error', error: e.message }));
      throw e;
    }
  }

  /* ---- série nova com vários ficheiros: um episódio por ficheiro, enviados um a um ---- */
  function addEpisodeFiles(files) {
    const vids = [...files].filter((f) => /\.(mp4|mkv|avi|mov|m4v|ts|m2ts|wmv|webm|flv|mpg|mpeg)$/i.test(f.name));
    if (!vids.length) return toast('Nenhum ficheiro de vídeo', 'error');
    const lastSeason = Number(form.season) || 1;
    setEps((cur) => {
      const have = new Set(cur.map((x) => `${x.file.name}:${x.file.size}`));
      const add = vids.filter((f) => !have.has(`${f.name}:${f.size}`)).map((f) => {
        const p = parseEpisodeName(f.name);
        return { key: `${f.name}:${f.size}:${Math.random()}`, file: f, season: p.season ?? (p.episode != null ? lastSeason : ''), episode: p.episode ?? '', status: 'pending' };
      });
      return [...cur, ...add].sort((a, b) => (Number(a.season) || 0) - (Number(b.season) || 0) || (Number(a.episode) || 0) - (Number(b.episode) || 0));
    });
  }
  const setEp = (key, patch) => setEps((cur) => cur.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  const epProblems = (() => {
    const seen = new Map();
    const bad = {};
    eps.forEach((x) => {
      if (x.season === '' || x.episode === '' || !Number.isFinite(Number(x.season)) || !Number.isFinite(Number(x.episode))) bad[x.key] = 'temporada/episódio em falta';
      const k = `${Number(x.season)}:${Number(x.episode)}`;
      if (seen.has(k) && !bad[x.key]) { bad[x.key] = 'repetido'; bad[seen.get(k)] = bad[seen.get(k)] || 'repetido'; }
      seen.set(k, x.key);
    });
    return bad;
  })();

  async function saveEpisodes(body) {
    if (Object.keys(epProblems).length) throw new Error('Corrige a temporada/episódio dos ficheiros assinalados');
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setEpsBusy(true);
    let ok = 0, queued = 0, failed = 0, firstId = null;
    try {
      for (const ep of eps) {
        if (ep.status === 'done') { ok++; continue; }
        if (ctrl.signal.aborted) break;
        setEp(ep.key, { status: 'upload', sent: 0, error: null });
        try {
          let mediaId = ep.mediaId;
          if (!mediaId) {
            const created = await api('/admin/media', {
              method: 'POST',
              body: { ...body, season: Number(ep.season), episode: Number(ep.episode), ext: fileExt(ep.file), file_path: '', imageUrl: firstId ? undefined : body.imageUrl },
            });
            mediaId = created.id;
            setEp(ep.key, { mediaId });
          }
          firstId = firstId || mediaId;
          const r = await uploadVideo(mediaId, ep.file, { replace: true, convert, signal: ctrl.signal, onProgress: (p) => setEp(ep.key, { sent: p.sent, speed: p.speed }) });
          setEp(ep.key, { status: 'done', queued: r.queued });
          ok++; if (r.queued) queued++;
        } catch (e) {
          if (e.name === 'AbortError') { setEp(ep.key, { status: 'pending' }); break; }
          setEp(ep.key, { status: 'error', error: e.message });
          failed++;
        }
      }
    } finally {
      setEpsBusy(false);
    }
    if (ctrl.signal.aborted) { toast(`Envio cancelado · ${ok} episódio(s) já guardados`, 'info'); return; }
    if (failed) { toast(`${ok} episódio(s) guardados · ${failed} falharam (podes tentar de novo)`, 'error'); return; }
    toast(`${ok} episódio(s) guardados${queued ? ` · ${queued} na fila de conversão` : ''}`);
    setTimeout(() => onSaved(), 600);
  }

  async function remove(withFile) {
    try {
      await api(`/admin/media/${id}${withFile ? '?file=1' : ''}`, { method: 'DELETE' });
      toast(withFile ? 'Registo e ficheiro apagados' : 'Registo apagado');
      onSaved();
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  // legendas: a padrão (aparece ligada no site/apps) + outras línguas
  const [tracks, setTracks] = useState(null);
  const [addLang, setAddLang] = useState('eng');
  const addRef = useRef();
  const loadTracks = () => { if (id && !m?.remote) api(`/admin/media/${id}/subtitles`).then(setTracks).catch(() => setTracks(null)); };
  useEffect(loadTracks, [id, m?.subtitle, m?.remote]); // eslint-disable-line react-hooks/exhaustive-deps
  const trackUrl = (sid) => `${API_BASE}/admin/media/${id}/subtitles/${sid}.vtt?t=${encodeURIComponent(auth.token || '')}`;
  async function trackAct(fn, msg) {
    try { await fn(); if (msg) toast(msg); await load(); loadTracks(); } catch (e) { toast(e.message, 'error'); }
  }
  async function addTrackFile(file) {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('lang', addLang);
    await trackAct(() => api(`/admin/media/${id}/subtitles`, { method: 'POST', form: fd }), `Legenda em ${SUB_LANGS.find((x) => x[0] === addLang)?.[1] || addLang} acrescentada`);
  }

  async function uploadSubtitle(file) {
    const fd = new FormData();
    fd.append('file', file);
    try {
      await api(`/admin/media/${id}/subtitle`, { method: 'POST', form: fd });
      toast('Legenda guardada (WebVTT)');
      await load();
    } catch (e) { toast(e.message, 'error'); }
  }

  const [osLang, setOsLang] = useState(() => localStorage.getItem('admin.osLang') || 'por');
  async function searchOpenSubs(lang = osLang) {
    setOsLoading(true);
    setOsLang(lang);
    try { localStorage.setItem('admin.osLang', lang); } catch { /* */ }
    try { setOsList(await api(`/admin/media/${id}/opensubtitles${lang ? `?lang=${lang}` : ''}`)); } catch (e) { toast(e.message, 'error'); } finally { setOsLoading(false); }
  }

  async function useOpenSub(x, asExtra = false) {
    setOsSaving(x.id);
    try {
      await api(`/admin/media/${id}/opensubtitles/${x.id}`, { method: 'POST', body: { lang: osLang || undefined, ...(asExtra ? { as: 'extra' } : {}) } });
      toast(asExtra ? `Legenda em ${x.language} acrescentada` : `Legenda (${x.language}) guardada como padrão`);
      setOsList(null);
      await load();
      loadTracks();
    } catch (e) { toast(e.message, 'error'); } finally { setOsSaving(null); }
  }

  // sincronizar legenda (timeline): { kind: 'stored' } ou { kind: 'online', id, label }
  const [syncing, setSyncing] = useState(null);
  const [marking, setMarking] = useState(false);
  const [audioOpen, setAudioOpen] = useState(false);
  const [subVer, setSubVer] = useState(0);

  async function removeSubtitle() {
    try {
      await api(`/admin/media/${id}/subtitle`, { method: 'DELETE' });
      toast('Legenda removida');
      await load();
    } catch (e) { toast(e.message, 'error'); }
  }

  async function uploadImage(file) {
    const fd = new FormData();
    fd.append('file', file);
    try {
      await api(`/admin/media/${id}/image`, { method: 'POST', form: fd });
      setBust(Date.now());
      toast('Imagem atualizada');
      await load();
    } catch (e) { toast(e.message, 'error'); }
  }

  async function refreshImdb() {
    try {
      await api(`/admin/media/${id}/refresh-imdb`, { method: 'POST', body: { imdbid: form.imdbid } });
      setBust(Date.now());
      toast('Dados do IMDb atualizados');
      await load();
    } catch (e) { toast(e.message, 'error'); }
  }

  const pick = (t) => {
    setForm((f) => ({ ...f, name: f.type === 'series' && f.name ? f.name : t.title, year: t.year || '', imdbid: t.imdbid, imdbrating: t.imdbrating || '', plot: t.plot || '', genre: t.genre || '' }));
    if (t.poster) setPosterUrl(t.poster);
    setShowImdb(false);
  };

  const posterSrc = posterUrl || (m?.image ? imageUrl(id, bust) : null);

  return (
    <Modal
      open
      onClose={busy ? () => toast('Espera pelo fim do envio, ou cancela-o', 'info') : onClose}
      size="lg"
      title={id ? (R ? `Editar em ${m.peer_name}` : 'Editar') : 'Adicionar à biblioteca'}
      subtitle={id ? (R ? `${m?.type === 'series' ? 'Episódio' : 'Filme'} do servidor ${m.peer_name} (APIMesh) · as alterações ficam lá` : `${m?.type === 'series' ? 'Episódio' : 'Filme'} · ${id}`) : 'Envia o vídeo daqui, ou regista um ficheiro que já está num dos discos'}
      footer={form && <>
        {id && !R && <button className="btn btn-danger-ghost mr-auto" onClick={() => setDeleting(true)}><Trash2 size={15} />Apagar</button>}
        {busy
          ? <button className="btn btn-danger-ghost" onClick={() => abortRef.current?.abort()}><Ban size={15} />{epsBusy ? 'Parar envio' : 'Cancelar envio'}</button>
          : <button className="btn btn-ghost" onClick={onClose}>Cancelar</button>}
        <button className="btn btn-primary" disabled={saving || busy || !form.name || !form.disk || !form.ext || ((video || (isNewSeries && eps.length)) && !/^tt\d{5,}$/.test(form.imdbid)) || (isNewSeries && eps.length > 0 && Object.keys(epProblems).length > 0)} onClick={save} title={(video || eps.length) && !/^tt\d{5,}$/.test(form.imdbid) ? 'Para enviar vídeos é preciso o IMDb ID (dá o nome aos ficheiros)' : ''}>
          {saving ? <Spinner /> : (video || (isNewSeries && eps.length)) ? <CloudUpload size={16} /> : <Save size={16} />} {isNewSeries && eps.length ? `Guardar e enviar ${eps.length} episódio(s)` : video ? 'Guardar e enviar vídeo' : 'Guardar'}
        </button>
      </>}
    >
      {!form ? <div className="loading-block"><Spinner size={22} /></div> : (
        <div className="editor">
          <aside className="editor-side">
            <div className="editor-poster">
              <Poster src={posterSrc} alt={form.name} />
            </div>
            <div className="btn-col">
              {id && <button className="btn btn-sm btn-ghost" onClick={() => imgRef.current.click()}><Upload size={14} />Carregar imagem</button>}
              <input ref={imgRef} type="file" accept="image/*" hidden onChange={(e) => e.target.files[0] && uploadImage(e.target.files[0])} />
              <div className="inline-input">
                <Link2 size={14} className="muted" />
                <input placeholder="ou URL da imagem" value={posterUrl} onChange={(e) => setPosterUrl(e.target.value)} />
              </div>
              <button className="btn btn-sm btn-ghost" onClick={() => setShowImdb((v) => !v)}><RefreshCw size={14} />Procurar no IMDb</button>
              {id && form.imdbid && <button className="btn btn-sm btn-ghost" onClick={refreshImdb}><RefreshCw size={14} />Atualizar do IMDb</button>}
            </div>

            {id && !R && (
              <div className="side-block">
                <div className="section-label">Legendas</div>
                {!m?.subtitle && <p className="small muted">Sem legenda.</p>}
                {tracks?.main && (
                  <div className="sub-track">
                    <span className="tag tag-accent" title="Aparece ligada sozinha no site e nas apps">padrão</span>
                    <select className="input input-sm" value={tracks.main.lang || ''} onChange={(e) => trackAct(() => api(`/admin/media/${id}/subtitles/main`, { method: 'PUT', body: { lang: e.target.value } }))} title="Língua da legenda padrão">
                      <option value="">Língua?</option>
                      {SUB_LANGS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </select>
                    <a className="link small" href={trackUrl('main')} target="_blank" rel="noreferrer">ver</a>
                    <button className="icon-btn danger ml-auto" onClick={removeSubtitle} title="Remover (a 1.ª das outras línguas passa a padrão)"><X size={14} /></button>
                  </div>
                )}
                {tracks?.extra.map((t) => (
                  <div key={t.id} className="sub-track">
                    <select className="input input-sm" value={t.lang || ''} onChange={(e) => trackAct(() => api(`/admin/media/${id}/subtitles/${t.id}`, { method: 'PUT', body: { lang: e.target.value } }))}>
                      <option value="">Língua?</option>
                      {SUB_LANGS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </select>
                    <a className="link small" href={trackUrl(t.id)} target="_blank" rel="noreferrer">ver</a>
                    <button className="icon-btn ml-auto" onClick={() => trackAct(() => api(`/admin/media/${id}/subtitles/${t.id}/default`, { method: 'POST' }), `${t.name} passa a ser a padrão`)} title="Tornar padrão (passa a ser a que aparece ligada)"><Star size={14} /></button>
                    <button className="icon-btn danger" onClick={() => trackAct(() => api(`/admin/media/${id}/subtitles/${t.id}`, { method: 'DELETE' }), 'Legenda removida')} title="Remover"><X size={14} /></button>
                  </div>
                ))}
                {m?.subtitle && m.subtitle_sync && <SyncState sync={m.subtitle_sync} info={m.subtitle_sync_info} />}
                {m?.subtitle && m.file_exists && m.imdbid && ['unsure', 'mismatch'].includes(m.subtitle_sync) && <ReplaceSubtitle id={id} onDone={load} />}
                {m?.whisper_enabled && m.file_exists && <WhisperGenerate id={id} onDone={() => { load(); loadTracks(); }} />}
                {m?.subtitle && m.file_exists && (
                  <button className="btn btn-sm btn-primary" onClick={() => setSyncing({ kind: 'stored' })} title="Pré-visualizar o vídeo e acertar a legenda padrão numa timeline">
                    <Captions size={14} />Sincronizar legenda
                  </button>
                )}
                <button className="btn btn-sm btn-ghost" onClick={() => subRef.current.click()}><Captions size={14} />{m?.subtitle ? 'Substituir a padrão' : 'Carregar .srt / .vtt / .ass'}</button>
                {m?.subtitle && (
                  <div className="sub-add">
                    <select className="input input-sm" value={addLang} onChange={(e) => setAddLang(e.target.value)} title="Língua da legenda a acrescentar">
                      {SUB_LANGS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </select>
                    <button className="btn btn-sm btn-ghost" onClick={() => addRef.current.click()}><Plus size={14} />Outra língua</button>
                    <input ref={addRef} type="file" accept=".srt,.vtt,.ass,.ssa" hidden onChange={(e) => { if (e.target.files[0]) addTrackFile(e.target.files[0]); e.target.value = ''; }} />
                  </div>
                )}
                <button className="btn btn-sm btn-ghost" disabled={!form.imdbid || osLoading} onClick={() => searchOpenSubs()} title={form.imdbid ? 'Escolhes a língua e a legenda na janela que abre' : 'Precisa de IMDb ID'}>
                  {osLoading ? <Spinner size={13} /> : <Search size={14} />}Procurar no OpenSubtitles
                </button>
                <input ref={subRef} type="file" accept=".srt,.vtt,.ass,.ssa" hidden onChange={(e) => { if (e.target.files[0]) uploadSubtitle(e.target.files[0]); e.target.value = ''; }} />
                {tracks?.main && <p className="small muted">A língua ao lado de “padrão” só diz em que língua a legenda está (não traduz). Para outra legenda usa o OpenSubtitles ou carrega um ficheiro.</p>}
              </div>
            )}
            {id && R && (
              <div className="side-block">
                <div className="section-label">Legenda</div>
                {m?.subtitle ? (
                  <div className="sub-ok">
                    <CheckCircle2 size={15} className="ok" /> WebVTT
                    <a className="link small" href={subtitleUrl(id)} target="_blank" rel="noreferrer">ver</a>
                    {!R && <button className="icon-btn danger ml-auto" onClick={removeSubtitle} title="Remover"><X size={14} /></button>}
                  </div>
                ) : <p className="small muted">Sem legenda.</p>}
                {m?.subtitle && m.file_exists && (
                  <button className="btn btn-sm btn-primary" onClick={() => setSyncing({ kind: 'stored' })} title="Pré-visualizar o vídeo e acertar a legenda numa timeline">
                    <Captions size={14} />Sincronizar legenda
                  </button>
                )}
                <button className="btn btn-sm btn-ghost" onClick={() => subRef.current.click()}><Captions size={14} />{m?.subtitle ? 'Substituir' : 'Carregar'} .srt / .vtt / .ass</button>
                <button className="btn btn-sm btn-ghost" disabled={!form.imdbid || osLoading} onClick={searchOpenSubs} title={form.imdbid ? '' : 'Precisa de IMDb ID'}>
                  {osLoading ? <Spinner size={13} /> : <Search size={14} />}Procurar no OpenSubtitles
                </button>
                <input ref={subRef} type="file" accept=".srt,.vtt,.ass,.ssa" hidden onChange={(e) => { if (e.target.files[0]) uploadSubtitle(e.target.files[0]); e.target.value = ''; }} />
              </div>
            )}

            {id && m && m.file_exists && (
              <div className="side-block">
                <div className="section-label">Início do vídeo</div>
                <p className="small muted">{m.start_at ? <>Começa em <b className="mono">{fmtClock(m.start_at)}</b> (o que está antes é saltado).</> : 'Alguns ficheiros trazem publicidade antes do filme: marca onde começa a sério.'}</p>
                <button className="btn btn-sm btn-ghost" onClick={() => setMarking(true)}><Scissors size={14} />{m.type === 'series' ? 'Início, intro e créditos' : 'Cortar o início / créditos'}</button>
              </div>
            )}
            {id && m && !R && m.file_exists && (
              <div className="side-block">
                <div className="section-label">Áudio</div>
                <p className="small muted">Línguas do ficheiro na timeline: ouvir cada uma, escolher a que toca e apagar as que não queres. Também aparecem em “Sincronizar legenda”.</p>
                <button className="btn btn-sm btn-ghost" onClick={() => setAudioOpen(true)}><AudioLines size={14} />Faixas de áudio</button>
              </div>
            )}
            {audioOpen && m && <SubtitleSync media={{ ...m, id }} source={{ kind: 'none' }} onClose={() => setAudioOpen(false)} />}
            {marking && m && (
              <MarkersEditor media={{ ...m, id }} onClose={() => setMarking(false)} onSaved={() => load()} />
            )}

            {id && m && R && (
              <div className="side-block">
                <div className="section-label">Ficheiro</div>
                <p className="small muted"><Network size={13} /> Está no servidor <b>{m.peer_name}</b>. Apagar, converter, mover e o ficheiro ficam com o dono.</p>
                <button className="btn btn-sm btn-ghost" onClick={() => setPreview((v) => !v)}><Play size={14} />Pré-visualizar</button>
              </div>
            )}
            {id && m && !R && (
              <div className="side-block">
                <div className="section-label">Ficheiro</div>
                <div className={`file-status ${m.file_exists ? 'ok' : 'bad'}`}>
                  {m.file_exists ? <CheckCircle2 size={15} /> : <AlertTriangle size={15} />}
                  <span className="mono small break">{m.resolved_file || 'disco não configurado'}</span>
                </div>
                {m.file_size != null && <div className="file-size"><HardDrive size={13} /><b>{formatBytes(m.file_size)}</b><span className="muted small">({m.file_size.toLocaleString('pt-PT')} bytes)</span></div>}
                {m.file_exists && <button className="btn btn-sm btn-ghost" onClick={() => setPreview((v) => !v)}><Play size={14} />Pré-visualizar</button>}
                <ConvertBlock media={m} onDone={() => load()} />
              </div>
            )}
          </aside>

          <div className="editor-main">
            {!id && (
              <div className="add-kind">
                <Segmented
                  value={form.type}
                  onChange={(v) => { if (!busy) setForm((f) => ({ ...f, type: v })); }}
                  options={[{ value: 'movies', label: 'Filme', icon: Film }, { value: 'series', label: 'Série', icon: Tv }]}
                />
                <span className="small muted">{form.type === 'series' ? 'Podes enviar vários episódios de uma vez: a temporada e o episódio são lidos do nome de cada ficheiro.' : 'Um ficheiro de vídeo para o filme.'}</span>
              </div>
            )}
            {R && (
              <div className="alert alert-info small mesh-edit-note">
                <Network size={15} />
                <span>Título de <b>{m.peer_name}</b> (APIMesh). Podes mudar o nome, ano, nota, géneros, sinopse, a capa e as legendas — e numa série a intro/créditos. O resto (IMDb ID, temporada/episódio, disco, ficheiro) é só do dono.</span>
              </div>
            )}
            {R ? null : isNewSeries ? (
              <EpisodesDrop eps={eps} setEp={setEp} setEps={setEps} addFiles={addEpisodeFiles} problems={epProblems} busy={epsBusy} imdbid={form.imdbid} disk={form.disk} />
            ) : (
              <VideoDrop
                video={video} setVideo={setVideo} up={up} dragOver={dragOver} setDragOver={setDragOver} vidRef={vidRef}
                hasFile={!!m?.file_exists} dest={destName(form, video)} disk={form.disk}
              />
            )}
            {!R && (video || (isNewSeries && eps.length > 0)) && (
              <label className="toggle-row convert-switch">
                <span className="switch"><input type="checkbox" checked={convert} disabled={busy} onChange={(e) => setConvert(e.target.checked)} /><span /></span>
                <span>
                  <span className="toggle-title"><Wand2 size={13} /> Pôr na fila de conversão para MP4 depois de enviar</span>
                  <span className="small muted block">{convert ? 'Os ficheiros que não estejam num MP4 compatível entram na fila (Definições → Conversões define quantas correm ao mesmo tempo).' : 'Desligado: os ficheiros ficam como estão (ex.: .mkv); podes converter mais tarde na Biblioteca.'}</span>
                </span>
              </label>
            )}
            {showImdb && (
              <div className="card pad mb">
                <ImdbPicker initialQuery={form.name} initialYear={form.year} type={form.type} selectedId={form.imdbid} onPick={pick} />
              </div>
            )}
            {osList && (
              <Modal open size="lg" onClose={() => setOsList(null)} title="Legendas do OpenSubtitles" subtitle={form.name}>
                <div className="os-head">
                  <span className="small muted">Língua</span>
                  <select className="input input-sm" value={osLang} onChange={(e) => searchOpenSubs(e.target.value)}>
                    {SUB_LANGS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    <option value="">Todas (as das Definições)</option>
                  </select>
                  {osLoading && <Spinner size={14} />}
                  <span className="small muted ml-auto">{osList.length} resultado(s)</span>
                </div>
                {osList.length === 0 ? <p className="small muted">Não há legendas nesta língua para este título. Experimenta outra (ex.: Português (BR)).</p> : (
                  <div className="os-list">
                    {osList.map((x) => (
                      <div key={x.id} className="os-item">
                        <span className="tag">{x.language}</span>
                        <span className="grow ellipsis small" title={x.name}>{x.release || x.name}</span>
                        {x.hearingImpaired && <span className="tag" title="Para surdos">HI</span>}
                        <span className="small muted mono">{x.downloads}↓</span>
                        {m?.file_exists && <button className="btn btn-sm btn-ghost" onClick={() => { setSyncing({ kind: 'online', id: x.id, lang: x.lang, label: `${x.language} · ${x.release || x.name}` }); }} title="Ver com o vídeo e acertar antes de guardar">Testar</button>}
                        <button className="btn btn-sm btn-primary" disabled={!!osSaving} onClick={() => useOpenSub(x)} title="Fica como legenda padrão (ligada sozinha)">{osSaving === x.id ? <Spinner size={13} /> : 'Usar como padrão'}</button>
                        {!R && m?.subtitle && <button className="btn btn-sm btn-ghost" disabled={!!osSaving} onClick={() => useOpenSub(x, true)} title="Junta como outra língua (a padrão fica)"><Plus size={13} />Outra língua</button>}
                      </div>
                    ))}
                  </div>
                )}
              </Modal>
            )}
            {syncing && m && (
              <SubtitleSync
                media={{ ...m, id }}
                source={syncing}
                onClose={() => setSyncing(null)}
                onSaved={() => { setOsList(null); setSubVer((x) => x + 1); load(); }}
              />
            )}
            {preview && (
              <video className="preview-video" src={streamUrl(id)} controls autoPlay crossOrigin={API_IS_CROSS_ORIGIN ? 'anonymous' : undefined}>
                {m?.subtitle && <track key={subVer} kind="subtitles" src={`${subtitleUrl(id)}${subVer ? `${subtitleUrl(id).includes('?') ? '&' : '?'}v=${subVer}` : ''}`} srcLang="pt" label="Português" default />}
              </video>
            )}

            <div className="form-grid cols-4">
              <Field label="Nome" span={4} hint={form.type === 'series' ? 'Nome da série (igual em todos os episódios)' : null}>
                <input className="input" value={form.name} onChange={set('name')} />
              </Field>
              {id && (
                <Field label="Tipo">
                  <select className="input" value={form.type} onChange={set('type')} disabled={R}>
                    <option value="movies">Filme</option>
                    <option value="series">Série</option>
                  </select>
                </Field>
              )}
              {isNewSeries && eps.length > 0 ? null : form.type === 'series' ? (<>
                <Field label="Temporada"><input className="input" value={form.season} onChange={set('season')} disabled={R} /></Field>
                <Field label="Episódio"><input className="input" value={form.episode} onChange={set('episode')} disabled={R} /></Field>
              </>) : <Field label="Ano"><input className="input" value={form.year} onChange={set('year')} /></Field>}
              {!(video || (isNewSeries && eps.length)) && <Field label="Extensão"><input className="input" value={form.ext} onChange={set('ext')} disabled={R} /></Field>}
              {form.type === 'series' && <Field label="Ano"><input className="input" value={form.year} onChange={set('year')} /></Field>}
              <Field label="IMDb ID"><input className="input" value={form.imdbid} onChange={set('imdbid')} placeholder="tt…" disabled={R} /></Field>
              <Field label="Rating IMDb"><input className="input" value={form.imdbrating} onChange={set('imdbrating')} placeholder="7.5/10" /></Field>
              <Field label="Visualizações (hits)"><input className="input" type="number" value={form.hits} onChange={set('hits')} disabled={R} /></Field>
              {!R && <Field label="Disco">
                <select className="input" value={form.disk} onChange={set('disk')}>
                  {Object.entries(disks).map(([k, v]) => <option key={k} value={k}>{k} — {v}</option>)}
                  {form.disk && !disks[form.disk] && <option value={form.disk}>{form.disk} (não configurado)</option>}
                </select>
              </Field>}
              <Field label="Géneros" span={2}><input className="input" value={form.genre} onChange={set('genre')} placeholder="Drama, Thriller" /></Field>
              <Field label="Data de criação" span={2}><input className="input" type="datetime-local" value={form.creation_date} onChange={set('creation_date')} disabled={R} /></Field>
              <Field label="Sinopse" span={4}><textarea className="input" rows={3} value={form.plot} onChange={set('plot')} /></Field>
              {!R && !(video || (isNewSeries && eps.length)) && <Field label="Caminho do ficheiro (opcional)" span={4} hint={`Relativo ao disco. Vazio = automático: ${form.type === 'series' ? `${form.imdbid || '<imdbid>'}_s${String(form.season || 0).padStart(2, '0')}_e${String(form.episode || 0).padStart(2, '0')}.${form.ext || 'mp4'}` : `${form.imdbid || '<imdbid>'}.${form.ext || 'mp4'}`} (padrões em Definições → Ficheiros). Mudar o IMDb ID, a temporada ou o episódio renomeia o ficheiro.`}>
                <div className="inline-input">
                  <FileVideo size={14} className="muted" />
                  <input value={form.file_path} onChange={set('file_path')} placeholder="automático" />
                </div>
              </Field>}
            </div>
          </div>
        </div>
      )}
      <DeleteModal
        open={deleting}
        title="Apagar da biblioteca"
        name={form?.name}
        onClose={() => setDeleting(false)}
        onConfirm={remove}
      />
    </Modal>
  );
}

const VIDEO_ACCEPT = 'video/*,.mkv,.avi,.mov,.m4v,.ts,.m2ts,.wmv,.webm,.mp4,.flv,.mpg,.mpeg';

const fileExt = (f) => ((f?.name || '').split('.').pop() || 'mp4').toLowerCase();

function destName(f, video) {
  const ext = video ? fileExt(video) : 'mp4';
  if (!f?.imdbid) return `<imdbid>.${ext}`;
  return f.type === 'series' ? `${f.imdbid}_s${String(f.season || 0).padStart(2, '0')}_e${String(f.episode || 0).padStart(2, '0')}.${ext}` : `${f.imdbid}.${ext}`;
}

function EpisodesDrop({ eps, setEp, setEps, addFiles, problems, busy, imdbid, disk }) {
  const ref = useRef();
  const [over, setOver] = useState(false);
  const total = eps.reduce((a, x) => a + x.file.size, 0);
  return (
    <div className="eps-upload">
      <div
        className={`video-drop ${over ? 'over' : ''}`}
        onClick={() => !busy && ref.current.click()}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); if (!busy && e.dataTransfer.files?.length) addFiles(e.dataTransfer.files); }}
      >
        <input ref={ref} type="file" multiple accept={VIDEO_ACCEPT} hidden onChange={(e) => { if (e.target.files.length) addFiles(e.target.files); e.target.value = ''; }} />
        <div className="vd-empty">
          <CloudUpload size={22} />
          <div>
            <b>{eps.length ? 'Juntar mais episódios' : 'Enviar episódios'}</b> — arrasta vários ficheiros para aqui ou clica para escolher
            <div className="small muted">A temporada e o episódio são lidos do nome (S01E02, 1x02, …). Ficam <span className="mono">{imdbid || '<imdbid>'}_s01_e02.&lt;ext&gt;</span> no disco <b>{disk || '—'}</b>. Sem ficheiros, registas um episódio que já está no disco.</div>
          </div>
        </div>
      </div>
      {eps.length > 0 && (
        <div className="eps-table">
          <div className="eps-head small muted">
            <span>{eps.length} ficheiro(s) · {formatBytes(total)}</span>
            {!busy && <button className="btn btn-sm btn-ghost" onClick={() => setEps((c) => c.filter((x) => x.status === 'done'))}>Limpar</button>}
          </div>
          {eps.map((x) => (
            <div key={x.key} className={`eps-row ${problems[x.key] ? 'bad' : ''} ${x.status}`}>
              <span className="eps-st">
                {x.status === 'done' ? <CheckCircle2 size={15} className="ok" /> : x.status === 'error' ? <AlertTriangle size={15} className="err" /> : x.status === 'upload' ? <Spinner size={14} /> : <FileVideo size={15} className="muted" />}
              </span>
              <span className="grow eps-name">
                <span className="ellipsis small" title={x.file.name}>{x.file.name}</span>
                <span className="small muted">
                  {formatBytes(x.file.size)}
                  {x.status === 'upload' && ` · ${Math.round(((x.sent || 0) / x.file.size) * 100)}%${x.speed ? ` · ${formatBytes(x.speed)}/s` : ''}`}
                  {x.status === 'done' && (x.queued ? <> · <Clock size={11} /> na fila de conversão</> : ' · guardado')}
                  {x.status === 'error' && <span className="err"> · {x.error}</span>}
                  {problems[x.key] && x.status !== 'done' && <span className="warn"> · {problems[x.key]}</span>}
                </span>
                {x.status === 'upload' && <Progress value={((x.sent || 0) / x.file.size) * 100} state="info" />}
              </span>
              <label className="eps-num">T<input className="input input-sm mono" value={x.season} disabled={busy || x.status === 'done' || !!x.mediaId} onChange={(e) => setEp(x.key, { season: e.target.value.replace(/\D/g, '') })} /></label>
              <label className="eps-num">E<input className="input input-sm mono" value={x.episode} disabled={busy || x.status === 'done' || !!x.mediaId} onChange={(e) => setEp(x.key, { episode: e.target.value.replace(/\D/g, '') })} /></label>
              <span className="mono small eps-code">{x.season !== '' && x.episode !== '' ? epCode(Number(x.season), Number(x.episode)) : '—'}</span>
              {!busy && x.status !== 'done' && <button className="icon-btn" title="Tirar" onClick={() => setEps((c) => c.filter((y) => y.key !== x.key))}><X size={14} /></button>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function VideoDrop({ video, setVideo, up, dragOver, setDragOver, vidRef, hasFile, dest, disk }) {
  const ext = video ? (video.name.split('.').pop() || '').toLowerCase() : '';
  if (up) {
    const pct = up.phase === 'upload' ? (up.sent / up.total) * 100 : up.phase === 'convert' ? up.progress || 0 : 100;
    return (
      <div className={`video-drop busy ${up.phase}`}>
        <div className="vd-head">
          {up.phase === 'done' ? <CheckCircle2 size={18} className="ok" /> : up.phase === 'error' ? <AlertTriangle size={18} className="err" /> : <Spinner size={16} />}
          <b>{{ upload: 'A enviar o vídeo…', convert: 'A converter para MP4…', done: up.queued ? 'Vídeo guardado · na fila de conversão' : 'Vídeo guardado', error: 'Falhou' }[up.phase]}</b>
          <span className="grow" />
          <span className="mono small">{up.phase === 'upload' ? `${formatBytes(up.sent)} / ${formatBytes(up.total)}${up.speed ? ` · ${formatBytes(up.speed)}/s` : ''}` : up.phase === 'convert' ? `${(up.progress || 0).toFixed(1)}%${up.speed ? ` · ${up.speed}x` : ''}` : ''}</span>
        </div>
        <Progress value={pct} state={up.phase === 'error' ? 'error' : up.phase === 'done' ? 'success' : 'info'} />
        <div className="small muted vd-sub">
          {up.phase === 'convert' && (up.method || 'ffmpeg')}
          {up.phase === 'done' && <span className="mono">{up.path}</span>}
          {up.phase === 'error' && <span className="err">{up.error}</span>}
          {up.phase === 'upload' && <>Não feches esta janela. → <span className="mono">{dest}</span></>}
        </div>
        {up.warning && <div className="small warn">{up.warning}</div>}
      </div>
    );
  }
  return (
    <div
      className={`video-drop ${dragOver ? 'over' : ''} ${video ? 'has' : ''}`}
      onClick={() => vidRef.current.click()}
      onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => { e.preventDefault(); setDragOver(false); const f = e.dataTransfer.files?.[0]; if (f) setVideo(f); }}
    >
      <input ref={vidRef} type="file" accept={VIDEO_ACCEPT} hidden onChange={(e) => { if (e.target.files[0]) setVideo(e.target.files[0]); e.target.value = ''; }} />
      {video ? (
        <div className="vd-head" onClick={(e) => e.stopPropagation()}>
          <FileVideo size={18} />
          <div className="grow vd-name">
            <b className="ellipsis">{video.name}</b>
            <div className="small muted">{formatBytes(video.size)} · fica <span className="mono">{dest}</span> no disco <b>{disk || '—'}</b>{ext !== 'mp4' && <> · <span className="warn">fica .{ext} (converte com o switch abaixo ou mais tarde)</span></>}{hasFile && <> · <span className="warn">substitui o vídeo atual</span></>}</div>
          </div>
          <button className="icon-btn" title="Tirar" onClick={() => setVideo(null)}><X size={15} /></button>
        </div>
      ) : (
        <div className="vd-empty">
          <CloudUpload size={22} />
          <div>
            <b>{hasFile ? 'Substituir o vídeo' : 'Enviar o vídeo'}</b> — arrasta para aqui ou clica para escolher
            <div className="small muted">MP4, MKV, AVI, MOV… Fica com o nome <span className="mono">{dest}</span> e a extensão original; a conversão para MP4 é opcional e vai sempre para a fila.</div>
          </div>
        </div>
      )}
    </div>
  );
}

/** estado da sincronização da legenda padrão (lib/subalign.js) */
const SYNC_LABEL = {
  ok: ['ok', 'Sincronização verificada'],
  auto: ['ok', 'Acertada automaticamente'],
  manual: ['ok', 'Acertada à mão'],
  unsure: ['warn', 'Sincronização por confirmar'],
  mismatch: ['warn', 'Parece ser de outra versão do vídeo'],
  few: ['muted', 'Poucas frases para verificar a sincronização'],
};
function SyncState({ sync, info }) {
  const [kind, label] = SYNC_LABEL[sync] || ['muted', sync];
  return <p className={`small sync-state ${kind}`} title={info || ''}><b>{label}</b>{info ? ` — ${info}` : ''}</p>;
}

/** espera pela tarefa (fila das legendas, em Tarefas) → job.result; onPhase(texto) enquanto corre */
async function waitJob(job, onPhase, alive) {
  for (;;) {
    await new Promise((ok) => setTimeout(ok, 1500));
    if (!alive.current) return null;
    const j = (await api('/admin/jobs').catch(() => [])).find((x) => x.id === job);
    if (!j) throw new Error('A tarefa desapareceu');
    if (j.state === 'queued') { onPhase('na fila (há outras legendas antes)'); continue; }
    if (j.state === 'running') { onPhase(j.phase || 'a trabalhar…'); continue; }
    if (j.state === 'error') throw new Error(j.error || 'Falhou');
    if (j.state === 'cancelled') return null;
    return j.result || {};
  }
}

function useAlive() {
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  return alive;
}

/** procura no OpenSubtitles uma legenda que bata certo com este ficheiro (hash primeiro) e troca a padrão */
function ReplaceSubtitle({ id, onDone }) {
  const toast = useToast();
  const [busy, setBusy] = useState(null);
  const alive = useAlive();
  async function run() {
    setBusy('na fila');
    try {
      const { job } = await api(`/admin/media/${id}/subtitle/replace`, { method: 'POST' });
      const r = await waitJob(job, setBusy, alive);
      if (!r) return;
      if (r.replaced) toast(`Legenda trocada: ${r.info}`);
      else toast(r.limitHit ? 'Chegou ao limite de downloads do OpenSubtitles — tenta amanhã' : `Nenhuma bateu certo (${r.tries || 0} experimentadas)`, r.limitHit ? 'error' : 'info');
      onDone?.();
    } catch (e) { if (alive.current) toast(e.message, 'error'); }
    finally { if (alive.current) setBusy(null); }
  }
  return (
    <button className="btn btn-sm btn-ghost" disabled={!!busy} onClick={run} title="Procura no OpenSubtitles uma feita para este ficheiro (hash) ou do mesmo release, confirma-a contra a voz e troca">
      {busy ? <><Spinner />{busy}</> : <><Search size={14} />Procurar uma que bata certo</>}
    </button>
  );
}

/** gerar a legenda com o Whisper (contentor movies-whisper): na língua falada ou traduzida para inglês */
function WhisperGenerate({ id, onDone }) {
  const toast = useToast();
  const [busy, setBusy] = useState(null);
  const [task, setTask] = useState('transcribe');
  const alive = useAlive();
  async function run() {
    setBusy('na fila');
    try {
      const { job } = await api(`/admin/media/${id}/subtitle/whisper`, { method: 'POST', body: { task } });
      const r = await waitJob(job, setBusy, alive);
      if (!r) return;
      toast(`${r.main ? 'Legenda padrão' : `Nova língua (${r.lang})`}: ${r.info}`);
      onDone?.();
    } catch (e) { if (alive.current) toast(e.message, 'error'); }
    finally { if (alive.current) setBusy(null); }
  }
  return (
    <>
      <button className="btn btn-sm btn-ghost" disabled={!!busy} onClick={run} title="O Whisper ouve o filme e escreve a legenda (demora uns minutos com gráfica NVIDIA; muito mais só com o processador). Nunca substitui uma legenda a sério na mesma língua.">
        {busy ? <><Spinner />{busy}</> : <><AudioLines size={14} />Gerar com o Whisper</>}
      </button>
      {!busy && (
        <select className="input input-sm" value={task} onChange={(e) => setTask(e.target.value)} title="Língua da legenda gerada">
          <option value="transcribe">Whisper: na língua falada</option>
          <option value="translate">Whisper: traduzida para inglês</option>
        </select>
      )}
    </>
  );
}
