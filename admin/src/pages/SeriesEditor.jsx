import { useEffect, useRef, useState } from 'react';
import { Save, Trash2, Pencil, Captions, Eye, RefreshCw, Wand2, X, VolumeX, Clapperboard, HardDrive, ArrowRightLeft, Network, TriangleAlert } from 'lucide-react';
import { useConvertJobs, isMp4, ConvertState, cancelJob, confirmReconvert, CompatBadge, needsFix, fixCompat } from '../components/Convert.jsx';
import { api, imageUrl, epCode, timeAgo, formatBytes } from '../api.js';
import { Alert, App, Button, Card, Checkbox, Input, Segmented, Select, Spin, Tag, Tooltip } from 'antd';
import { Poster } from '../components/ui.jsx';
import { AForm, AField as Field } from '../components/AntdForm.jsx';
import { langOptions, langName } from '../lang.jsx';

/** toast/confirm com a mesma forma de ui.jsx, mas do Ant Design (os helpers de Convert.jsx recebem-nos) */
function useAntdFeedback() {
  const { modal } = App.useApp();
  const toast = useToast();
  const confirm = ({ title, message: content, confirmLabel, danger }) => modal.confirm({ title, content, okText: confirmLabel || 'Confirmar', cancelText: 'Cancelar', okButtonProps: { danger: !!danger } });
  return { toast, confirm };
}
import ImdbPicker from '../components/ImdbPicker.jsx';
import EditorPage from '../components/EditorPage.jsx';
import { useToast } from '../antd.jsx';
import DeleteModal from '../components/DeleteModal.jsx';
import BulkDeleteModal from '../components/BulkDeleteModal.jsx';
import MarkersEditor from '../components/MarkersEditor.jsx';
import { useRangeSelect, noTextSelect } from '../components/rangeSelect.js';

const episodesOf = (s) => (s?.seasons || []).flatMap((x) => x.episodes);
const initialLang = (s) => episodesOf(s).find((e) => e.lang_src === 'manual')?.lang || '';
// "Automática — Inglês (IMDb)": a língua que os episódios têm sem ser escolhida à mão
function autoSeriesLang(s) {
  const counts = {};
  for (const e of episodesOf(s)) if (e.lang && e.lang_src !== 'manual') counts[e.lang] = (counts[e.lang] || 0) + 1;
  const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0];
  return top ? `Automática — ${langName(top)}` : 'Automática (IMDb / Whisper)';
}

export default function SeriesEditor({ name, onClose, onChanged, onEditEpisode }) {
  const { toast, confirm } = useAntdFeedback();
  const [s, setS] = useState(null);
  const [form, setForm] = useState(null);
  const [season, setSeason] = useState(null);
  const [posterUrl, setPosterUrl] = useState('');
  const [showImdb, setShowImdb] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [bust, setBust] = useState(Date.now());
  const [sel, setSel] = useState(() => new Set()); // episódios escolhidos (ids)
  const [bulkDel, setBulkDel] = useState(false);
  const [marking, setMarking] = useState(null); // episódio a marcar intro/créditos
  const [disks, setDisks] = useState({});
  useEffect(() => { api('/admin/settings').then((x) => setDisks(x.disks || {})).catch(() => {}); }, []);
  const { byMedia, refresh: refreshJobs, jobs } = useConvertJobs();
  const doneCount = jobs.filter((j) => j.mediaId && j.state === 'done').length;
  const lastDone = useRef(null);
  useEffect(() => {
    // terminou uma conversão → recarrega (o episódio passa a .mp4)
    // (com um pequeno atraso: logo a seguir a API ainda está a analisar o ficheiro novo — som/vídeo)
    if (lastDone.current !== null && doneCount > lastDone.current) setTimeout(() => load().catch(() => {}), 1500);
    lastDone.current = doneCount;
    /* eslint-disable-next-line */
  }, [doneCount]);

  // deteção automática da intro/créditos desta temporada (fila de Tarefas); recarrega quando acabar
  async function detectSeason(ep) {
    try {
      const r = await api(`/admin/media/${ep.id}/markers/detect`, { method: 'POST', body: { scope: 'season' } });
      toast(`Deteção na fila (${r.episodes} episódio(s)) — vê o progresso em Tarefas`, 'info');
      const ids = new Set(r.jobs);
      const poll = async () => {
        const jobs = (await api('/admin/jobs').catch(() => [])).filter((j) => ids.has(j.id));
        if (jobs.some((j) => j.state === 'queued' || j.state === 'running')) return setTimeout(poll, 4000);
        jobs.forEach((j) => toast(j.state === 'error' ? j.error : `${j.label}: ${j.method || 'terminada'}`, j.state === 'error' ? 'error' : 'success'));
        load().catch(() => {});
      };
      setTimeout(poll, 4000);
    } catch (e) { toast(e.message, 'error'); }
  }

  // acertar o atraso/velocidade das legendas da temporada (fila das legendas); recarrega quando acabar
  async function alignSeason(eps) {
    try {
      const withSub = eps.filter((e) => e.has_subtitle);
      const r = await api('/admin/subtitles/align', { method: 'POST', body: { ids: withSub.map((e) => e.id), name: `${s?.name || name} T${season}` } });
      toast(`${r.queued} legenda(s) na fila — vê o progresso em Tarefas`, 'info');
      const poll = async () => {
        const j = (await api('/admin/jobs').catch(() => [])).find((x) => x.id === r.job);
        if (j && (j.state === 'queued' || j.state === 'running')) return setTimeout(poll, 5000);
        if (j) toast(j.state === 'error' ? j.error : `Legendas: ${j.method || 'terminado'}`, j.state === 'error' ? 'error' : 'success');
        load().catch(() => {});
      };
      setTimeout(poll, 5000);
    } catch (e) { toast(e.message, 'error'); }
  }

  const load = async () => {
    const d = await api(`/admin/series/${encodeURIComponent(name)}`);
    setS(d);
    // língua: a escolhida à mão (em algum episódio); vazio = automática (IMDb/Whisper)
    const manual = (d.seasons || []).flatMap((x) => x.episodes).find((e) => e.lang_src === 'manual')?.lang || '';
    setForm({ name: d.name, imdbid: d.imdbid || '', imdbrating: d.imdbrating || '', year: d.year || '', genre: d.genre || '', plot: d.plot || '', lang: manual });
    setSeason((cur) => (cur != null && d.seasons.some((x) => x.season === cur) ? cur : d.seasons[0]?.season));
  };

  useEffect(() => { load().catch((e) => toast(e.message, 'error')); /* eslint-disable-next-line */ }, [name]);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function save() {
    setSaving(true);
    try {
      const body = R ? { name: form.name, imdbrating: form.imdbrating, year: form.year, genre: form.genre, plot: form.plot } : { ...form };
      // a língua só vai se mudou (senão marcava todos os episódios como escolhidos à mão)
      if (!R && form.lang === initialLang(s)) delete body.lang;
      if (posterUrl) body.imageUrl = posterUrl;
      const r = await api(`/admin/series/${encodeURIComponent(name)}`, { method: 'PUT', body });
      toast(`Série atualizada (${r.updated} episódios)`);
      setPosterUrl('');
      setBust(Date.now());
      // série de outro servidor: a chave é rs.<servidor>.<nome>
      const newKey = R ? name.replace(/^(rs\.[a-f0-9]{8}\.).*$/, `$1${form.name}`) : form.name;
      onChanged(form.name !== (R ? s.name : name) ? newKey : undefined);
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
  // MP4 com som/vídeo que o browser não toca (os não-MP4 já são tratados por "Converter")
  const toFix = (list) => list.filter((e) => isMp4(e.ext) && needsFix(e.compat) && !busyJob(e));
  const seasonFix = toFix(current?.episodes || []);
  const allFix = toFix((s?.seasons || []).flatMap((x) => x.episodes));
  async function fix(list) {
    if (await fixCompat({ ids: list.map((e) => e.id) }, { confirm: list.length > 1 ? confirm : null, toast, count: list.length, what: 'episódio(s)' })) refreshJobs();
  }

  // legendas que a verificação acha dessincronizadas (ou de outra versão do vídeo)
  const desync = (e) => !!e.has_subtitle && (e.subtitle_sync === 'unsure' || e.subtitle_sync === 'mismatch');
  const DESYNC_LABEL = { unsure: 'Legenda dessincronizada?', mismatch: 'Legenda de outra versão?' };
  const allDesync = (s?.seasons || []).flatMap((x) => x.episodes).filter(desync);
  const [flash, setFlash] = useState(null);
  function goToEpisode(e) {
    setSeason(e.season);
    setFlash(e.id);
    setTimeout(() => document.getElementById(`ep-${e.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 60);
    setTimeout(() => setFlash((f) => (f === e.id ? null : f)), 2500);
  }

  // seleção (checkboxes): os escolhidos podem estar em várias temporadas
  const R = !!s?.remote; // série de outro servidor do APIMesh
  const allEps = (s?.seasons || []).flatMap((x) => x.episodes);
  const chosen = allEps.filter((e) => sel.has(e.id));
  const seasonIds = (current?.episodes || []).map((e) => e.id);
  const seasonAll = seasonIds.length > 0 && seasonIds.every((x) => sel.has(x));
  // clique marca um; Shift/Ctrl + clique marca o intervalo desde o último
  const pickEp = useRangeSelect(allEps.map((e) => e.id), setSel);
  const toggleSel = (eid, ev) => pickEp(eid, ev);
  const toggleSeason = () => setSel((cur) => { const n = new Set(cur); seasonIds.forEach((x) => (seasonAll ? n.delete(x) : n.add(x))); return n; });
  const selAllSeries = () => setSel(new Set(allEps.map((e) => e.id)));
  useEffect(() => { // episódios que deixaram de existir saem da seleção
    if (!s) return;
    const ids = new Set(allEps.map((e) => e.id));
    setSel((cur) => (([...cur].every((x) => ids.has(x))) ? cur : new Set([...cur].filter((x) => ids.has(x)))));
    // eslint-disable-next-line
  }, [s]);
  async function moveChosen(disk) {
    if (!disk || !chosen.length) return;
    const list = chosen.filter((e) => e.disk !== disk && !busyJob(e));
    if (!list.length) { toast(`Já estão todos no disco ${disk}`, 'info'); return; }
    if (!(await confirm({
      title: `Mover ${list.length} episódio(s) para "${disk}"?`,
      message: `Os ficheiros passam para ${disks[disk]}. Entre discos diferentes são copiados um a um (fila de cópias) e só depois apagados do disco antigo.`,
      confirmLabel: 'Mover',
    }))) return;
    try {
      const r = await api('/admin/media/move', { method: 'POST', body: { ids: list.map((e) => e.id), disk } });
      toast(`${r.started} episódio(s) a mover para ${disk}${r.skipped.length ? ` · ${r.skipped.length} ignorado(s): ${r.skipped[0].error}` : ''}`, r.started ? 'success' : 'error');
      setSel(new Set());
      load();
    } catch (e) { toast(e.message, 'error'); }
  }
  const chosenConvert = chosen.filter((e) => !isMp4(e.ext) && !busyJob(e));
  const chosenReconvert = chosen.filter((e) => isMp4(e.ext) && !busyJob(e));
  const chosenFix = toFix(chosen);
  async function convert(list, force = false) {
    if (force && !(await confirmReconvert(confirm, list.length))) return;
    try {
      const r = await api('/admin/media/convert', { method: 'POST', body: { ids: list.map((e) => e.id), force } });
      toast(`${r.queued} episódio(s) na fila de conversão${r.skipped.length ? ` · ${r.skipped.length} ignorado(s): ${r.skipped[0].error}` : ''}`);
      refreshJobs();
    } catch (e) { toast(e.message, 'error'); }
  }

  return (
    <EditorPage
      onBack={onClose}
      title={s?.name || name}
      sub={s ? `Série · ${R ? `do servidor ${s.peer_name} (APIMesh) · ` : ''}${s.seasons.length} temporada(s) · ${s.episodes} episódio(s)` : ''}
      footer={form && (
        <div className="editor-foot">
          {R ? <span className="small muted mr-auto"><Network size={13} /> Alterações gravadas em {s.peer_name}</span>
            : <Button danger type="text" className="mr-auto" onClick={() => setDeleting(true)} icon={<Trash2 size={15} />}>Apagar série</Button>}
          <Button onClick={onClose}>Fechar</Button>
          <Button type="primary" loading={saving} disabled={!form.name} onClick={save} icon={<Save size={16} />}>Guardar série</Button>
        </div>
      )}
    >
      {!s || !form ? <div className="loading-block"><Spin /></div> : (
        <div className="editor">
          <aside className="editor-side">
            <div className="editor-poster"><Poster src={posterUrl || (s.cover_id ? imageUrl(s.cover_id, bust) : null)} alt={s.name} /></div>
            <div className="btn-col">
              <Button size="small" onClick={() => setShowImdb((v) => !v)} icon={<RefreshCw size={14} />}>Procurar no IMDb</Button>
              <Input size="small" placeholder="ou URL do poster" value={posterUrl} onChange={(e) => setPosterUrl(e.target.value)} allowClear />
            </div>
            <p className="small muted">{R ? `As alterações aplicam-se a todos os episódios desta série em ${s.peer_name}.` : "As alterações aqui aplicam-se a todos os episódios (e renomeiam os ficheiros se mudares o nome)."}</p>
          </aside>

          <div className="editor-main">
            {showImdb && <Card className="mb"><ImdbPicker initialQuery={form.name} type="series" selectedId={form.imdbid} onPick={pick} /></Card>}
            <AForm><div className="form-grid cols-4">
              <Field label="Nome da série" span={2}><Input value={form.name} onChange={set('name')} /></Field>
              <Field label="IMDb ID"><Input value={form.imdbid} onChange={set('imdbid')} disabled={R} title={R ? 'Só o dono pode mudar (renomeia ficheiros)' : undefined} /></Field>
              <Field label="Rating"><Input value={form.imdbrating} onChange={set('imdbrating')} /></Field>
              <Field label="Ano"><Input value={form.year} onChange={set('year')} /></Field>
              {!R && (
                <Field label="Língua original">
                  <Select
                    style={{ width: '100%' }} value={form.lang} onChange={(v) => setForm((f) => ({ ...f, lang: v || '' }))} showSearch optionFilterProp="search" popupMatchSelectWidth={false}
                    options={langOptions({ auto: autoSeriesLang(s) })}
                  />
                </Field>
              )}
              <Field label="Géneros" span={R ? 3 : 2}><Input value={form.genre} onChange={set('genre')} /></Field>
              <Field label="Sinopse" span={4}><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} value={form.plot} onChange={set('plot')} /></Field>
            </div></AForm>

            {!R && <div className="series-size small">
              <HardDrive size={14} /> A série toda ocupa <b>{s.size ? formatBytes(s.size) : '—'}</b>
              <span className="muted"> · {s.episodes} episódio(s){current?.size ? ` · temporada ${season}: ${formatBytes(current.size)}` : ''}</span>
            </div>}
            <div className="seg-scroll season-seg">
              <Segmented value={season} onChange={setSeason}
                options={s.seasons.map((x) => ({ value: x.season, title: x.size ? formatBytes(x.size) : undefined, label: <span className="seg-label">Temporada {x.season}<Tag className="seg-tag">{x.episodes.length}</Tag>{x.episodes.some(desync) && <Tooltip title={`${x.episodes.filter(desync).length} episódio(s) com a legenda dessincronizada`}><Tag color="warning" className="seg-tag antd-tag-icon"><TriangleAlert size={11} />{x.episodes.filter(desync).length}</Tag></Tooltip>}</span> }))} />
            </div>
            {allDesync.length > 0 && (
              <div className="convert-block convert-bar desync-bar">
                <span className="small"><TriangleAlert size={14} className="warn-ic" /> <b>{allDesync.length}</b> episódio(s) com a legenda talvez dessincronizada (ou de outra versão do vídeo). Clica para ir ao episódio:</span>
                <div className="desync-eps">
                  {allDesync.map((e) => (
                    <Tooltip key={e.id} title={DESYNC_LABEL[e.subtitle_sync]}>
                      <Tag color="warning" className="desync-ep mono" onClick={() => goToEpisode(e)}>{epCode(e.season, e.episode)}</Tag>
                    </Tooltip>
                  ))}
                </div>
              </div>
            )}
            {!R && current?.episodes?.length > 0 && (() => {
              const auto = current.episodes.filter((e) => e.markers_src === 'auto').length;
              const manual = current.episodes.filter((e) => e.markers_src === 'manual' || (!e.markers_src && (e.intro_start != null || e.credits_len != null))).length;
              return (
                <div className="convert-block convert-bar">
                  <span className="small"><Clapperboard size={14} /> Intro e créditos da temporada {season}: <b>{auto}</b> detetado(s) automaticamente · <b>{manual}</b> marcado(s) à mão · <b>{current.episodes.length - auto - manual}</b> sem marcas.</span>
                  <div className="row-actions">
                    <Button size="small" onClick={() => detectSeason(current.episodes[0])} title="Compara o som e a imagem dos episódios (corre em Tarefas; as marcas feitas à mão ficam)" icon={<Wand2 size={14} />}>Detetar automaticamente</Button>
                    {current.episodes.some((e) => e.has_subtitle) && (
                      <Button size="small" onClick={() => alignSeason(current.episodes)} title="Compara as frases das legendas com a voz de cada episódio e corrige o atraso/velocidade (corre em Tarefas)" icon={<Captions size={14} />}>Acertar legendas</Button>
                    )}
                  </div>
                </div>
              );
            })()}
            {R && (
              <Alert className="mesh-edit-note" type="info" showIcon icon={<Network size={15} />}
                title={<>Série de <b>{s.peer_name}</b> (APIMesh). Podes mudar a informação, a capa, as legendas e a intro/créditos dos episódios. Apagar, converter e mover ficam com o dono.</>} />
            )}
            {!R && (toConvert.length > 0 || allToConvert.length > 0) && (
              <div className="convert-block convert-bar">
                <span className="small"><b>{allToConvert.length}</b> episódio(s) não estão em MP4 (o browser e as apps podem não os tocar). A conversão é feita na biblioteca, pela fila.</span>
                <div className="row-actions">
                  {toConvert.length > 0 && <Button size="small" type="primary" onClick={() => convert(toConvert)} icon={<Wand2 size={14} />}>Converter temporada {season} ({toConvert.length})</Button>}
                  {allToConvert.length > toConvert.length && <Button size="small" onClick={() => convert(allToConvert)} icon={<Wand2 size={14} />}>Converter todos ({allToConvert.length})</Button>}
                </div>
              </div>
            )}
            {!R && allFix.length > 0 && (
              <div className="convert-block convert-bar">
                <span className="small"><VolumeX size={14} /> <b>{allFix.length}</b> episódio(s) tocam <b>sem som</b> ou com vídeo que o browser não mostra (ex.: áudio AC3/DTS). A correção converte só o que falha, pela fila, um de cada vez.</span>
                <div className="row-actions">
                  {seasonFix.length > 0 && <Button size="small" type="primary" onClick={() => fix(seasonFix)} icon={<Wand2 size={14} />}>Corrigir temporada {season} ({seasonFix.length})</Button>}
                  {allFix.length > seasonFix.length && <Button size="small" onClick={() => fix(allFix)} icon={<Wand2 size={14} />}>Corrigir todos ({allFix.length})</Button>}
                </div>
              </div>
            )}
            {!R && <AutoSubs s={s} season={season} onStarted={() => setTimeout(load, 15000)} />}
            {!R && seasonMp4.length > 1 && (
              <div className="reconvert reconvert-season">
                <Button size="small" onClick={() => convert(seasonMp4, true)} title="Volta a codificar com as definições atuais do ffmpeg" icon={<RefreshCw size={14} />}>Reconverter temporada {season} ({seasonMp4.length})</Button>
              </div>
            )}
            {!R && <div className={`ep-selbar ${chosen.length ? 'on' : ''}`}>
              <Tooltip title={seasonAll ? 'Tirar a temporada da seleção' : 'Selecionar todos os episódios desta temporada'}>
                <Checkbox checked={seasonAll} indeterminate={!seasonAll && seasonIds.some((x) => sel.has(x))} onChange={toggleSeason}><span className="small">Selecionar todos (T{season})</span></Checkbox>
              </Tooltip>
              {s.seasons.length > 1 && chosen.length < allEps.length && <Button size="small" onClick={selAllSeries}>Toda a série ({allEps.length})</Button>}
              <span className="grow" />
              {chosen.length > 0 && (<>
                <span className="small"><b>{chosen.length}</b> escolhido(s)</span>
                {Object.keys(disks).length > 1 && (
                  <Select size="small" className="antd-w-200" value={null} placeholder={<span className="seg-label"><ArrowRightLeft size={13} />Mover para o disco…</span>}
                    onChange={moveChosen} popupMatchSelectWidth={false} title="Mover os ficheiros para outro disco"
                    options={Object.entries(disks).map(([k, v]) => ({ value: k, label: `${k} — ${v}` }))} />
                )}
                <Button size="small" type="primary" disabled={!chosenConvert.length} onClick={() => convert(chosenConvert).then(() => setSel(new Set()))} title={chosenConvert.length ? 'Os que não estão em MP4 entram na fila' : 'Nenhum dos escolhidos precisa de conversão'} icon={<Wand2 size={14} />}>Converter ({chosenConvert.length})</Button>
                {chosenFix.length > 0 && <Button size="small" type="primary" onClick={() => fix(chosenFix).then(() => setSel(new Set()))} icon={<VolumeX size={14} />}>Corrigir ({chosenFix.length})</Button>}
                {chosenReconvert.length > 0 && <Button size="small" onClick={() => convert(chosenReconvert, true).then(() => setSel(new Set()))} icon={<RefreshCw size={14} />}>Reconverter ({chosenReconvert.length})</Button>}
                <Button size="small" danger onClick={() => setBulkDel(true)} icon={<Trash2 size={14} />}>Apagar ({chosen.length})</Button>
                <Button size="small" type="text" title="Limpar seleção" onClick={() => setSel(new Set())} icon={<X size={14} />} />
              </>)}
            </div>}
            <div className="ep-list">
              {current?.episodes.map((e) => (
                <div key={e.id} id={`ep-${e.id}`} className={`ep-item ${sel.has(e.id) ? 'selected' : ''} ${desync(e) ? 'desync' : ''} ${flash === e.id ? 'flash' : ''}`} onMouseDown={noTextSelect}>
                  {!R && <Checkbox className="ep-cb" checked={sel.has(e.id)} onChange={(ev) => toggleSel(e.id, ev.nativeEvent)} title="Shift ou Ctrl + clique: seleciona o intervalo" aria-label={`Selecionar ${epCode(e.season, e.episode)}`} />}
                  <span className="mono ep-code">{epCode(e.season, e.episode)}</span>
                  <span className="grow small muted">
                    {isMp4(e.ext) ? '.mp4' : <Tag color="warning" className="antd-mb-0">.{e.ext}</Tag>} · <b className="ep-size">{R ? '' : e.size ? formatBytes(e.size) : 'sem ficheiro'}</b>{R ? '' : ' · '}{e.disk} · {timeAgo(e.creation_date)}
                    {desync(e) && <>{' '}<Tag color="warning" className="antd-tag-icon antd-mb-0" title="A verificação comparou as frases da legenda com a voz do episódio e não bateram certo. Abre o episódio (lápis) para acertar ou trocar a legenda."><TriangleAlert size={11} />{DESYNC_LABEL[e.subtitle_sync]}</Tag></>}
                    {' '}<CompatBadge compat={e.compat} variant="tag" />
                    <ConvertState job={byMedia[e.id]} onCancel={() => cancelJob(byMedia[e.id].id, toast).then(refreshJobs)} />
                  </span>
                  {!R && !busyJob(e) && isMp4(e.ext) && needsFix(e.compat) && <Button size="small" type="text" onClick={() => fix([e])} title="Corrigir o som/vídeo para o browser (só o que falha)" icon={<VolumeX size={15} />} />}
                  {!R && !busyJob(e) && (isMp4(e.ext)
                    ? <Button size="small" type="text" onClick={() => convert([e], true)} title="Reconverter com as definições atuais do ffmpeg" icon={<RefreshCw size={15} />} />
                    : <Button size="small" type="text" onClick={() => convert([e])} title="Converter para MP4" icon={<Wand2 size={15} />} />)}
                  {e.has_subtitle ? <span className={`badge ${e.subtitle_sync === 'unsure' || e.subtitle_sync === 'mismatch' ? 'warn' : ''}`} title={`Legenda${{ ok: ' · sincronização verificada', auto: ' · acertada automaticamente', manual: ' · acertada à mão', unsure: ' · sincronização por confirmar', mismatch: ' · parece de outra versão', few: ' · poucas frases para verificar' }[e.subtitle_sync] || ''}`}><Captions size={12} /></span> : <span className="badge dim" title="Sem legenda"><Captions size={12} /></span>}
                  <span className="badge" title="Visualizações"><Eye size={12} />{e.hits}</span>
                  <Button size="small" type="text" className={e.intro_start != null || e.credits_len != null ? 'mk-has' : ''} icon={<Clapperboard size={15} />} onClick={() => setMarking(e)} title={e.intro_start != null || e.credits_len != null ? `Intro e créditos ${e.markers_src === 'auto' ? `detetados automaticamente (${Math.round((e.markers_conf || 0) * 100)}%)` : 'marcados'}${e.intro_start != null ? ` · intro ${Math.round(e.intro_start)}–${Math.round(e.intro_end)} s` : ''}${e.credits_len != null ? ` · créditos ${Math.round(e.credits_len)} s antes do fim` : ''}` : 'Marcar intro e créditos'} />
                  <Button size="small" type="text" onClick={() => onEditEpisode(e.id)} title="Editar episódio" icon={<Pencil size={15} />} />
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
      {marking && (
        <MarkersEditor media={{ ...marking, name: s?.name || marking.name }} siblings={allEps} remote={R} onClose={() => setMarking(null)} onSaved={() => load()} />
      )}
      {bulkDel && (
        <BulkDeleteModal
          selection={{ ids: chosen.map((e) => e.id), series: [] }}
          onClose={() => setBulkDel(false)}
          onDone={() => {
            setBulkDel(false);
            setSel(new Set());
            if (chosen.length >= allEps.length) onChanged(null);
            else { load(); onChanged(); }
          }}
        />
      )}
      <DeleteModal open={deleting} title="Apagar série" name={`${name} (todos os episódios)`} onClose={() => setDeleting(false)} onConfirm={removeSeries} />
    </EditorPage>
  );
}

const SUB_LANGS = [['por', 'Português'], ['pob', 'Português (BR)'], ['eng', 'Inglês'], ['spa', 'Espanhol'], ['fre', 'Francês'], ['ita', 'Italiano'], ['ger', 'Alemão']];

/** legendas online para os episódios sem legenda (temporada ou série), com o mesmo release em todos */
function AutoSubs({ s, season, onStarted }) {
  const { toast } = useAntdFeedback();
  const [open, setOpen] = useState(false);
  const [lang, setLang] = useState(() => localStorage.getItem('admin.autoSubsLang') || 'por');
  const [scope, setScope] = useState('season');
  const [overwrite, setOverwrite] = useState(false);
  const [busy, setBusy] = useState(false);
  const eps = s.seasons.filter((x) => scope === 'series' || x.season === season).flatMap((x) => x.episodes);
  const without = eps.filter((e) => !e.has_subtitle).length;
  const n = overwrite ? eps.length : without;
  const totalWithout = s.seasons.flatMap((x) => x.episodes).filter((e) => !e.has_subtitle).length;

  async function go() {
    setBusy(true);
    try {
      localStorage.setItem('admin.autoSubsLang', lang);
      const r = await api(`/admin/series/${encodeURIComponent(s.imdbid || s.name)}/subtitles`, {
        method: 'POST', body: { lang, season: scope === 'season' ? season : null, overwrite },
      });
      toast(`A procurar legendas em ${r.language} para ${r.queued} episódio(s) — vê o progresso em Tarefas`);
      setOpen(false);
      onStarted?.();
    } catch (e) { toast(e.message, 'error'); } finally { setBusy(false); }
  }

  if (!open) {
    return (
      <div className="reconvert reconvert-season">
        <Button size="small" onClick={() => setOpen(true)} title="Procura no OpenSubtitles a legenda de cada episódio, na língua que escolheres" icon={<Captions size={14} />}>
          Legendas automáticas{totalWithout ? ` (${totalWithout} sem legenda)` : ''}
        </Button>
      </div>
    );
  }
  return (
    <div className="convert-block autosubs">
      <div className="autosubs-row">
        <Captions size={15} />
        <b className="small">Legendas automáticas</b>
        <Select size="small" className="antd-w-160" value={lang} onChange={setLang} options={SUB_LANGS.map(([value, label]) => ({ value, label }))} />
        <Select size="small" className="antd-w-160" value={scope} onChange={setScope} options={[{ value: 'season', label: `Temporada ${season}` }, { value: 'series', label: 'Série toda' }]} />
        <Checkbox checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)}><span className="small">substituir as que já têm</span></Checkbox>
        <span className="grow" />
        <Button size="small" onClick={() => setOpen(false)}>Cancelar</Button>
        <Button size="small" type="primary" onClick={go} loading={busy} disabled={!n} icon={<Wand2 size={14} />}>Procurar ({n})</Button>
      </div>
      <p className="small muted">Usa a legenda mais descarregada de cada episódio e tenta que sejam todas do <b>mesmo release</b> (ex.: WEB-DL do mesmo grupo), para os tempos baterem certo. Depois de acertares um episódio em “Sincronizar legenda”, os outros costumam estar iguais.</p>
    </div>
  );
}
