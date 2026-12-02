import { useEffect, useRef, useState } from 'react';
import { DatabaseZap, Plug, Search, Upload, CheckCircle2, AlertTriangle, Film, Tv, HardDrive, Info } from 'lucide-react';
import { api, epCode } from '../api.js';
import { Field, Spinner, useToast, Progress } from '../components/ui.jsx';

const KEY = 'movies.admin.legacy';

export default function Migration() {
  const toast = useToast();
  const saved = (() => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } })();
  const [form, setForm] = useState({ uri: saved.uri || 'mongodb://10.10.10.x:27017', database: saved.database || 'movies', collection: saved.collection || 'files' });
  const [browse, setBrowse] = useState(null);
  const [preview, setPreview] = useState(null);
  const [loading, setLoading] = useState('');
  const [overwrite, setOverwrite] = useState(false);
  const [onlyWithFile, setOnlyWithFile] = useState(false);
  const [job, setJob] = useState(null);
  const timer = useRef();

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const remember = () => { try { localStorage.setItem(KEY, JSON.stringify({ uri: form.uri, database: form.database, collection: form.collection })); } catch { /* */ } };

  async function connect() {
    setLoading('browse');
    setPreview(null);
    try {
      const r = await api('/admin/legacy/browse', { method: 'POST', body: form });
      setBrowse(r);
      remember();
      toast('Ligado ao MongoDB');
    } catch (e) { toast(e.message, 'error'); setBrowse(null); } finally { setLoading(''); }
  }

  async function analyse() {
    setLoading('preview');
    try {
      setPreview(await api('/admin/legacy/preview', { method: 'POST', body: form }));
      remember();
    } catch (e) { toast(e.message, 'error'); } finally { setLoading(''); }
  }

  async function start() {
    try {
      setJob(await api('/admin/legacy/import', { method: 'POST', body: { ...form, overwrite, onlyWithFile } }));
      poll();
    } catch (e) { toast(e.message, 'error'); }
  }

  function poll() {
    clearInterval(timer.current);
    timer.current = setInterval(async () => {
      const j = await api('/admin/legacy/status').catch(() => null);
      if (!j) return;
      setJob(j);
      if (j.state !== 'running') {
        clearInterval(timer.current);
        toast(j.state === 'done' ? `Importação concluída: ${j.inserted} novos, ${j.updated} atualizados` : 'A importação falhou', j.state === 'done' ? 'success' : 'error');
      }
    }, 1000);
  }

  useEffect(() => {
    api('/admin/legacy/status').then((j) => { if (j) { setJob(j); if (j.state === 'running') poll(); } }).catch(() => {});
    return () => clearInterval(timer.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const running = job?.state === 'running';
  const pct = job?.total ? (job.processed / job.total) * 100 : 0;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Migração</h1>
          <p className="muted">Importa os filmes e séries do sistema antigo (MongoDB): nome, IMDb, poster, legenda, hits, datas e o mesmo id.</p>
        </div>
      </div>

      <div className="settings-grid">
        <section className="card pad">
          <h3 className="section-title"><DatabaseZap size={17} />1. Ligar ao MongoDB antigo</h3>
          <div className="form-grid">
            <Field label="URI de ligação" span={2} hint="Ex.: mongodb://10.10.10.5:27017 ou mongodb://utilizador:password@mars:27017/?authSource=admin. O contentor movies-api tem de chegar a este endereço.">
              <input className="input mono" value={form.uri} onChange={set('uri')} />
            </Field>
            <Field label="Base de dados">
              {browse?.databases?.length ? (
                <select className="input" value={form.database} onChange={set('database')}>{browse.databases.map((d) => <option key={d}>{d}</option>)}</select>
              ) : <input className="input" value={form.database} onChange={set('database')} />}
            </Field>
            <Field label="Coleção">
              {browse?.collections?.length ? (
                <select className="input" value={form.collection} onChange={set('collection')}>{browse.collections.map((c) => <option key={c}>{c}</option>)}</select>
              ) : <input className="input" value={form.collection} onChange={set('collection')} />}
            </Field>
          </div>
          <div className="test-row">
            <button className="btn btn-ghost" onClick={connect} disabled={!!loading}>{loading === 'browse' ? <Spinner /> : <Plug size={15} />}Ligar</button>
            <button className="btn btn-primary" onClick={analyse} disabled={!!loading}>{loading === 'preview' ? <Spinner /> : <Search size={15} />}Analisar</button>
          </div>
        </section>

        <section className="card pad">
          <h3 className="section-title"><Info size={17} />Como funciona</h3>
          <ul className="small muted help-list">
            <li>Cada documento passa a uma linha da tabela <span className="mono">media</span>, com o <span className="mono">_id</span> como id (os links antigos continuam iguais).</li>
            <li>Séries: temporada/episódio vêm dos campos <span className="mono">season</span>/<span className="mono">episode</span>, do imdbid <span className="mono">tt…_s01_e01</span> ou do nome <span className="mono">S01E01</span>.</li>
            <li>Não mexe no MongoDB nem nos ficheiros — só lê. Podes repetir à vontade.</li>
            <li>Os vídeos são procurados em <span className="mono">&lt;disco&gt;/movies/&lt;imdbid&gt;.mp4</span> (padrões em Definições → Ficheiros). Os discos têm de existir em <b>Discos</b>.</li>
          </ul>
        </section>

        {preview && (
          <section className="card pad span-2">
            <h3 className="section-title"><Search size={17} />2. O que vai ser importado</h3>
            <div className="mini-stats mig-stats">
              <div><span className="mini-value">{preview.total}</span><span className="small muted">documentos</span></div>
              <div><span className="mini-value"><Film size={16} />{preview.movies}</span><span className="small muted">filmes{preview.analysed < preview.total ? ` (em ${preview.analysed} analisados)` : ''}</span></div>
              <div><span className="mini-value"><Tv size={16} />{preview.series}</span><span className="small muted">séries · {preview.episodes} episódios</span></div>
              <div><span className="mini-value">{preview.existing}</span><span className="small muted">já existem aqui</span></div>
              <div><span className={`mini-value ${preview.files.found < preview.files.checked ? 'err' : ''}`}><HardDrive size={16} />{preview.files.found}/{preview.files.checked}</span><span className="small muted">ficheiros encontrados no disco (amostra)</span></div>
              <div><span className="mini-value">{preview.disks.join(', ') || '—'}</span><span className="small muted">discos usados</span></div>
            </div>

            {preview.seriesWithoutEpisode > 0 && <div className="alert alert-warn small mt-s"><AlertTriangle size={14} />{preview.seriesWithoutEpisode} episódio(s) sem temporada/episódio detetados — ficam importados mas sem número; podes corrigir depois na Biblioteca.</div>}
            {preview.files.missingSample.length > 0 && (
              <div className="alert alert-warn small mt-s mig-missing">
                <AlertTriangle size={14} />
                <div>
                  Alguns vídeos não foram encontrados no disco (o registo é importado na mesma). Confirma os discos e os padrões de nome. Exemplos:
                  <ul>{preview.files.missingSample.map((m, i) => <li key={i}><b>{m.name}{m.season != null ? ` ${epCode(m.season, m.episode)}` : ''}</b> → <span className="mono">{m.path}</span></li>)}</ul>
                </div>
              </div>
            )}

            <div className="card table-card mt">
              <table className="table">
                <thead><tr><th>Nome</th><th>Tipo</th><th>IMDb</th><th>Disco</th><th>Ano</th><th>Hits</th><th>id</th></tr></thead>
                <tbody>
                  {preview.sample.map((r) => (
                    <tr key={r.id}>
                      <td><b>{r.name}</b>{r.season != null && <span className="tag">{epCode(r.season, r.episode)}</span>}</td>
                      <td>{r.type === 'series' ? 'Série' : 'Filme'}</td>
                      <td className="mono small">{r.imdbid || <span className="err">—</span>}</td>
                      <td>{r.disk}</td>
                      <td>{r.year || ''}</td>
                      <td>{r.hits}</td>
                      <td className="mono small muted">{r.id}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="small muted mt-s">Campos encontrados: {Object.keys(preview.fields).map((f) => <span key={f} className="tag">{f}</span>)}</p>
          </section>
        )}

        {(preview || job) && (
          <section className="card pad span-2">
            <h3 className="section-title"><Upload size={17} />3. Importar</h3>
            <label className="toggle-row">
              <span className="switch"><input type="checkbox" checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} /><span /></span>
              <span><span className="toggle-title">Atualizar os que já existem</span><span className="small muted block">Desligado: os títulos com o mesmo id ficam como estão aqui.</span></span>
            </label>
            <label className="toggle-row">
              <span className="switch"><input type="checkbox" checked={onlyWithFile} onChange={(e) => setOnlyWithFile(e.target.checked)} /><span /></span>
              <span><span className="toggle-title">Só importar se o vídeo existir no disco</span><span className="small muted block">Evita títulos no site que não tocam.</span></span>
            </label>
            <div className="test-row">
              <button className="btn btn-primary" onClick={start} disabled={running || !preview}>{running ? <Spinner /> : <Upload size={15} />}Importar {preview ? `${preview.total} documentos` : ''}</button>
            </div>

            {job && (
              <div className="mig-job mt">
                <div className="disk-bar"><Progress value={job.state === 'done' ? 100 : pct} state={job.state === 'error' ? 'error' : job.state === 'done' ? 'success' : 'info'} /><span className="mono small">{job.processed}/{job.total}</span></div>
                <div className="mig-counts small">
                  {job.state === 'done' && <span className="ok"><CheckCircle2 size={14} />Concluído</span>}
                  {job.state === 'error' && <span className="err"><AlertTriangle size={14} />Falhou</span>}
                  <span><b>{job.inserted}</b> novos</span>
                  <span><b>{job.updated}</b> atualizados</span>
                  <span><b>{job.skipped}</b> ignorados</span>
                  {job.noFile > 0 && <span><b>{job.noFile}</b> sem ficheiro</span>}
                </div>
                {job.errors?.length > 0 && <ul className="mig-errors small">{job.errors.map((e, i) => <li key={i}>{e}</li>)}</ul>}
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
