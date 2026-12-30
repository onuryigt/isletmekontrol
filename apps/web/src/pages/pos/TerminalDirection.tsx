import { __unsafe_useEmotionCache as useEmotionCache, CacheProvider } from '@emotion/react';
import { GlobalStyles } from '@mui/material';
import { createTheme, ThemeProvider, type Theme } from '@mui/material/styles';
import { type ReactNode, useCallback, useLayoutEffect, useRef } from 'react';
import { rtlCache } from '../../i18n';
import { useLanguage } from './terminalLanguage';

/** Yön gösteren oklar Arapçada okuma yönünü izler. */
const mirrored = Object.fromEntries(['ArrowBack', 'ArrowBackOutlined', 'ArrowBackRounded', 'ArrowForward', 'ArrowForwardRounded', 'ChevronLeft', 'ChevronRight']
  .map((name) => [`svg[data-testid="${name}Icon"]`, { transform: 'scaleX(-1)' }]));

/**
 * Kasanın seçili dilini belgeye yazar ve Arapçada ekranı sağdan sola çevirir. Stil önbelleği aynı
 * sarmalayıcıda değişir: dil satış sırasında değişirse ağaç yeniden kurulmaz, sepet kaybolmaz.
 * `off`: kiosk kendi dilini ve yönünü kendisi yönetir.
 */
export function TerminalDirection({ off, children }: { off?: boolean; children: ReactNode }) {
  const { language } = useLanguage();
  const outer = useEmotionCache();
  const first = useRef<{ lang: string; dir: string } | null>(null);
  const rtl = !off && language === 'ar';
  useLayoutEffect(() => {
    if (off) return;
    const html = document.documentElement;
    first.current = { lang: html.lang, dir: html.dir };
    return () => {
      html.lang = first.current?.lang || 'tr';
      html.dir = first.current?.dir || 'ltr';
    };
  }, [off]);
  useLayoutEffect(() => {
    if (off) return;
    document.documentElement.lang = language;
    document.documentElement.dir = rtl ? 'rtl' : 'ltr';
  }, [off, language, rtl]);
  const directed = useCallback((theme: Theme) => createTheme({ ...(theme?.breakpoints ? theme : createTheme()), direction: rtl ? 'rtl' : 'ltr' }), [rtl]);
  return <CacheProvider value={rtl ? rtlCache : outer!}><ThemeProvider theme={directed}>{rtl && <GlobalStyles styles={mirrored} />}{children}</ThemeProvider></CacheProvider>;
}
