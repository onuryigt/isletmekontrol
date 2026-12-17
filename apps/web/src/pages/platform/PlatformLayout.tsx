import AutoAwesomeOutlined from '@mui/icons-material/AutoAwesomeOutlined';
import CampaignOutlined from '@mui/icons-material/CampaignOutlined';
import DashboardOutlined from '@mui/icons-material/DashboardOutlined';
import GroupsOutlined from '@mui/icons-material/GroupsOutlined';
import HistoryOutlined from '@mui/icons-material/HistoryOutlined';
import MailOutline from '@mui/icons-material/MailOutline';
import PaymentsOutlined from '@mui/icons-material/PaymentsOutlined';
import PointOfSaleOutlined from '@mui/icons-material/PointOfSaleOutlined';
import ReceiptLongOutlined from '@mui/icons-material/ReceiptLongOutlined';
import StorefrontOutlined from '@mui/icons-material/StorefrontOutlined';
import SupportAgentOutlined from '@mui/icons-material/SupportAgentOutlined';
import { Alert, Box, Button, Stack, Typography } from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { Link as RouterLink, matchPath, Outlet, useLocation } from 'react-router-dom';

import { PlatformRole, usePlatform, usePlatformMe } from './platformApi';

const ROLE_LABEL = { ADMIN: 'Yönetici', OPERATIONS: 'Müşteri operasyonları', SUPPORT: 'Teknik destek' };
const NAV: {
  to: string;
  label: string;
  icon: typeof DashboardOutlined;
  roles: PlatformRole[];
  detail?: boolean;
}[] = [
  { to: '/yonetim', label: 'Özet', icon: DashboardOutlined, roles: ['ADMIN', 'OPERATIONS', 'SUPPORT'] },
  { to: '/yonetim/hesaplar', label: 'Hesaplar', icon: StorefrontOutlined, roles: ['ADMIN', 'OPERATIONS', 'SUPPORT'], detail: true },
  { to: '/yonetim/odemeler', label: 'Ödemeler', icon: PaymentsOutlined, roles: ['ADMIN', 'OPERATIONS'] },
  { to: '/yonetim/faturalar', label: 'Faturalar', icon: ReceiptLongOutlined, roles: ['ADMIN', 'OPERATIONS'] },
  { to: '/yonetim/epostalar', label: 'E-postalar', icon: MailOutline, roles: ['ADMIN', 'OPERATIONS'] },
  { to: '/yonetim/destek', label: 'Destek', icon: SupportAgentOutlined, roles: ['ADMIN', 'SUPPORT'], detail: true },
  { to: '/yonetim/guncellemeler', label: 'Kasa güncellemeleri', icon: PointOfSaleOutlined, roles: ['ADMIN', 'SUPPORT'] },
  { to: '/yonetim/yenilikler', label: 'Yenilikler', icon: CampaignOutlined, roles: ['ADMIN'] },
  { to: '/yonetim/yapay-zeka', label: 'Yapay zekâ', icon: AutoAwesomeOutlined, roles: ['ADMIN'] },
  { to: '/yonetim/ekip', label: 'Ekip', icon: GroupsOutlined, roles: ['ADMIN'] },
  { to: '/yonetim/kayit', label: 'İşlem kaydı', icon: HistoryOutlined, roles: ['ADMIN'] },
];

export function PlatformLayout() {
  const { pathname } = useLocation();
  const p = usePlatform();
  const me = usePlatformMe();
  const qc = useQueryClient();
  if (!me.data?.isPlatformAdmin) return null;
  const role = me.data.role;
  const menu = NAV.filter((item) => item.roles.includes(role));
  const active = menu.find(({ to, detail }) => matchPath(to, pathname) || (detail && matchPath(to + '/:id', pathname)));

  return (
    <Box sx={{ minHeight: '100vh', bgcolor: 'background.default' }}>
      <Box component="header" sx={{ bgcolor: '#112824', color: '#f7fffb' }}>
        <Stack direction="row" alignItems="center" flexWrap="wrap" gap={1} sx={{ maxWidth: 1550, mx: 'auto', px: { xs: 2, md: 3 }, py: 1.5 }}>
          <Box sx={{ flexGrow: 1 }}>
            <Typography fontWeight={750} letterSpacing="-0.03em">İşletmeKontrol</Typography>
            <Typography variant="body2" sx={{ color: '#7df1ca' }}>{ROLE_LABEL[role]}</Typography>
          </Box>
          <Button color="inherit" component={RouterLink} to="/">Panele dön</Button>
          <Button color="inherit" sx={{ border: '1px solid #49635d' }} onClick={() => {
            p.setSession(null);
            qc.removeQueries({ queryKey: ['platform'], exact: false });
          }}>Yönetici oturumunu kapat</Button>
        </Stack>
      </Box>
      <Box sx={{ maxWidth: 1550, mx: 'auto', display: 'grid', gridTemplateColumns: { xs: 'minmax(0,1fr)', lg: '230px minmax(0,1fr)' }, alignItems: 'start' }}>
        <Stack component="nav" aria-label="Yönetici menüsü" direction={{ xs: 'row', lg: 'column' }} gap={0.5}
          sx={{ p: { xs: 1, lg: 2 }, overflow: 'auto', bgcolor: 'background.paper', position: 'sticky', top: 0, zIndex: 2, maxHeight: '100vh', borderBottom: 1, borderColor: 'divider' }}>
          {menu.map(({ to, label, icon: Icon }) => (
            <Button key={to} color="inherit" component={RouterLink} to={to} startIcon={<Icon />}
              aria-current={active?.to === to ? 'page' : undefined}
              sx={{ flexShrink: 0, minHeight: 44, justifyContent: 'flex-start', whiteSpace: 'nowrap', px: 1.5,
                '&[aria-current]': { bgcolor: '#c6f9e6', color: '#094434', fontWeight: 700 } }}>
              {label}
            </Button>
          ))}
        </Stack>
        <Stack component="main" sx={{ p: { xs: 2, md: 3 }, minWidth: 0 }}>
          {active ? <Outlet key={role} /> : (
            <Alert severity="warning" action={<Button component={RouterLink} to="/yonetim">Özete dön</Button>}>
              Bu sayfa için yetkiniz yok.
            </Alert>
          )}
        </Stack>
      </Box>
    </Box>
  );
}
