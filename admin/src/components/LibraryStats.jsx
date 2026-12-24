import { useCallback, useEffect, useState } from 'react';
import { Film, Tv, HardDrive, ShieldCheck, ChevronDown, ChevronUp, RefreshCw } from 'lucide-react';
import { Button, Card, Col, Progress, Row, Statistic, Tooltip } from 'antd';
import { api, formatBytes } from '../api.js';
import { Flag, langName } from '../lang.jsx';

/**
 * Resumo no topo da Biblioteca: números, espaço ocupado e análise de problemas.
 * Cada problema mostra quantos filmes e episódios o têm; um clique filtra a lista
 * (onIssue(chave, separador)). Os dados vêm de GET /admin/library/stats (api/src/lib/libstats.js).
 */
export const ISSUE_INFO = {
  missing: { label: 'Ficheiro não encontrado', hint: 'O último teste ao disco não encontrou o vídeo (apagado, movido ou disco desligado).' },
  baddisk: { label: 'Disco não configurado', hint: 'O título aponta para um disco que já não existe em Definições → Discos.' },
  probe: { label: 'Ficheiro ilegível', hint: 'O ffprobe não conseguiu ler o vídeo: provavelmente está estragado ou incompleto.' },
  audio: { label: 'Sem som no browser', hint: 'Áudio AC3/E-AC3/DTS: o vídeo toca sem som. Corrige-se convertendo só o áudio (rápido).' },
  video: { label: 'Vídeo incompatível', hint: 'Codec de vídeo que o browser não toca (XviD, H.264 10-bit…). Precisa de conversão.' },
  nosub: { label: 'Sem legenda', hint: 'Nenhuma legenda guardada (nem faixas extra).' },
  subsync: { label: 'Legenda dessincronizada?', hint: 'A verificação automática não confia nos tempos da legenda (outra versão do filme?).' },
  dup: { label: 'Duplicados', hint: 'Filmes com o mesmo IMDb ID ou episódios repetidos (mesma temporada e número).' },
  noposter: { label: 'Sem poster', hint: 'Sem imagem de capa. "Atualizar do IMDb" vai buscar as que faltam.' },
  container: { label: 'Não é MP4', hint: 'MKV/AVI: alguns browsers não abrem. Converter para MP4 resolve.' },
  noimdb: { label: 'Sem IMDb ID', hint: 'Sem ligação ao IMDb: não há rating, sinopse nem legendas automáticas.' },
  noplot: { label: 'Sem sinopse', hint: 'Falta a descrição. "Atualizar do IMDb" preenche.' },
  unscanned: { label: 'Por analisar', hint: 'Ainda não se sabe se toca no browser (a análise corre em segundo plano).' },
  nolang: { label: 'Sem língua', hint: 'Ainda sem língua original. O Whisper vai detetando (com o Whisper ligado); se não tiver certeza, escolhe-se no editor.' },
};
const ORDER = Object.keys(ISSUE_INFO);
const LEVEL_COLOR = { error: 'var(--error, #ff4d5e)', warning: '#faad14', info: 'var(--muted)' };
const HIDE_KEY = 'movies.admin.libstats.hidden';

export default function LibraryStats({ onIssue, activeIssue, onLang, activeLang, tab, reloadKey }) {
  const [s, setS] = useState(null);
  const [err, setErr] = useState('');
  const [hidden, setHidden] = useState(() => { try { return localStorage.getItem(HIDE_KEY) === '1'; } catch { return false; } });
  const [loading, setLoading] = useState(false);
  const load = useCallback(() => {
    setLoading(true);
    return api('/admin/library/stats').then((x) => { setS(x); setErr(''); }).catch((e) => setErr(e.message)).finally(() => setLoading(false));
  }, []);
  useEffect(() => { load(); }, [load, reloadKey]);
  // tamanhos ainda por medir: volta a pedir de 15 em 15 s (no máximo 8 vezes)
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (!s?.unmeasured || tries >= 8) return undefined;
    const t = setTimeout(() => { setTries((n) => n + 1); load(); }, 15000);
    return () => clearTimeout(t);
  }, [s, tries, load]);
  const toggle = () => setHidden((v) => { try { localStorage.setItem(HIDE_KEY, v ? '0' : '1'); } catch { /* */ } return !v; });

  if (err) return null; // o resumo é extra: a lista continua a funcionar
  if (!s) return null;
  const m = s.movies;
  const e = s.series;
  const healthPct = s.total ? Math.round((s.healthy / s.total) * 100) : 100;
  const issues = ORDER
    .map((k) => ({ key: k, level: s.levels[k], movies: m.issues[k] || 0, eps: e.issues[k] || 0 }))
    .filter((x) => x.movies + x.eps > 0);
  const errors = issues.filter((x) => x.level === 'error').reduce((n, x) => n + x.movies + x.eps, 0);
  const n = s.network || { movies: 0, series: 0, episodes: 0 }; // títulos da rede (APIMesh) que não tenho
  const split = (mine, net) => (net ? `${mine} ${mine === 1 ? 'local' : 'locais'} + ${net} da rede · ` : '');
  const sizeNote = s.unmeasured ? ` (${s.unmeasured} por medir)` : '';

  return (
    <div className="libstats dash mb">
      <Row gutter={[12, 12]}>
        <Col xs={12} md={6}>
          <Stat icon={Film} label="Filmes" value={m.count + n.movies} sub={`${split(m.count, n.movies)}${formatBytes(m.bytes)}`} />
        </Col>
        <Col xs={12} md={6}>
          <Stat icon={Tv} label="Séries" value={e.names + n.series} sub={`${split(e.names, n.series)}${e.count + n.episodes} episódios · ${formatBytes(e.bytes)}`} />
        </Col>
        <Col xs={12} md={6}>
          <Tooltip title={s.disks.map((d) => `${d.disk}${d.configured ? '' : ' (não configurado)'}: ${d.count} · ${formatBytes(d.bytes)}`).join('\n')} styles={{ root: { whiteSpace: 'pre-line' } }}>
            <div><Stat icon={HardDrive} label="Espaço ocupado" value={formatBytes(s.bytes)} sub={`${s.disks.length} disco(s)${sizeNote}`} /></div>
          </Tooltip>
        </Col>
        <Col xs={12} md={6}>
          <Card size="small" className={`dash-stat ${errors ? 'accent' : ''}`}>
            <div className="dash-stat-body">
              <Progress type="circle" size={40} percent={healthPct} strokeColor={healthPct >= 90 ? '#52c41a' : healthPct >= 70 ? '#faad14' : '#ff4d5e'} format={() => <ShieldCheck size={15} />} />
              <Statistic value={`${healthPct}%`} title={<>Sem problemas<span className="muted"> · {s.healthy} de {s.total}</span></>} />
            </div>
          </Card>
        </Col>
      </Row>

      <Card
        size="small" className="libstats-issues"
        title={<span className="antd-card-title">Análise de problemas{issues.length > 0 && <span className="muted small"> · {issues.length} tipo(s)</span>}</span>}
        extra={(
          <span className="row-actions">
            <Tooltip title="Atualizar"><Button type="text" size="small" loading={loading} icon={<RefreshCw size={14} />} onClick={load} /></Tooltip>
            <Button type="text" size="small" icon={hidden ? <ChevronDown size={14} /> : <ChevronUp size={14} />} onClick={toggle}>{hidden ? 'Mostrar' : 'Esconder'}</Button>
          </span>
        )}
      >
        {!hidden && (issues.length === 0 ? (
          <div className="muted small">Nenhum problema encontrado na biblioteca. 🎉</div>
        ) : (
          <div className="libstats-grid">
            {issues.map((x) => (
              <div key={x.key} className={`libstats-row ${activeIssue === x.key ? 'active' : ''}`}>
                <Tooltip title={ISSUE_INFO[x.key].hint}>
                  <span className="libstats-label"><i style={{ background: LEVEL_COLOR[x.level] }} />{ISSUE_INFO[x.key].label}</span>
                </Tooltip>
                <span className="libstats-counts">
                  <Button size="small" type={activeIssue === x.key ? 'primary' : 'default'} disabled={!x.movies} onClick={() => onIssue(x.key, 'movies')}><Film size={12} /> {x.movies}</Button>
                  <Button size="small" type={activeIssue === x.key ? 'primary' : 'default'} disabled={!x.eps} onClick={() => onIssue(x.key, 'series')}><Tv size={12} /> {x.eps}</Button>
                </span>
              </div>
            ))}
          </div>
        ))}
        {!hidden && s.langs?.length > 0 && (
          <div className="libstats-langs">
            <span className="muted small">Línguas</span>
            {s.langs.map((l) => {
              const n = tab === 'series' ? l.eps : l.movies;
              return (
                <Tooltip key={l.lang} title={`${langName(l.lang)}: ${l.movies} filme(s) · ${l.eps} episódio(s)`}>
                  <Button
                    size="small" type={activeLang === l.lang ? 'primary' : 'default'} disabled={!n && activeLang !== l.lang}
                    onClick={() => onLang?.(l.lang)} className="libstats-lang"
                  >
                    <Flag code={l.lang} />{l.lang.toUpperCase()}<span className="libstats-lang-n">{n}</span>
                  </Button>
                </Tooltip>
              );
            })}
          </div>
        )}
        {!hidden && (m.subOtherLang + e.subOtherLang > 0) && (
          <div className="muted small libstats-note">
            {m.subOtherLang + e.subOtherLang} título(s) com a legenda principal noutra língua que não o português.
          </div>
        )}
      </Card>
    </div>
  );
}

function Stat({ icon: Icon, label, value, sub }) {
  return (
    <Card size="small" className="dash-stat">
      <div className="dash-stat-body">
        <span className="dash-stat-icon"><Icon size={18} /></span>
        <Statistic value={value} title={<>{label}{sub && <span className="muted"> · {sub}</span>}</>} />
      </div>
    </Card>
  );
}
