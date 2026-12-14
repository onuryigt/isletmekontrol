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
import { Badge, Box, Button, Stack, Typography } from '@mui/material';

import { useDs } from '../../design/ds';
import { FONT_DISPLAY } from '../../design/tokens';
import { timeOf } from '../../lib/format';
import { useClock } from './hooks';
import { displayNumberSx, Initials } from './ui';
import { MoreMenu, StatusIndicator, usePosShell } from './PosShell';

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
}) {
  const ds = useDs();
  const now = useClock();
  // D1-15: kabuk durum verirse üç parçalı gösterge, yoksa POS-1/3 rozetleri.
  const shell = usePosShell();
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
        flexWrap: 'wrap',
        py: 0.75,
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
      {shell?.status && <StatusIndicator status={shell.status} bridgeName={shell.bridgeName} />}
      {!shell?.status && online && liveStatus !== 'polling' && <WifiIcon color="success" fontSize="small" titleAccess={t('Çevrimiçi', 'Online')} />}
      {!shell?.status && !online && (
        <Stack direction="row" spacing={0.75} alignItems="center" role="status" sx={{ px: 1.25, height: 32, borderRadius: '8px', bgcolor: ds.warnSoft, color: ds.warn }}>
          <WifiOffIcon sx={{ fontSize: 18 }} />
          <Typography variant="body2" fontWeight={600}>
            {t('Çevrimdışı', 'Offline')}
          </Typography>
        </Stack>
      )}
      {!shell?.status && online && liveStatus === 'polling' && (
        <Stack direction="row" spacing={0.75} alignItems="center" role="status" title="Canlı bağlantı koptu; masalar 5 sn'de bir yenileniyor." sx={{ px: 1.25, height: 32, borderRadius: '8px', bgcolor: ds.surface2, color: ds.ink2 }}>
          <SyncProblemIcon sx={{ fontSize: 18 }} />
          <Typography variant="body2" fontWeight={600}>
            {t('Yeniden bağlanıyor', 'Reconnecting')}
          </Typography>
        </Stack>
      )}
      <Button href="/satis/paket" color="inherit">{t('Paket servis', 'Delivery')}</Button>
      {onFloor && (
        <Button variant="contained" color="inherit" onClick={onFloor} startIcon={<TableRestaurantOutlinedIcon />} aria-keyshortcuts="Escape" sx={{ whiteSpace: 'nowrap', flex: 'none' }}>
          {t('Masalar', 'Tables')}
        </Button>
      )}
      {onStockOut && (
        <Button variant="outlined" color="inherit" onClick={onStockOut} startIcon={<RemoveShoppingCartOutlinedIcon />} sx={{ borderColor: ds.line2, whiteSpace: 'nowrap', flex: 'none' }}>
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
        sx={{ borderColor: ds.line2, whiteSpace: 'nowrap', flex: 'none' }}
      >
        {t('Bekleyenler', 'Open tickets')} ({openCount})
      </Button>
      <Button variant="outlined" color="inherit" onClick={onRecent} startIcon={<HistoryIcon />} sx={{ borderColor: ds.line2, whiteSpace: 'nowrap', flex: 'none', ...(shell?.onHistory ? { display: { xs: 'inline-flex', md: 'none', lg: 'inline-flex' } } : {}) }}>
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
      <Button variant="contained" onClick={onLock} startIcon={<LockIcon />} aria-label={t('Ekranı kilitle', 'Lock screen')}>
        {t('Kilitle', 'Lock')}
      </Button>
      {shell && <MoreMenu />}
    </Box>
  );
}
