import { Link } from 'react-router-dom';
import { Card, Col, Row, Statistic } from 'antd';

/**
 * Cartão de um número (Painel, Discos…): ícone + valor + rótulo.
 *  tone: muted · info · success · error · accent (cor do ícone)   to: torna o cartão um link   mono: valor em letra fixa
 */
export default function BigStat({ icon: Icon, label, value, sub, to, accent, tone, mono }) {
  const card = (
    <Card size="small" hoverable={!!to} className={`dash-stat ${accent ? 'accent' : ''} ${tone ? `tone-${tone}` : ''} ${mono ? 'mono-value' : ''}`}>
      <div className="dash-stat-body">
        <span className="dash-stat-icon"><Icon size={18} /></span>
        <Statistic value={value} title={<>{label}{sub && <span className="muted"> · {sub}</span>}</>} />
      </div>
    </Card>
  );
  return to ? <Link to={to} className="dash-stat-link">{card}</Link> : card;
}

/** fila de cartões de números: 2 por linha no telemóvel, 3 no tablet, todos lado a lado no computador */
export function StatRow({ children, className = 'mb' }) {
  const items = (Array.isArray(children) ? children : [children]).flat().filter(Boolean);
  const xl = { flex: `${100 / items.length}%` };
  return (
    <Row gutter={[12, 12]} className={`stat-row ${className}`}>
      {items.map((c, i) => <Col key={i} xs={12} md={items.length > 3 ? 8 : 24 / items.length} xl={xl}>{c}</Col>)}
    </Row>
  );
}
