import CssBaseline from '@mui/material/CssBaseline';
import { ThemeProvider } from '@mui/material/styles';
import { createContext, type ReactNode, useContext, useMemo, useState } from 'react';
import { registerTokens, type ColorMode } from '../../design/tokens';
import { makeTheme } from '../../theme';

export const OpenDeliveryCount = createContext(0);

interface Workspace {
  mode: ColorMode;
  toggle(): void;
  tools: boolean;
  openTools(open: boolean): void;
  pending: number;
  setPending(n: number): void;
}
const RegisterContext = createContext<Workspace | null>(null);
export const useRegister = () => useContext(RegisterContext);
const key = 'ik.pos.appearance';

export function RegisterWorkspace({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<ColorMode>(() => {
    // Açık görünüm varsayılandır; koyuyu seçmiş kişinin seçimi korunur.
    try { return localStorage.getItem(key) === 'dark' ? 'dark' : 'light'; }
    catch { return 'light'; }
  });
  const [tools, openTools] = useState(false);
  const [pending, setPending] = useState(0);
  const theme = useMemo(() => makeTheme(mode, registerTokens(mode)), [mode]);
  const value = useMemo(() => ({
    mode, tools, openTools, pending, setPending,
    toggle() {
      const next = mode === 'dark' ? 'light' : 'dark';
      setMode(next);
      try { localStorage.setItem(key, next); } catch { /* Bu oturumda geçerli. */ }
    },
  }), [mode, tools, pending]);
  return <RegisterContext.Provider value={value}><ThemeProvider theme={theme}><CssBaseline />{children}</ThemeProvider></RegisterContext.Provider>;
}
