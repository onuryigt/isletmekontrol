/** Satış ekranının üst çubuğu. */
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
import MoreVertIcon from '@mui/icons-material/MoreVert';
import { Badge, Box, Button, type ButtonProps, IconButton, Menu, MenuItem, Stack, Typography } from '@mui/material';
import { type ReactNode, useState } from 'react';

import { useDs } from '../../design/ds';
import { FONT_DISPLAY } from '../../design/tokens';
import { timeOf } from '../../lib/format';
import { useClock } from './hooks';
import { displayNumberSx, Initials } from './ui';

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
      <Box sx={{ minWidth: 0, mr: 'auto', flex: '1 1 auto' }}>
        <Typography component="h1" noWrap title={`${branchName} · ${terminalName}`} sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, fontSize: 17, lineHeight: 1.2 }}>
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
      <TopButton href="/satis/paket" color="inherit" icon={<LocalShippingOutlinedIcon />} label={t('Paket servis', 'Delivery')} />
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
          <TopButton variant="outlined" color="inherit" onClick={onRecent} icon={<HistoryIcon />} sx={{ borderColor: ds.line2 }} label={t('Son satışlar', 'Recent sales')} />
        </>
      )}
      <Stack direction="row" spacing={1} alignItems="center" sx={{ pl: { md: 1 } }}>
        <Initials text={staffInitials} size={34} />
        <Box sx={{ display: { xs: 'none', sm: 'block' } }}>
          <Typography variant="caption" color="text.secondary" component="p" sx={{ lineHeight: 1.1 }}>
            {t('Personel', 'Cashier')}
          </Typography>
          <Typography variant="body2" fontWeight={600} noWrap sx={{ maxWidth: 160 }} aria-label={`Personel: ${staffName}`}>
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
      <TopButton variant="contained" onClick={onLock} icon={<LockIcon />} aria-label="Ekranı kilitle" label={t('Kilitle', 'Lock')} />
    </Box>
  );
}
