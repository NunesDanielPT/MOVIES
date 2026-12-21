import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Save, Plug, Globe, Download, Database, HardDrive, FolderSync, CheckCircle2, AlertTriangle, ListChecks, ExternalLink, Magnet, Captions, FileVideo, Clock, Square, Ban, Film, AudioLines, Network, RefreshCw } from 'lucide-react';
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
  const [dirty, setDirty] = useState(false);
  const [autoSubs, setAutoSubs] = useState(false);
  const [tmdbTest, setTmdbTest] = useState(null);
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const set = (k, v) => { setS((x) => ({ ...x, [k]: v })); setDirty(true); };
  const [osUse, setOsUse] = useState(null);
  useEffect(() => { api('/admin/opensubtitles/usage').then(setOsUse).catch(() => {}); }, []);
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

  async function testTmdbKey() {
    setTmdbTest({ busy: true });
    try { setTmdbTest(await api('/admin/settings/test-tmdb', { method: 'POST', body: { key: s.tmdb_api_key } })); }
    catch (e) { setTmdbTest({ ok: false, error: e.message }); }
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
        <ConnectionsCard />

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
          <p className="small muted">As marcas fazem-se na Biblioteca → série → episódio → <b>Intro e créditos</b> (à mão ou com <b>Detetar automaticamente</b>). Vale para o site e para o APK.</p>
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
          <div className="mt-s" />
          <Toggle checked={s.markers_auto} onChange={(v) => set('markers_auto', v)} title="Detetar a intro e os créditos sozinho" desc="Nas temporadas novas (com 2 ou mais episódios), compara o som dos episódios para encontrar a intro e usa o som, a imagem (texto a rolar, ecrã preto) e a falta de diálogo para encontrar os créditos. Corre em Tarefas, com prioridade baixa, e nunca muda as marcas feitas à mão." />
          <div className="mt-s" />
          <Toggle checked={s.player_thumbs} onChange={(v) => set('player_thumbs', v)} title="Miniaturas na barra de tempo (site)" desc="Ao passar o rato na barra aparece a imagem daquele momento. São geradas na 1.ª vez que alguém vê o título (≈200 KB cada, com prioridade baixa)." />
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
          <h3 className="section-title"><Film size={17} />TMDB</h3>
          <p className="small muted">Com a chave do TMDB, a página de cada filme/série no site ganha o logótipo do título, uma imagem de fundo larga, o elenco com fotos, a sinopse em português (quando existe) e trailers do YouTube.</p>
          <div className="mt-s" />
          <Field label="Chave do TMDB" hint={<>Serve a "API Key" ou o "API Read Access Token". Em <a className="link" href="https://www.themoviedb.org/settings/api" target="_blank" rel="noreferrer">themoviedb.org → Definições → API <ExternalLink size={11} /></a>.</>}>
            <input className="input" type="password" {...bind('tmdb_api_key')} autoComplete="off" placeholder="sem chave = só IMDb" />
          </Field>
          <div className="mt-s" />
          <Field label="Língua" hint="Para a sinopse e o logótipo (ex.: pt-PT, pt-BR, en-US).">
            <input className="input mono" {...bind('tmdb_language')} placeholder="pt-PT" />
          </Field>
          <div className="row-actions mt-s">
            <button className="btn btn-sm btn-ghost" onClick={testTmdbKey} disabled={tmdbTest?.busy || !s.tmdb_api_key}>{tmdbTest?.busy ? <Spinner /> : <Plug size={14} />}Testar</button>
            {tmdbTest && !tmdbTest.busy && (tmdbTest.ok
              ? <span className="ok small"><CheckCircle2 size={15} /> Ligado · {tmdbTest.sample}{dirty && <b className="warn"> — falta carregar em Guardar</b>}</span>
              : <span className="err small"><AlertTriangle size={15} /> {tmdbTest.error}</span>)}
          </div>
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
            <Field label="Tempo máximo à espera do indexador (s)" hint="O Jackett só responde quando todos os indexadores responderem. Se aparecer “demorou mais de … s”, desativa o indexador lento no Jackett ou aumenta isto.">
              <input className="input" type="number" min="10" max="300" {...bind('torznab_timeout')} placeholder="90" />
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
            <Field label="Downloads por dia" hint={`Limite da conta no OpenSubtitles (0 = sem limite). As tarefas automáticas só usam metade; o resto fica para ti.${osUse ? ` Hoje: ${osUse.used}${osUse.limit ? ` de ${osUse.limit}` : ''}${osUse.blocked ? ' — o OpenSubtitles recusou downloads hoje; as automáticas param até amanhã' : ''}.` : ''}`}>
              <input className="input mono" type="number" min="0" {...bind('opensubtitles_daily_limit')} />
            </Field>
          </div>
          <Toggle checked={s.subtitle_all_languages} onChange={(v) => set('subtitle_all_languages', v)} title="Mostrar todas as línguas no player" desc="Desligado: só as línguas acima." />
          <Toggle checked={s.subtitle_auto} onChange={(v) => set('subtitle_auto', v)} title="Procurar legenda automaticamente ao importar" desc="Se o torrent não trouxer legenda, guarda a melhor na primeira língua disponível." />
          <Toggle checked={s.subtitle_auto_sync} onChange={(v) => set('subtitle_auto_sync', v)} title="Acertar o atraso das legendas sozinho" desc="Compara as frases de cada legenda guardada com a voz do vídeo e corrige o atraso/adiantamento (e a velocidade, ex.: legenda feita para 25 fps). Só grava quando tem confiança; as acertadas à mão ficam como estão. Corre em Tarefas, um título de cada vez, com prioridade baixa (lê o som do ficheiro todo)." />
          <Toggle checked={s.subtitle_auto_replace} onChange={(v) => set('subtitle_auto_replace', v)} title="Trocar as legendas que não batem certo" desc="Quando uma legenda parece de outra versão do vídeo, procura no OpenSubtitles uma feita para este ficheiro (pelo hash) ou do mesmo release, confirma-a contra a voz e troca. No máximo 3 downloads por título, só com orçamento automático disponível, e cada título só volta a ser tentado ao fim de 30 dias. As carregadas à mão e as do próprio ficheiro nunca são trocadas sozinhas." />
          <div className="test-row">
            <button className="btn btn-ghost" disabled={autoSubs} onClick={runAutoSubs}>{autoSubs ? <Spinner /> : <Captions size={15} />}Procurar para todos os títulos sem legenda</button>
            {autoResult && <span className="small muted">{autoResult}</span>}
          </div>
        </section>

        <WhisperSettings s={s} set={set} bind={bind} />

        <section className="card pad">
          <h3 className="section-title"><HardDrive size={17} />Discos</h3>
          <p className="small muted">Os caminhos dos discos, o espaço e a leitura/escrita estão na página própria.</p>
          <Link className="btn btn-ghost" to="/discos"><HardDrive size={15} />Abrir Discos</Link>
        </section>

        <section className="card pad span-2">
          <h3 className="section-title"><ListChecks size={17} />Tarefas</h3>
          <p className="small muted">As cópias, conversões e extração de legendas (e quantas correm ao mesmo tempo) estão agora em <Link to="/tarefas">Tarefas</Link>, no menu da esquerda.</p>
        </section>
      </div>
    </div>
  );
}

/** estado das ligações aos serviços de que a API depende (MySQL, Redis, uTorrent, Jackett, Whisper) */
const CONN_STATE = { ok: 'Ligado', warn: 'Com aviso', error: 'Sem ligação', off: 'Desligado' };
function ConnectionsCard() {
  const [rows, setRows] = useState(null);
  const [busy, setBusy] = useState(false);
  const [at, setAt] = useState(null);
  async function check() {
    setBusy(true);
    try { setRows(await api('/admin/connections')); setAt(new Date()); } catch (e) { setRows([{ key: 'api', name: 'API', role: '', target: '', state: 'error', detail: e.message }]); }
    finally { setBusy(false); }
  }
  useEffect(() => {
    check();
    const t = setInterval(check, 30000); // atualiza sozinho enquanto a página está aberta
    return () => clearInterval(t);
  }, []);
  return (
    <section className="card pad span-2">
      <div className="conn-head">
        <h3 className="section-title"><Network size={17} />Ligações</h3>
        <span className="small muted">{at ? `verificado às ${at.toLocaleTimeString('pt-PT')} · atualiza a cada 30 s` : ''}</span>
        <button className="btn btn-sm btn-ghost ml-auto" onClick={check} disabled={busy}>{busy ? <Spinner /> : <RefreshCw size={14} />}Verificar</button>
      </div>
      {!rows ? <div className="loading-block"><Spinner /></div> : (
        <div className="conn-table-wrap">
          <table className="table conn-table">
            <thead><tr><th>Serviço</th><th>Estado</th><th>Endereço</th><th>Detalhe</th><th className="num">Tempo</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key}>
                  <td><b>{r.name}</b>{r.role && <span className="small muted block">{r.role}</span>}</td>
                  <td><span className={`conn-state ${r.state}`}><span className="conn-dot" />{CONN_STATE[r.state] || r.state}</span></td>
                  <td className="mono small">{r.target}</td>
                  <td className="small">{r.detail}</td>
                  <td className="num small muted">{r.state === 'off' || r.ms == null ? '' : `${r.ms} ms`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** Whisper (contentor movies-whisper, opcional): desligado = as legendas acertam-se só pela voz no som */
function WhisperSettings({ s, set, bind }) {
  const [test, setTest] = useState(null);
  async function runTest() {
    setTest({ busy: true });
    try {
      setTest(await api(`/admin/whisper/test?url=${encodeURIComponent(s.whisper_url || '')}`));
    } catch (e) { setTest({ error: e.message }); }
  }
  const on = !!s.whisper_enabled;
  return (
    <section className="card pad span-2">
      <h3 className="section-title"><AudioLines size={17} />Whisper (reconhecimento de voz)</h3>
      <Toggle checked={on} onChange={(v) => set('whisper_enabled', v)} title="Usar o Whisper nas legendas"
        desc="Desligado: as legendas acertam-se só pela deteção de voz no som, como até agora (rápido, sem gráfica). Ligado: quando essa deteção não tem confiança (música alta, ação, pouco diálogo), o Whisper ouve o filme palavra a palavra e acerta-a com precisão; também gera legendas para títulos que não têm nenhuma. Precisa do contentor movies-whisper (ver portainer/stack-whisper.yml). Com uma gráfica NVIDIA um filme demora minutos; só com o processador funciona, mas é bem mais lento." />
      {on && (
        <>
          <div className="form-grid mt-s">
            <Field label="URL do serviço" span={2} hint="Na mesma rede Docker: http://movies-whisper:9000">
              <input className="input mono" {...bind('whisper_url')} />
            </Field>
            <Field label="Modelo" hint="small: rápido e cabe em qualquer gráfica · medium / large-v3-turbo: melhor texto (precisam de ~2–3 GB na gráfica). Descarrega-se sozinho na 1.ª vez.">
              <select className="input" {...bind('whisper_model')}>
                {['tiny', 'base', 'small', 'medium', 'large-v3-turbo', 'large-v3'].map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            </Field>
            <Field label="Legendas geradas" hint="O Whisper só traduz para inglês. Na língua falada, um filme em inglês dá uma legenda em inglês.">
              <select className="input" {...bind('whisper_task')}>
                <option value="transcribe">Na língua falada</option>
                <option value="translate">Traduzidas para inglês</option>
              </select>
            </Field>
          </div>
          <Toggle checked={s.whisper_auto_generate} onChange={(v) => set('whisper_auto_generate', v)} title="Gerar sozinho para os títulos sem legenda"
            desc="Em Tarefas, um título de cada vez, só quando o OpenSubtitles não tinha nenhuma (títulos sem legenda nenhuma há mais de 30 min). Uma legenda escolhida por ti nunca é substituída por uma gerada." />
          <div className="test-row">
            <button className="btn btn-ghost" onClick={runTest} disabled={test?.busy}>{test?.busy ? <Spinner /> : <Plug size={15} />} Testar ligação</button>
            {test && !test.busy && (test.ok
              ? <span className="ok small"><CheckCircle2 size={15} /> Ligado · {test.device === 'cuda' ? `gráfica NVIDIA (${test.compute_type})` : 'só processador (mais lento)'}{test.loaded ? ` · modelo ${test.model} carregado` : ''}{test.busy ? ' · a trabalhar' : ''}{test.note ? ` · ${test.note}` : ''}</span>
              : <span className="err small"><AlertTriangle size={15} /> {test.error}</span>)}
          </div>
          <p className="small muted mt-s">Guarda as definições depois de mudar o URL ou o modelo.</p>
        </>
      )}
    </section>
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
