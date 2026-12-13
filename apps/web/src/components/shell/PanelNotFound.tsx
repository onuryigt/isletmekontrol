/** Panel içinde bilinmeyen adres: menü ve üst çubuk yerinde kalır, arama önerilir. */
import SearchIcon from '@mui/icons-material/Search';
import { Box, Button, Stack } from '@mui/material';
import { Link as RouterLink, useLocation } from 'react-router-dom';

import { EmptyState, PageHeader } from '../common';
import { modKey, openPalette } from './events';

export function PanelNotFound() {
  const { pathname } = useLocation();
  return (
    <Box>
      <PageHeader title="Sayfa bulunamadı" />
      <EmptyState
        title="Bu adreste bir ekran yok"
        text={`${pathname} adresi taşınmış, silinmiş ya da yanlış yazılmış olabilir. Aradığınızı ${modKey()}+K ile bulabilirsiniz.`}
        action={
          <Stack direction="row" spacing={1} justifyContent="center">
            <Button variant="contained" component={RouterLink} to="/panel">
              Genel bakışa dön
            </Button>
            <Button variant="outlined" startIcon={<SearchIcon />} onClick={openPalette}>
              Ara
            </Button>
          </Stack>
        }
      />
    </Box>
  );
}
