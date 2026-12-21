/**
 * Ant Design (piloto): tema escuro com as cores e as fontes do painel.
 * Só as páginas embrulhadas em <AntdProvider> usam componentes antd; o resto do painel fica como está.
 */
import { App as AntApp, ConfigProvider, theme } from 'antd';
import ptPT from 'antd/locale/pt_PT';

// as mesmas cores de styles.css (:root)
const C = {
  bg: '#08090b', panel: '#121419', panel2: '#171a20', hover: '#1c2028', border: '#22262e', border2: '#2c313b',
  text: '#eceef2', muted: '#8a92a0', accent: '#e50914', info: '#4ea1ff', success: '#2fd17c', warn: '#f5b638', error: '#ff4d5e',
};

export const antdTheme = {
  algorithm: theme.darkAlgorithm,
  token: {
    colorPrimary: C.accent,
    colorInfo: C.info,
    colorSuccess: C.success,
    colorWarning: C.warn,
    colorError: C.error,
    colorBgBase: C.bg,
    colorBgContainer: C.panel,
    colorBgElevated: C.panel2,
    colorBgLayout: C.bg,
    colorBorder: C.border2,
    colorBorderSecondary: C.border,
    colorText: C.text,
    colorTextSecondary: C.muted,
    colorTextTertiary: C.muted,
    fontFamily: "'Manrope', system-ui, -apple-system, 'Segoe UI', sans-serif",
    fontFamilyCode: "'JetBrains Mono', ui-monospace, monospace",
    fontSize: 14,
    borderRadius: 8,
    borderRadiusLG: 12,
    controlHeight: 36,
  },
  components: {
    Table: { headerBg: C.panel2, headerColor: C.muted, rowHoverBg: C.hover, borderColor: C.border, headerSplitColor: 'transparent' },
    Modal: { contentBg: C.panel, headerBg: C.panel, footerBg: C.panel },
    Button: { primaryShadow: 'none', defaultShadow: 'none', dangerShadow: 'none', fontWeight: 600 },
    Segmented: { itemSelectedBg: C.accent, itemSelectedColor: '#fff', trackBg: C.panel2 },
    Tag: { defaultBg: C.panel2 },
  },
};

export function AntdProvider({ children }) {
  return (
    <ConfigProvider theme={antdTheme} locale={ptPT}>
      <AntApp component={false}>{children}</AntApp>
    </ConfigProvider>
  );
}
