import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Save, Plug, Globe, Download, Database, HardDrive, FolderSync, CheckCircle2, AlertTriangle, ListChecks, ExternalLink, Magnet, Captions, FileVideo, Film, AudioLines, Network, RefreshCw, Sparkles } from 'lucide-react';
import { App, Button, Card, Input, Select, Spin } from 'antd';
import { api, SITE_URL } from '../api.js';
import FfmpegSettings from '../components/FfmpegSettings.jsx';
import ResponsiveTable from '../components/ResponsiveTable.jsx';
import { AForm, AField, SwitchRow } from '../components/AntdForm.jsx';
import { useSite } from '../App.jsx';
import { BrowserNotifySettings } from '../components/BrowserNotify.jsx';

const Toggle = SwitchRow;
const opts = (list) => list.map(([value, label]) => ({ value, label }));

export default function Settings() {
  const { message } = App.useApp();
  const navigate = useNavigate();
  const toast = (text, type = 'success') => message[type === 'error' ? 'error' : 'success'](text);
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
  const bindSel = (k) => ({ value: s?.[k] == null ? undefined : String(s[k]), onChange: (v) => set(k, v), style: { width: '100%' } });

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

  if (!s) return <div className="page"><div className="loading-block"><Spin /></div></div>;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Definições</h1>
          <p className="muted">Tudo é guardado na base de dados e aplicado na hora — sem reiniciar nada.</p>
        </div>
        <div className="head-actions"><Button type="primary" disabled={!dirty} loading={saving} icon={<Save size={16} />} onClick={save}>Guardar alterações</Button></div>
      </div>

      <AForm className="settings-grid">
        <ConnectionsCard />

        <Card title={<span className="antd-card-title"><Globe size={17} />Site</span>}>
          <div className="form-grid">
            <AField label="Nome do site" span={2}><Input {...bind('site_name')} /></AField>
          </div>
          <Toggle checked={s.require_login} onChange={(v) => set('require_login', v)} title="Exigir login para ver" desc="Desligado: qualquer pessoa com o link vê o catálogo (sem 'A minha lista' nem 'Continuar a ver')." />
          <Toggle checked={s.allow_signup} onChange={(v) => set('allow_signup', v)} title="Permitir criar conta no site" desc="Desligado: só tu crias contas em Utilizadores." />
          <div className="section-label mt">Introdução antes dos filmes</div>
          <Toggle checked={s.intro_enabled} onChange={(v) => set('intro_enabled', v)} title="Mostrar a introdução MOVIESFLIX" desc="Animação com o logotipo antes de começar um filme ou episódio. Pode ser saltada com um clique." />
          {s.intro_enabled && (<>
            <Toggle checked={s.intro_sound} onChange={(v) => set('intro_sound', v)} title="Com som" desc="Som de abertura sintetizado no browser." />
            <div className="form-grid">
              <AField label="Quando mostrar" span={2}>
                <Select {...bindSel('intro_frequency')} options={opts([['always', 'Sempre que começa um filme ou episódio'], ['session', 'Uma vez por sessão (até fechar o browser)'], ['title', 'Uma vez por título (não repete no mesmo filme/série)']])} />
              </AField>
            </div>
            <Button size="small" href={`${SITE_URL || '/'}?intro=preview`} target="_blank" rel="noreferrer" icon={<ExternalLink size={13} />}>Pré-visualizar no site</Button>
          </>)}
          <div className="section-label mt">Séries: intro e créditos de cada episódio</div>
          <p className="small muted">As marcas fazem-se na Biblioteca → série → episódio → <b>Intro e créditos</b> (à mão ou com <b>Detetar automaticamente</b>). Vale para o site e para o APK.</p>
          <div className="form-grid">
            <AField label="Saltar intro" span={2}>
              <Select {...bindSel('player_skip_intro')} options={opts([['button', 'Mostrar o botão “Saltar intro”'], ['auto', 'Saltar sozinho (sem perguntar)'], ['off', 'Não fazer nada']])} />
            </AField>
            <AField label="Próximo episódio nos créditos" span={2}>
              <Select {...bindSel('player_next_countdown')} options={opts([['0', 'Só o botão (não passa sozinho)'], ...['5', '10', '15', '20', '30'].map((n) => [n, `Contagem de ${n} s e passa sozinho`])])} />
            </AField>
          </div>
          <div className="mt-s" />
          <Toggle checked={s.markers_auto} onChange={(v) => set('markers_auto', v)} title="Detetar a intro e os créditos sozinho" desc="Nas temporadas novas (com 2 ou mais episódios), compara o som dos episódios para encontrar a intro e usa o som, a imagem (texto a rolar, ecrã preto) e a falta de diálogo para encontrar os créditos. Corre em Tarefas, com prioridade baixa, e nunca muda as marcas feitas à mão." />
          <div className="mt-s" />
          <Toggle checked={s.player_thumbs} onChange={(v) => set('player_thumbs', v)} title="Miniaturas na barra de tempo (site)" desc="Ao passar o rato na barra aparece a imagem daquele momento. São geradas na 1.ª vez que alguém vê o título (≈200 KB cada, com prioridade baixa)." />
        </Card>

        <Card title={<span className="antd-card-title"><Download size={17} />uTorrent (WebUI)</span>}>
          <div className="form-grid cols-4">
            <AField label="Host / IP" span={3}><Input {...bind('utorrent_host')} placeholder="192.168.1.10 ou host.docker.internal" /></AField>
            <AField label="Porta"><Input {...bind('utorrent_port')} /></AField>
            <AField label="Utilizador" span={2}><Input {...bind('utorrent_user')} autoComplete="off" /></AField>
            <AField label="Palavra-passe" span={2}><Input.Password {...bind('utorrent_pass')} autoComplete="new-password" /></AField>
          </div>
          <Toggle checked={s.utorrent_ssl} onChange={(v) => set('utorrent_ssl', v)} title="HTTPS" desc="Só se a WebUI estiver atrás de HTTPS." />
          <div className="test-row">
            <Button onClick={testUt} loading={testing} icon={<Plug size={15} />}>Testar ligação</Button>
            {test && (test.ok
              ? <span className="ok small"><CheckCircle2 size={15} /> Ligado (build {test.build})</span>
              : <span className="err small"><AlertTriangle size={15} /> {test.error}</span>)}
          </div>
        </Card>

        <Card title={<span className="antd-card-title"><Database size={17} />IMDb</span>}>
          <AField label="URL de pesquisa do IMDb" hint="{search} é substituído pelo texto. Dá título, ano e poster sem chave.">
            <Input className="mono" {...bind('imdb_suggest_url')} />
          </AField>
          <div className="mt-s" />
          <AField label="Chave OMDb (opcional)" hint={<>Só para completar rating, sinopse e géneros. Grátis em <a className="link" href="https://www.omdbapi.com/apikey.aspx" target="_blank" rel="noreferrer">omdbapi.com <ExternalLink size={11} /></a>.</>}>
            <Input.Password {...bind('omdb_api_key')} autoComplete="off" />
          </AField>
        </Card>

        <Card title={<span className="antd-card-title"><Film size={17} />TMDB</span>}>
          <p className="small muted">Com a chave do TMDB, a página de cada filme/série no site ganha o logótipo do título, uma imagem de fundo larga, o elenco com fotos, a sinopse em português (quando existe) e trailers do YouTube.</p>
          <div className="mt-s" />
          <AField label="Chave do TMDB" hint={<>Serve a "API Key" ou o "API Read Access Token". Em <a className="link" href="https://www.themoviedb.org/settings/api" target="_blank" rel="noreferrer">themoviedb.org → Definições → API <ExternalLink size={11} /></a>.</>}>
            <Input.Password {...bind('tmdb_api_key')} autoComplete="off" placeholder="sem chave = só IMDb" />
          </AField>
          <div className="mt-s" />
          <AField label="Língua" hint="Para a sinopse e o logótipo (ex.: pt-PT, pt-BR, en-US).">
            <Input className="mono" {...bind('tmdb_language')} placeholder="pt-PT" />
          </AField>
          <div className="test-row">
            <Button size="small" onClick={testTmdbKey} loading={!!tmdbTest?.busy} disabled={!s.tmdb_api_key} icon={<Plug size={14} />}>Testar</Button>
            {tmdbTest && !tmdbTest.busy && (tmdbTest.ok
              ? <span className="ok small"><CheckCircle2 size={15} /> Ligado · {tmdbTest.sample}{dirty && <b className="warn"> — falta carregar em Guardar</b>}</span>
              : <span className="err small"><AlertTriangle size={15} /> {tmdbTest.error}</span>)}
          </div>
        </Card>

        <Card title={<span className="antd-card-title"><FolderSync size={17} />Importação</span>}>
          <div className="form-grid">
            <AField label="Modo por defeito" span={2}>
              <Select {...bindSel('default_import_mode')} options={opts([['hardlink', 'Ligar (hardlink) — continua a semear, não gasta espaço'], ['copy', 'Copiar'], ['move', 'Mover']])} />
            </AField>
            <AField label="Mapeamento de caminhos uTorrent → API" span={2} hint="Só se o uTorrent vir os ficheiros noutro caminho. Ex.: D:\Torrents=>/media/torrents ; vários separados por ;">
              <Input className="mono" {...bind('torrent_path_map')} placeholder="vazio = mesmo caminho" />
            </AField>
          </div>
        </Card>

        <Card className="span-2" title={<span className="antd-card-title"><Magnet size={17} />Fontes de torrents</span>}>
          <div className="form-grid">
            <AField label="API de filmes (formato YTS)" span={2} hint="URL base da API. É chamado <URL>/v2/list_movies.json — aceita também o endpoint completo. Usado em Procurar → Filmes.">
              <Input className="mono" {...bind('yts_api_url')} placeholder="https://…/api" />
            </AField>
            <AField label="Indexador Torznab (Jackett / Prowlarr)" hint="Ex.: http://jackett:9117/api/v2.0/indexers/all/results/torznab — usado em Procurar → Séries.">
              <Input className="mono" {...bind('torznab_url')} placeholder="http://…/torznab" />
            </AField>
            <AField label="Chave da API Torznab" hint={s._jackett_auto_key ? 'Vazio = lida automaticamente do Jackett do stack ✓' : null}>
              <Input.Password {...bind('torznab_api_key')} autoComplete="off" placeholder={s._jackett_auto_key ? 'automática (Jackett)' : ''} />
            </AField>
            <AField label="Tempo máximo à espera do indexador (s)" hint="O Jackett só responde quando todos os indexadores responderem. Se aparecer “demorou mais de … s”, desativa o indexador lento no Jackett ou aumenta isto.">
              <Input type="number" min="10" max="300" {...bind('torznab_timeout')} placeholder="90" />
            </AField>
            <AField label="Trackers adicionados aos magnets" span={2} hint="Um por linha. Usados nos magnets gerados a partir de hashes.">
              <Input.TextArea className="mono" rows={4} {...bind('magnet_trackers')} />
            </AField>
          </div>
        </Card>

        <Card className="span-2" title={<span className="antd-card-title"><FileVideo size={17} />Ficheiros da biblioteca</span>}>
          <p className="small muted">Os vídeos ficam com o nome pelo IMDb ID e com a <b>extensão original</b> (um .mkv importado fica <span className="mono">tt….mkv</span>). Na Biblioteca, os que não são MP4 têm o botão <b>Converter para MP4</b> (o vídeo só é recodificado se o browser não o conseguir tocar). Se o padrão terminar em <span className="mono">.mp4</span>, essa parte segue a extensão real; também podes usar <span className="mono">{'{ext}'}</span>. Caminhos relativos à pasta do disco; placeholders: <span className="mono">{'{imdbid} {season} {episode} {name} {year}'}</span>.</p>
          <div className="form-grid cols-4">
            <AField label="Filmes" span={2} hint="Ex.: tt8310486.mp4 → movies/{imdbid}.mp4 ou só {imdbid}.mp4">
              <Input className="mono" {...bind('movie_path_pattern')} />
            </AField>
            <AField label="Episódios" span={2} hint="Ex.: tt14452776_s01_e01.mp4">
              <Input className="mono" {...bind('episode_path_pattern')} />
            </AField>
          </div>
          <p className="small muted mt-s">⚠️ Mudar os padrões não move os ficheiros que já existem — a app passa a procurá-los no novo sítio.</p>
        </Card>

        <FfmpegSettings s={s} set={set} Toggle={Toggle} />

        <Card className="span-2" title={<span className="antd-card-title"><Captions size={17} />Legendas (OpenSubtitles)</span>}>
          <div className="form-grid">
            <AField label="URL de pesquisa" span={2} hint="Placeholders: {imdbid} (só números), {imdbid_tt}, {season}, {episode}, {lang}. No formato /search/… a temporada, o episódio e a língua são acrescentados sozinhos.">
              <Input className="mono" {...bind('opensubtitles_url')} />
            </AField>
            <AField label="User-Agent" hint="O OpenSubtitles exige um; TemporaryUserAgent funciona para testes.">
              <Input className="mono" {...bind('opensubtitles_user_agent')} />
            </AField>
            <AField label="Línguas (por ordem de preferência)" hint="Códigos de 3 letras: por, pob, eng, spa, fre…">
              <Input className="mono" {...bind('subtitle_languages')} />
            </AField>
            <AField label="Downloads por dia" hint={`Limite da conta no OpenSubtitles (0 = sem limite). As tarefas automáticas só usam metade; o resto fica para ti.${osUse ? ` Hoje: ${osUse.used}${osUse.limit ? ` de ${osUse.limit}` : ''}${osUse.blocked ? ' — o OpenSubtitles recusou downloads hoje; as automáticas param até amanhã' : ''}.` : ''}`}>
              <Input className="mono" type="number" min="0" {...bind('opensubtitles_daily_limit')} />
            </AField>
          </div>
          <Toggle checked={s.subtitle_all_languages} onChange={(v) => set('subtitle_all_languages', v)} title="Mostrar todas as línguas no player" desc="Desligado: só as línguas acima." />
          <Toggle checked={s.subtitle_auto} onChange={(v) => set('subtitle_auto', v)} title="Procurar legenda automaticamente ao importar" desc="Se o torrent não trouxer legenda, guarda a melhor na primeira língua disponível." />
          <Toggle checked={s.subtitle_auto_sync} onChange={(v) => set('subtitle_auto_sync', v)} title="Acertar o atraso das legendas sozinho" desc="Compara as frases de cada legenda guardada com a voz do vídeo e corrige o atraso/adiantamento (e a velocidade, ex.: legenda feita para 25 fps). Só grava quando tem confiança; as acertadas à mão ficam como estão. Corre em Tarefas, um título de cada vez, com prioridade baixa (lê o som do ficheiro todo)." />
          <Toggle checked={s.subtitle_auto_replace} onChange={(v) => set('subtitle_auto_replace', v)} title="Trocar as legendas que não batem certo" desc="Quando uma legenda parece de outra versão do vídeo, procura no OpenSubtitles uma feita para este ficheiro (pelo hash) ou do mesmo release, confirma-a contra a voz e troca. No máximo 3 downloads por título, só com orçamento automático disponível, e cada título só volta a ser tentado ao fim de 30 dias. As carregadas à mão e as do próprio ficheiro nunca são trocadas sozinhas." />
          <div className="test-row">
            <Button loading={autoSubs} onClick={runAutoSubs} icon={<Captions size={15} />}>Procurar para todos os títulos sem legenda</Button>
            {autoResult && <span className="small muted">{autoResult}</span>}
          </div>
        </Card>

        <WhisperSettings s={s} set={set} bind={bind} bindSel={bindSel} />

        <DiskWatchSettings s={s} set={set} onOpenDisks={() => navigate('/discos')} />
        <BrowserNotifySettings />
        <ChangelogSettings s={s} set={set} bind={bind} />

        <Card className="span-2" title={<span className="antd-card-title"><ListChecks size={17} />Tarefas</span>}>
          <p className="small muted">As cópias, conversões e extração de legendas (e quantas correm ao mesmo tempo) estão agora em <Link to="/tarefas">Tarefas</Link>, no menu da esquerda.</p>
        </Card>
      </AForm>
    </div>
  );
}

/** estado das ligações aos serviços de que a API depende (MySQL, Redis, uTorrent, Jackett, Whisper) */
const CONN_STATE = { ok: 'Ligado', warn: 'Com aviso', error: 'Sem ligação', off: 'Desligado' };
/** Novidades: de quanto em quanto tempo se vai ao GitHub (api/src/lib/changelog.js) */
function ChangelogSettings({ s, set, bind }) {
  return (
    <Card title={<span className="antd-card-title"><Sparkles size={17} />Novidades</span>}
      extra={<Link to="/novidades"><Button size="small" icon={<Sparkles size={14} />}>Abrir Novidades</Button></Link>}>
      <p className="small muted">A página Novidades lê os pull requests do GitHub. Sem chave, o GitHub só aceita 60 pedidos por hora por IP, partilhados com tudo o que sai pela mesma ligação (outros servidores, a máquina de teste…).</p>
      <AField label="Ir ao GitHub sozinho de">
        <Select value={String(s?.changelog_every_h ?? 12)} onChange={(v) => set('changelog_every_h', v)} style={{ width: '100%' }}
          options={[['1', '1 em 1 hora'], ['6', '6 em 6 horas'], ['12', '12 em 12 horas (2× por dia)'], ['24', '24 em 24 horas'], ['168', '1 vez por semana']].map(([value, label]) => ({ value, label }))} />
      </AField>
      <div className="mt-s" />
      <AField label="Chave do GitHub (opcional)" hint={<>Sobe o limite para 5000 pedidos por hora. Basta um token <i>fine-grained</i> sem permissões extra (só leitura de repositórios públicos), criado em <a className="link" href="https://github.com/settings/personal-access-tokens" target="_blank" rel="noreferrer">github.com/settings <ExternalLink size={11} /></a>.</>}>
        <Input.Password {...bind('github_token')} autoComplete="off" placeholder="sem chave = 60 pedidos por hora" />
      </AField>
      <p className="small muted mt-s">O botão Atualizar na página Novidades vai sempre ao GitHub, exceto enquanto ele estiver a limitar.</p>
    </Card>
  );
}

/** vigia dos discos (api/src/lib/diskwatch.js) */
function DiskWatchSettings({ s, set, onOpenDisks }) {
  return (
    <Card title={<span className="antd-card-title"><HardDrive size={17} />Discos</span>}
      extra={<Button size="small" onClick={onOpenDisks} icon={<HardDrive size={14} />}>Abrir Discos</Button>}>
      <Toggle checked={s.disk_watch} onChange={(v) => set('disk_watch', v)} title="Avisar quando um disco desaparece"
        desc="Vê de minuto a minuto se a pasta de cada disco responde (só lê, não escreve nada). Quando um disco fica indisponível ou volta, aparece um aviso no Painel, nos Discos e em Segurança → Alertas." />
      <p className="small muted mt-s">Os caminhos dos discos, o espaço e a leitura/escrita estão na página Discos.</p>
    </Card>
  );
}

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
  const columns = [
    { title: 'Serviço', key: 'name', mobile: true, render: (_, r) => <><b>{r.name}</b>{r.role && <span className="small muted block">{r.role}</span>}</> },
    { title: 'Estado', key: 'state', mobile: true, mobileWidth: 120, width: 140, render: (_, r) => <span className={`conn-state ${r.state}`}><span className="conn-dot" />{CONN_STATE[r.state] || r.state}</span> },
    { title: 'Endereço', dataIndex: 'target', key: 'target', render: (v) => <span className="mono small conn-target">{v}</span> },
    { title: 'Detalhe', dataIndex: 'detail', key: 'detail', render: (v) => <span className="small">{v}</span> },
    { title: 'Tempo', key: 'ms', align: 'right', width: 90, render: (_, r) => <span className="small muted">{r.state === 'off' || r.ms == null ? '' : `${r.ms} ms`}</span> },
  ];
  return (
    <Card className="span-2">
      <div className="conn-head">
        <h3 className="section-title"><Network size={17} />Ligações</h3>
        <span className="small muted">{at ? `verificado às ${at.toLocaleTimeString('pt-PT')} · atualiza a cada 30 s` : ''}</span>
        <Button size="small" className="ml-auto" onClick={check} loading={busy} icon={<RefreshCw size={14} />}>Verificar</Button>
      </div>
      {!rows ? <div className="loading-block"><Spin /></div> : (
        <ResponsiveTable size="small" rowKey="key" columns={columns} dataSource={rows} pagination={false} className="conn-antd" />
      )}
    </Card>
  );
}

/** Whisper (contentor movies-whisper, opcional): desligado = as legendas acertam-se só pela voz no som */
function WhisperSettings({ s, set, bind, bindSel }) {
  const [test, setTest] = useState(null);
  async function runTest() {
    setTest({ busy: true });
    try {
      setTest(await api(`/admin/whisper/test?url=${encodeURIComponent(s.whisper_url || '')}`));
    } catch (e) { setTest({ error: e.message }); }
  }
  const on = !!s.whisper_enabled;
  return (
    <Card className="span-2" title={<span className="antd-card-title"><AudioLines size={17} />Whisper (reconhecimento de voz)</span>}>
      <Toggle checked={on} onChange={(v) => set('whisper_enabled', v)} title="Usar o Whisper (interruptor geral)"
        desc="Liga e desliga TUDO o que usa o Whisper: gerar legendas, acertar legendas pela fala e detetar a língua dos títulos. Desligar pára logo o que estiver a correr e tira da fila o que estiver à espera (vê em Tarefas); a língua dos títulos novos continua a vir do IMDb e as legendas acertam-se só pela deteção de voz no som (rápido, sem gráfica). Ligado: precisa do contentor movies-whisper (ver portainer/stack-whisper.yml). Com uma gráfica NVIDIA um filme demora minutos; só com o processador o servidor pode ficar a 100% enquanto o Whisper trabalha — usa o modelo tiny ou base, ou deixa-o desligado." />
      {on && (
        <>
          <div className="form-grid mt-s">
            <AField label="URL do serviço" span={2} hint="Na mesma rede Docker: http://movies-whisper:9000">
              <Input className="mono" {...bind('whisper_url')} />
            </AField>
            <AField label="Modelo" hint="small: rápido e cabe em qualquer gráfica · medium / large-v3-turbo: melhor texto (precisam de ~2–3 GB na gráfica). Descarrega-se sozinho na 1.ª vez.">
              <Select {...bindSel('whisper_model')} options={['tiny', 'base', 'small', 'medium', 'large-v3-turbo', 'large-v3'].map((m) => ({ value: m, label: m }))} />
            </AField>
            <AField label="Legendas geradas" hint="Em português: o Whisper escreve o que é dito e o próprio contentor traduz para português de Portugal (de outra língua, passa pelo inglês). Um filme já falado em português fica tal como é dito. Na língua falada, um filme em inglês dá uma legenda em inglês.">
              <Select {...bindSel('whisper_task')} options={opts([['transcribe', 'Na língua falada'], ['translate', 'Traduzidas para inglês'], ['pt', 'Traduzidas para português']])} />
            </AField>
          </div>
          <Toggle checked={s.whisper_auto_generate} onChange={(v) => set('whisper_auto_generate', v)} title="Gerar sozinho para os títulos sem legenda"
            desc="Em Tarefas, um título de cada vez, só quando o OpenSubtitles não tinha nenhuma (títulos sem legenda nenhuma há mais de 30 min). Uma legenda escolhida por ti nunca é substituída por uma gerada." />
          <div className="test-row">
            <Button onClick={runTest} loading={!!test?.busy} icon={<Plug size={15} />}>Testar ligação</Button>
            {test && !test.busy && (test.ok
              ? <span className="ok small"><CheckCircle2 size={15} /> Ligado · {test.device === 'cuda' ? `gráfica NVIDIA (${test.compute_type})` : 'só processador (mais lento)'}{test.loaded ? ` · modelo ${test.model} carregado` : ''}{test.busy ? ' · a trabalhar' : ''}{test.note ? ` · ${test.note}` : ''}{test.translate?.includes('pt') ? ' · traduz para português' : ' · sem tradução para português (atualiza a imagem do movies-whisper)'}</span>
              : <span className="err small"><AlertTriangle size={15} /> {test.error}</span>)}
          </div>
          <p className="small muted mt-s">Guarda as definições depois de mudar o URL ou o modelo.</p>
        </>
      )}
    </Card>
  );
}
