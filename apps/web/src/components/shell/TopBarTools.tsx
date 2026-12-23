/**
 * Üst çubuğa 51. aşamada eklenen araçlar: arama (komut paleti), yardım
 * menüsü (bu sayfanın turu, rehberler, yenilikler, yardım, kısayollar).
 */
import HelpIcon from '@mui/icons-material/HelpOutline';
import SearchIcon from '@mui/icons-material/Search';
import {
  Badge,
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
import { pageTourFor, toursFor, useGuideProgress } from '../../lib/guides';
import { tourTitle } from './tourText';
import type { MenuGroupLike } from '../../lib/navMenu';
import { can } from '../../lib/permissions';
import { supportLink } from '../../lib/phase54';
import { useReleaseUnread } from '../../lib/releaseNotes';
import { modKey, openPalette, startTour } from './events';
import { t as translate, tx } from '../../i18n';

export function SearchButton({ compact }: { compact?: boolean }) {
  const ds = useDs();
  const label = `${'Ara'} (${modKey()}+K)`;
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
      {translate('Ara')}
      <Box component="kbd" sx={{ ml: 'auto', pl: 2, fontFamily: 'inherit', fontSize: 11.5, color: 'text.secondary' }}>
        {`${modKey()} K`}
      </Box>
    </Button>
  );
}

const SHORTCUTS: [string, string][] = [
  ['Ctrl+K / ⌘K', tx('Komut paletini aç: sayfa, ayar ve kayıt ara')],
  ['↑ ↓ ve Enter', tx('Palette sonuçlar arasında gezin ve aç')],
  ['Esc', tx('Açık pencereyi ya da turu kapat')],
  ['← →', tx('Turda önceki ve sonraki adım')],
];

export function HelpMenuButton({ access, bubbleHidden, onShowBubble, groups }: { access: MyAccess | undefined; bubbleHidden?: boolean; onShowBubble?(): void; groups?: readonly MenuGroupLike[] }) {
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [keys, setKeys] = useState(false);
  const unread = useReleaseUnread(true).data?.unread ?? 0;
  const progress = useGuideProgress(!!access).data;
  const visible = new Set(toursFor(access).map((t) => t.key));
  const unfinished = progress?.items.filter((p) => visible.has(p.guideKey) && p.status === 'STARTED').length ?? 0;
  const hint = unfinished ? translate('{n} yarım kalan rehber', { n: unfinished }) : (translate('Turlar ve kurulum adımları'));
  const tour = pageTourFor(access, pathname + search, groups);
  const go = (to: string) => {
    setAnchor(null);
    navigate(to);
  };
  return (
    <>
      <Tooltip title={unfinished ? hint : translate('Yardım')}>
        <IconButton onClick={(e) => setAnchor(e.currentTarget)} aria-label={translate('Yardım menüsü')} aria-haspopup="menu" data-tour="help">
          <Badge badgeContent={unfinished} color="warning" aria-label={unfinished ? hint : undefined}><HelpIcon /></Badge>
        </IconButton>
      </Tooltip>
      <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}>
        {tour && (
          <MenuItem
            onClick={() => {
              setAnchor(null);
              const saved = progress?.items.find(i => i.guideKey === tour.key);
              startTour(tour.key, saved?.status === 'STARTED' ? saved.step : 0);
            }}
          >
            <ListItemText primary={translate('Bu sayfanın turu')} secondary={tourTitle(tour)} />
          </MenuItem>
        )}
        <MenuItem onClick={() => go('/panel/rehberler')}>
          <ListItemText primary={translate('Rehberler')} secondary={hint} />
        </MenuItem>
        <MenuItem onClick={() => go('/panel/yenilikler')}>
          <ListItemText primary={translate('Yenilikler')} secondary={unread > 0 ? translate('{unread} okunmamış', { unread }) : translate('Son eklenenler')} />
        </MenuItem>
        <MenuItem onClick={() => go('/panel/yardim')}>
          <ListItemText primary={translate('Yardım')} secondary={translate('Sık sorulanlar ve destek')} />
        </MenuItem>
        {can(access, 'SUPPORT_CREATE') && (
          <MenuItem onClick={() => go(supportLink(pathname))}>
            <ListItemText primary={translate('Destek talebi aç')} secondary={translate('Açık olan sayfa talebe eklenir')} />
          </MenuItem>
        )}
        <Divider />
        {bubbleHidden && onShowBubble && (
          <MenuItem
            onClick={() => {
              setAnchor(null);
              onShowBubble();
            }}
          >
            <ListItemText primary={translate('Yardım balonunu göster')} secondary={translate('Sağ alttaki yardım düğmesi')} />
          </MenuItem>
        )}
        <MenuItem
          onClick={() => {
            setAnchor(null);
            setKeys(true);
          }}
        >
          <ListItemText primary={translate('Klavye kısayolları')} />
        </MenuItem>
      </Menu>
      <Dialog open={keys} onClose={() => setKeys(false)} maxWidth="xs" fullWidth>
        <DialogTitle>{translate('Klavye kısayolları')}</DialogTitle>
        <DialogContent>
          <Table size="small">
            <TableBody>
              {SHORTCUTS.map(([k, v]) => (
                <TableRow key={k}>
                  <TableCell sx={{ whiteSpace: 'nowrap', fontWeight: 600 }}>{k}</TableCell>
                  <TableCell>{translate(v)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setKeys(false)}>{translate('Kapat')}</Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
