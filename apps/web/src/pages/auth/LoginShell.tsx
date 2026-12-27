import { Box, Stack, ThemeProvider, Typography } from '@mui/material';
import { useMemo, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ColorModeButton } from '../../components/ColorModeButton';
import { BRAND } from '../../config';
import { BrandMark } from '../../design/BrandMark';
import { brandColors, registerTokens } from '../../design/tokens';
import { LanguageDirection, t } from '../../i18n';
import { useColorMode } from '../../lib/colorMode';
import { isStaffSite, roofPortal } from '../../lib/staffSite';
import { makeTheme } from '../../theme';
import { AuthLanguagePicker } from './AuthShell';

export function LoginShell({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  const { mode } = useColorMode();
  const theme = useMemo(() => makeTheme(mode, registerTokens(mode)), [mode]);
  const staff = isStaffSite();
  const portal = roofPortal();
  return (
    <ThemeProvider theme={theme}>
      <LanguageDirection>
        <Box component="main" sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'minmax(0, 5fr) minmax(440px, 8fr)' },
          gridTemplateRows: { xs: 'auto 1fr', md: 'auto' },
          minHeight: 'var(--rp-screen-height, 100dvh)', bgcolor: 'background.paper', color: 'text.primary', overflowWrap: 'anywhere' }}>
          <Stack sx={{ px: { xs: 3, md: 5 }, py: { xs: 1.5, md: 5 }, justifyContent: 'space-between', color: brandColors.onInk, bgcolor: mode === 'dark' ? brandColors.night : brandColors.ink }}>
            <Stack component={Link} to="/" aria-label={t('{BRAND} ana sayfa', { BRAND })} direction="row" alignItems="center" gap={1.25}
              sx={{ color: 'inherit', textDecoration: 'none', width: 'fit-content', minHeight: 44, fontSize: { xs: 20, md: 24 }, fontWeight: 650, '&:focus-visible': { outlineColor: brandColors.focusDark } }}>
              <BrandMark size={34} />{BRAND}
            </Stack>
            {(portal || staff) && <Typography sx={{ fontSize: { xs: 15, md: 20 }, fontWeight: 600, color: brandColors.onInk2 }}>
              {portal || t('Yönetim paneli')}
            </Typography>}
          </Stack>
          <Stack sx={{ minWidth: 0, px: { xs: 3, sm: 5 }, py: { xs: 1.5, md: 3 } }}>
            <Stack direction="row" alignItems="center" justifyContent="flex-end" gap={1} sx={{ "& .MuiTextField-root": { width: 145 } }}><AuthLanguagePicker /><ColorModeButton /></Stack>
            <Box sx={{ width: '100%', maxWidth: 398, m: 'auto', pt: 3, pb: { xs: 3, md: 9 },
              '& form .MuiOutlinedInput-root, & button[type=submit]': { borderRadius: '11px', minHeight: 52 },
              '& form input': { fontSize: 16 }, '& button[type=submit]': { fontSize: 16 } }}>
              <Typography component="h1" variant="h3" sx={{ fontSize: { xs: 26, md: 30 } }}>{title}</Typography>
              <Typography color="text.secondary" sx={{ mt: 1, mb: 4 }}>{subtitle}</Typography>
              {children}
            </Box>
          </Stack>
        </Box>
      </LanguageDirection>
    </ThemeProvider>
  );
}
