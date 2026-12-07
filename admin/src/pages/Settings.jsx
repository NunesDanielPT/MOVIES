import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Save, Plug, Globe, Download, Database, HardDrive, FolderSync, CheckCircle2, AlertTriangle, ListChecks, ExternalLink, Magnet, Captions, FileVideo, Clock, Square, Ban } from 'lucide-react';
import { api, timeAgo, SITE_URL } from '../api.js';
import FfmpegSettings from '../components/FfmpegSettings.jsx';
import { Field, Spinner, useToast, Progress } from '../components/ui.jsx';
import { useSite } from '../App.jsx';

export default function Settings() {
  const toast = useToast();
  const { refreshSite } = useSite();
  const [s, setS] = useState(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState(null);
  const [jobs, setJobs] = useState([]);
  async function cancelTask(j) {
    try {
      await api(`/admin/jobs/${j.id}/cancel`, { method: 'POST' });
      toast(j.state === 'queued' ? 'Tirada da fila' : 'Tarefa parada');
      api('/admin/jobs').then(setJobs).catch(() => {});
    } catch (e) { toast(e.message, 'error'); }
  }
  const [dirty, setDirty] = useState(false);
  const [autoSubs, setAutoSubs] = useState(false);
  const [autoResult, setAutoResult] = useState('');

  async function runAutoSubs() {
    setAutoSubs(true);
    setAutoResult('');
    try {
      const r = await api('/admin/subtitles/auto', { method: 'POST' });
      setAutoResult(`${r.added} legenda(s) adicionada(s) em ${r.checked} título(s) verificados${r.errors.length ? ` · ${r.errors[0]}` : ''}`);
    } catch (e) { toast(e.message, 'error'); } finally { setAutoSubs(false); }
  }

  const load = async () => {
    const d = await api('/admin/settings');
    setS(d);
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

  async function save() {
    setSaving(true);
    try {
      const { disks: _d, default_disk: _dd, _jackett_auto_key: _jk, ...body } = s;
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
          <div className="section-label mt">Introdução antes dos filmes</div>
          <Toggle checked={s.intro_enabled} onChange={(v) => set('intro_enabled', v)} title="Mostrar a introdução MOVIESFLIX" desc="Animação com o logotipo antes de começar um filme ou episódio. Pode ser saltada com um clique." />
          {s.intro_enabled && (<>
            <Toggle checked={s.intro_sound} onChange={(v) => set('intro_sound', v)} title="Com som" desc="Som de abertura sintetizado no browser." />
            <div className="form-grid">
              <Field label="Quando mostrar" span={2}>
                <select className="input" {...bind('intro_frequency')}>
                  <option value="always">Sempre que começa um filme ou episódio</option>
                  <option value="session">Uma vez por sessão (até fechar o browser)</option>
                  <option value="title">Uma vez por título (não repete no mesmo filme/série)</option>
                </select>
              </Field>
            </div>
            <a className="btn btn-sm btn-ghost" href={`${SITE_URL || '/'}?intro=preview`} target="_blank" rel="noreferrer">Pré-visualizar no site</a>
          </>)}
          <div className="section-label mt">Séries: intro e créditos de cada episódio</div>
          <p className="small muted">As marcas fazem-se na Biblioteca → série → episódio → <b>Intro e créditos</b>. Vale para o site e para o APK.</p>
          <div className="form-grid">
            <Field label="Saltar intro" span={2}>
              <select className="input" {...bind('player_skip_intro')}>
                <option value="button">Mostrar o botão “Saltar intro”</option>
                <option value="auto">Saltar sozinho (sem perguntar)</option>
                <option value="off">Não fazer nada</option>
              </select>
            </Field>
            <Field label="Próximo episódio nos créditos" span={2}>
              <select className="input" {...bind('player_next_countdown')}>
                <option value="0">Só o botão (não passa sozinho)</option>
                {['5', '10', '15', '20', '30'].map((n) => <option key={n} value={n}>Contagem de {n} s e passa sozinho</option>)}
              </select>
            </Field>
          </div>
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
          <h3 className="section-title"><Database size={17} />IMDb</h3>
          <Field label="URL de pesquisa do IMDb" hint="{search} é substituído pelo texto. Dá título, ano e poster sem chave.">
            <input className="input mono" {...bind('imdb_suggest_url')} />
          </Field>
          <div className="mt-s" />
          <Field label="Chave OMDb (opcional)" hint={<>Só para completar rating, sinopse e géneros. Grátis em <a className="link" href="https://www.omdbapi.com/apikey.aspx" target="_blank" rel="noreferrer">omdbapi.com <ExternalLink size={11} /></a>.</>}>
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
              </select>
            </Field>
            <Field label="Mapeamento de caminhos uTorrent → API" span={2} hint="Só se o uTorrent vir os ficheiros noutro caminho. Ex.: D:\Torrents=>/media/torrents ; vários separados por ;">
              <input className="input mono" {...bind('torrent_path_map')} placeholder="vazio = mesmo caminho" />
            </Field>
          </div>
        </section>

        <section className="card pad span-2">
          <h3 className="section-title"><Magnet size={17} />Fontes de torrents</h3>
          <div className="form-grid">
            <Field label="API de filmes (formato YTS)" span={2} hint="URL base da API. É chamado <URL>/v2/list_movies.json — aceita também o endpoint completo. Usado em Procurar → Filmes.">
              <input className="input mono" {...bind('yts_api_url')} placeholder="https://…/api" />
            </Field>
            <Field label="Indexador Torznab (Jackett / Prowlarr)" hint="Ex.: http://jackett:9117/api/v2.0/indexers/all/results/torznab — usado em Procurar → Séries.">
              <input className="input mono" {...bind('torznab_url')} placeholder="http://…/torznab" />
            </Field>
            <Field label="Chave da API Torznab" hint={s._jackett_auto_key ? 'Vazio = lida automaticamente do Jackett do stack ✓' : null}>
              <input className="input" type="password" {...bind('torznab_api_key')} autoComplete="off" placeholder={s._jackett_auto_key ? 'automática (Jackett)' : ''} />
            </Field>
            <Field label="Trackers adicionados aos magnets" span={2} hint="Um por linha. Usados nos magnets gerados a partir de hashes.">
              <textarea className="input mono" rows={4} {...bind('magnet_trackers')} />
            </Field>
          </div>
        </section>

        <section className="card pad span-2">
          <h3 className="section-title"><FileVideo size={17} />Ficheiros da biblioteca</h3>
          <p className="small muted">Os vídeos ficam com o nome pelo IMDb ID e com a <b>extensão original</b> (um .mkv importado fica <span className="mono">tt….mkv</span>). Na Biblioteca, os que não são MP4 têm o botão <b>Converter para MP4</b> (o vídeo só é recodificado se o browser não o conseguir tocar). Se o padrão terminar em <span className="mono">.mp4</span>, essa parte segue a extensão real; também podes usar <span className="mono">{'{ext}'}</span>. Caminhos relativos à pasta do disco; placeholders: <span className="mono">{'{imdbid} {season} {episode} {name} {year}'}</span>.</p>
          <div className="form-grid cols-4">
            <Field label="Filmes" span={2} hint="Ex.: tt8310486.mp4 → movies/{imdbid}.mp4 ou só {imdbid}.mp4">
              <input className="input mono" {...bind('movie_path_pattern')} />
            </Field>
            <Field label="Episódios" span={2} hint="Ex.: tt14452776_s01_e01.mp4">
              <input className="input mono" {...bind('episode_path_pattern')} />
            </Field>
          </div>
          <p className="small muted mt-s">⚠️ Mudar os padrões não move os ficheiros que já existem — a app passa a procurá-los no novo sítio.</p>
        </section>

        <FfmpegSettings s={s} set={set} Toggle={Toggle} />

        <section className="card pad span-2">
          <h3 className="section-title"><Captions size={17} />Legendas (OpenSubtitles)</h3>
          <div className="form-grid">
            <Field label="URL de pesquisa" span={2} hint="Placeholders: {imdbid} (só números), {imdbid_tt}, {season}, {episode}, {lang}. No formato /search/… a temporada, o episódio e a língua são acrescentados sozinhos.">
              <input className="input mono" {...bind('opensubtitles_url')} />
            </Field>
            <Field label="User-Agent" hint="O OpenSubtitles exige um; TemporaryUserAgent funciona para testes.">
              <input className="input mono" {...bind('opensubtitles_user_agent')} />
            </Field>
            <Field label="Línguas (por ordem de preferência)" hint="Códigos de 3 letras: por, pob, eng, spa, fre…">
              <input className="input mono" {...bind('subtitle_languages')} />
            </Field>
          </div>
          <Toggle checked={s.subtitle_all_languages} onChange={(v) => set('subtitle_all_languages', v)} title="Mostrar todas as línguas no player" desc="Desligado: só as línguas acima." />
          <Toggle checked={s.subtitle_auto} onChange={(v) => set('subtitle_auto', v)} title="Procurar legenda automaticamente ao importar" desc="Se o torrent não trouxer legenda, guarda a melhor na primeira língua disponível." />
          <div className="test-row">
            <button className="btn btn-ghost" disabled={autoSubs} onClick={runAutoSubs}>{autoSubs ? <Spinner /> : <Captions size={15} />}Procurar para todos os títulos sem legenda</button>
            {autoResult && <span className="small muted">{autoResult}</span>}
          </div>
        </section>

        <section className="card pad">
          <h3 className="section-title"><HardDrive size={17} />Discos</h3>
          <p className="small muted">Os caminhos dos discos, o espaço e a leitura/escrita estão na página própria.</p>
          <Link className="btn btn-ghost" to="/discos"><HardDrive size={15} />Abrir Discos</Link>
        </section>

        <section className="card pad span-2">
          <h3 className="section-title"><ListChecks size={17} />Tarefas de ficheiros e conversões</h3>
          <p className="small muted">As cópias/movimentos para a biblioteca (importações dos torrents, mudanças de disco), a extração das legendas embutidas (.mkv, uma de cada vez) e as conversões para MP4 correm em filas separadas. Podes parar a que está a correr ou tirar uma da fila — o ficheiro original fica intacto.</p>
          <div className="form-grid">
            <Field label="Cópias em simultâneo" hint="Ligações (hardlink) são instantâneas; isto conta para cópias e movimentos entre discos. Com discos de rede/SSH, 1 é o mais seguro.">
              <select className="input" value={String(s.copy_concurrency || '1')} onChange={(e) => set('copy_concurrency', e.target.value)}>
                {['1', '2', '3', '4'].map((n) => <option key={n} value={n}>{n === '1' ? '1 de cada vez' : `${n} ao mesmo tempo`}</option>)}
              </select>
            </Field>
            <Field label="Conversões em simultâneo" hint="Também em Conversão (ffmpeg).">
              <select className="input" value={String(s.ffmpeg_concurrency || '1')} onChange={(e) => set('ffmpeg_concurrency', e.target.value)}>
                {['1', '2', '3', '4', '6', '8'].map((n) => <option key={n} value={n}>{n === '1' ? '1 de cada vez' : `${n} ao mesmo tempo`}</option>)}
              </select>
            </Field>
          </div>
          {jobs.length === 0 ? <p className="small muted">Sem tarefas recentes. Cópias/ligações das importações e conversões aparecem aqui.</p> : (
            <ul className="jobs">
              {jobs.map((j) => (
                <li key={j.id} className={j.state}>
                  {j.state === 'done' ? <CheckCircle2 size={15} className="ok" />
                    : j.state === 'error' ? <AlertTriangle size={15} className="err" />
                      : j.state === 'cancelled' ? <Ban size={15} className="muted" />
                        : j.state === 'queued' ? <Clock size={15} className="muted" /> : <Spinner size={15} />}
                  <span className="grow ellipsis small" title={j.label}>{j.label}</span>
                  {j.state === 'running' && j.kind !== 'subs' && <div className="job-progress"><Progress value={j.progress} state="info" /></div>}
                  {j.state === 'running' && j.kind === 'subs' && <span className="small muted">a ler o ficheiro…</span>}
                  {j.state === 'running' && j.kind !== 'subs' && <span className="small mono">{(j.progress || 0).toFixed(j.kind === 'file' ? 0 : 1)}%</span>}
                  {j.state === 'running' && j.speed ? <span className="small mono muted">{j.speed}x</span> : null}
                  {j.state === 'queued' && <span className="small muted">{j.kind === 'file' ? 'na fila de cópia' : j.kind === 'subs' ? 'na fila de legendas' : 'na fila de conversão'}</span>}
                  {j.state === 'cancelled' && <span className="small muted">parada</span>}
                  {j.state === 'error' && <span className="err small ellipsis" title={j.error}>{j.error}</span>}
                  {j.warning && <span className="small warn ellipsis" title={j.warning}><AlertTriangle size={13} />{j.warning}</span>}
                  {j.state === 'running' && j.phase && <span className="tag">{j.phase}</span>}
                  {j.method && <span className="tag">{j.method}</span>}
                  <span className="small muted">{timeAgo(j.createdAt)}</span>
                  {j.cancellable && (
                    <button className="btn btn-sm btn-danger-ghost" onClick={() => cancelTask(j)} title={j.state === 'queued' ? 'Tirar da fila' : 'Parar'}>
                      <Square size={12} />{j.state === 'queued' ? 'Tirar da fila' : 'Parar'}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

export function Toggle({ checked, onChange, title, desc }) {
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
