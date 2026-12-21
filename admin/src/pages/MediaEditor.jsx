import { useEffect, useRef, useState } from 'react';
import { Save, Trash2, Upload, RefreshCw, Captions, X, FileVideo, CheckCircle2, AlertTriangle, Play, Link2, Search, CloudUpload, Ban, Film, Tv, Wand2, Clock, HardDrive, Network, Scissors, AudioLines, Plus, Star } from 'lucide-react';
import { api, API_BASE, auth, imageUrl, streamUrl, subtitleUrl, API_IS_CROSS_ORIGIN, uploadVideo, formatBytes, parseEpisodeName, epCode } from '../api.js';
import { Alert, Button, Input, Modal, Progress, Segmented, Select, Spin, Switch, Tag, Tooltip } from 'antd';
import { Poster } from '../components/ui.jsx';
import { useToast } from '../antd.jsx';
import { AForm, AField as Field } from '../components/AntdForm.jsx';
import { langOptions, langName, AudioLangs } from '../lang.jsx';
import EditorPage from '../components/EditorPage.jsx';
import DeleteModal from '../components/DeleteModal.jsx';
import ImdbPicker from '../components/ImdbPicker.jsx';
import { ConvertBlock } from '../components/Convert.jsx';
import SubtitleSync from '../components/SubtitleSync.jsx';
import MarkersEditor from '../components/MarkersEditor.jsx';

const SUB_LANGS = [['por', 'Português'], ['pob', 'Português (BR)'], ['eng', 'Inglês'], ['spa', 'Espanhol'], ['fre', 'Francês'], ['ita', 'Italiano'], ['ger', 'Alemão'], ['dut', 'Neerlandês'], ['jpn', 'Japonês']];

const LANG_OPTS = SUB_LANGS.map(([value, label]) => ({ value, label }));
const segIcon = (Icon, label) => <span className="seg-label"><Icon size={14} />{label}</span>;

const fmtClock = (v) => { const t = Math.round(v); const h = Math.floor(t / 3600), mm = Math.floor((t % 3600) / 60), ss = t % 60; return `${h ? `${h}:` : ''}${String(mm).padStart(h ? 2 : 1, '0')}:${String(ss).padStart(2, '0')}`; };

const EMPTY = { name: '', ext: 'mp4', imdbid: '', type: 'movies', disk: '', hits: 0, imdbrating: '', year: '', season: '', episode: '', plot: '', genre: '', file_path: '', creation_date: '', lang: '' };

// texto da opção "Automática": o que o IMDb ou o Whisper já disseram
function autoLangLabel(m) {
  if (m?.lang && m.lang_src !== 'manual') return `Automática — ${langName(m.lang)} (${m.lang_src === 'whisper' ? 'Whisper' : 'IMDb'})`;
  return m?.lang_src === 'manual' ? 'Automática (volta a perguntar ao IMDb)' : 'Automática (IMDb / Whisper)';
}

export default function MediaEditor({ id, defaultType = 'movies', onClose, onSaved, backLabel }) {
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
  useEffect(() => { // a meio de um envio, fechar/recarregar o separador pergunta primeiro
    if (!busy) return undefined;
    const warn = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [busy]);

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
      // só a escolhida à mão; a automática (IMDb/Whisper) aparece na opção "Automática"
      lang: d.lang_src === 'manual' ? d.lang || '' : '',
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
    <EditorPage
      onBack={busy ? () => toast('Espera pelo fim do envio, ou cancela-o', 'info') : onClose}
      backLabel={backLabel}
      title={id ? (R ? `Editar em ${m?.peer_name || ''}` : (form?.name || 'Editar')) : 'Adicionar à biblioteca'}
      sub={id ? (m ? (R ? `${m.type === 'series' ? 'Episódio' : 'Filme'} do servidor ${m.peer_name} (APIMesh) · as alterações ficam lá` : `${m.type === 'series' ? `Episódio ${m.season != null ? epCode(m.season, m.episode) : ''}` : 'Filme'} · ${id}`) : '') : 'Envia o vídeo daqui, ou regista um ficheiro que já está num dos discos'}
      footer={form && (
        <div className="editor-foot">
          {id && !R && <Button danger type="text" className="mr-auto" onClick={() => setDeleting(true)} icon={<Trash2 size={15} />}>Apagar</Button>}
          {busy
            ? <Button danger onClick={() => abortRef.current?.abort()} icon={<Ban size={15} />}>{epsBusy ? 'Parar envio' : 'Cancelar envio'}</Button>
            : <Button onClick={onClose}>Cancelar</Button>}
          <Tooltip title={(video || eps.length) && !/^tt\d{5,}$/.test(form.imdbid) ? 'Para enviar vídeos é preciso o IMDb ID (dá o nome aos ficheiros)' : ''}>
            <Button type="primary" loading={saving} onClick={save}
              disabled={busy || !form.name || !form.disk || !form.ext || ((video || (isNewSeries && eps.length)) && !/^tt\d{5,}$/.test(form.imdbid)) || (isNewSeries && eps.length > 0 && Object.keys(epProblems).length > 0)}
              icon={(video || (isNewSeries && eps.length)) ? <CloudUpload size={16} /> : <Save size={16} />}>
              {isNewSeries && eps.length ? `Guardar e enviar ${eps.length} episódio(s)` : video ? 'Guardar e enviar vídeo' : 'Guardar'}
            </Button>
          </Tooltip>
        </div>
      )}
    >
      {!form ? <div className="loading-block"><Spin /></div> : (
        <div className="editor">
          <aside className="editor-side">
            <div className="editor-poster">
              <Poster src={posterSrc} alt={form.name} />
            </div>
            <div className="btn-col">
              {id && <Button size="small" onClick={() => imgRef.current.click()} icon={<Upload size={14} />}>Carregar imagem</Button>}
              <input ref={imgRef} type="file" accept="image/*" hidden onChange={(e) => e.target.files[0] && uploadImage(e.target.files[0])} />
              <Input size="small" prefix={<Link2 size={14} className="muted" />} placeholder="ou URL da imagem" value={posterUrl} onChange={(e) => setPosterUrl(e.target.value)} allowClear />
              <Button size="small" onClick={() => setShowImdb((v) => !v)} icon={<Search size={14} />}>Procurar no IMDb</Button>
              {id && form.imdbid && <Button size="small" onClick={refreshImdb} icon={<RefreshCw size={14} />}>Atualizar do IMDb</Button>}
            </div>

            {id && !R && (
              <div className="side-block">
                <div className="section-label">Legendas</div>
                {!m?.subtitle && <p className="small muted">Sem legenda.</p>}
                {tracks?.main && (
                  <div className="sub-track">
                    <Tooltip title="Aparece ligada sozinha no site e nas apps"><Tag color="red" className="antd-mb-0">padrão</Tag></Tooltip>
                    <Select size="small" className="sub-lang" value={tracks.main.lang || undefined} placeholder="Língua?" options={LANG_OPTS} title="Língua da legenda padrão"
                      onChange={(v) => trackAct(() => api(`/admin/media/${id}/subtitles/main`, { method: 'PUT', body: { lang: v } }))} />
                    <a className="link small" href={trackUrl('main')} target="_blank" rel="noreferrer">ver</a>
                    <Button size="small" type="text" danger className="ml-auto" onClick={removeSubtitle} title="Remover (a 1.ª das outras línguas passa a padrão)" icon={<X size={14} />} />
                  </div>
                )}
                {tracks?.extra.map((t) => (
                  <div key={t.id} className="sub-track">
                    <Select size="small" className="sub-lang" value={t.lang || undefined} placeholder="Língua?" options={LANG_OPTS}
                      onChange={(v) => trackAct(() => api(`/admin/media/${id}/subtitles/${t.id}`, { method: 'PUT', body: { lang: v } }))} />
                    <a className="link small" href={trackUrl(t.id)} target="_blank" rel="noreferrer">ver</a>
                    <Button size="small" type="text" className="ml-auto" onClick={() => trackAct(() => api(`/admin/media/${id}/subtitles/${t.id}/default`, { method: 'POST' }), `${t.name} passa a ser a padrão`)} title="Tornar padrão (passa a ser a que aparece ligada)" icon={<Star size={14} />} />
                    <Button size="small" type="text" danger onClick={() => trackAct(() => api(`/admin/media/${id}/subtitles/${t.id}`, { method: 'DELETE' }), 'Legenda removida')} title="Remover" icon={<X size={14} />} />
                  </div>
                ))}
                {m?.subtitle && m.subtitle_sync && <SyncState sync={m.subtitle_sync} info={m.subtitle_sync_info} />}
                {m?.subtitle && m.file_exists && m.imdbid && ['unsure', 'mismatch'].includes(m.subtitle_sync) && <ReplaceSubtitle id={id} onDone={load} />}
                {m?.whisper_enabled && m.file_exists && <WhisperGenerate id={id} onDone={() => { load(); loadTracks(); }} />}
                {m?.subtitle && m.file_exists && (
                  <Button size="small" type="primary" onClick={() => setSyncing({ kind: 'stored' })} title="Pré-visualizar o vídeo e acertar a legenda padrão numa timeline" icon={<Captions size={14} />}>
                    Sincronizar legenda
                  </Button>
                )}
                <Button size="small" onClick={() => subRef.current.click()} icon={<Captions size={14} />}>{m?.subtitle ? 'Substituir a padrão' : 'Carregar .srt / .vtt / .ass'}</Button>
                {m?.subtitle && (
                  <div className="sub-add">
                    <Select size="small" className="sub-lang" value={addLang} onChange={setAddLang} options={LANG_OPTS} title="Língua da legenda a acrescentar" />
                    <Button size="small" onClick={() => addRef.current.click()} icon={<Plus size={14} />}>Outra língua</Button>
                    <input ref={addRef} type="file" accept=".srt,.vtt,.ass,.ssa" hidden onChange={(e) => { if (e.target.files[0]) addTrackFile(e.target.files[0]); e.target.value = ''; }} />
                  </div>
                )}
                <Button size="small" disabled={!form.imdbid} loading={osLoading} onClick={() => searchOpenSubs()} title={form.imdbid ? 'Escolhes a língua e a legenda na janela que abre' : 'Precisa de IMDb ID'} icon={<Search size={14} />}>
                  Procurar no OpenSubtitles
                </Button>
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
                    {!R && <Button size="small" type="text" danger className="ml-auto" onClick={removeSubtitle} title="Remover" icon={<X size={14} />} />}
                  </div>
                ) : <p className="small muted">Sem legenda.</p>}
                {m?.subtitle && m.file_exists && (
                  <Button size="small" type="primary" onClick={() => setSyncing({ kind: 'stored' })} title="Pré-visualizar o vídeo e acertar a legenda numa timeline" icon={<Captions size={14} />}>
                    Sincronizar legenda
                  </Button>
                )}
                <Button size="small" onClick={() => subRef.current.click()} icon={<Captions size={14} />}>{m?.subtitle ? 'Substituir' : 'Carregar'} .srt / .vtt / .ass</Button>
                <Button size="small" disabled={!form.imdbid} loading={osLoading} onClick={() => searchOpenSubs()} title={form.imdbid ? '' : 'Precisa de IMDb ID'} icon={<Search size={14} />}>
                  Procurar no OpenSubtitles
                </Button>
                <input ref={subRef} type="file" accept=".srt,.vtt,.ass,.ssa" hidden onChange={(e) => { if (e.target.files[0]) uploadSubtitle(e.target.files[0]); e.target.value = ''; }} />
              </div>
            )}

            {id && m && m.file_exists && (
              <div className="side-block">
                <div className="section-label">Início do vídeo</div>
                <p className="small muted">{m.start_at ? <>Começa em <b className="mono">{fmtClock(m.start_at)}</b> (o que está antes é saltado).</> : 'Alguns ficheiros trazem publicidade antes do filme: marca onde começa a sério.'}</p>
                <Button size="small" onClick={() => setMarking(true)} icon={<Scissors size={14} />}>{m.type === 'series' ? 'Início, intro e créditos' : 'Cortar o início / créditos'}</Button>
              </div>
            )}
            {id && m && !R && m.file_exists && (
              <div className="side-block">
                <div className="section-label">Áudio</div>
                <p className="small muted">Línguas do ficheiro na timeline: ouvir cada uma, escolher a que toca e apagar as que não queres. Também aparecem em “Sincronizar legenda”.</p>
                <Button size="small" onClick={() => setAudioOpen(true)} icon={<AudioLines size={14} />}>Faixas de áudio</Button>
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
                <Button size="small" onClick={() => setPreview((v) => !v)} icon={<Play size={14} />}>Pré-visualizar</Button>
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
                {m.file_exists && <Button size="small" onClick={() => setPreview((v) => !v)} icon={<Play size={14} />}>Pré-visualizar</Button>}
                <ConvertBlock media={m} onDone={() => load()} />
              </div>
            )}
          </aside>

          <div className="editor-main">
            {!id && (
              <div className="add-kind">
                <Segmented
                  value={form.type}
                  disabled={busy}
                  onChange={(v) => setForm((f) => ({ ...f, type: v }))}
                  options={[{ value: 'movies', label: segIcon(Film, 'Filme') }, { value: 'series', label: segIcon(Tv, 'Série') }]}
                />
                <span className="small muted">{form.type === 'series' ? 'Podes enviar vários episódios de uma vez: a temporada e o episódio são lidos do nome de cada ficheiro.' : 'Um ficheiro de vídeo para o filme.'}</span>
              </div>
            )}
            {R && (
              <Alert className="mesh-edit-note" type="info" showIcon icon={<Network size={15} />}
                title={<>Título de <b>{m.peer_name}</b> (APIMesh). Podes mudar o nome, ano, nota, géneros, sinopse, a capa e as legendas — e numa série a intro/créditos. O resto (IMDb ID, temporada/episódio, disco, ficheiro) é só do dono.</>} />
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
              <label className="aswitch-row convert-switch">
                <Switch size="small" checked={convert} disabled={busy} onChange={setConvert} />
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
              <Modal open width={900} footer={null} onCancel={() => setOsList(null)} keyboard={!syncing}
                title={<div className="antd-modal-title">Legendas do OpenSubtitles<div className="antd-modal-sub">{form.name}</div></div>}>
                <div className="os-head">
                  <span className="small muted">Língua</span>
                  <Select size="small" className="antd-w-200" value={osLang} onChange={(v) => searchOpenSubs(v)} options={[...LANG_OPTS, { value: '', label: 'Todas (as das Definições)' }]} />
                  {osLoading && <Spin size="small" />}
                  <span className="small muted ml-auto">{osList.length} resultado(s)</span>
                </div>
                {osList.length === 0 ? <p className="small muted">Não há legendas nesta língua para este título. Experimenta outra (ex.: Português (BR)).</p> : (
                  <div className="os-list">
                    {osList.map((x) => (
                      <div key={x.id} className="os-item">
                        <Tag className="antd-mb-0">{x.language}</Tag>
                        <span className="grow ellipsis small" title={x.name}>{x.release || x.name}</span>
                        {x.hearingImpaired && <Tooltip title="Para surdos"><Tag className="antd-mb-0">HI</Tag></Tooltip>}
                        <span className="small muted mono">{x.downloads}↓</span>
                        {m?.file_exists && <Button size="small" onClick={() => { setSyncing({ kind: 'online', id: x.id, lang: x.lang, label: `${x.language} · ${x.release || x.name}` }); }} title="Ver com o vídeo e acertar antes de guardar">Testar</Button>}
                        <Button size="small" type="primary" disabled={!!osSaving && osSaving !== x.id} loading={osSaving === x.id} onClick={() => useOpenSub(x)} title="Fica como legenda padrão (ligada sozinha)">Usar como padrão</Button>
                        {!R && m?.subtitle && <Button size="small" disabled={!!osSaving} onClick={() => useOpenSub(x, true)} title="Junta como outra língua (a padrão fica)" icon={<Plus size={13} />}>Outra língua</Button>}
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

            <AForm><div className="form-grid cols-4">
              <Field label="Nome" span={4} hint={form.type === 'series' ? 'Nome da série (igual em todos os episódios)' : null}>
                <Input value={form.name} onChange={set('name')} />
              </Field>
              {id && (
                <Field label="Tipo">
                  <Select style={{ width: '100%' }} value={form.type} onChange={(v) => setForm((f) => ({ ...f, type: v }))} disabled={R} options={[{ value: 'movies', label: 'Filme' }, { value: 'series', label: 'Série' }]} />
                </Field>
              )}
              {isNewSeries && eps.length > 0 ? null : form.type === 'series' ? (<>
                <Field label="Temporada"><Input value={form.season} onChange={set('season')} disabled={R} /></Field>
                <Field label="Episódio"><Input value={form.episode} onChange={set('episode')} disabled={R} /></Field>
              </>) : <Field label="Ano"><Input value={form.year} onChange={set('year')} /></Field>}
              {!(video || (isNewSeries && eps.length)) && <Field label="Extensão"><Input value={form.ext} onChange={set('ext')} disabled={R} /></Field>}
              {form.type === 'series' && <Field label="Ano"><Input value={form.year} onChange={set('year')} /></Field>}
              <Field label="IMDb ID"><Input value={form.imdbid} onChange={set('imdbid')} placeholder="tt…" disabled={R} /></Field>
              <Field label="Rating IMDb"><Input value={form.imdbrating} onChange={set('imdbrating')} placeholder="7.5/10" /></Field>
              <Field label="Visualizações (hits)"><Input type="number" value={form.hits} onChange={set('hits')} disabled={R} /></Field>
              {!R && <Field label="Disco">
                <Select style={{ width: '100%' }} value={form.disk || undefined} onChange={(v) => setForm((f) => ({ ...f, disk: v }))} popupMatchSelectWidth={false}
                  options={[...Object.entries(disks).map(([k, v]) => ({ value: k, label: `${k} — ${v}` })), ...(form.disk && !disks[form.disk] ? [{ value: form.disk, label: `${form.disk} (não configurado)` }] : [])]} />
              </Field>}
              <Field label="Géneros" span={2}><Input value={form.genre} onChange={set('genre')} placeholder="Drama, Thriller" /></Field>
              {!R && (
                <Field
                  label="Língua original" span={2}
                  hint={m?.audio_langs ? <span className="lang-option">Áudio do ficheiro: <AudioLangs value={m.audio_langs} max={8} /> {m.audio_langs.split(',').map(langName).join(', ')}</span> : m?.audio_langs === '' ? 'O ficheiro não indica a língua do áudio.' : null}
                >
                  <Select
                    style={{ width: '100%' }} value={form.lang} onChange={(v) => setForm((f) => ({ ...f, lang: v || '' }))} showSearch optionFilterProp="search" popupMatchSelectWidth={false}
                    options={langOptions({ auto: autoLangLabel(m) })}
                  />
                </Field>
              )}
              <Field label="Data de criação" span={2}><Input type="datetime-local" value={form.creation_date} onChange={set('creation_date')} disabled={R} /></Field>
              <Field label="Sinopse" span={4}><Input.TextArea autoSize={{ minRows: 3, maxRows: 8 }} value={form.plot} onChange={set('plot')} /></Field>
              {!R && !(video || (isNewSeries && eps.length)) && <Field label="Caminho do ficheiro (opcional)" span={4} hint={`Relativo ao disco. Vazio = automático: ${form.type === 'series' ? `${form.imdbid || '<imdbid>'}_s${String(form.season || 0).padStart(2, '0')}_e${String(form.episode || 0).padStart(2, '0')}.${form.ext || 'mp4'}` : `${form.imdbid || '<imdbid>'}.${form.ext || 'mp4'}`} (padrões em Definições → Ficheiros). Mudar o IMDb ID, a temporada ou o episódio renomeia o ficheiro.`}>
                <Input className="mono" prefix={<FileVideo size={14} className="muted" />} value={form.file_path} onChange={set('file_path')} placeholder="automático" />
              </Field>}
            </div></AForm>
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
    </EditorPage>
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
            {!busy && <Button size="small" onClick={() => setEps((c) => c.filter((x) => x.status === 'done'))}>Limpar</Button>}
          </div>
          {eps.map((x) => (
            <div key={x.key} className={`eps-row ${problems[x.key] ? 'bad' : ''} ${x.status}`}>
              <span className="eps-st">
                {x.status === 'done' ? <CheckCircle2 size={15} className="ok" /> : x.status === 'error' ? <AlertTriangle size={15} className="err" /> : x.status === 'upload' ? <Spin size="small" /> : <FileVideo size={15} className="muted" />}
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
                {x.status === 'upload' && <Progress percent={Math.round(((x.sent || 0) / x.file.size) * 100)} showInfo={false} size="small" status="active" />}
              </span>
              <label className="eps-num">T<Input size="small" className="mono" value={x.season} disabled={busy || x.status === 'done' || !!x.mediaId} onChange={(e) => setEp(x.key, { season: e.target.value.replace(/\D/g, '') })} /></label>
              <label className="eps-num">E<Input size="small" className="mono" value={x.episode} disabled={busy || x.status === 'done' || !!x.mediaId} onChange={(e) => setEp(x.key, { episode: e.target.value.replace(/\D/g, '') })} /></label>
              <span className="mono small eps-code">{x.season !== '' && x.episode !== '' ? epCode(Number(x.season), Number(x.episode)) : '—'}</span>
              {!busy && x.status !== 'done' && <Button size="small" type="text" title="Tirar" onClick={() => setEps((c) => c.filter((y) => y.key !== x.key))} icon={<X size={14} />} />}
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
          {up.phase === 'done' ? <CheckCircle2 size={18} className="ok" /> : up.phase === 'error' ? <AlertTriangle size={18} className="err" /> : <Spin size="small" />}
          <b>{{ upload: 'A enviar o vídeo…', convert: 'A converter para MP4…', done: up.queued ? 'Vídeo guardado · na fila de conversão' : 'Vídeo guardado', error: 'Falhou' }[up.phase]}</b>
          <span className="grow" />
          <span className="mono small">{up.phase === 'upload' ? `${formatBytes(up.sent)} / ${formatBytes(up.total)}${up.speed ? ` · ${formatBytes(up.speed)}/s` : ''}` : up.phase === 'convert' ? `${(up.progress || 0).toFixed(1)}%${up.speed ? ` · ${up.speed}x` : ''}` : ''}</span>
        </div>
        <Progress percent={Math.round(pct)} showInfo={false} status={up.phase === 'error' ? 'exception' : up.phase === 'done' ? 'success' : 'active'} />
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
          <Button type="text" title="Tirar" onClick={() => setVideo(null)} icon={<X size={15} />} />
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
    <Button size="small" loading={!!busy} onClick={run} title="Procura no OpenSubtitles uma feita para este ficheiro (hash) ou do mesmo release, confirma-a contra a voz e troca" icon={<Search size={14} />}>
      {busy || 'Procurar uma que bata certo'}
    </Button>
  );
}

/** gerar a legenda com o Whisper (contentor movies-whisper): na língua falada ou traduzida para inglês ou português */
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
      <Button size="small" loading={!!busy} onClick={run} title="O Whisper ouve o filme e escreve a legenda (demora uns minutos com gráfica NVIDIA; muito mais só com o processador). Nunca substitui uma legenda a sério na mesma língua." icon={<AudioLines size={14} />}>
        {busy || 'Gerar com o Whisper'}
      </Button>
      {!busy && (
        <Select size="small" value={task} onChange={setTask} title="Língua da legenda gerada"
          options={[{ value: 'transcribe', label: 'Whisper: na língua falada' }, { value: 'translate', label: 'Whisper: traduzida para inglês' }, { value: 'pt', label: 'Whisper: traduzida para português' }]} />
      )}
    </>
  );
}
