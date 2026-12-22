import TuneOutlined from '@mui/icons-material/TuneOutlined';
import SendOutlined from '@mui/icons-material/SendOutlined';
import StoreMallDirectoryOutlined from '@mui/icons-material/StoreMallDirectoryOutlined';
import MonitorHeartOutlined from '@mui/icons-material/MonitorHeartOutlined';
import SearchOutlined from '@mui/icons-material/SearchOutlined';
import { Dialog, DialogContent, DialogTitle, TextField, Typography } from '@mui/material';
import { Fragment, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import AutoAwesomeOutlined from '@mui/icons-material/AutoAwesomeOutlined';
import CampaignOutlined from '@mui/icons-material/CampaignOutlined';
import CloudUploadOutlined from '@mui/icons-material/CloudUploadOutlined';
import DashboardOutlined from '@mui/icons-material/DashboardOutlined';
import GroupsOutlined from '@mui/icons-material/GroupsOutlined';
import HistoryOutlined from '@mui/icons-material/HistoryOutlined';
import MailOutline from '@mui/icons-material/MailOutline';
import PaymentsOutlined from '@mui/icons-material/PaymentsOutlined';
import PointOfSaleOutlined from '@mui/icons-material/PointOfSaleOutlined';
import ReceiptLongOutlined from '@mui/icons-material/ReceiptLongOutlined';
import StorefrontOutlined from '@mui/icons-material/StorefrontOutlined';
import SupportAgentOutlined from '@mui/icons-material/SupportAgentOutlined';
import LightbulbOutlined from '@mui/icons-material/LightbulbOutlined';
import { Alert, Box, Button, Stack } from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { Link as RouterLink, matchPath, Outlet, useLocation } from 'react-router-dom';
import { useSession } from '../../lib/session';
import { adminPath, isStaffSite, roofPortal } from '../../lib/staffSite';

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
  { to: adminPath(), label: 'Özet', icon: DashboardOutlined, roles: ['ADMIN', 'OPERATIONS', 'SUPPORT'] },
  { to: adminPath('/hesaplar'), label: 'Hesaplar', icon: StorefrontOutlined, roles: ['ADMIN', 'OPERATIONS', 'SUPPORT'], detail: true },
  { to: adminPath('/market'), label: 'Market ve fiyatlar', icon: StoreMallDirectoryOutlined, roles: ['ADMIN', 'OPERATIONS'] },
  { to: adminPath('/odemeler'), label: 'Ödemeler', icon: PaymentsOutlined, roles: ['ADMIN', 'OPERATIONS'] },
  { to: adminPath('/faturalar'), label: 'Faturalar', icon: ReceiptLongOutlined, roles: ['ADMIN', 'OPERATIONS'] },
  { to: adminPath('/epostalar'), label: 'E-postalar', icon: MailOutline, roles: ['ADMIN', 'OPERATIONS'] },
  { to: adminPath('/destek'), label: 'Destek', icon: SupportAgentOutlined, roles: ['ADMIN', 'SUPPORT'], detail: true },
  { to: adminPath('/oneriler'), label: 'Öneriler', icon: LightbulbOutlined, roles: ['ADMIN', 'SUPPORT'] },
  { to: adminPath('/tanilama'), label: 'Sistem ve hatalar', icon: MonitorHeartOutlined, roles: ['ADMIN', 'SUPPORT'] },
  { to: adminPath('/guncellemeler'), label: 'Kasa güncellemeleri', icon: PointOfSaleOutlined, roles: ['ADMIN', 'SUPPORT'] },
  { to: adminPath('/ayarlar'), label: 'Genel ayarlar', icon: TuneOutlined, roles: ['ADMIN'] },
  { to: adminPath('/yenilikler'), label: 'Yenilikler', icon: CampaignOutlined, roles: ['ADMIN'] },
  { to: adminPath('/indirmeler'), label: 'İndirme merkezi', icon: CloudUploadOutlined, roles: ['ADMIN'] },
  { to: adminPath('/iletisim'), label: 'SMS ve e-posta', icon: SendOutlined, roles: ['ADMIN'] },
  { to: adminPath('/yapay-zeka'), label: 'Yapay zekâ', icon: AutoAwesomeOutlined, roles: ['ADMIN'] },
  { to: adminPath('/ekip'), label: 'Ekip', icon: GroupsOutlined, roles: ['ADMIN'] },
  { to: adminPath('/kayit'), label: 'İşlem kaydı', icon: HistoryOutlined, roles: ['ADMIN'] },
];

const GROUPS: Record<string, string> = {
  [adminPath()]: 'Operasyon', [adminPath('/market')]: 'Ticaret', [adminPath('/destek')]: 'Teknik hizmetler',
  [adminPath('/ayarlar')]: 'Platform',
};
function QuickFind({ menu }: { menu: typeof NAV }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const navigate = useNavigate();
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setOpen(true);
      }
    };
    document.addEventListener('keydown', shortcut);
    return () => document.removeEventListener('keydown', shortcut);
  }, []);
  const close = () => { setOpen(false); setQuery(''); };
  const term = query.trim();
  const matches = menu.filter(item => item.label.toLocaleLowerCase('tr').includes(term.toLocaleLowerCase('tr')));
  const results = [
    ...matches,
    ...(term && !matches.some(m => m.to === adminPath('/hesaplar')) ? [{ to: adminPath('/hesaplar'), label: 'Müşterilerde ara · ' + term, icon: StorefrontOutlined }] : []),
    ...(term && menu.some(item => item.to === adminPath('/destek')) ? [{ to: adminPath('/destek?ara=') + encodeURIComponent(term), label: 'Taleplerde ara · ' + term, icon: SupportAgentOutlined }] : []),
  ];
  const searchState = (path: string) => path === adminPath('/hesaplar') && term && !matches.some(m => m.to === path) ? { accountQuery: term } : undefined;
  return <>
    <Button startIcon={<SearchOutlined />} color="inherit" onClick={() => setOpen(true)} aria-keyshortcuts="Control+k Meta+k">Hızlı ara</Button>
    <Dialog open={open} onClose={close} fullWidth maxWidth="sm" aria-labelledby="quick-title">
      <DialogTitle id="quick-title">Firma yönetiminde ara</DialogTitle>
      <DialogContent>
        <TextField autoFocus label="Sayfa, müşteri veya talep" fullWidth sx={{ my: 1.5 }} value={query} slotProps={{ htmlInput: { maxLength: 100 } }}
          onChange={e => setQuery(e.target.value)} onKeyDown={e => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing && results.length) { close(); navigate(results[0].to, { state: searchState(results[0].to) }); }
          }} />
        <Stack>{results.map(({ to, label, icon: Icon }) => <Button key={to} component={RouterLink} to={to} state={searchState(to)} startIcon={<Icon />} onClick={close}
          sx={{ justifyContent: 'flex-start', minHeight: 46, overflowWrap: 'anywhere' }}>{label}</Button>)}</Stack>
        <Button onClick={close}>Kapat</Button>
      </DialogContent>
    </Dialog>
  </>;
}

export function PlatformLayout() {
  const { pathname } = useLocation();
  const p = usePlatform();
  const { logout } = useSession();
  const portal = roofPortal();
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
          <Box sx={{ flex: { xs: '1 1 150px', sm: '1 1 220px' }, minWidth: 0 }}>
            <PanelIdentity context={portal ? portal + ' · ' + (portal === 'HQ' ? 'Şirket sahibi' : ROLE_LABEL[role]) : ROLE_LABEL[role]} />
          </Box>
          <QuickFind menu={menu} />
          {/* Personel adresinde müşteri paneli yok: dönülecek panel yönetimin kendisi. */}
          {!isStaffSite() && <Button color="inherit" component={RouterLink} to="/">Panele dön</Button>}
          <Button color="inherit" sx={{ border: 1, borderColor: darkTokens.line2 }} onClick={() => {
            p.setSession(null);
            qc.removeQueries({ queryKey: ['platform'], exact: false });
            if (portal) logout();
          }}>{portal ? 'Çıkış yap' : 'Yönetici oturumunu kapat'}</Button>
        </Stack>
      </Box>
      <Box sx={{ maxWidth: 1550, mx: 'auto', display: 'grid', gridTemplateColumns: { xs: 'minmax(0,1fr)', lg: '250px minmax(0,1fr)' }, alignItems: 'start' }}>
        <Stack component="nav" ref={nav} aria-label="Yönetici menüsü" direction={{ xs: 'row', lg: 'column' }} gap={0.5}
          sx={{ p: { xs: 1, lg: 1.5 }, overflow: 'auto', overscrollBehavior: 'contain', scrollbarWidth: 'thin', borderRight: theme => ({ lg: '1px solid ' + theme.palette.divider }), bgcolor: 'background.paper', position: 'sticky', top: 'var(--rp-demo-height, 0px)', zIndex: 2, maxHeight: 'var(--rp-screen-height, 100vh)', borderBottom: 1, borderColor: 'divider' }}>
          {menu.map(({ to, label, icon: Icon }) => (
            <Fragment key={to}>
            {GROUPS[to] && <Typography variant="overline" sx={{ display: { xs: 'none', lg: 'block' }, px: 1.5, mt: 1, color: 'text.secondary', fontWeight: 700 }}>{GROUPS[to]}</Typography>}
            <Button color="inherit" component={RouterLink} to={to} startIcon={<Icon />}
              aria-current={active?.to === to ? 'page' : undefined}
              sx={{ flexShrink: 0, minHeight: 44, justifyContent: 'flex-start', whiteSpace: 'nowrap', px: 1.5,
                ...navigationSelection }}>
              {label}
            </Button>
            </Fragment>
          ))}
        </Stack>
        <Stack component="main" sx={{ p: { xs: 2, md: 3 }, minWidth: 0 }}>
          {active ? <Outlet key={role} /> : (
            <Alert severity="warning" action={<Button component={RouterLink} to={adminPath()}>Özete dön</Button>}>
              Bu sayfa için yetkiniz yok.
            </Alert>
          )}
        </Stack>
      </Box>
    </Box>
  );
}
