import { useCallback, useEffect, useRef, useState } from 'react';
import { useRangeSelect, noTextSelect } from '../components/rangeSelect.js';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Film, Tv, Plus, Captions, Star, Eye, Clapperboard, LayoutGrid, Rows3, Trash2, Pencil, X, Network, HardDrive, Layers, RefreshCw, Wand2, ArrowRightLeft, VolumeX, ListFilter, Lock, FileWarning } from 'lucide-react';
import { api, imageUrl, timeAgo, formatBytes } from '../api.js';
import { Alert, App, Button, Card, Input, Modal, Segmented, Select, Spin, Tag } from 'antd';
import { Empty, Poster } from '../components/ui.jsx';
import { useConfirm } from '../antd.jsx';
import ResponsiveTable from '../components/ResponsiveTable.jsx';
import { useConvertJobs, isMp4, ConvertState, cancelJob, confirmReconvert, CompatBadge, needsFix, fixCompat } from '../components/Convert.jsx';
import BulkDeleteModal from '../components/BulkDeleteModal.jsx';
import ImdbBulkModal from '../components/ImdbBulkModal.jsx';
import CompatPending from '../components/CompatPending.jsx';
import LibraryStats, { ISSUE_INFO } from '../components/LibraryStats.jsx';
import { LangTag, AudioLangs, langOptions, langName, Flag } from '../lang.jsx';

// filtros da biblioteca guardados no browser: ao voltar de editar (ou noutro dia) fica tudo como estava
const FILTERS_KEY = 'movies.admin.libfilters';
const SCROLL_KEY = 'movies.admin.libscroll';
const savedFilters = () => { try { return JSON.parse(localStorage.getItem(FILTERS_KEY) || '{}') || {}; } catch { return {}; } };

// texto do tooltip da bandeira: as línguas do áudio do ficheiro (ex.: dobrado em português)
function audioNote(audio) {
  const list = [...new Set(String(audio || '').split(',').filter(Boolean))];
  return list.length ? `· áudio: ${list.map(langName).join(', ')}` : null;
}

export default function Library() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const [saved] = useState(savedFilters);
  const tabParam = params.get('tab') || saved.tab;
  const tab = tabParam === 'series' ? 'series' : 'movies';
  const [q, setQ] = useState(() => params.get('q') ?? (params.get('tab') && params.get('tab') !== saved.tab ? '' : saved.q || ''));
  const [sort, setSort] = useState(saved.sort || 'recent');
  // a lista guarda o separador a que pertence: ao trocar Filmes ↔ Séries nunca se mostra a do outro
  // (as chaves dos filmes não servem para as séries e o React queixava-se de chaves repetidas)
  const [loaded, setLoaded] = useState(null);
  const items = loaded && loaded.tab === tab ? loaded.list : null;
  const loadSeq = useRef(0);
  const [bust, setBust] = useState(Date.now());
  const [view, setView] = useState(() => { try { return localStorage.getItem('movies.admin.libview') || 'grid'; } catch { return 'grid'; } });
  const [selected, setSelected] = useState(new Set());
  const [deleting, setDeleting] = useState(null);
  const [source, setSource] = useState(() => { try { return localStorage.getItem('movies.admin.libsource') || 'local'; } catch { return 'local'; } });
  const [remoteInfo, setRemoteInfo] = useState(null);
  const [bulkImdb, setBulkImdb] = useState(false);
  // compatibilidade com o browser (sem som, vídeo que não toca…) — ver api/src/lib/compat.js
  const [compat, setCompat] = useState(null);
  const [showPending, setShowPending] = useState(false);
  const [onlyBad, setOnlyBad] = useState(!!saved.onlyBad);
  // filtro por problema, escolhido no resumo do topo (sem legenda, sem poster, sem som…)
  const [issue, setIssue] = useState(() => { const u = params.get('issue'); return ISSUE_INFO[u] ? u : ISSUE_INFO[saved.issue] ? saved.issue : null; });
  const [statsKey, setStatsKey] = useState(0);
  // filtro por língua original (bandeiras do resumo ou a lista da barra); "none" = sem língua
  const [lang, setLang] = useState(() => saved.lang || null);
  // "Ver só estes" (não tocam no browser): o botão está no aviso, que desaparece quando já não há nenhum →
  // o filtro ficava preso (guardado no browser) e escondia todos os filmes e séries
  useEffect(() => { if (onlyBad && compat && !compat.fixable) setOnlyBad(false); }, [onlyBad, compat]);
  useEffect(() => { try { localStorage.setItem(FILTERS_KEY, JSON.stringify({ tab, q, sort, onlyBad, issue, lang })); } catch { /* */ } }, [tab, q, sort, onlyBad, issue, lang]);
  // abrir um título / série / novo: guarda onde se estava na lista, para voltar ao mesmo sítio
  const go = (to) => { try { sessionStorage.setItem(SCROLL_KEY, String(window.scrollY)); } catch { /* */ } navigate(to); };
  const setEditing = (id) => go(id === 'new' ? `/biblioteca/novo?tipo=${tab}` : `/biblioteca/editar/${id}`);
  const setSeries = (name) => go(`/biblioteca/serie/${encodeURIComponent(name)}`);
  const loadCompat = useCallback(() => api('/admin/compat').then(setCompat).catch(() => {}), []);
  const { message } = App.useApp();
  // os ajudantes de Convert.jsx recebem toast(msg, tipo)
  const toast = useCallback((m, kind) => (kind === 'error' ? message.error(m) : kind === 'info' ? message.info(m) : message.success(m)), [message]);
  const { byMedia, refresh: refreshJobs, jobs } = useConvertJobs();
  // quando uma conversão termina, a lista volta a carregar (a extensão passa a .mp4)
  const doneCount = jobs.filter((j) => j.mediaId && j.state === 'done').length;
  const changeSource = (v) => { setSource(v); setSelected(new Set()); try { localStorage.setItem('movies.admin.libsource', v); } catch { /* */ } };

  const changeView = (v) => { setView(v); setSelected(new Set()); try { localStorage.setItem('movies.admin.libview', v); } catch { /* */ } };
  // títulos da rede: abre o editor se o dono deixar editar, senão só a informação
  const openRemote = (it, type) => {
    if (it.editable) { if (type === 'series') setSeries(it.key); else setEditing(it.id); } else setRemoteInfo({ ...it, type });
  };
  const keyOf = (it) => (it.remote ? `r:${it.id || it.key}` : tab === 'movies' ? it.id : it.name);
  const localItems = (items || []).filter((it) => !it.remote);
  // clique marca um; Shift/Ctrl + clique marca o intervalo desde o último
  const pick = useRangeSelect(localItems.map(keyOf), setSelected);
  const toggle = (k, e) => pick(k, e);
  const allSelected = localItems.length > 0 && localItems.every((it) => selected.has(keyOf(it)));
  const toggleAll = () => setSelected(allSelected ? new Set() : new Set(localItems.map(keyOf)));
  const askDelete = () => setDeleting(tab === 'movies' ? { ids: [...selected], series: [] } : { ids: [], series: [...selected] });

  // silent = recarrega sem o spinner (ex.: enquanto a análise de som/vídeo avança)
  const load = useCallback(async (silent = false) => {
    const seq = ++loadSeq.current;
    const setItems = (list) => { if (seq === loadSeq.current) setLoaded({ tab, list }); };
    if (silent !== true) setLoaded(null);
    const qs = new URLSearchParams({ sort });
    if (q) qs.set('q', q);
    const getLocal = async () => {
      if (tab === 'movies') {
        const lq = new URLSearchParams(qs);
        lq.set('type', 'movies');
        lq.set('limit', '500');
        if (onlyBad) lq.set('compat', 'bad');
        if (issue) lq.set('issue', issue);
        if (lang) lq.set('lang', lang);
        return (await api(`/admin/media?${lq}`)).items;
      }
      const sq = new URLSearchParams(qs);
      if (issue) sq.set('issue', issue);
      if (lang) sq.set('lang', lang);
      const list = await api(`/admin/series?${sq}`);
      return onlyBad ? list.filter((s) => s.compat_bad > 0) : list;
    };
    const getNetwork = () => api(`/admin/mesh/library?${new URLSearchParams({ ...Object.fromEntries(qs), type: tab })}`).catch(() => []);
    if (source === 'network') return setItems(await getNetwork());
    if (source === 'all') {
      const [l, n] = await Promise.all([getLocal(), getNetwork()]);
      return setItems([...l, ...n]);
    }
    setItems(await getLocal());
  }, [tab, q, sort, source, onlyBad, issue, lang]);

  useEffect(() => {
    const id = setTimeout(load, q ? 250 : 0);
    return () => clearTimeout(id);
  }, [load, q]);
  // de volta da edição: repõe a posição na lista quando ela acabar de carregar
  useEffect(() => {
    if (!items) return;
    let y = null;
    try { y = sessionStorage.getItem(SCROLL_KEY); sessionStorage.removeItem(SCROLL_KEY); } catch { /* */ }
    if (y != null) requestAnimationFrame(() => window.scrollTo(0, Number(y) || 0));
  }, [items]);

  // tamanhos que os discos ainda não devolveram (sem "size"): volta a pedir em silêncio, até 5 vezes
  const sizeTries = useRef(0);
  useEffect(() => { sizeTries.current = 0; }, [load]);
  useEffect(() => {
    if (!items || sizeTries.current >= 5) return;
    if (!items.some((it) => !it.remote && !('size' in it))) return;
    const id = setTimeout(() => { sizeTries.current += 1; load(true); }, 4000);
    return () => clearTimeout(id);
  }, [items, load]);

  const lastDone = useRef(null);
  useEffect(() => {
    if (lastDone.current !== null && doneCount > lastDone.current) setTimeout(() => { load(); loadCompat(); setStatsKey((k) => k + 1); }, 1500);
    lastDone.current = doneCount;
    /* eslint-disable-next-line */
  }, [doneCount]);
  useEffect(() => { loadCompat(); }, [loadCompat]);
  useEffect(() => { // enquanto a análise corre, atualiza as contagens de 10 em 10 s
    if (!compat?.pending) return undefined;
    const t = setInterval(() => document.visibilityState === 'visible' && loadCompat(), 10000);
    return () => clearInterval(t);
  }, [compat?.pending, loadCompat]);
  // a análise avançou → as etiquetas "Sem som" / "Vídeo" aparecem na lista sem recarregar a página
  const lastPending = useRef(null);
  useEffect(() => {
    const p = compat?.pending;
    if (p == null) return;
    if (lastPending.current != null && p < lastPending.current) load(true);
    lastPending.current = p;
    /* eslint-disable-next-line */
  }, [compat?.pending]);

  // tudo o que falta são ficheiros inacessíveis: já não está a analisar, está à espera
  const stuck = !!compat && compat.pending > 0 && compat.skipped >= compat.pending && !compat.scanning;
  const confirm = useConfirm();
  const selFree = tab === 'movies' ? localItems.filter((it) => selected.has(keyOf(it)) && !['queued', 'running'].includes(byMedia[it.id]?.state)) : [];
  const selectedToConvert = selFree.filter((it) => !isMp4(it.ext));
  const selectedMp4 = selFree.filter((it) => isMp4(it.ext));
  const selectedFix = selFree.filter((it) => needsFix(it.compat));
  const selectedSeriesFix = tab === 'series' ? localItems.filter((it) => selected.has(keyOf(it)) && it.compat_bad > 0) : [];
  async function fixSelected() {
    const body = tab === 'movies' ? { ids: selectedFix.map((it) => it.id) } : { series: selectedSeriesFix.map((it) => it.name) };
    const count = tab === 'movies' ? selectedFix.length : selectedSeriesFix.reduce((n, s) => n + s.compat_bad, 0);
    if (await fixCompat(body, { confirm, toast, count, what: tab === 'movies' ? 'filme(s)' : 'episódio(s)' })) refreshJobs();
  }
  async function fixAll() {
    if (await fixCompat({ all: true }, { confirm, toast, count: compat?.fixable, what: 'ficheiro(s) da biblioteca' })) refreshJobs();
  }
  // mover filmes selecionados para outro disco
  const [disks, setDisks] = useState({});
  useEffect(() => { api('/admin/settings').then((x) => setDisks(x.disks || {})).catch(() => {}); }, []);
  // filmes livres, ou séries escolhidas (movem-se todos os episódios)
  const selectedMovable = tab === 'movies' ? selFree : localItems.filter((it) => selected.has(keyOf(it)));
  async function moveSelected(disk) {
    if (!disk || !selectedMovable.length) return;
    const isSeries = tab === 'series';
    const n = isSeries ? selectedMovable.length : selectedMovable.filter((it) => it.disk !== disk).length;
    if (!n) { toast(`Já estão todos no disco ${disk}`, 'info'); return; }
    const eps = isSeries ? selectedMovable.reduce((a, it) => a + (it.episodes || 0), 0) : 0;
    if (!(await confirm({
      title: isSeries ? `Mover ${n} série(s) (${eps} episódio(s)) para "${disk}"?` : `Mover ${n} filme(s) para "${disk}"?`,
      message: `Os ficheiros passam para ${disks[disk]}. No mesmo disco físico é instantâneo; entre discos diferentes é copiado (pela fila de cópias) e só depois apagado do disco antigo. A biblioteca só muda quando cada cópia acabar.${isSeries ? ' Os episódios que já estão nesse disco ficam como estão.' : ''}`,
      confirmLabel: 'Mover',
    }))) return;
    try {
      const body = isSeries ? { series: selectedMovable.map((it) => it.name), disk } : { ids: selectedMovable.map((it) => it.id), disk };
      const r = await api('/admin/media/move', { method: 'POST', body });
      const already = r.skipped.filter((x) => /já está neste disco/.test(x.error)).length;
      const other = r.skipped.filter((x) => !/já está neste disco/.test(x.error));
      toast(
        `${r.started} a mover para ${disk}${already ? ` · ${already} já lá estavam` : ''}${other.length ? ` · ${other.length} ignorado(s): ${other[0].name ? `${other[0].name} — ` : ''}${other[0].error}` : ''}`,
        r.started || already ? 'success' : 'error',
      );
      refreshJobs();
      setSelected(new Set());
    } catch (e) { toast(e.message, 'error'); }
  }

  async function convertSelected(force = false) {
    const list = force ? selectedMp4 : selectedToConvert;
    if (force && !(await confirmReconvert(confirm, list.length))) return;
    try {
      const r = await api('/admin/media/convert', { method: 'POST', body: { ids: list.map((it) => it.id), force } });
      toast(`${r.queued} na fila de conversão${r.skipped.length ? ` · ${r.skipped.length} ignorado(s)` : ''}`);
      refreshJobs();
    } catch (e) { toast(e.message, 'error'); }
  }

  const setTab = (t) => { setParams({ tab: t }); setQ(''); setSelected(new Set()); };
  const refresh = () => { setBust(Date.now()); load(); };
  // clique num problema do resumo: mostra só esses (no separador escolhido); outro clique no mesmo tira o filtro
  const pickIssue = (key, t) => {
    const off = issue === key && t === tab;
    setIssue(off ? null : key);
    setSelected(new Set());
    if (!off) {
      if (t !== tab) { setParams({ tab: t }); setQ(''); }
      if (source !== 'local') changeSource('local');
    }
  };

  // clique numa bandeira do resumo: só os títulos nessa língua (outro clique tira)
  const pickLang = (code, t) => {
    const off = lang === code && (!t || t === tab);
    setLang(off ? null : code);
    setSelected(new Set());
    if (!off) {
      if (t && t !== tab) { setParams({ tab: t }); setQ(''); }
      if (source !== 'local') changeSource('local');
    }
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Biblioteca</h1>
          <p className="muted">Tudo o que aparece no site. Edita metadados, posters, legendas e ficheiros.</p>
        </div>
        <div className="head-actions">
          <Button icon={<RefreshCw size={16} />} onClick={() => setBulkImdb(true)}>Atualizar do IMDb</Button>
          <Button type="primary" icon={<Plus size={16} />} onClick={() => setEditing('new')}>Adicionar manualmente</Button>
        </div>
      </div>

      <LibraryStats onIssue={pickIssue} activeIssue={issue} onLang={pickLang} activeLang={lang} tab={tab} reloadKey={statsKey} />

      <CompatPending open={showPending} onClose={() => setShowPending(false)} hasList={!!compat?.pendingList} expected={compat?.pending} onChanged={() => { loadCompat(); load(true); }} />
      {compat && (compat.fixable > 0 || compat.pending > 0) && (
        <Alert
          className="mb compat-alert"
          type={compat.fixable > 0 || stuck ? 'warning' : 'info'}
          showIcon
          icon={compat.fixable > 0 ? <VolumeX size={18} /> : stuck ? <FileWarning size={18} /> : <Spin size="small" />}
          title={(
            <span className="small">
              {compat.fixable > 0 && (<>
                <b>{compat.fixable} ficheiro(s) não tocam bem no browser</b>
                {' — '}
                {[
                  compat.audio > 0 && `${compat.audio} sem som (áudio AC3/DTS)`,
                  compat.video > 0 && `${compat.video} com vídeo incompatível`,
                  compat.container > 0 && `${compat.container} não são MP4`,
                ].filter(Boolean).join(' · ')}
                .{' '}
              </>)}
              {compat.pending > 0 && (
                <span className="muted">
                  {stuck
                    ? <>{compat.pending} título(s) por analisar: o ficheiro não está acessível (apagado, movido ou disco desligado). A análise volta a tentar de hora a hora.</>
                    : <>A analisar a biblioteca… faltam {compat.pending}.</>}
                  {' '}<Button type="link" size="small" className="link-inline" onClick={() => setShowPending(true)}>Ver quais</Button>
                </span>
              )}
            </span>
          )}
          action={compat.fixable > 0 && (
            <span className="row-actions">
              <Button size="small" type={onlyBad ? 'primary' : 'default'} icon={<ListFilter size={14} />} onClick={() => { setOnlyBad((v) => !v); setSelected(new Set()); }}>{onlyBad ? 'Mostrar tudo' : 'Ver só estes'}</Button>
              <Button size="small" type="primary" icon={<Wand2 size={14} />} onClick={fixAll}>Corrigir todos ({compat.fixable})</Button>
            </span>
          )}
        />
      )}

      <div className="antd-toolbar">
        <Segmented value={tab} onChange={setTab} options={[{ value: 'movies', label: 'Filmes', icon: <Film size={14} /> }, { value: 'series', label: 'Séries', icon: <Tv size={14} /> }]} />
        <Input.Search className="antd-w-280" allowClear placeholder={tab === 'movies' ? 'Procurar filme ou tt…' : 'Procurar série…'} value={q} onChange={(e) => setQ(e.target.value)} />
        <Select
          className="antd-w-160" value={sort} onChange={setSort}
          options={[
            { value: 'recent', label: 'Mais recentes' }, { value: 'name', label: 'Nome' }, { value: 'year', label: 'Ano' }, { value: 'hits', label: 'Mais vistos' },
            ...(tab === 'movies' ? [{ value: 'rating', label: 'Rating IMDb' }] : []),
          ]}
        />
        <Select
          className="antd-w-180 lang-select" value={lang || undefined} onChange={(v) => { setLang(v || null); setSelected(new Set()); }} allowClear
          placeholder={<span className="lang-option"><Flag code={null} />Língua</span>} showSearch popupMatchSelectWidth={false}
          optionFilterProp="search" title="Só os títulos nesta língua original"
          options={[...langOptions(), { value: 'none', search: 'sem língua', label: <span className="lang-option muted">Sem língua definida</span> }]}
        />
        <div className="seg-scroll">
          <Segmented value={source} onChange={changeSource} options={[{ value: 'local', label: 'Os meus', icon: <HardDrive size={14} /> }, { value: 'network', label: 'Rede', icon: <Network size={14} /> }, { value: 'all', label: 'Todos', icon: <Layers size={14} /> }]} />
        </div>
        <Segmented value={view} onChange={changeView} options={[{ value: 'grid', label: 'Posters', icon: <LayoutGrid size={14} /> }, { value: 'table', label: 'Tabela', icon: <Rows3 size={14} /> }]} />
        {onlyBad && (
          <Tag color="processing" closable onClose={(e) => { e.preventDefault(); setOnlyBad(false); }} className="antd-tag-icon libstats-filter">
            <ListFilter size={12} />Só os que não tocam no browser
          </Tag>
        )}
        {issue && (
          <Tag color="processing" closable onClose={(e) => { e.preventDefault(); setIssue(null); }} className="antd-tag-icon libstats-filter">
            <ListFilter size={12} />Só: {ISSUE_INFO[issue].label}{tab === 'series' ? ' (séries com episódios assim)' : ''}
          </Tag>
        )}
      </div>

      {selected.size > 0 && (
        <div className="bulkbar">
          <span><b>{selected.size}</b> {tab === 'movies' ? 'filme(s)' : 'série(s)'} selecionado(s)</span>
          {selectedMovable.length > 0 && Object.keys(disks).length > 1 && (
            <Select
              size="small" className="antd-w-200" value={null} placeholder={<span><ArrowRightLeft size={13} /> Mover para o disco…</span>}
              onChange={moveSelected} popupMatchSelectWidth={false} title="Mover os ficheiros para outro disco"
              options={Object.entries(disks).map(([k, v]) => ({ value: k, label: `${k} — ${v}` }))}
            />
          )}
          {(tab === 'movies' ? selectedFix.length : selectedSeriesFix.length) > 0 && <Button size="small" type="primary" icon={<VolumeX size={14} />} onClick={fixSelected} title="Converte só o que o browser não toca (ex.: o som), pela fila">Corrigir ({tab === 'movies' ? selectedFix.length : selectedSeriesFix.reduce((n, s) => n + s.compat_bad, 0)})</Button>}
          {selectedToConvert.length > 0 && <Button size="small" icon={<Wand2 size={14} />} onClick={() => convertSelected(false)}>Converter para MP4 ({selectedToConvert.length})</Button>}
          {selectedMp4.length > 0 && <Button size="small" icon={<RefreshCw size={14} />} onClick={() => convertSelected(true)} title="Volta a codificar com as definições atuais do ffmpeg">Reconverter ({selectedMp4.length})</Button>}
          <Button size="small" danger icon={<Trash2 size={14} />} onClick={askDelete}>Apagar selecionados</Button>
          <Button size="small" type="text" className="ml-auto" icon={<X size={14} />} onClick={() => setSelected(new Set())}>Limpar seleção</Button>
        </div>
      )}

      {!items ? (
        <div className="loading-block"><Spin /></div>
      ) : items.length === 0 ? (
        <Card>{source === 'network'
          ? <Empty icon={Network} title="Nada na rede">Liga-te a outros servidores em APIMesh para veres aqui o que eles têm.</Empty>
          : lang && !issue
            ? <Empty icon={ListFilter} title={lang === 'none' ? 'Nenhum título sem língua' : `Nenhum título em ${langName(lang)}`}><Button size="small" onClick={() => setLang(null)}>Tirar o filtro</Button></Empty>
          : onlyBad && !issue && !lang
            ? <Empty icon={ListFilter} title="Nenhum título com problemas no browser"><Button size="small" onClick={() => setOnlyBad(false)}>Mostrar tudo</Button></Empty>
          : issue
            ? <Empty icon={ListFilter} title={`Nenhum ${tab === 'movies' ? 'filme' : 'episódio'} com "${ISSUE_INFO[issue].label}"`}><Button size="small" onClick={() => setIssue(null)}>Tirar o filtro</Button></Empty>
            : <Empty icon={Clapperboard} title="Nada por aqui">Importa a partir de um torrent ou adiciona manualmente.</Empty>}</Card>
      ) : view === 'table' ? (
        <Card className="table-card">
          <ResponsiveTable
            rowKey={keyOf} size="middle" pagination={items.length > 100 ? { pageSize: 100, showSizeChanger: false } : false} dataSource={items}
            columns={libColumns({ tab, source, bust, byMedia, toast, refreshJobs, openRemote, setEditing, setSeries, setDeleting })}
            tableLayout="fixed" scroll={{ x: 1150 }}
            rowSelection={{
              columnWidth: 40,
              selectedRowKeys: [...selected],
              getCheckboxProps: (it) => ({ disabled: !!it.remote, title: 'Shift ou Ctrl + clique: seleciona o intervalo' }),
              onSelect: (it, _sel, _rows, e) => toggle(keyOf(it), e),
              onSelectAll: toggleAll,
            }}
            rowClassName={(it) => (it.remote ? 'row-remote antd-row-click' : 'antd-row-click')}
            onRow={(it) => ({
              onMouseDown: noTextSelect,
              onClick: (e) => {
                if (e.target.closest('button,input,a,.ant-checkbox-wrapper,.ant-table-row-expand-icon')) return;
                if (it.remote) openRemote(it, tab); else toggle(keyOf(it), e);
              },
            })}
          />
        </Card>
      ) : tab === 'movies' ? (
        <div className="poster-grid">
          {items.map((m) => m.remote ? <RemoteCard key={keyOf(m)} it={m} onOpen={() => openRemote(m, 'movies')} /> : (
            <button key={m.id} className="poster-card" onClick={() => setEditing(m.id)}>
              <div className="poster-wrap">
                <Poster src={m.has_image ? imageUrl(m.id, bust) : null} alt={m.name} />
                <div className="poster-badges">
                  {!isMp4(m.ext) && <span className="badge badge-warn" title="Não é MP4 — abre para converter">{String(m.ext).toUpperCase()}</span>}
                  <CompatBadge compat={m.compat} />
                  {['queued', 'running'].includes(byMedia[m.id]?.state) && <span className="badge badge-info" title="Conversão">{byMedia[m.id].state === 'queued' ? 'na fila' : `${Math.round(byMedia[m.id].progress || 0)}%`}</span>}
                  {m.has_subtitle && <span className="badge" title="Tem legenda"><Captions size={12} /></span>}
                  {m.hits > 0 && <span className="badge" title="Visualizações"><Eye size={12} />{m.hits}</span>}
                </div>
                {m.imdbrating && <span className="poster-rating"><Star size={11} fill="currentColor" />{m.imdbrating.split('/')[0]}</span>}
                {m.lang && <span className="poster-lang"><LangTag code={m.lang} src={m.lang_src} variant="badge" extra={audioNote(m.audio_langs)} /></span>}
              </div>
              <div className="poster-title ellipsis">{m.name}</div>
              <div className="poster-sub">{m.year || '—'} · {m.disk} · .{m.ext}</div>
            </button>
          ))}
        </div>
      ) : (
        <div className="poster-grid">
          {items.map((s) => s.remote ? <RemoteCard key={keyOf(s)} it={s} series onOpen={() => openRemote(s, 'series')} /> : (
            <button key={s.name} className="poster-card" onClick={() => setSeries(s.name)}>
              <div className="poster-wrap">
                <Poster src={s.cover_id ? imageUrl(s.cover_id, bust) : null} alt={s.name} />
                <div className="poster-badges">
                  {s.not_mp4 > 0 && <span className="badge badge-warn" title="Episódios que não são MP4">{s.not_mp4} por converter</span>}
                  {s.compat_audio > 0 && <span className="badge badge-warn" title="Episódios com áudio que o browser não toca (AC3/DTS) — abre a série para corrigir"><VolumeX size={12} />{s.compat_audio} sem som</span>}
                  <span className="badge">{s.seasons} T</span>
                  <span className="badge">{s.episodes} ep</span>
                </div>
                {s.imdbrating && <span className="poster-rating"><Star size={11} fill="currentColor" />{s.imdbrating.split('/')[0]}</span>}
                {s.lang && <span className="poster-lang"><LangTag code={s.lang} src={s.lang_manual ? 'manual' : null} variant="badge" extra={audioNote(s.audio_langs)} /></span>}
              </div>
              <div className="poster-title ellipsis">{s.name}</div>
              <div className="poster-sub">{s.year || '—'} · {s.hits} visualizações</div>
            </button>
          ))}
        </div>
      )}

      {deleting && (
        <BulkDeleteModal
          selection={deleting}
          onClose={() => setDeleting(null)}
          onDone={() => { setDeleting(null); setSelected(new Set()); refresh(); }}
        />
      )}
      {bulkImdb && <ImdbBulkModal onClose={() => setBulkImdb(false)} onDone={refresh} />}
      {remoteInfo && <RemoteInfo it={remoteInfo} onClose={() => setRemoteInfo(null)} />}
    </div>
  );
}

/** colunas da vista em tabela (filmes ou séries, locais ou da rede) */
function libColumns({ tab, source, bust, byMedia, toast, refreshJobs, openRemote, setEditing, setSeries, setDeleting }) {
  const isMovie = tab === 'movies';
  const thumb = (it) => (isMovie ? (it.has_image ? imageUrl(it.id, it.remote ? undefined : bust) : null) : (it.cover_id ? imageUrl(it.cover_id, it.remote ? undefined : bust) : null));
  return [
    { title: '', key: 'thumb', width: 56, mobile: true, mobileWidth: 52, render: (_, it) => <Poster src={thumb(it)} alt={it.name} className="poster-xs" /> },
    {
      title: isMovie ? 'Filme' : 'Série', key: 'name', mobile: true,
      render: (_, it) => (
        <>
          <b>{it.name}</b>{it.imdbrating && <span className="imdb-r small"> <Star size={11} fill="currentColor" />{String(it.imdbrating).split('/')[0]}</span>}
          {!it.remote && isMovie && !isMp4(it.ext) && <Tag color="warning" className="ext-tag" title="Não é MP4 — abre para converter">.{it.ext}</Tag>}
          {!it.remote && !isMovie && it.not_mp4 > 0 && <Tag color="warning" className="ext-tag" title="Episódios que não são MP4">{it.not_mp4} por converter</Tag>}
          {!it.remote && isMovie && <CompatBadge compat={it.compat} variant="tag" />}
          {!it.remote && !isMovie && it.compat_audio > 0 && <Tag color="warning" className="ext-tag antd-tag-icon" title="Episódios com áudio que o browser não toca (AC3/DTS) — abre a série para corrigir"><VolumeX size={12} />{it.compat_audio} sem som</Tag>}
          {!it.remote && isMovie && <ConvertState job={byMedia[it.id]} onCancel={() => cancelJob(byMedia[it.id].id, toast).then(refreshJobs)} />}
        </>
      ),
    },
    ...(source !== 'local' ? [{
      title: 'Origem', key: 'origin', width: 130,
      render: (_, it) => (it.remote ? <Tag color="blue" className="antd-tag-icon"><Network size={11} />{it.server}</Tag> : <Tag className="antd-tag-icon"><HardDrive size={11} />Local</Tag>),
    }] : []),
    { title: 'Ano', dataIndex: 'year', width: 70, render: (y) => y || '—' },
    {
      title: 'Língua', key: 'lang', width: 110,
      render: (_, it) => (it.remote ? <span className="muted">—</span> : (
        <span className="lang-cell">
          {it.lang ? <LangTag code={it.lang} src={it.lang_src || (it.lang_manual ? 'manual' : null)} /> : <span className="muted">—</span>}
          <AudioLangs value={it.audio_langs} />
        </span>
      )),
    },
    { title: 'IMDb', dataIndex: 'imdbid', width: 110, render: (v, it) => <span className="mono small">{v || (it.remote ? '—' : <span className="err">—</span>)}</span> },
    ...(isMovie ? [
      { title: 'Disco', dataIndex: 'disk', width: 90, render: (d, it) => (it.remote ? <span className="muted">—</span> : d) },
      { title: 'Legenda', dataIndex: 'has_subtitle', width: 80, render: (v) => (v ? <Captions size={15} className="ok" /> : <span className="muted">—</span>) },
    ] : [
      { title: 'Temporadas', dataIndex: 'seasons', width: 100 },
      { title: 'Episódios', dataIndex: 'episodes', width: 90 },
    ]),
    { title: 'Tamanho', dataIndex: 'size', width: 100, render: (v, it) => (!it.remote && !('size' in it) ? <span className="muted" title="A ler o tamanho no disco…">…</span> : it.remote || !v ? <span className="muted">—</span> : <span className="mono small nowrap" title={`${v.toLocaleString('pt-PT')} bytes`}>{formatBytes(v)}</span>) },
    { title: 'Vistos', dataIndex: 'hits', width: 70 },
    { title: 'Adicionado', key: 'added', width: 110, render: (_, it) => <span className="small muted">{timeAgo(it.remote ? it.added : isMovie ? it.creation_date : it.last_added)}</span> },
    {
      title: '', detailTitle: 'Ações', key: 'actions', width: 90, align: 'right',
      render: (_, it) => (it.remote ? (
        it.editable
          ? <Button type="text" size="small" icon={<Pencil size={15} />} title={`Editar (no servidor ${it.server})`} onClick={() => openRemote(it, tab)} />
          : <Lock size={14} className="muted" title="Só ver: o dono não te deu permissão para editar" />
      ) : (
        <span className="row-actions">
          <Button type="text" size="small" icon={<Pencil size={15} />} title="Editar" onClick={() => (isMovie ? setEditing(it.id) : setSeries(it.name))} />
          <Button type="text" size="small" danger icon={<Trash2 size={15} />} title="Apagar" onClick={() => setDeleting(isMovie ? { ids: [it.id], series: [] } : { ids: [], series: [it.name] })} />
        </span>
      )),
    },
  ];
}

function RemoteCard({ it, series, onOpen }) {
  const img = series ? (it.cover_id ? imageUrl(it.cover_id) : null) : (it.has_image ? imageUrl(it.id) : null);
  return (
    <button className="poster-card remote" onClick={onOpen} title={`Na rede · ${it.server}`}>
      <div className="poster-wrap">
        <Poster src={img} alt={it.name} />
        <div className="poster-badges">
          <span className="badge badge-net"><Network size={11} />{it.server}</span>
          {series && <span className="badge">{it.seasons} T · {it.episodes} ep</span>}
        </div>
        {it.imdbrating && <span className="poster-rating"><Star size={11} fill="currentColor" />{String(it.imdbrating).split('/')[0]}</span>}
      </div>
      <div className="poster-title ellipsis">{it.name}</div>
      <div className="poster-sub">{it.year || '—'} · na rede{it.editable ? ' · editável' : ''}</div>
    </button>
  );
}

function RemoteInfo({ it, onClose }) {
  const series = it.type === 'series';
  const img = series ? (it.cover_id ? imageUrl(it.cover_id) : null) : (it.has_image ? imageUrl(it.id) : null);
  return (
    <Modal
      open onCancel={onClose} width={720}
      title={<div><div>{it.name}</div><div className="small muted antd-modal-sub">{`${series ? 'Série' : 'Filme'} na rede · ${it.server} — só leitura`}</div></div>}
      footer={<Button type="primary" onClick={onClose}>Fechar</Button>}
    >
      <div className="remote-info">
        <div className="remote-info-poster"><Poster src={img} alt={it.name} /></div>
        <div className="remote-info-body">
          <div className="result-meta small">
            {it.year && <span>{it.year}</span>}
            {it.imdbid && <a className="link mono" href={`https://www.imdb.com/title/${it.imdbid}/`} target="_blank" rel="noreferrer">{it.imdbid}</a>}
            {it.imdbrating && <span className="imdb-r"><Star size={12} fill="currentColor" />{String(it.imdbrating).split('/')[0]}</span>}
            {it.genre && <span className="muted">{it.genre}</span>}
          </div>
          {it.plot && <p className="small muted">{it.plot}</p>}
          <div className="small"><Tag color="blue" className="antd-tag-icon"><Network size={11} />{it.server}</Tag> {it.hits ? <span className="muted">· {it.hits} visualizações lá</span> : null}</div>
          {series && it.season_list && (
            <div className="remote-seasons">
              {Object.entries(it.season_list).sort((a, b) => Number(a[0]) - Number(b[0])).map(([s, eps]) => (
                <div key={s} className="small"><b>Temporada {s}</b> <span className="muted">— {eps.length} ep: {eps.sort((a, b) => a - b).map((e) => `E${String(e).padStart(2, '0')}`).join(' ')}</span></div>
              ))}
            </div>
          )}
          <p className="small muted">Aparece no teu site como se fosse teu. Para poderes editar a informação, capa, legendas e intro/créditos, o dono de <b>{it.server}</b> tem de te dar permissão (no APIMesh dele: “Pode editar” no token que te deu); depois carrega em Verificar no teu APIMesh. Apagar, converter e ficheiros ficam sempre com o dono.</p>
        </div>
      </div>
    </Modal>
  );
}
