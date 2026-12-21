import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import { Box, Button, ListItemButton, ListItemIcon, ListItemText } from '@mui/material';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router-dom';

import { navigationSelection } from '../../../components/shell/PanelIdentity';
import { POS_PATHS } from '../../../lib/posPanel';
import type { NavView } from '../PanelLayout';
import { POS6_PATHS } from '../../pos/pos6Routes';

const sections: { title: string; en: string; paths: string[] }[] = [
  { title: 'Kasa ve salon', en: 'Register and floor', paths: [
    POS_PATHS.setup, '/panel/satis-ekrani/kasa', POS_PATHS.floor, POS_PATHS.paymentMethods, '/panel/satis-ekrani/mali', POS_PATHS.myPin,
  ] },
  { title: 'Menü ve fiyatlar', en: 'Menu and pricing', paths: [
    POS_PATHS.catalog, POS_PATHS.options, POS_PATHS.stockOuts, '/panel/satis-ekrani/fiyat-versiyonlari', POS_PATHS.promotions, '/panel/satis-ekrani/paket/menu', '/panel/satis-ekrani/sikayetler', POS6_PATHS.labels,
  ] },
  { title: 'Paket servis', en: 'Delivery', paths: [
    '/panel/satis-ekrani/paket/siparisler', '/panel/satis-ekrani/paket/mutabakat', '/panel/satis-ekrani/paket/ayarlar', '/panel/satis-ekrani/paket/fiyatlar',
  ] },
  { title: 'Mutfak ve yazıcılar', en: 'Kitchen and printing', paths: [
    POS6_PATHS.stations, POS6_PATHS.printers, POS6_PATHS.printSettings, POS6_PATHS.templates, POS6_PATHS.printQueue,
  ] },
  { title: 'Cihazlar ve ayarlar', en: 'Devices and settings', paths: [
    POS_PATHS.settings, POS_PATHS.terminals, POS6_PATHS.boards, POS6_PATHS.displays, POS6_PATHS.callButtons,
  ] },
  { title: 'Kurallar ve onaylar', en: 'Rules and approvals', paths: [
    '/panel/satis-ekrani/onaylar', POS_PATHS.approvals, POS_PATHS.opsRules, '/panel/sadakat/kasa', POS_PATHS.staffPoints, POS_PATHS.staffWallets,
  ] },
  { title: 'Raporlar ve kayıtlar', en: 'Reports and logs', paths: [
    POS_PATHS.paymentReports, POS6_PATHS.kitchenReport, POS6_PATHS.drawerLog, POS_PATHS.opsLog,
  ] },
];

// Use only items already filtered by navFor, including when permissions change mid-session.
export function posSections(items: NavView['items']) {
  const byPath = new Map(items.map(item => [item.to, item]));
  return sections.map(section => ({
    ...section,
    items: section.paths.flatMap(path => byPath.get(path) ?? []),
  })).filter(section => section.items.length > 0);
}

export function PosPanelMenu({ items, en, onNavigate, children }: {
  items: NavView['items']; en: boolean; onNavigate(): void; children: ReactNode;
}) {
  const { pathname } = useLocation();
  const launcher = items.find(item => item.to === POS_PATHS.screen);
  const grouped = posSections(items);
  const current = grouped.find(section => section.items.some(item =>
    pathname === item.to || (!item.end && pathname.startsWith(item.to + '/'))));
  const [expanded, setExpanded] = useState(current?.title);
  const [all, setAll] = useState(false);
  const openSection = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const section = openSection.current;
    if (!section) return;
    // Reveal the selection inside the drawer, even on short tablets.
    const target = section.querySelector('[aria-current="page"]') ?? section;
    target.scrollIntoView?.({ block: 'nearest' });
  }, [expanded, all]);
  return (
    <>
      <Box sx={{ px: 1.5, pb: 1, borderBottom: 1, borderColor: 'divider' }}>
        <Button fullWidth startIcon={<ArrowBackIcon />} onClick={() => setAll(!all)}
          sx={{ justifyContent: 'flex-start', minHeight: 44, color: 'text.secondary' }}>
          {all ? (en ? 'Point of sale' : 'Satış ekranı') : (en ? 'All modules' : 'Tüm modüller')}
        </Button>
        {!all && launcher && (
          <Button fullWidth variant="contained" component={NavLink} to={launcher.to} endIcon={launcher.icon}
            onClick={onNavigate} sx={{ minHeight: 44, justifyContent: 'space-between' }}>
            {launcher.label}
          </Button>
        )}
      </Box>
      {all ? children : (
        <Box component="nav" aria-label={en ? 'Point of sale' : 'Satış ekranı'}
          sx={{ px: 1, py: 1, flex: 1, overflowY: 'auto', overscrollBehavior: 'contain' }}>
          {grouped.map(section => {
            const open = expanded === section.title;
            return (
              <Box key={section.title} ref={open ? openSection : undefined}>
                <Button fullWidth aria-expanded={open} onClick={() => setExpanded(open ? undefined : section.title)}
                  endIcon={<ExpandMoreIcon sx={{ transform: open ? 'rotate(180deg)' : undefined }} />}
                  sx={{ justifyContent: 'space-between', minHeight: 44, color: current === section ? 'info.main' : 'text.primary' }}>
                  {en ? section.en : section.title}
                </Button>
                {open && section.items.map(item => (
                  <ListItemButton key={item.to} component={NavLink} to={item.to} end={item.end} onClick={onNavigate}
                    sx={{ minHeight: 44, py: 0.5, pl: 2, color: 'text.secondary',
                      '& .MuiListItemIcon-root': { minWidth: 29, color: 'inherit', '& svg': { fontSize: 19 } },
                      ...navigationSelection }}>
                    <ListItemIcon>{item.icon}</ListItemIcon>
                    <ListItemText primary={item.label} slotProps={{ primary: { sx: { fontSize: 13, fontWeight: 'inherit' } } }} />
                  </ListItemButton>
                ))}
              </Box>
            );
          })}
        </Box>
      )}
    </>
  );
}
