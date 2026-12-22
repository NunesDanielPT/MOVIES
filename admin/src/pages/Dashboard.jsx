import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Film, Tv, Users, Eye, Inbox, HardDrive, Download, ArrowDown, ArrowUp, AlertTriangle, ImageOff, Captions, CheckCircle2,
} from 'lucide-react';
import { api, imageUrl, formatBytes, formatSpeed, timeAgo, epCode } from '../api.js';
import { Alert, Avatar, Card, Col, Empty, Progress, Row, Spin, Statistic, Tag } from 'antd';
import { Poster } from '../components/ui.jsx';
import BigStat from '../components/BigStat.jsx';

const pct = (v) => Math.max(0, Math.min(100, v || 0));
const none = (text) => <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={text} />;
// colunas por tamanho de ecrã (Ant Design: xs < 576 · sm ≥ 576 · md ≥ 768 · lg ≥ 992 · xl ≥ 1200)
const STAT_COL = { xs: 12, md: 8, xl: { flex: '20%' } };
const HALF = { xs: 24, lg: 12 };

export default function Dashboard() {
  const [d, setD] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const load = () => api('/admin/dashboard').then(setD).catch((e) => setError(e.message));
    load();
    const id = setInterval(() => document.visibilityState === 'visible' && load(), 10000);
    return () => clearInterval(id);
  }, []);

  if (error) return <div className="page"><Alert type="error" showIcon title={error} /></div>;
  if (!d) return <div className="page"><div className="loading-block"><Spin /></div></div>;
  const c = d.counts;
  const t = d.torrents;

  return (
    <div className="page dash">
      <div className="page-head">
        <div>
          <h1>Painel</h1>
          <p className="muted">Visão geral da biblioteca, downloads e de quem está a ver.</p>
        </div>
      </div>

      <DiskWarning h={d.diskHealth} />

      <Row gutter={[12, 12]} className="mb">
        <Col {...STAT_COL}><BigStat icon={Film} label="Filmes" value={c.movies} to="/biblioteca?tab=movies" /></Col>
        <Col {...STAT_COL}><BigStat icon={Tv} label="Séries" value={c.series} sub={`${c.episodes} episódios`} to="/biblioteca?tab=series" /></Col>
        <Col {...STAT_COL}><BigStat icon={Eye} label="Visualizações" value={c.hits} /></Col>
        <Col {...STAT_COL}><BigStat icon={Users} label="Utilizadores" value={c.users} to="/utilizadores" /></Col>
        <Col {...STAT_COL}><BigStat icon={Inbox} label="Pedidos pendentes" value={c.pendingRequests} to="/pedidos" accent={!!c.pendingRequests} /></Col>
      </Row>

      <Row gutter={[16, 16]}>
        <Col {...HALF}>
          <Card className="dash-card" title={<CardTitle icon={Download}>Downloads</CardTitle>} extra={<Link to="/torrents" className="link small">Abrir torrents →</Link>}>
            {!t.online ? (
              <Alert type="error" showIcon title={<span className="small">{t.error} — <Link to="/definicoes" className="link">verificar definições</Link></span>} />
            ) : (
              <Row gutter={[12, 16]}>
                <Col span={8}><Statistic className="dash-mini" title="a descarregar" value={t.downloading} /></Col>
                <Col span={8}><Statistic className="dash-mini" title="a semear" value={t.seeding} /></Col>
                <Col span={8}><Statistic className="dash-mini" title="concluídos" value={t.ready} /></Col>
                <Col span={8}><Statistic className="dash-mini" title="com erro" value={t.error} styles={{ content: t.error ? { color: 'var(--error)' } : undefined }} /></Col>
                <Col span={8}><Statistic className="dash-mini dash-speed" title="download" value={formatSpeed(t.downloadSpeed)} prefix={<ArrowDown size={14} />} /></Col>
                <Col span={8}><Statistic className="dash-mini dash-speed" title="upload" value={formatSpeed(t.uploadSpeed)} prefix={<ArrowUp size={14} />} /></Col>
              </Row>
            )}
          </Card>
        </Col>

        <Col {...HALF}>
          <Card className="dash-card" title={<CardTitle icon={HardDrive}>Discos</CardTitle>} extra={<Link to="/discos" className="link small">Detalhes →</Link>}>
            {d.disks.length === 0 ? none(<>Nenhum disco configurado. <Link to="/discos" className="link">Adicionar</Link></>) : (
              <div className="dash-list">
                {d.disks.map((k) => (
                  <div key={k.name} className="dash-disk">
                    <div className="dash-disk-head">
                      <b>{k.name}</b>
                      <span className="mono small muted dash-path">{k.root}</span>
                      {k.online ? <span className="small muted nowrap">{formatBytes(k.free)} livres de {formatBytes(k.total)}</span> : <Tag color="error">Indisponível</Tag>}
                    </div>
                    {k.online && <Progress percent={pct(100 - (k.free / k.total) * 100)} showInfo={false} size="small" strokeColor={k.free / k.total < 0.1 ? '#ff4d5e' : '#4ea1ff'} />}
                  </div>
                ))}
              </div>
            )}
          </Card>
        </Col>

        <Col {...HALF}>
          <Card className="dash-card" title={<CardTitle icon={Eye}>Mais vistos</CardTitle>}>
            {d.top.length === 0 ? none('Ainda ninguém viu nada.') : (
              <ol className="dash-list dash-top-list">
                {d.top.map((x, i) => (
                  <li key={x.k} className="dash-top">
                    <span className="rank">{i + 1}</span>
                    <Poster src={x.image_id ? imageUrl(x.image_id) : null} alt={x.name} className="poster-xs" />
                    <span className="ellipsis grow">{x.name}</span>
                    <Tag>{x.type === 'series' ? 'Série' : 'Filme'}</Tag>
                    <span className="mono small">{x.hits}</span>
                  </li>
                ))}
              </ol>
            )}
          </Card>
        </Col>

        <Col {...HALF}>
          <Card className="dash-card" title={<CardTitle icon={Users}>Atividade recente</CardTitle>}>
            {d.activity.length === 0 ? none('Sem atividade.') : (
              <div className="dash-list">
                {d.activity.map((a, i) => (
                  <div key={i} className="dash-activity">
                    <Avatar size={30} style={{ background: a.color, flex: 'none' }}>{(a.display_name || a.username).slice(0, 1).toUpperCase()}</Avatar>
                    <div className="grow">
                      <div className="small"><b>{a.display_name || a.username}</b> viu <b>{a.name}</b>{a.type === 'series' && <> {epCode(a.season, a.episode)}</>}</div>
                      {a.duration > 0 && <Progress percent={pct((a.position / a.duration) * 100)} showInfo={false} size="small" />}
                    </div>
                    <span className="small muted nowrap">{timeAgo(a.updated_at)}</span>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </Col>

        <Col span={24}>
          <Card
            className="dash-card"
            title={<CardTitle icon={Film}>Adicionados recentemente</CardTitle>}
            extra={(
              <span className="dash-health">
                <HealthTag icon={ImageOff} n={c.noImage} label="sem imagem" />
                <HealthTag icon={Captions} n={c.noSubtitle} label="sem legenda" />
                <HealthTag icon={AlertTriangle} n={c.noImdb} label="sem IMDb" />
              </span>
            )}
          >
            {d.recent.length === 0 ? none('Ainda não há títulos.') : (
              <Row gutter={[12, 14]}>
                {d.recent.map((m) => (
                  <Col key={m.id} xs={8} sm={6} md={4} xl={3}>
                    <Link to={`/biblioteca?tab=${m.type}&q=${encodeURIComponent(m.name)}`} className="recent-item">
                      <Poster src={m.has_image ? imageUrl(m.id) : null} alt={m.name} />
                      <div className="ellipsis small">{m.name}</div>
                      <div className="small muted ellipsis">{m.type === 'series' ? epCode(m.season, m.episode) : m.year || ''} · {timeAgo(m.creation_date)}</div>
                    </Link>
                  </Col>
                ))}
              </Row>
            )}
          </Card>
        </Col>
      </Row>
    </div>
  );
}

const CardTitle = ({ icon: Icon, children }) => <span className="antd-card-title"><Icon size={17} className="dash-ico" />{children}</span>;

/** vigia dos discos: disco desligado (erro) ou títulos sem ficheiro (aviso) */
function DiskWarning({ h }) {
  if (!h?.enabled) return null;
  const off = h.disks.filter((x) => x.online === false);
  const miss = h.disks.filter((x) => x.online && x.missing > 0);
  if (!off.length && !miss.length) return null;
  return (
    <div className="dash-warnings mb">
      {off.map((x) => (
        <Alert key={x.name} type="error" showIcon
          title={<>O disco <b>{x.name}</b> está indisponível{x.since ? ` desde ${timeAgo(x.since)}` : ''} — os títulos que lá estão não tocam.</>}
          description={x.error} action={<Link to="/discos" className="link small nowrap">Ver Discos →</Link>} />
      ))}
      {miss.length > 0 && (
        <Alert type="warning" showIcon
          title={<>{miss.reduce((a, x) => a + x.missing, 0)} título(s) sem ficheiro: {miss.map((x) => `${x.missing} em ${x.name}`).join(', ')}</>}
          description={miss.flatMap((x) => x.missingSample).slice(0, 5).join(', ')}
          action={<Link to="/biblioteca?issue=missing" className="link small nowrap">Ver na Biblioteca →</Link>} />
      )}
    </div>
  );
}

function HealthTag({ icon: Icon, n, label }) {
  return (
    <Tag color={n ? 'warning' : 'success'} className="antd-tag-icon">
      {n ? <Icon size={12} /> : <CheckCircle2 size={12} />}{n} {label}
    </Tag>
  );
}
