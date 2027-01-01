import createCache from '@emotion/cache';
import { CacheProvider } from '@emotion/react';
import { Container, MenuItem, TextField } from '@mui/material';
import { createTheme, ThemeProvider, useTheme } from '@mui/material/styles';
import { type ReactNode, useEffect, useMemo } from 'react';

import { COMPLETE_LANGUAGES, currentLanguage, guessLanguage, isPanelLanguage, LANGUAGE_NAMES, MUI_LOCALES, setLanguage, useLanguage } from '../../i18n';
import { rtlPlugin } from '../../i18n/rtl';

const MEMBER_LANGUAGE_KEY = 'uye-dil';
const caches = {
  ltr: createCache({ key: 'uyeltr' }),
  rtl: createCache({ key: 'uyertl', stylisPlugins: [rtlPlugin as never] }),
};

/** Üyenin tercihi panelin dilini değiştirmez. Yön değişse bile form,
 * sepet ve konum izni korunur; uygulamayı yeniden bağlamayız. */
export function MemberLanguage({ children }: { children: () => ReactNode }) {
  const { language, dir, t } = useLanguage();
  const outer = useTheme();
  const theme = useMemo(() => createTheme({ ...outer, direction: dir }, MUI_LOCALES[language]), [dir, language, outer]);
  useEffect(() => {
    const previous = currentLanguage();
    try {
      const saved = localStorage.getItem(MEMBER_LANGUAGE_KEY);
      // Seçim yoksa uygulama telefonun dilinde açılır.
      void setLanguage(isPanelLanguage(saved) && COMPLETE_LANGUAGES.includes(saved) ? saved : guessLanguage(COMPLETE_LANGUAGES), { remember: false });
    } catch { /* Depolama kapalıysa seçim yalnız bu oturumda kalır. */ }
    return () => { void setLanguage(previous, { remember: false }); };
  }, []);
  useEffect(() => {
    const html = document.documentElement;
    const before = { lang: html.lang, dir: html.dir };
    html.lang = language;
    html.dir = dir;
    return () => { html.lang = before.lang; html.dir = before.dir; };
  }, [dir, language]);
  return (
    <CacheProvider value={caches[dir]}>
      <ThemeProvider theme={theme}>
        <Container maxWidth="sm" sx={{ display: 'flex', justifyContent: 'flex-end', pt: 2 }}>
          <TextField select size="small" label={t('Dil')} value={language} sx={{ minWidth: 136 }}
            onChange={(e) => {
              const next = e.target.value;
              if (!isPanelLanguage(next)) return;
              try { localStorage.setItem(MEMBER_LANGUAGE_KEY, next); } catch { /* gizli kip */ }
              void setLanguage(next, { remember: false });
            }}>
            {COMPLETE_LANGUAGES.map((l) => <MenuItem key={l} value={l} lang={l} dir="auto">{LANGUAGE_NAMES[l]}</MenuItem>)}
          </TextField>
        </Container>
        {children()}
      </ThemeProvider>
    </CacheProvider>
  );
}
