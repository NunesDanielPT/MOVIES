/**
 * Ant Design (piloto): tema escuro com as cores e as fontes do painel.
 * Só as páginas embrulhadas em <AntdProvider> usam componentes antd; o resto do painel fica como está.
 */
import { useCallback, useEffect } from 'react';
import { ToastCtx, ConfirmCtx } from './components/ui.jsx';
import { App as AntApp, ConfigProvider, theme } from 'antd';
import ptPT from 'antd/locale/pt_PT';

// as mesmas cores de styles.css (:root)
const C = {
  bg: '#08090b', bg2: '#0e1014', panel: '#121419', panel2: '#171a20', hover: '#1c2028', border: '#22262e', border2: '#2c313b',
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
    Layout: { bodyBg: C.bg, siderBg: C.bg2, headerBg: C.bg2 },
    Menu: {
      darkItemBg: 'transparent', darkSubMenuItemBg: 'transparent', darkPopupBg: C.panel2,
      darkItemColor: C.muted, darkItemHoverColor: C.text, darkItemHoverBg: C.hover,
      darkItemSelectedBg: 'rgba(229, 9, 20, 0.14)', darkItemSelectedColor: '#fff', darkGroupTitleColor: C.muted,
      itemBorderRadius: 9, itemHeight: 38, itemMarginInline: 0, itemMarginBlock: 2, subMenuItemBorderRadius: 9,
      iconSize: 18, collapsedIconSize: 18, collapsedWidth: 48, fontWeight: 600,
    },
  },
};

// mensagens recentes: ao mudar de página (ex.: guardar e voltar à lista) a página seguinte mostra-as outra vez,
// porque as da página anterior desaparecem com ela
const recent = [];
const CARRY_MS = 3000;

/** toast(texto, 'success' | 'error' | 'info') sobre o message do Ant Design; sobrevive a uma mudança de página */
export function useToast() {
  const { message } = AntApp.useApp();
  return (text, type = 'success') => {
    (message[type] || message.success)(text);
    recent.push({ text, type, at: Date.now() });
  };
}

/** confirm({ title, message, confirmLabel, danger }) → Promise<boolean>, com a janela de confirmação do Ant Design */
export function useConfirm() {
  const { modal } = AntApp.useApp();
  return useCallback(({ title, message: content, confirmLabel, danger } = {}) => modal.confirm({
    title, content, okText: confirmLabel || 'Confirmar', cancelText: 'Cancelar', okButtonProps: { danger: !!danger },
    zIndex: 1300, // por cima das janelas próprias (z-index 1200)
  }), [modal]);
}

function CarryOver() {
  const { message } = AntApp.useApp();
  useEffect(() => {
    const now = Date.now();
    const keep = recent.filter((r) => now - r.at < CARRY_MS);
    recent.length = 0;
    keep.forEach((r) => (message[r.type] || message.success)(r.text));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

/**
 * useToast()/useConfirm() de components/ui.jsx dentro do Ant Design: as peças antigas (e as janelas
 * próprias, como Sincronizar legenda) mostram as mesmas mensagens e confirmações que o resto do painel.
 */
function Bridge({ children }) {
  const { message, modal } = AntApp.useApp();
  const toast = useCallback((text, type = 'success') => {
    (message[type] || message.success)(text);
    recent.push({ text, type, at: Date.now() });
  }, [message]);
  const confirm = useCallback(({ title, message: content, confirmLabel, danger } = {}) => modal.confirm({
    title, content, okText: confirmLabel || 'Confirmar', cancelText: 'Cancelar', okButtonProps: { danger: !!danger },
    zIndex: 1300, // por cima das janelas próprias (z-index 1200)
  }), [modal]);
  return (
    <ToastCtx.Provider value={toast}>
      <ConfirmCtx.Provider value={confirm}>{children}</ConfirmCtx.Provider>
    </ToastCtx.Provider>
  );
}

export function AntdProvider({ children }) {
  return (
    <ConfigProvider theme={antdTheme} locale={ptPT}>
      <AntApp component={false}><CarryOver /><Bridge>{children}</Bridge></AntApp>
    </ConfigProvider>
  );
}
