/**
 * Tabela antd que se adapta ao telemóvel: em ecrãs estreitos só ficam as colunas marcadas com `mobile: true`;
 * as restantes passam para um painel que abre/fecha em cada linha (seta à esquerda).
 * Em ecrãs largos é uma <Table> normal. Usar só em páginas dentro do <AntdProvider>.
 *
 *   columns: [{ title: 'Tarefa', mobile: true, ... }, { title: 'Quando', ... }]
 *   detailTitle: nome a mostrar no painel quando a coluna não tem título (ex.: ações)
 *   expandable: se a tabela já tem um painel por linha (ex.: ficheiros do torrent), no telemóvel ele aparece
 *               por baixo das colunas escondidas, no mesmo painel
 *   breakpoint: a partir de que largura deixa de ser compacta (antd: sm 576, md 768, lg 992) — por omissão 'md'
 */
import { Grid, Table } from 'antd';

const get = (row, path) => (path == null ? undefined : Array.isArray(path) ? path.reduce((o, k) => o?.[k], row) : row[path]);
const cell = (c, row, i) => (c.render ? c.render(get(row, c.dataIndex), row, i) : get(row, c.dataIndex));
const clean = ({ mobile, mobileWidth, detailTitle, ...c }) => c; // tira as opções desta tabela antes de passar ao antd

export default function ResponsiveTable({ columns, breakpoint = 'md', scroll, expandable, className = '', ...rest }) {
  const screens = Grid.useBreakpoint();
  const compact = screens[breakpoint] === false; // antes da 1.ª medição é undefined → vista larga

  if (!compact) return <Table columns={columns.map(clean)} scroll={scroll} expandable={expandable} className={className} {...rest} />;

  const shown = columns.filter((c) => c.mobile).map((c) => ({ ...clean(c), width: c.mobileWidth, fixed: undefined, ellipsis: c.ellipsis }));
  const hidden = columns.filter((c) => !c.mobile);
  return (
    <Table
      {...rest}
      className={`rt-compact ${className}`}
      columns={shown}
      tableLayout="fixed"
      expandable={{
        ...expandable,
        columnWidth: 34,
        rowExpandable: undefined,
        expandedRowClassName: () => 'rt-expanded',
        expandedRowRender: (row, i, indent, open) => (
          <>
          <dl className="rt-details">
            {hidden.map((c, k) => {
              const v = cell(c, row, i);
              if (v == null || v === '' || v === false) return null;
              const t = c.detailTitle || (typeof c.title === 'function' ? c.title({}) : c.title);
              return (
                <div key={c.key || c.dataIndex || k} className={t ? '' : 'rt-notitle'}>
                  {t && <dt>{t}</dt>}
                  <dd>{v}</dd>
                </div>
              );
            })}
          </dl>
          {expandable?.expandedRowRender && (!expandable.rowExpandable || expandable.rowExpandable(row)) && (
            <div className="rt-extra">{expandable.expandedRowRender(row, i, indent, open)}</div>
          )}
          </>
        ),
      }}
    />
  );
}
