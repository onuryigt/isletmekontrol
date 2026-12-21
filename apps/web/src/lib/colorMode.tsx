import { CssBaseline, ThemeProvider, useMediaQuery } from '@mui/material';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';

import { type ColorMode, tokensFor } from '../design/tokens';
import { makeTheme } from '../theme';
import { t as translate, tx } from '../i18n';

/** Kullanıcının görünüm seçimi: açık, koyu ya da cihazın ayarı. */
export type ColorPref = 'light' | 'dark' | 'system';

export const COLOR_PREF_KEY = 'gorunum';

const PREF_LABEL: Record<ColorPref, string> = { light: tx('Açık|tema'), dark: tx('Koyu'), system: tx('Cihaz ayarı') };
export const colorPrefLabel = (p: ColorPref) => translate(PREF_LABEL[p]);

interface Ctx {
  pref: ColorPref;
  mode: ColorMode;
  setPref(p: ColorPref): void;
}

const ColorModeContext = createContext<Ctx>({ pref: 'system', mode: 'light', setPref: () => undefined });

function readPref(): ColorPref {
  try {
    const v = localStorage.getItem(COLOR_PREF_KEY);
    return v === 'light' || v === 'dark' || v === 'system' ? v : 'system';
  } catch {
    return 'system';
  }
}

/**
 * Temayı kullanıcı seçimine göre sağlar. Seçim tarayıcıda saklanır (cihaza
 * özgü bir tercih: aynı kişi telefonda koyu, kasada açık isteyebilir).
 */
export function ColorModeProvider({ children }: { children: ReactNode }) {
  const [pref, setPrefState] = useState<ColorPref>(readPref);
  const systemDark = useMediaQuery('(prefers-color-scheme: dark)', { noSsr: true });
  const mode: ColorMode = pref === 'system' ? (systemDark ? 'dark' : 'light') : pref;
  const theme = useMemo(() => makeTheme(mode), [mode]);

  const setPref = useCallback((p: ColorPref) => {
    setPrefState(p);
    try {
      localStorage.setItem(COLOR_PREF_KEY, p);
    } catch {
      // Gizli sekmede saklanamazsa yalnızca bu oturum için geçerli.
    }
  }, []);

  // Tarayıcı çubuğu ve kaydırma çubukları da temaya uysun.
  useEffect(() => {
    document.documentElement.style.colorScheme = mode;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', tokensFor(mode).bg);
  }, [mode]);

  const value = useMemo(() => ({ pref, mode, setPref }), [pref, mode, setPref]);
  return (
    <ColorModeContext.Provider value={value}>
      <ThemeProvider theme={theme}>
        <CssBaseline />
        {children}
      </ThemeProvider>
    </ColorModeContext.Provider>
  );
}

export const useColorMode = () => useContext(ColorModeContext);

/**
 * Seçimden bağımsız sabit tema (ör. kiosk: QR kodu her zaman beyaz zeminde
 * okunmalı).
 */
export function FixedColorMode({ mode, children }: { mode: ColorMode; children: ReactNode }) {
  const theme = useMemo(() => makeTheme(mode), [mode]);
  return <ThemeProvider theme={theme}>{children}</ThemeProvider>;
}
