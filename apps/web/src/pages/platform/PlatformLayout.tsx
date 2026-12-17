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
import { Alert, Box, Button, Stack } from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { Link as RouterLink, matchPath, Outlet, useLocation } from 'react-router-dom';

import { useLayoutEffect, useRef } from 'react';
import { PanelIdentity, navigationSelection } from '../../components/shell/PanelIdentity';
import { brandColors, darkTokens } from '../../design/tokens';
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
  const nav = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const menu = nav.current;
    const item = menu?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!menu || !item) return;
    // Scroll only this menu, not the entire document after navigating.
    const rect = item.getBoundingClientRect();
    const bounds = menu.getBoundingClientRect();
    if (rect.left < bounds.left || rect.right > bounds.right)
      menu.scrollLeft += rect.left - bounds.left - (bounds.width - rect.width) / 2;
    if (rect.top < bounds.top || rect.bottom > bounds.bottom)
      menu.scrollTop += rect.top - bounds.top - (bounds.height - rect.height) / 2;
  }, [pathname, me.data?.isPlatformAdmin ? me.data.role : null]);
  if (!me.data?.isPlatformAdmin) return null;
  const role = me.data.role;
  const menu = NAV.filter((item) => item.roles.includes(role));
  const active = menu.find(({ to, detail }) => matchPath(to, pathname) || (detail && matchPath(to + '/:id', pathname)));

  return (
    <Box sx={{ minHeight: '100vh', bgcolor: 'background.default' }}>
      <Box component="header" sx={{ bgcolor: brandColors.graphite, color: darkTokens.ink }}>
        <Stack direction="row" alignItems="center" flexWrap="wrap" gap={1} sx={{ maxWidth: 1550, mx: 'auto', px: { xs: 2, md: 3 }, py: 1.5,
          '& .MuiButton-root': { minHeight: 44, px: 1.25, fontSize: { xs: 13, sm: 14 },
            '&:hover': { bgcolor: darkTokens.surface2 }, '&:focus-visible': { outlineColor: brandColors.mint } } }}>
          <Box sx={{ flex: { xs: '1 1 100%', sm: '1 1 220px' }, minWidth: 0 }}>
            <PanelIdentity context={ROLE_LABEL[role]} />
          </Box>
          <Button color="inherit" component={RouterLink} to="/">Panele dön</Button>
          <Button color="inherit" sx={{ border: 1, borderColor: darkTokens.line2 }} onClick={() => {
            p.setSession(null);
            qc.removeQueries({ queryKey: ['platform'], exact: false });
          }}>Yönetici oturumunu kapat</Button>
        </Stack>
      </Box>
      <Box sx={{ maxWidth: 1550, mx: 'auto', display: 'grid', gridTemplateColumns: { xs: 'minmax(0,1fr)', lg: '250px minmax(0,1fr)' }, alignItems: 'start' }}>
        <Stack component="nav" ref={nav} aria-label="Yönetici menüsü" direction={{ xs: 'row', lg: 'column' }} gap={0.5}
          sx={{ p: { xs: 1, lg: 1.5 }, overflow: 'auto', overscrollBehavior: 'contain', scrollbarWidth: 'thin', borderRight: theme => ({ lg: '1px solid ' + theme.palette.divider }), bgcolor: 'background.paper', position: 'sticky', top: 0, zIndex: 2, maxHeight: '100vh', borderBottom: 1, borderColor: 'divider' }}>
          {menu.map(({ to, label, icon: Icon }) => (
            <Button key={to} color="inherit" component={RouterLink} to={to} startIcon={<Icon />}
              aria-current={active?.to === to ? 'page' : undefined}
              sx={{ flexShrink: 0, minHeight: 44, justifyContent: 'flex-start', whiteSpace: 'nowrap', px: 1.5,
                ...navigationSelection }}>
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
