/** Satış ekranının üst çubuğu. */
import WifiIcon from '@mui/icons-material/Wifi';
import { useLanguage } from './terminalLanguage';
import HistoryIcon from '@mui/icons-material/History';
import LockIcon from '@mui/icons-material/Lock';
import PauseCircleOutlineIcon from '@mui/icons-material/PauseCircleOutline';
import WifiOffIcon from '@mui/icons-material/WifiOff';
import SyncProblemIcon from '@mui/icons-material/SyncProblem';
import TableRestaurantOutlinedIcon from '@mui/icons-material/TableRestaurantOutlined';
import RemoveShoppingCartOutlinedIcon from '@mui/icons-material/RemoveShoppingCartOutlined';
import MoreVertIcon from '@mui/icons-material/MoreVert';
import { Badge, Box, Button, IconButton, Menu, MenuItem, Stack, Typography } from '@mui/material';
import { useState } from 'react';

import { useDs } from '../../design/ds';
import { FONT_DISPLAY } from '../../design/tokens';
import { timeOf } from '../../lib/format';
import { useClock } from './hooks';
import { displayNumberSx, Initials } from './ui';

export function TopBar({
  branchName,
  terminalName,
  staffName,
  staffInitials,
  openCount,
  online,
  onOpenTickets,
  onRecent,
  onLock,
  modeLabel = 'Hızlı satış',
  liveStatus,
  onFloor,
  onStockOut,
  hideTicketButtons,
  menu,
}: {
  branchName: string;
  terminalName: string;
  staffName: string;
  staffInitials: string;
  openCount: number;
  online: boolean;
  onOpenTickets(): void;
  onRecent(): void;
  onLock(): void;
  // ---- POS-3 ----
  modeLabel?: string;
  /** Canlı akış durumu: bağlantı yokken "yoklanıyor" uyarısı. */
  liveStatus?: 'connecting' | 'live' | 'polling';
  /** Masa planına dön (Esc). */
  onFloor?(): void;
  /** Tükenen ürünler (yetkiliyse). */
  onStockOut?(): void;
  /** Masa planında "Bekleyenler / Son satışlar" gizlenir. */
  hideTicketButtons?: boolean;
  /** POS-5: ⋮ menüsü (Bekleyen ödemeler, Cari hesaplar…; yetkiye göre). */
  menu?: { label: string; onClick(): void }[];
}) {
  const ds = useDs();
  const now = useClock();
  const [menuEl, setMenuEl] = useState<HTMLElement | null>(null);
  const { t } = useLanguage();
  return (
    <Box
      component="header"
      sx={{
        display: 'flex',
        alignItems: 'center',
        gap: { xs: 1, sm: 1.5 },
        px: { xs: 1.5, sm: 2 },
        minHeight: 60,
        bgcolor: ds.surface,
        borderBottom: `1px solid ${ds.line}`,
        flexWrap: { xs: 'wrap', md: 'nowrap' },
        py: { xs: 0.75, md: 0 },
      }}
    >
      <Box sx={{ minWidth: 0, mr: 'auto' }}>
        <Typography component="h1" noWrap sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, fontSize: 17, lineHeight: 1.2 }}>
          {branchName} · {terminalName}
        </Typography>
        <Typography variant="caption" color="text.secondary" noWrap component="p">
          {modeLabel}
        </Typography>
      </Box>
      {online && liveStatus !== 'polling' && <WifiIcon color="success" fontSize="small" titleAccess={t('Çevrimiçi', 'Online')} />}
      {!online && (
        <Stack direction="row" spacing={0.75} alignItems="center" role="status" sx={{ px: 1.25, height: 32, borderRadius: '8px', bgcolor: ds.warnSoft, color: ds.warn }}>
          <WifiOffIcon sx={{ fontSize: 18 }} />
          <Typography variant="body2" fontWeight={600}>
            {t('Çevrimdışı', 'Offline')}
          </Typography>
        </Stack>
      )}
      {online && liveStatus === 'polling' && (
        <Stack direction="row" spacing={0.75} alignItems="center" role="status" title="Canlı bağlantı koptu; masalar 5 sn'de bir yenileniyor." sx={{ px: 1.25, height: 32, borderRadius: '8px', bgcolor: ds.surface2, color: ds.ink2 }}>
          <SyncProblemIcon sx={{ fontSize: 18 }} />
          <Typography variant="body2" fontWeight={600}>
            {t('Yeniden bağlanıyor', 'Reconnecting')}
          </Typography>
        </Stack>
      )}
      <Button href="/satis/paket" color="inherit">Paket servis</Button>
      {onFloor && (
        <Button variant="contained" color="inherit" onClick={onFloor} startIcon={<TableRestaurantOutlinedIcon />} aria-keyshortcuts="Escape">
          {t('Masalar', 'Tables')}
        </Button>
      )}
      {onStockOut && (
        <Button variant="outlined" color="inherit" onClick={onStockOut} startIcon={<RemoveShoppingCartOutlinedIcon />} sx={{ borderColor: ds.line2 }}>
          {t('Tükendi', 'Sold out')}
        </Button>
      )}
      {!hideTicketButtons && (
        <>
      <Button
        variant="outlined"
        color="inherit"
        onClick={onOpenTickets}
        startIcon={
          <Badge color="warning" variant="dot" invisible={!openCount}>
            <PauseCircleOutlineIcon />
          </Badge>
        }
        sx={{ borderColor: ds.line2 }}
      >
        {t('Bekleyenler', 'Open tickets')} ({openCount})
      </Button>
      <Button variant="outlined" color="inherit" onClick={onRecent} startIcon={<HistoryIcon />} sx={{ borderColor: ds.line2 }}>
        {t('Son satışlar', 'Recent sales')}
      </Button>
        </>
      )}
      <Stack direction="row" spacing={1} alignItems="center" sx={{ pl: { md: 1 } }}>
        <Initials text={staffInitials} size={34} />
        <Box sx={{ display: { xs: 'none', sm: 'block' } }}>
          <Typography variant="caption" color="text.secondary" component="p" sx={{ lineHeight: 1.1 }}>
            {t('Kasiyer', 'Cashier')}
          </Typography>
          <Typography variant="body2" fontWeight={600} noWrap sx={{ maxWidth: 160 }} aria-label={`Kasiyer: ${staffName}`}>
            {staffName}
          </Typography>
        </Box>
      </Stack>
      <Typography sx={{ ...displayNumberSx, fontSize: 22, px: 1 }} aria-label="Saat">
        {timeOf(now)}
      </Typography>
      {!!menu?.length && (
        <>
          <IconButton aria-label="Diğer işlemler" aria-haspopup="menu" onClick={(e) => setMenuEl(e.currentTarget)} sx={{ width: 44, height: 44 }}>
            <MoreVertIcon />
          </IconButton>
          <Menu anchorEl={menuEl} open={!!menuEl} onClose={() => setMenuEl(null)}>
            {menu.map((m) => (
              <MenuItem
                key={m.label}
                onClick={() => {
                  setMenuEl(null);
                  m.onClick();
                }}
                sx={{ minHeight: 48 }}
              >
                {m.label}
              </MenuItem>
            ))}
          </Menu>
        </>
      )}
      <Button variant="contained" onClick={onLock} startIcon={<LockIcon />} aria-label="Ekranı kilitle">
        {t('Kilitle', 'Lock')}
      </Button>
    </Box>
  );
}
