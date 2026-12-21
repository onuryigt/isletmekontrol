/** Panel içinde bilinmeyen adres: menü ve üst çubuk yerinde kalır, arama önerilir. */
import SearchIcon from '@mui/icons-material/Search';
import { Box, Button, Stack } from '@mui/material';
import { Link as RouterLink, useLocation } from 'react-router-dom';

import { EmptyState, PageHeader } from '../common';
import { modKey, openPalette } from './events';
import { t } from '../../i18n';

export function PanelNotFound() {
  const { pathname } = useLocation();
  return (
    <Box>
      <PageHeader title={t('Sayfa bulunamadı')} />
      <EmptyState
        title={t('Bu adreste bir ekran yok')}
        text={t('{pathname} adresi taşınmış, silinmiş ya da yanlış yazılmış olabilir. Aradığınızı {modKey}+K ile bulabilirsiniz.', { pathname, modKey: modKey() })}
        action={
          <Stack direction="row" spacing={1} justifyContent="center">
            <Button variant="contained" component={RouterLink} to="/panel">
              {t('Genel bakışa dön')}
            </Button>
            <Button variant="outlined" startIcon={<SearchIcon />} onClick={openPalette}>
              {t('Ara')}
            </Button>
          </Stack>
        }
      />
    </Box>
  );
}
