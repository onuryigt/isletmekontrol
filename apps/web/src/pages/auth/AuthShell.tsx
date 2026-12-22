import { Box, MenuItem, Paper, Stack, TextField, Typography } from '@mui/material';
import { type ReactNode, useEffect } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ColorModeButton } from '../../components/ColorModeButton';
import { BRAND } from '../../config';
import { BrandMark } from '../../design/BrandMark';
import { brandColors } from '../../design/tokens';
import { currentLanguage, isPanelLanguage, LANGUAGE_NAMES, LanguageDirection, PANEL_LANGUAGES, rememberedLanguage, setLanguage, t, useLanguage } from '../../i18n';

export function Logo({ size = 36 }: { size?: number }) {
  return <BrandMark size={size} />;
}

/**
 * Giriş ve kayıt ekranının dil seçicisi. Hesap henüz bilinmediği için bütün
 * panel dilleri listelenir; seçim bu cihazda saklanır. Tarayıcı diline
 * kendiliğinden geçilmez: ilk açılış Türkçe, kişi seçince o dil.
 */
export function AuthLanguagePicker() {
  const { language } = useLanguage();
  useEffect(() => {
    const saved = rememberedLanguage();
    if (saved && saved !== currentLanguage()) void setLanguage(saved);
  }, []);
  return (
    <TextField
      select
      size="small"
      value={language}
      onChange={(e) => { if (isPanelLanguage(e.target.value)) void setLanguage(e.target.value); }}
      slotProps={{ htmlInput: { 'aria-label': t('Dil') } }}
      sx={{ minWidth: 120 }}
    >
      {PANEL_LANGUAGES.map((l) => (
        <MenuItem key={l} value={l} lang={l}>{LANGUAGE_NAMES[l]}</MenuItem>
      ))}
    </TextField>
  );
}

export function AuthShell({ title, subtitle, children, wide }: { title: string; subtitle?: string; children: ReactNode; wide?: boolean }) {
  return (
    <LanguageDirection>
    <Box
      component="main"
      sx={{
        minHeight: '100dvh',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        px: { xs: 2.5, sm: 3 },
        py: { xs: 2, sm: 5 },
        bgcolor: { xs: 'background.paper', sm: 'background.default' },
        overflowWrap: 'anywhere',
      }}
    >
      <Box sx={{ width: '100%', maxWidth: wide ? 600 : 456, my: { sm: 'auto' } }}>
        <Stack direction="row" alignItems="center" justifyContent="space-between" gap={1} sx={{ mb: { xs: 4, sm: 2.5 } }}>
          <Stack
            component={RouterLink}
            to="/"
            aria-label={t('{BRAND} ana sayfa', { BRAND })}
            direction="row"
            alignItems="center"
            gap={1.25}
            sx={{
              textDecoration: 'none',
              color: 'text.primary',
              minHeight: 44,
              '& svg': { flexShrink: 0 },
              '&:focus-visible': {
                outline: '2px solid',
                outlineColor: (theme) => theme.palette.mode === 'dark' ? brandColors.mint : brandColors.deepMint,
                outlineOffset: 4,
              },
            }}
          >
            <Logo />
            <Typography variant="h6" component="span" sx={{ fontSize: 20, letterSpacing: '-0.025em' }}>
              {BRAND}
            </Typography>
          </Stack>
          <Stack direction="row" alignItems="center" gap={0.5}>
            <AuthLanguagePicker />
            <ColorModeButton />
          </Stack>
        </Stack>
        <Paper
          variant="outlined"
          sx={{
            p: { xs: 0, sm: 4 },
            borderWidth: { xs: 0, sm: 1 },
            borderRadius: { xs: 0, sm: '12px' },
            '& form .MuiOutlinedInput-root': { minHeight: 46 },
            '& form .MuiInputLabel-outlined:not(.MuiInputLabel-shrink)': { top: 3 },
            '& form button[type="submit"].MuiButton-sizeLarge': { minHeight: 48 },
          }}
        >
          <Typography variant="h3" component="h1" sx={{ textWrap: 'balance' }}>
            {title}
          </Typography>
          {subtitle && (
            <Typography color="text.secondary" sx={{ mt: 1, lineHeight: 1.55, textWrap: 'pretty' }}>
              {subtitle}
            </Typography>
          )}
          <Box sx={{ mt: 3 }}>{children}</Box>
        </Paper>
      </Box>
    </Box>
    </LanguageDirection>
  );
}

export function DemoLogin() {
  return <RouterLink to="/giris">{t('Giriş yap')}</RouterLink>;
}
