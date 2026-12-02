import { useEffect, useState } from 'react';
import { Save, Plug, Plus, Trash2, Globe, Download, Database, HardDrive, FolderSync, CheckCircle2, AlertTriangle, ListChecks, ExternalLink } from 'lucide-react';
import { api, formatBytes, timeAgo } from '../api.js';
import { Field, Spinner, useToast, Progress } from '../components/ui.jsx';
import { useSite } from '../App.jsx';

export default function Settings() {
  const toast = useToast();
  const { refreshSite } = useSite();
  const [s, setS] = useState(null);
  const [disks, setDisks] = useState([]);
  const [diskInfo, setDiskInfo] = useState({});
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState(null);
  const [jobs, setJobs] = useState([]);
  const [dirty, setDirty] = useState(false);

  const load = async () => {
    const d = await api('/admin/settings');
    setS(d);
    setDisks(Object.entries(d.disks || {}).map(([name, path]) => ({ name, path })));
    api('/admin/dashboard').then((x) => setDiskInfo(Object.fromEntries(x.disks.map((k) => [k.name, k])))).catch(() => {});
    setDirty(false);
  };

  useEffect(() => {
    load().catch((e) => toast(e.message, 'error'));
    const tick = () => api('/admin/jobs').then(setJobs).catch(() => {});
    tick();
    const id = setInterval(tick, 3000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const set = (k, v) => { setS((x) => ({ ...x, [k]: v })); setDirty(true); };
  const bind = (k) => ({ value: s?.[k] ?? '', onChange: (e) => set(k, e.target.value) });
  const setDisk = (i, patch) => { setDisks((l) => l.map((d, j) => (j === i ? { ...d, ...patch } : d))); setDirty(true); };

  async function save() {
    setSaving(true);
    try {
      const body = { ...s, disks: Object.fromEntries(disks.filter((d) => d.name && d.path).map((d) => [d.name.trim(), d.path.trim()])) };
      await api('/admin/settings', { method: 'PUT', body });
      toast('Definições guardadas');
      refreshSite();
      await load();
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setSaving(false);
    }
  }

  async function testUt() {
    setTesting(true);
    setTest(null);
    try {
      setTest(await api('/admin/settings/test-utorrent', { method: 'POST', body: s }));
    } finally {
      setTesting(false);
    }
  }

  if (!s) return <div className="page"><div className="loading-block"><Spinner size={22} /></div></div>;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Definições</h1>
          <p className="muted">Tudo é guardado na base de dados e aplicado na hora — sem reiniciar nada.</p>
        </div>
        <button className="btn btn-primary" disabled={saving || !dirty} onClick={save}>{saving ? <Spinner /> : <Save size={16} />} Guardar alterações</button>
      </div>

      <div className="settings-grid">
        <section className="card pad">
          <h3 className="section-title"><Globe size={17} />Site</h3>
          <div className="form-grid">
            <Field label="Nome do site" span={2}><input className="input" {...bind('site_name')} /></Field>
          </div>
          <Toggle checked={s.require_login} onChange={(v) => set('require_login', v)} title="Exigir login para ver" desc="Desligado: qualquer pessoa com o link vê o catálogo (sem 'A minha lista' nem 'Continuar a ver')." />
          <Toggle checked={s.allow_signup} onChange={(v) => set('allow_signup', v)} title="Permitir criar conta no site" desc="Desligado: só tu crias contas em Utilizadores." />
        </section>

        <section className="card pad">
          <h3 className="section-title"><Download size={17} />uTorrent (WebUI)</h3>
          <div className="form-grid cols-4">
            <Field label="Host / IP" span={3}><input className="input" {...bind('utorrent_host')} placeholder="192.168.1.10 ou host.docker.internal" /></Field>
            <Field label="Porta"><input className="input" {...bind('utorrent_port')} /></Field>
            <Field label="Utilizador" span={2}><input className="input" {...bind('utorrent_user')} autoComplete="off" /></Field>
            <Field label="Palavra-passe" span={2}><input className="input" type="password" {...bind('utorrent_pass')} autoComplete="new-password" /></Field>
          </div>
          <Toggle checked={s.utorrent_ssl} onChange={(v) => set('utorrent_ssl', v)} title="HTTPS" desc="Só se a WebUI estiver atrás de HTTPS." />
          <div className="test-row">
            <button className="btn btn-ghost" onClick={testUt} disabled={testing}>{testing ? <Spinner /> : <Plug size={15} />} Testar ligação</button>
            {test && (test.ok
              ? <span className="ok small"><CheckCircle2 size={15} /> Ligado (build {test.build})</span>
              : <span className="err small"><AlertTriangle size={15} /> {test.error}</span>)}
          </div>
        </section>

        <section className="card pad">
          <h3 className="section-title"><Database size={17} />IMDb (OMDb API)</h3>
          <Field label="Chave OMDb" hint={<>Grátis (1000 pedidos/dia) em <a className="link" href="https://www.omdbapi.com/apikey.aspx" target="_blank" rel="noreferrer">omdbapi.com <ExternalLink size={11} /></a>. Usada para posters, rating, ano, géneros e sinopse.</>}>
            <input className="input" type="password" {...bind('omdb_api_key')} autoComplete="off" />
          </Field>
        </section>

        <section className="card pad">
          <h3 className="section-title"><FolderSync size={17} />Importação</h3>
          <div className="form-grid">
            <Field label="Modo por defeito" span={2}>
              <select className="input" {...bind('default_import_mode')}>
                <option value="hardlink">Ligar (hardlink) — continua a semear, não gasta espaço</option>
                <option value="copy">Copiar</option>
                <option value="move">Mover</option>
                <option value="none">Deixar onde está</option>
              </select>
            </Field>
            <Field label="Mapeamento de caminhos uTorrent → API" span={2} hint="Só se o uTorrent vir os ficheiros noutro caminho. Ex.: D:\Torrents=>/media/torrents ; vários separados por ;">
              <input className="input mono" {...bind('torrent_path_map')} placeholder="vazio = mesmo caminho" />
            </Field>
          </div>
        </section>

        <section className="card pad span-2">
          <h3 className="section-title"><HardDrive size={17} />Discos da biblioteca</h3>
          <p className="small muted">Cada disco é uma pasta montada no contentor da API (ver volumes no stack). O campo <span className="mono">disk</span> de cada título guarda o nome. Filmes ficam em <span className="mono">&lt;pasta&gt;/movies/</span> e séries em <span className="mono">&lt;pasta&gt;/series/</span>.</p>
          <div className="disk-edit">
            {disks.map((d, i) => {
              const info = diskInfo[d.name];
              return (
                <div key={i} className="disk-row">
                  <input className="input" value={d.name} placeholder="nome (ex.: earth)" onChange={(e) => setDisk(i, { name: e.target.value.replace(/[^a-z0-9_-]/gi, '') })} />
                  <input className="input mono" value={d.path} placeholder="/media/earth" onChange={(e) => setDisk(i, { path: e.target.value })} />
                  <label className="radio small"><input type="radio" name="defdisk" checked={s.default_disk === d.name} onChange={() => set('default_disk', d.name)} />por defeito</label>
                  <div className="disk-status">
                    {info ? (info.online ? <><Progress value={100 - (info.free / info.total) * 100} state="info" /><span className="small muted">{formatBytes(info.free)} livres</span></> : <span className="err small"><AlertTriangle size={13} /> pasta não existe</span>) : <span className="small muted">grava para verificar</span>}
                  </div>
                  <button className="icon-btn danger" onClick={() => { setDisks((l) => l.filter((_, j) => j !== i)); setDirty(true); }}><Trash2 size={15} /></button>
                </div>
              );
            })}
          </div>
          <button className="btn btn-sm btn-ghost mt-s" onClick={() => { setDisks((l) => [...l, { name: '', path: '/media/' }]); setDirty(true); }}><Plus size={14} />Adicionar disco</button>
        </section>

        <section className="card pad span-2">
          <h3 className="section-title"><ListChecks size={17} />Tarefas de ficheiros</h3>
          {jobs.length === 0 ? <p className="small muted">Sem tarefas recentes. Cópias/ligações das importações aparecem aqui.</p> : (
            <ul className="jobs">
              {jobs.map((j) => (
                <li key={j.id}>
                  {j.state === 'done' ? <CheckCircle2 size={15} className="ok" /> : j.state === 'error' ? <AlertTriangle size={15} className="err" /> : <Spinner size={15} />}
                  <span className="grow ellipsis small">{j.label}</span>
                  {j.state === 'running' && <div className="job-progress"><Progress value={j.progress} state="info" /></div>}
                  {j.state === 'error' && <span className="err small ellipsis">{j.error}</span>}
                  {j.method && <span className="tag">{j.method}</span>}
                  <span className="small muted">{timeAgo(j.createdAt)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

function Toggle({ checked, onChange, title, desc }) {
  return (
    <label className="toggle-row">
      <span className="switch"><input type="checkbox" checked={!!checked} onChange={(e) => onChange(e.target.checked)} /><span /></span>
      <span>
        <span className="toggle-title">{title}</span>
        {desc && <span className="small muted block">{desc}</span>}
      </span>
    </label>
  );
}
