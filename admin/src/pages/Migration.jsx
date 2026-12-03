import { useEffect, useMemo, useRef, useState } from 'react';
import {
  DatabaseZap, Plug, Search, Upload, CheckCircle2, AlertTriangle, Film, Tv, HardDrive, Info, Table2, ArrowRight, Wand2, Eraser,
  GripVertical, X, Lock, Pin, FileUp, Database, Ban, Image as ImageIcon, Captions,
} from 'lucide-react';
import { api, epCode } from '../api.js';
import { Field, Spinner, useToast, useConfirm, Progress, Empty } from '../components/ui.jsx';

const KEY = 'movies.admin.migration';
const MAP_KEY = 'movies.admin.migration.maps';
const load = (k, def) => { try { return JSON.parse(localStorage.getItem(k) || '') ?? def; } catch { return def; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* */ } };

const ICONS = { mongodb: '🍃', mysql: '🐬', postgres: '🐘', mssql: '🗄️', sqlite: '🪶' };

export default function Migration() {
  const toast = useToast();
  const confirm = useConfirm();
  const saved = load(KEY, {});
  const [drivers, setDrivers] = useState([]);
  const [conn, setConn] = useState({ driver: 'mongodb', uri: '', host: '', port: '', user: '', password: '', database: '', ssl: false, file: '', ...saved.conn, password: '' });
  const [source, setSource] = useState(null); // { database, databases, tables }
  const [table, setTable] = useState(saved.table || '');
  const [targets, setTargets] = useState([]);
  const [target, setTarget] = useState(saved.target || 'media');
  const [fields, setFields] = useState(null);
  const [mapping, setMapping] = useState({});
  const [fixed, setFixed] = useState({});
  const [preview, setPreview] = useState(null);
  const [loading, setLoading] = useState('');
  const [opts, setOpts] = useState({ overwrite: false, onlyWithFile: false, downloadImages: true });
  const [job, setJob] = useState(null);
  const timer = useRef();

  const driver = drivers.find((d) => d.id === conn.driver);
  const targetInfo = targets.find((t) => t.name === target);
  const mapKey = `${conn.driver}:${source?.database}.${table}->${target}`;

  useEffect(() => {
    api('/admin/migration/drivers').then(setDrivers).catch((e) => toast(e.message, 'error'));
    api('/admin/migration/targets').then(setTargets).catch((e) => toast(e.message, 'error'));
    api('/admin/migration/status').then((j) => { if (j) { setJob(j); if (j.state === 'running') poll(); } }).catch(() => {});
    return () => clearInterval(timer.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setC = (k) => (e) => setConn((c) => ({ ...c, [k]: e?.target ? (e.target.type === 'checkbox' ? e.target.checked : e.target.value) : e }));
  const body = (extra = {}) => ({ conn, database: source?.database || conn.database, table, target, ...extra });

  async function connect(database) {
    setLoading('connect');
    setPreview(null);
    try {
      const r = await api('/admin/migration/connect', { method: 'POST', body: { conn, database: database ?? conn.database } });
      setSource(r);
      const { password: _p, ...rest } = conn;
      save(KEY, { ...load(KEY, {}), conn: { ...rest, database: r.database } });
      if (!r.tables.some((t) => t.name === table)) { setTable(''); setFields(null); }
      if (database === undefined) toast(`Ligado a ${driver?.label || conn.driver} · ${r.tables.length} tabela(s)/coleção(ões)`);
    } catch (e) { toast(e.message, 'error'); } finally { setLoading(''); }
  }

  async function upload(file) {
    if (!file) return;
    setLoading('upload');
    try {
      const form = new FormData();
      form.append('file', file);
      const r = await api('/admin/migration/upload', { method: 'POST', form });
      setConn((c) => ({ ...c, file: r.file }));
      toast(`${r.name} enviado`);
    } catch (e) { toast(e.message, 'error'); } finally { setLoading(''); }
  }

  // carrega os campos quando há tabela de origem + destino
  useEffect(() => {
    if (!source || !table || !target) return;
    let off = false;
    setLoading('fields');
    setPreview(null);
    api('/admin/migration/fields', { method: 'POST', body: body() })
      .then((r) => {
        if (off) return;
        setFields(r);
        const maps = load(MAP_KEY, {});
        const stored = maps[mapKey];
        const names = new Set(r.fields.map((f) => f.name));
        if (stored) {
          setMapping(Object.fromEntries(Object.entries(stored.mapping || {}).filter(([, v]) => names.has(v))));
          setFixed(stored.fixed || {});
        } else {
          setMapping(r.suggested || {});
          setFixed({});
        }
        save(KEY, { ...load(KEY, {}), table, target });
      })
      .catch((e) => { if (!off) { toast(e.message, 'error'); setFields(null); } })
      .finally(() => !off && setLoading(''));
    return () => { off = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source?.database, table, target]);

  // guarda o mapeamento desta combinação origem → destino
  useEffect(() => {
    if (!fields || !table) return;
    const maps = load(MAP_KEY, {});
    maps[mapKey] = { mapping, fixed };
    save(MAP_KEY, maps);
    setPreview(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapping, fixed]);

  async function runPreview() {
    setLoading('preview');
    try { setPreview(await api('/admin/migration/preview', { method: 'POST', body: body({ mapping, fixed }) })); } catch (e) { toast(e.message, 'error'); } finally { setLoading(''); }
  }

  async function start() {
    const total = preview?.total ?? fields?.total;
    if (!(await confirm({
      title: 'Iniciar a migração?',
      message: `${total ?? '?'} registo(s) de ${source.database}.${table} vão ser escritos na tabela ${target}.${opts.overwrite ? ' Os que já existem são atualizados (só nas colunas mapeadas).' : ' Os que já existem ficam como estão.'} A origem não é alterada.`,
      confirmLabel: 'Migrar',
    }))) return;
    try {
      setJob(await api('/admin/migration/import', { method: 'POST', body: body({ mapping, fixed, ...opts }) }));
      poll();
    } catch (e) { toast(e.message, 'error'); }
  }

  function poll() {
    clearInterval(timer.current);
    timer.current = setInterval(async () => {
      const j = await api('/admin/migration/status').catch(() => null);
      if (!j) return;
      setJob(j);
      if (j.state !== 'running') {
        clearInterval(timer.current);
        if (j.state === 'done') toast(`Migração concluída: ${j.inserted} novos, ${j.updated} atualizados`);
        else if (j.state === 'cancelled') toast('Migração cancelada', 'info');
        else toast('A migração falhou', 'error');
        api('/admin/migration/targets').then(setTargets).catch(() => {});
      }
    }, 1000);
  }

  const running = job?.state === 'running';
  const pct = job?.total ? Math.min(100, (job.processed / job.total) * 100) : 0;
  const mappedCount = Object.keys(mapping).length + Object.keys(fixed).filter((k) => fixed[k] !== '').length;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Migração</h1>
          <p className="muted">Importa dados de outra base de dados (MongoDB, MySQL/MariaDB, PostgreSQL, SQL Server ou SQLite) para a base de dados movies, ligando cada campo de origem a uma coluna de destino. A origem só é lida.</p>
        </div>
      </div>

      {/* ---------- 1. ligação ---------- */}
      <section className="card pad">
        <h3 className="section-title"><DatabaseZap size={17} />1. Ligar à base de dados de origem</h3>
        <div className="driver-pick">
          {drivers.map((d) => (
            <button key={d.id} type="button" className={`driver ${conn.driver === d.id ? 'active' : ''}`} onClick={() => { setConn((c) => ({ ...c, driver: d.id, port: '' })); setSource(null); setFields(null); }}>
              <span className="driver-ico">{ICONS[d.id]}</span><span>{d.label}</span>
            </button>
          ))}
        </div>

        <div className="form-grid cols-4 mt">
          {driver?.mode === 'uri' && (
            <Field label="URI de ligação" span={4} hint={`Ex.: ${driver.uriHint}. O contentor movies-api tem de chegar a este endereço.`}>
              <input className="input mono" value={conn.uri} placeholder={driver.uriHint} onChange={setC('uri')} />
            </Field>
          )}
          {driver?.mode === 'host' && (<>
            <Field label="Host" span={2} hint="IP ou nome do contentor na mesma rede Docker"><input className="input mono" value={conn.host} placeholder="10.10.10.5" onChange={setC('host')} /></Field>
            <Field label="Porta"><input className="input mono" value={conn.port} placeholder={String(driver.port)} onChange={setC('port')} /></Field>
            <Field label="Base de dados" hint="Opcional — escolhes depois"><input className="input" value={conn.database} onChange={setC('database')} /></Field>
            <Field label="Utilizador" span={2}><input className="input" value={conn.user} autoComplete="off" onChange={setC('user')} /></Field>
            <Field label="Password" span={2} hint="Não fica guardada no browser"><input className="input" type="password" value={conn.password} autoComplete="new-password" onChange={setC('password')} /></Field>
            <label className="check-inline span-4"><input type="checkbox" checked={conn.ssl} onChange={setC('ssl')} /><span>Usar SSL/TLS {conn.driver === 'mssql' ? '(encrypt)' : ''}</span></label>
          </>)}
          {driver?.mode === 'file' && (
            <Field label="Ficheiro SQLite" span={4} hint="Caminho dentro do contentor movies-api (ex.: numa pasta montada) ou envia o ficheiro .db/.sqlite daqui.">
              <div className="row-gap">
                <input className="input mono grow" value={conn.file} placeholder="/media/library/antigo.db" onChange={setC('file')} />
                <label className="btn btn-ghost file-btn">
                  {loading === 'upload' ? <Spinner /> : <FileUp size={15} />}Enviar ficheiro
                  <input type="file" accept=".db,.sqlite,.sqlite3,.db3" onChange={(e) => upload(e.target.files?.[0])} hidden />
                </label>
              </div>
            </Field>
          )}
        </div>
        <div className="test-row">
          <button className="btn btn-primary" onClick={() => connect()} disabled={!!loading}>{loading === 'connect' ? <Spinner /> : <Plug size={15} />}Ligar</button>
          {source && <span className="ok small"><CheckCircle2 size={14} />Ligado · {source.databases.length} base(s) de dados · {source.tables.length} tabela(s)/coleção(ões) em <b>{source.database}</b></span>}
        </div>
      </section>

      {/* ---------- 2. tabelas ---------- */}
      {source && (
        <section className="card pad mt">
          <h3 className="section-title"><Table2 size={17} />2. Escolher as tabelas</h3>
          <div className="mig-tables">
            <div>
              <div className="section-label">Origem · {driver?.label}</div>
              <div className="form-grid">
                <Field label="Base de dados">
                  <select className="input" value={source.database} onChange={(e) => { setConn((c) => ({ ...c, database: e.target.value })); connect(e.target.value); }}>
                    {[...new Set([source.database, ...source.databases])].map((d) => <option key={d}>{d}</option>)}
                  </select>
                </Field>
                <Field label={conn.driver === 'mongodb' ? 'Coleção' : 'Tabela'}>
                  <select className="input" value={table} onChange={(e) => setTable(e.target.value)}>
                    <option value="">— escolher —</option>
                    {source.tables.map((t) => <option key={t.name} value={t.name}>{t.name}{t.rows != null ? ` (${t.rows})` : ''}</option>)}
                  </select>
                </Field>
              </div>
            </div>
            <div className="mig-arrow"><ArrowRight size={22} /></div>
            <div>
              <div className="section-label">Destino · base de dados movies</div>
              <Field label="Tabela">
                <select className="input" value={target} onChange={(e) => setTarget(e.target.value)}>
                  {targets.map((t) => <option key={t.name} value={t.name}>{t.name}{t.rows != null ? ` (${t.rows})` : ''}</option>)}
                </select>
              </Field>
            </div>
          </div>
        </section>
      )}

      {/* ---------- 3. mapeamento ---------- */}
      {source && table && (
        <section className="card pad mt">
          <div className="card-head">
            <h3><GripVertical size={17} />3. Mapear os campos</h3>
            <div className="head-actions">
              <button className="btn btn-sm btn-ghost" disabled={!fields} onClick={() => { setMapping(fields.suggested || {}); setFixed({}); }}><Wand2 size={14} />Sugerir</button>
              <button className="btn btn-sm btn-ghost" disabled={!mappedCount} onClick={() => { setMapping({}); setFixed({}); }}><Eraser size={14} />Limpar</button>
            </div>
          </div>
          <div className="map-title">
            <span><span className="muted">Tabela BD Origem:</span> <b className="mono">{table}</b></span>
            <span className="muted">::</span>
            <span><span className="muted">Tabela BD Movies:</span> <b className="mono">{target}</b></span>
            {fields && <span className="muted small">· {fields.total ?? '?'} registos · campos lidos de {fields.sampled} amostras</span>}
          </div>
          {loading === 'fields' || !fields || !targetInfo ? <div className="loading-block"><Spinner size={22} /></div> : (
            <Mapper fields={fields.fields} target={targetInfo} mapping={mapping} setMapping={setMapping} fixed={fixed} setFixed={setFixed} />
          )}
          <div className="test-row">
            <button className="btn btn-primary" onClick={runPreview} disabled={!!loading || !mappedCount}>{loading === 'preview' ? <Spinner /> : <Search size={15} />}Pré-visualizar</button>
            <span className="small muted">{mappedCount} coluna(s) com origem</span>
          </div>
        </section>
      )}

      {/* ---------- 4. pré-visualização ---------- */}
      {preview && <PreviewCard preview={preview} target={target} />}

      {/* ---------- 5. importar ---------- */}
      {(preview || job) && (
        <section className="card pad mt">
          <h3 className="section-title"><Upload size={17} />5. Migrar</h3>
          {preview && (<>
            <Toggle checked={opts.overwrite} onChange={(v) => setOpts((o) => ({ ...o, overwrite: v }))} title="Atualizar os que já existem" hint="Com a mesma chave primária. Só as colunas mapeadas são atualizadas; desligado, ficam como estão." />
            {target === 'media' && <Toggle checked={opts.onlyWithFile} onChange={(v) => setOpts((o) => ({ ...o, onlyWithFile: v }))} title="Só importar se o vídeo existir no disco" hint="Evita títulos no site que não tocam." />}
            {target === 'media' && <Toggle checked={opts.downloadImages} onChange={(v) => setOpts((o) => ({ ...o, downloadImages: v }))} title="Descarregar posters e legendas que sejam URLs" hint="São guardados em base64, como pede a tabela media. Desligado, ficam vazios." />}
            <div className="test-row">
              <button className="btn btn-primary" onClick={start} disabled={running}>{running ? <Spinner /> : <Upload size={15} />}Migrar {preview.total != null ? `${preview.total} registos` : ''}</button>
            </div>
          </>)}

          {job && (
            <div className="mig-job mt">
              <div className="small muted">{job.source} → <b>{job.target}</b></div>
              <div className="disk-bar"><Progress value={job.state === 'done' ? 100 : pct} state={job.state === 'error' ? 'error' : job.state === 'done' ? 'success' : 'info'} /><span className="mono small">{job.processed}/{job.total}</span></div>
              <div className="mig-counts small">
                {job.state === 'done' && <span className="ok"><CheckCircle2 size={14} />Concluído</span>}
                {job.state === 'error' && <span className="err"><AlertTriangle size={14} />Falhou</span>}
                {job.state === 'cancelled' && <span className="muted"><Ban size={14} />Cancelado</span>}
                <span><b>{job.inserted}</b> novos</span>
                <span><b>{job.updated}</b> atualizados</span>
                <span><b>{job.skipped}</b> ignorados</span>
                {job.noFile > 0 && <span><b>{job.noFile}</b> sem ficheiro</span>}
                {running && <button className="btn btn-sm btn-danger-ghost" onClick={() => api('/admin/migration/cancel', { method: 'POST' }).then(setJob)}><Ban size={14} />Cancelar</button>}
              </div>
              {job.errors?.length > 0 && <ul className="mig-errors small">{job.errors.map((e, i) => <li key={i}>{e}</li>)}</ul>}
            </div>
          )}
        </section>
      )}

      {!source && (
        <section className="card pad mt">
          <h3 className="section-title"><Info size={17} />Como funciona</h3>
          <ul className="small muted help-list">
            <li>Liga à base de dados antiga: as bases de dados, tabelas/coleções e campos aparecem sozinhos.</li>
            <li>Arrasta cada campo de origem para a coluna de destino (ou toca no campo e depois na coluna). Também podes pôr um valor fixo numa coluna.</li>
            <li>Na tabela <span className="mono">media</span>: o <span className="mono">_id</span> do MongoDB mantém-se como id; temporada/episódio são detetados no imdbid <span className="mono">tt…_s01_e01</span> ou no nome <span className="mono">S01E01</span>; posters e legendas em URL, BLOB ou texto são convertidos para base64.</li>
            <li>Pré-visualiza antes de migrar. Podes repetir: com "Atualizar os que já existem" os registos são atualizados em vez de duplicados.</li>
          </ul>
        </section>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------------------------------------- */

function Mapper({ fields, target, mapping, setMapping, fixed, setFixed }) {
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState(null); // toque: campo escolhido à espera de uma coluna
  const [over, setOver] = useState(null);
  const [fixedOpen, setFixedOpen] = useState(() => new Set(Object.keys(fixed)));
  const used = useMemo(() => {
    const m = new Map();
    Object.entries(mapping).forEach(([col, f]) => m.set(f, [...(m.get(f) || []), col]));
    return m;
  }, [mapping]);
  const byName = useMemo(() => new Map(fields.map((f) => [f.name, f])), [fields]);
  const list = fields.filter((f) => !q || f.name.toLowerCase().includes(q.toLowerCase()));

  const assign = (col, field, fromCol) => {
    setMapping((m) => {
      const next = { ...m, [col]: field };
      if (fromCol && fromCol !== col) delete next[fromCol];
      return next;
    });
    setFixed((x) => { const n = { ...x }; delete n[col]; return n; });
    setFixedOpen((s) => { const n = new Set(s); n.delete(col); return n; });
    setPicked(null);
  };
  const unassign = (col) => setMapping((m) => { const n = { ...m }; delete n[col]; return n; });

  const onDragStart = (e, field, fromCol) => {
    e.dataTransfer.setData('application/x-movies-field', JSON.stringify({ field, fromCol }));
    e.dataTransfer.setData('text/plain', field);
    e.dataTransfer.effectAllowed = 'move';
  };
  const onDrop = (e, col) => {
    e.preventDefault();
    setOver(null);
    let data;
    try { data = JSON.parse(e.dataTransfer.getData('application/x-movies-field')); } catch { data = { field: e.dataTransfer.getData('text/plain') }; }
    if (data?.field && byName.has(data.field)) assign(col, data.field, data.fromCol);
  };

  return (
    <div className="mapper">
      {/* origem */}
      <div className="map-source">
        <div className="map-col-head">
          <span><Database size={14} />Campos de origem <span className="muted">({fields.length})</span></span>
        </div>
        <div className="search search-sm"><Search size={14} /><input placeholder="Filtrar campos…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <div className="field-list">
          {list.length === 0 && <div className="small muted pad-s">Sem campos.</div>}
          {list.map((f) => {
            const cols = used.get(f.name);
            return (
              <div
                key={f.name}
                className={`field-chip ${cols ? 'used' : ''} ${picked === f.name ? 'picked' : ''} ${f.nested ? 'nested' : ''}`}
                draggable
                onDragStart={(e) => onDragStart(e, f.name)}
                onClick={() => setPicked((p) => (p === f.name ? null : f.name))}
                title={f.sample ? `Exemplo: ${f.sample}` : 'Sem valores na amostra'}
              >
                <GripVertical size={14} className="grip" />
                <div className="chip-main">
                  <div className="chip-name mono">{f.name}</div>
                  <div className="chip-sample">{f.sample ?? <i>vazio</i>}</div>
                </div>
                <div className="chip-meta">
                  <span className="tag">{f.type}</span>
                  <span className={`fill ${f.filled < 50 ? 'low' : ''}`}>{f.filled}%</span>
                  {cols && <span className="chip-used" title={`Ligado a ${cols.join(', ')}`}><CheckCircle2 size={13} />{cols.length > 1 ? cols.length : ''}</span>}
                </div>
              </div>
            );
          })}
        </div>
        {picked && <div className="pick-hint small"><Pin size={13} />Toca na coluna de destino para ligar <b className="mono">{picked}</b></div>}
      </div>

      {/* destino */}
      <div className="map-target">
        <div className="map-col-head map-row-grid">
          <span>Campo BD Origem</span><span /><span>Campo BD Movies</span>
        </div>
        {target.columns.map((c) => {
          const f = mapping[c.name];
          const isFixed = fixedOpen.has(c.name);
          const missing = c.required && !f && !(fixed[c.name] ?? '');
          return (
            <div
              key={c.name}
              className={`map-row map-row-grid ${over === c.name ? 'over' : ''} ${f ? 'mapped' : ''} ${missing ? 'missing' : ''} ${picked ? 'pickable' : ''}`}
              onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; if (over !== c.name) setOver(c.name); }}
              onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOver(null); }}
              onDrop={(e) => onDrop(e, c.name)}
              onClick={() => picked && assign(c.name, picked)}
            >
              <div className="slot">
                {isFixed ? (
                  <div className="fixed-input" onClick={(e) => e.stopPropagation()}>
                    <Lock size={13} className="muted" />
                    <input className="input input-xs" placeholder="valor fixo" value={fixed[c.name] ?? ''} onChange={(e) => setFixed((x) => ({ ...x, [c.name]: e.target.value }))} autoFocus={!fixed[c.name]} />
                    <button className="icon-btn icon-xs" title="Tirar valor fixo" onClick={() => { setFixed((x) => { const n = { ...x }; delete n[c.name]; return n; }); setFixedOpen((s) => { const n = new Set(s); n.delete(c.name); return n; }); }}><X size={13} /></button>
                  </div>
                ) : f ? (
                  <div className="slot-chip" draggable onDragStart={(e) => onDragStart(e, f, c.name)} title={byName.get(f)?.sample || ''}>
                    <GripVertical size={13} className="grip" />
                    <span className="mono ellipsis">{f}</span>
                    {!byName.has(f) && <AlertTriangle size={13} className="err" title="Este campo já não existe na origem" />}
                    <button className="icon-btn icon-xs" title="Desligar" onClick={(e) => { e.stopPropagation(); unassign(c.name); }}><X size={13} /></button>
                  </div>
                ) : (
                  <div className="slot-empty">
                    <select className="slot-select" value="" onClick={(e) => e.stopPropagation()} onChange={(e) => e.target.value && assign(c.name, e.target.value)}>
                      <option value="">{picked ? 'Toque para ligar' : 'Arrastar campo para aqui'}</option>
                      {fields.map((x) => <option key={x.name} value={x.name}>{x.name}</option>)}
                    </select>
                    <button className="icon-btn icon-xs" title="Valor fixo" onClick={(e) => { e.stopPropagation(); setFixedOpen((s) => new Set(s).add(c.name)); }}><Lock size={13} /></button>
                  </div>
                )}
              </div>
              <span className="map-arrow">»</span>
              <div className="target-col">
                <div className="target-name">
                  <span className="mono">{c.name}</span>
                  {c.primary && <span className="tag tag-accent">chave</span>}
                  {c.required && <span className={`tag ${missing ? 'tag-warn' : ''}`}>obrigatório</span>}
                  <span className="muted small mono">{c.type}</span>
                </div>
                {c.info && <div className="target-info small muted">{c.info}</div>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function PreviewCard({ preview, target }) {
  const m = preview.media;
  const cols = preview.columns.filter((c) => !['plot'].includes(c)).slice(0, 12);
  return (
    <section className="card pad mt">
      <h3 className="section-title"><Search size={17} />4. Pré-visualização</h3>
      <div className="mini-stats mig-stats">
        <div><span className="mini-value">{preview.total ?? '?'}</span><span className="small muted">registos na origem</span></div>
        <div><span className={`mini-value ${preview.skippedCount ? 'err' : ''}`}>{preview.ok}/{preview.analysed}</span><span className="small muted">válidos na amostra</span></div>
        <div><span className="mini-value">{preview.existing}</span><span className="small muted">já existem em {target}{preview.primaryKey ? ` (${preview.primaryKey})` : ''}</span></div>
        {m && (<>
          <div><span className="mini-value"><Film size={16} />{m.movies}</span><span className="small muted">filmes (na amostra)</span></div>
          <div><span className="mini-value"><Tv size={16} />{m.series}</span><span className="small muted">séries · {m.episodes} episódios</span></div>
          <div><span className={`mini-value ${m.files.found < m.files.checked ? 'err' : ''}`}><HardDrive size={16} />{m.files.found}/{m.files.checked}</span><span className="small muted">vídeos encontrados no disco</span></div>
          <div><span className="mini-value"><ImageIcon size={16} />{m.withImage}</span><span className="small muted">com poster</span></div>
          <div><span className="mini-value"><Captions size={16} />{m.withSubtitle}</span><span className="small muted">com legenda</span></div>
          <div><span className="mini-value">{m.disks.join(', ') || '—'}</span><span className="small muted">discos usados</span></div>
        </>)}
      </div>

      {preview.unmappedRequired.length > 0 && <div className="alert alert-warn small mt-s"><AlertTriangle size={14} />Colunas obrigatórias sem origem: <b>{preview.unmappedRequired.join(', ')}</b></div>}
      {preview.skippedCount > 0 && <div className="alert alert-warn small mt-s"><AlertTriangle size={14} />{preview.skippedCount} registo(s) da amostra vão ser ignorados: {[...new Set(preview.skipped.map((s) => s.reason))].join(' · ')}</div>}
      {m?.unknownDisks?.length > 0 && <div className="alert alert-warn small mt-s"><AlertTriangle size={14} />Discos que não existem em <b>Discos</b>: {m.unknownDisks.join(', ')} — cria-os lá com o caminho certo, ou põe um valor fixo na coluna disk.</div>}
      {m?.withoutEpisode > 0 && <div className="alert alert-warn small mt-s"><AlertTriangle size={14} />{m.withoutEpisode} episódio(s) sem temporada/episódio — ficam importados mas sem número.</div>}
      {m?.files.missingSample.length > 0 && (
        <div className="alert alert-warn small mt-s mig-missing">
          <AlertTriangle size={14} />
          <div>
            Alguns vídeos não foram encontrados no disco (o registo é importado na mesma). Exemplos:
            <ul>{m.files.missingSample.map((x, i) => <li key={i}><b>{x.name}{x.season != null ? ` ${epCode(x.season, x.episode)}` : ''}</b> → <span className="mono">{x.path}</span></li>)}</ul>
          </div>
        </div>
      )}

      {preview.sample.length === 0 ? <Empty icon={Table2} title="Nenhum registo válido na amostra">Confirma o mapeamento das colunas obrigatórias.</Empty> : (
        <div className="card table-card mt preview-wrap">
          <table className="table preview-table">
            <thead><tr>{cols.map((c) => <th key={c}>{c}</th>)}</tr></thead>
            <tbody>
              {preview.sample.map((r, i) => (
                <tr key={i}>{cols.map((c) => <td key={c} className={`small ${['id', 'imdbid'].includes(c) ? 'mono' : ''}`} title={r[c] ?? ''}>{r[c] ?? <span className="muted">—</span>}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Toggle({ checked, onChange, title, hint }) {
  return (
    <label className="toggle-row">
      <span className="switch"><input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} /><span /></span>
      <span><span className="toggle-title">{title}</span><span className="small muted block">{hint}</span></span>
    </label>
  );
}
