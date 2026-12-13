import { AppBar, Box, Button, Chip, Stack, Tab, Tabs, Toolbar, Typography } from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { Link as RouterLink, Outlet, useLocation } from 'react-router-dom';

import { usePlatform, usePlatformMe } from './platformApi';

const NAV = [
  { to: '/yonetim', label: 'Özet' },
  { to: '/yonetim/hesaplar', label: 'Hesaplar' },
  { to: '/yonetim/odemeler', label: 'Ödemeler' },
  { to: '/yonetim/faturalar', label: 'Faturalar' },
  { to: '/yonetim/epostalar', label: 'E-postalar' },
  { to: '/yonetim/kayit', label: 'İşlem kaydı' },
  { to: '/yonetim/destek', label: 'Destek' },
  { to: '/yonetim/yenilikler', label: 'Yenilikler' },
];

function activeTab(pathname: string): string {
  const hit = [...NAV].reverse().find((n) => pathname === n.to || pathname.startsWith(`${n.to}/`));
  return hit?.to ?? '/yonetim';
}

export function PlatformLayout() {
  const location = useLocation();
  const p = usePlatform();
  const me = usePlatformMe();
  const qc = useQueryClient();
  const role = me.data?.isPlatformAdmin ? me.data.role : null;

  return (
    <Box sx={{ minHeight: '100vh', bgcolor: 'background.default' }}>
      <AppBar position="sticky" color="default" elevation={0} sx={{ borderBottom: 1, borderColor: 'divider' }}>
        <Toolbar sx={{ gap: 1, flexWrap: 'wrap' }}>
          <Typography variant="h6" component="span" sx={{ flexGrow: 1 }}>
            Yönetici paneli
          </Typography>
          {role && <Chip size="small" label={role === 'ADMIN' ? 'Yönetici' : 'Destek'} />}
          <Button component={RouterLink} to="/">
            Panele dön
          </Button>
          <Button
            color="inherit"
            onClick={() => {
              p.setSession(null);
              qc.removeQueries({ queryKey: ['platform'], exact: false });
            }}
          >
            Yönetici oturumunu kapat
          </Button>
        </Toolbar>
        <Tabs value={activeTab(location.pathname)} variant="scrollable" scrollButtons="auto" aria-label="Yönetici menüsü">
          {NAV.map((n) => (
            <Tab key={n.to} value={n.to} label={n.label} component={RouterLink} to={n.to} />
          ))}
        </Tabs>
      </AppBar>
      <Stack sx={{ p: { xs: 2, md: 3 }, maxWidth: 1280, mx: 'auto' }}>
        <Outlet />
      </Stack>
    </Box>
  );
}
