/**
 * Üst çubuğa 51. aşamada eklenen araçlar: arama (komut paleti), yardım
 * menüsü (bu sayfanın turu, rehberler, yenilikler, yardım, kısayollar).
 */
import HelpIcon from '@mui/icons-material/HelpOutline';
import SearchIcon from '@mui/icons-material/Search';
import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  IconButton,
  ListItemText,
  Menu,
  MenuItem,
  Table,
  TableBody,
  TableCell,
  TableRow,
  Tooltip,
} from '@mui/material';
import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

import type { MyAccess } from '../../api/types';
import { useDs } from '../../design/ds';
import { tourForPath } from '../../lib/guides';
import { can } from '../../lib/permissions';
import { supportLink } from '../../lib/phase54';
import { useReleaseUnread } from '../../lib/releaseNotes';
import { modKey, openPalette, startTour } from './events';

export function SearchButton({ compact }: { compact?: boolean }) {
  const ds = useDs();
  const label = `Ara (${modKey()}+K)`;
  if (compact) {
    return (
      <Tooltip title={label}>
        <IconButton onClick={openPalette} aria-label={label} data-tour="search">
          <SearchIcon />
        </IconButton>
      </Tooltip>
    );
  }
  return (
    <Button
      onClick={openPalette}
      aria-label={label}
      data-tour="search"
      color="inherit"
      startIcon={<SearchIcon />}
      sx={{ mr: 1, color: 'text.secondary', border: `1px solid ${ds.line}`, bgcolor: ds.surface2, px: 1.5, minWidth: 200, justifyContent: 'flex-start', fontWeight: 400 }}
    >
      Ara
      <Box component="kbd" sx={{ ml: 'auto', pl: 2, fontFamily: 'inherit', fontSize: 11.5, color: 'text.secondary' }}>
        {modKey()} K
      </Box>
    </Button>
  );
}

const SHORTCUTS: [string, string][] = [
  ['Ctrl+K / ⌘K', 'Komut paletini aç: sayfa, ayar ve kayıt ara'],
  ['↑ ↓ ve Enter', 'Palette sonuçlar arasında gezin ve aç'],
  ['Esc', 'Açık pencereyi ya da turu kapat'],
  ['← →', 'Turda önceki ve sonraki adım'],
];

export function HelpMenuButton({ access }: { access: MyAccess | undefined }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [keys, setKeys] = useState(false);
  const unread = useReleaseUnread(true).data?.unread ?? 0;
  const tour = tourForPath(access, pathname);
  const go = (to: string) => {
    setAnchor(null);
    navigate(to);
  };
  return (
    <>
      <Tooltip title="Yardım">
        <IconButton onClick={(e) => setAnchor(e.currentTarget)} aria-label="Yardım menüsü" aria-haspopup="menu" data-tour="help">
          <HelpIcon />
        </IconButton>
      </Tooltip>
      <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}>
        {tour && (
          <MenuItem
            onClick={() => {
              setAnchor(null);
              startTour(tour.key);
            }}
          >
            <ListItemText primary="Bu sayfanın turu" secondary={tour.title} />
          </MenuItem>
        )}
        <MenuItem onClick={() => go('/panel/rehberler')}>
          <ListItemText primary="Rehberler" secondary="Turlar ve kurulum adımları" />
        </MenuItem>
        <MenuItem onClick={() => go('/panel/yenilikler')}>
          <ListItemText primary="Yenilikler" secondary={unread > 0 ? `${unread} okunmamış` : 'Son eklenenler'} />
        </MenuItem>
        <MenuItem onClick={() => go('/panel/yardim')}>
          <ListItemText primary="Yardım" secondary="Sık sorulanlar ve destek" />
        </MenuItem>
        {can(access, 'SUPPORT_CREATE') && (
          <MenuItem onClick={() => go(supportLink(pathname))}>
            <ListItemText primary="Destek talebi aç" secondary="Açık olan sayfa talebe eklenir" />
          </MenuItem>
        )}
        <Divider />
        <MenuItem
          onClick={() => {
            setAnchor(null);
            setKeys(true);
          }}
        >
          <ListItemText primary="Klavye kısayolları" />
        </MenuItem>
      </Menu>
      <Dialog open={keys} onClose={() => setKeys(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Klavye kısayolları</DialogTitle>
        <DialogContent>
          <Table size="small">
            <TableBody>
              {SHORTCUTS.map(([k, v]) => (
                <TableRow key={k}>
                  <TableCell sx={{ whiteSpace: 'nowrap', fontWeight: 600 }}>{k}</TableCell>
                  <TableCell>{v}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setKeys(false)}>Kapat</Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
