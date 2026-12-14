/** Satış ekranının üst çubuğu. */
import ReceiptLongIcon from '@mui/icons-material/ReceiptLong';
import WifiIcon from '@mui/icons-material/Wifi';
import { useLanguage } from './terminalLanguage';
import HistoryIcon from '@mui/icons-material/History';
import LocalShippingOutlinedIcon from '@mui/icons-material/LocalShippingOutlined';
import LockIcon from '@mui/icons-material/Lock';
import PauseCircleOutlineIcon from '@mui/icons-material/PauseCircleOutline';
import WifiOffIcon from '@mui/icons-material/WifiOff';
import SyncProblemIcon from '@mui/icons-material/SyncProblem';
import TableRestaurantOutlinedIcon from '@mui/icons-material/TableRestaurantOutlined';
import RemoveShoppingCartOutlinedIcon from '@mui/icons-material/RemoveShoppingCartOutlined';
import PaymentsOutlinedIcon from '@mui/icons-material/PaymentsOutlined';
import { Badge, Box, Button, type ButtonProps, Stack, Typography } from '@mui/material';
import { type ReactNode } from 'react';

import { useDs } from '../../design/ds';
import { FONT_DISPLAY } from '../../design/tokens';
import { timeOf } from '../../lib/format';
import { useClock } from './hooks';
import { displayNumberSx, Initials } from './ui';
import { MoreMenu, StatusIndicator, usePosShell } from './PosShell';

/** 1100 px altında (tablet) yalnız simge + sayaç; ad `aria-label`da. */
const NARROW = '@media (max-width: 1099.95px)';

function TopButton({ label, text, icon, ...rest }: { label: string; text?: ReactNode; icon: ReactNode } & Omit<ButtonProps, 'children' | 'startIcon'>) {
  return (
    <Button
      {...rest}
      aria-label={rest['aria-label'] ?? label}
      title={label}
      startIcon={icon}
      sx={{ minHeight: 44, whiteSpace: 'nowrap', flex: 'none', [NARROW]: { minWidth: 44, px: 1.25, '& .MuiButton-startIcon': { m: 0 } }, ...(rest.sx as object) }}
    >
      <Box component="span" sx={{ [NARROW]: { display: 'none' } }}>
        {text ?? label}
      </Box>
    </Button>
  );
}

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
  trail = [],
  scanner,
  modeLabel = 'Hızlı satış',
  liveStatus,
  onFloor,
  onDelivery,
  onStockOut,
  hideTicketButtons,
  connection,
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
  trail?: string[];
  scanner?: ReactNode;
  modeLabel?: string;
  /** Canlı akış durumu: bağlantı yokken "yoklanıyor" uyarısı. */
  liveStatus?: 'connecting' | 'live' | 'polling';
  /** Masa planına dön (Esc). */
  onFloor?(): void;
  onDelivery?(): void;
  /** Tükenen ürünler (yetkiliyse). */
  onStockOut?(): void;
  /** Masa planında "Bekleyenler / Son satışlar" gizlenir. */
  hideTicketButtons?: boolean;
  /** POS-10a: bağlantı göstergesi (verilirse eski "Çevrimdışı / Yeniden bağlanıyor" rozetlerinin yerine). */
  connection?: ReactNode;
  /** POS-5: ⋮ menüsü (Bekleyen ödemeler, Cari hesaplar…; yetkiye göre). */
  menu?: { label: string; onClick(): void }[];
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
      <Box sx={{ minWidth: 0, mr: 'auto', flex: '1 1 auto' }}>
        <Typography component="h1" noWrap title={`${branchName} · ${terminalName}`} sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, fontSize: 17, lineHeight: 1.2 }}>
          {branchName} · {terminalName}
        </Typography>
        <Typography variant="caption" color="text.secondary" noWrap component="nav" aria-label={t('Sayfa yolu', 'Page path')}
          title={[branchName, terminalName, modeLabel, ...trail].join(' › ')}>
          {[t('Satış', 'Sales'), modeLabel, ...trail].map((part, i, path) =>
            <span key={i} aria-current={i === path.length - 1 ? 'page' : undefined}>{i > 0 && ' › '}{part}</span>)}
        </Typography>
      </Box>
      {scanner}
      {/* D1-15 + POS-10a: tek gösterge — internet parçası bağlantı göstergesi (kuyruk, çakışma, panel), yanında köprü ve cihaz. */}
      {shell?.status ? <StatusIndicator status={shell.status} bridgeName={shell.bridgeName} internet={connection} /> : connection}
      {!shell?.status && !connection && online && liveStatus !== 'polling' && <WifiIcon color="success" fontSize="small" titleAccess={t('Çevrimiçi', 'Online')} />}
      {!shell?.status && !connection && !online && (
        <Stack direction="row" spacing={0.75} alignItems="center" role="status" sx={{ px: 1.25, height: 32, borderRadius: '8px', bgcolor: ds.warnSoft, color: ds.warn }}>
          <WifiOffIcon sx={{ fontSize: 18 }} />
          <Typography variant="body2" fontWeight={600}>
            {t('Çevrimdışı', 'Offline')}
          </Typography>
        </Stack>
      )}
      {!shell?.status && !connection && online && liveStatus === 'polling' && (
        <Stack direction="row" spacing={0.75} alignItems="center" role="status" title={t("Canlı bağlantı koptu; masalar 5 sn'de bir yenileniyor.", 'Refreshing tables every 5 seconds.')} sx={{ px: 1.25, height: 32, borderRadius: '8px', bgcolor: ds.surface2, color: ds.ink2 }}>
          <SyncProblemIcon sx={{ fontSize: 18 }} />
          <Typography variant="body2" fontWeight={600}>
            {t('Yeniden bağlanıyor', 'Reconnecting')}
          </Typography>
        </Stack>
      )}
      {online ? (
        <TopButton href="/satis/paket" onClick={onDelivery ? (event) => { event.preventDefault(); onDelivery(); } : undefined} color="inherit" icon={<LocalShippingOutlinedIcon />} label={t('Paket servis', 'Delivery')} />
      ) : (
        // POS-10a: paket servis ve platform siparişleri internet ister (kesikken açılmaz).
        <Box component="span" title={t('İnternet gerekli: paket servis bağlantı gelince açılır.', 'Internet required: delivery opens when back online.')} sx={{ display: 'inline-flex' }}>
          <TopButton disabled color="inherit" icon={<LocalShippingOutlinedIcon />} label={t('Paket servis', 'Delivery')} aria-label={t('Paket servis (İnternet gerekli)', 'Delivery (internet required)')} />
        </Box>
      )}
      {onFloor && <TopButton variant="contained" color="inherit" onClick={onFloor} icon={<TableRestaurantOutlinedIcon />} aria-keyshortcuts="Escape" label={t('Masalar', 'Tables')} />}
      {onStockOut && <TopButton variant="outlined" color="inherit" onClick={onStockOut} icon={<RemoveShoppingCartOutlinedIcon />} sx={{ borderColor: ds.line2 }} label={t('Tükendi', 'Sold out')} />}
      {!hideTicketButtons && (
        <>
          <TopButton
            variant="outlined"
            color="inherit"
            onClick={onOpenTickets}
            icon={
              <Badge color="warning" badgeContent={openCount} invisible={!openCount} sx={{ '& .MuiBadge-badge': { display: 'none', [NARROW]: { display: 'flex' } } }}>
                <PauseCircleOutlineIcon />
              </Badge>
            }
            sx={{ borderColor: ds.line2 }}
            label={`${t('Bekleyenler', 'Open tickets')} (${openCount})`}
          />
          <TopButton variant="outlined" color="inherit" onClick={onRecent} icon={<HistoryIcon />} sx={{ borderColor: ds.line2, ...(shell?.onHistory ? { display: { xs: 'inline-flex', md: 'none', lg: 'inline-flex' } } : {}) }} label={t('Son satışlar', 'Recent sales')} />
        </>
      )}
      <Button color="inherit" onClick={onLock} aria-label={t('Kullanıcı değiştir', 'Switch user')} title={t('Kullanıcı değiştir', 'Switch user')} sx={{ minHeight: 48, gap: 1, px: 0.5 }}>
        <Initials text={staffInitials} size={34} />
        <Box sx={{ display: { xs: 'none', sm: 'block' } }}>
          <Typography variant="caption" color="text.secondary" component="p" sx={{ lineHeight: 1.1 }}>
            {t('Personel', 'Cashier')}
          </Typography>
          <Typography variant="body2" fontWeight={600} noWrap sx={{ maxWidth: 160 }} aria-label={`${t('Personel', 'Staff')}: ${staffName}`}>
            {staffName}
          </Typography>
        </Box>
      </Button>
      <Typography sx={{ ...displayNumberSx, fontSize: 22, px: 1 }} aria-label={t('Saat', 'Clock')}>
        {timeOf(now)}
      </Typography>
      <TopButton variant="contained" onClick={onLock} icon={<LockIcon />} aria-label={t('Ekranı kilitle', 'Lock screen')} label={t('Kilitle', 'Lock')} />
      {(shell || !!menu?.length) && <MoreMenu extra={[
        ...(menu ?? []).map(m => ({ key: m.label, label: m.label, run: m.onClick, icon: <PaymentsOutlinedIcon /> })),
        { key: 'kitchen', label: t('Mutfak ekranı', 'Kitchen display'), run: () => window.open('/mutfak', '_blank', 'noopener'), icon: <ReceiptLongIcon /> },
      ]} />}
    </Box>
  );
}
