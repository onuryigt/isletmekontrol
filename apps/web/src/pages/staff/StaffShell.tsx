import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import { AppBar, Box, Container, IconButton, Toolbar, Typography } from '@mui/material';
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';

import { ColorModeButton } from '../../components/ColorModeButton';
import { OfflineBanner } from '../../components/OfflineBanner';
import { StaffLanguageMenu } from '../../components/shell/StaffLanguage';
import { touchTargetsSx } from '../../design/touch';
import { t } from '../../i18n';

/** Personel (V1) alt ekranlarının ortak kabuğu: geri düğmesi ve başlık. */
export function StaffShell({ title, children, back = '/m' }: { title: string; children: ReactNode; back?: string }) {
  const navigate = useNavigate();
  return (
    <Box sx={[{ minHeight: '100dvh', bgcolor: 'background.default', pb: 'calc(24px + env(safe-area-inset-bottom))' }, touchTargetsSx as object]}>
      <AppBar position="sticky" sx={{ bgcolor: 'background.paper', borderBottom: '1px solid', borderColor: 'divider', pt: 'env(safe-area-inset-top)' }}>
        <Toolbar>
          <IconButton edge="start" aria-label={back === '/m' ? t('Ana ekrana dön') : t('Geri dön')} onClick={() => navigate(back)} sx={{ mr: 1 }}>
            <ArrowBackIcon sx={{ '[dir=rtl] &': { transform: 'scaleX(-1)' } }} />
          </IconButton>
          <Typography variant="h6" component="h1" fontWeight={700} sx={{ flex: 1 }} noWrap>
            {title}
          </Typography>
          <StaffLanguageMenu />
          <ColorModeButton />
        </Toolbar>
        <OfflineBanner />
      </AppBar>
      <Container component="main" maxWidth="sm" sx={{ pt: 2 }}>
        {children}
      </Container>
    </Box>
  );
}
