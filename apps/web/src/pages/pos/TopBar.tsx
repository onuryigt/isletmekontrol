import DarkModeOutlinedIcon from '@mui/icons-material/DarkModeOutlined';
import LightModeOutlinedIcon from '@mui/icons-material/LightModeOutlined';
import { useContext, useState } from 'react';
import PhoneCallbackOutlinedIcon from '@mui/icons-material/PhoneCallbackOutlined';
import PhoneMissedOutlinedIcon from '@mui/icons-material/PhoneMissedOutlined';
import { Dialog, DialogActions, DialogContent, DialogTitle } from '@mui/material';
import { kinds, PhoneNotices, type PhoneNotice } from './delivery/CallBadge';
import { t as panelText } from '../../i18n';
import { registerActions } from '../../design/tokens';
import StorefrontRoundedIcon from '@mui/icons-material/StorefrontRounded';
import { OpenDeliveryCount, useRegister } from './RegisterWorkspace';
/** Satış ekranının üst çubuğu. */
import ReceiptLongIcon from '@mui/icons-material/ReceiptLong';
import WifiIcon from '@mui/icons-material/Wifi';
import { PendingPinNotice } from './PendingPinNotice';
import { useLanguage } from './terminalLanguage';
import HistoryIcon from '@mui/icons-material/History';
import LocalShippingOutlinedIcon from '@mui/icons-material/LocalShippingOutlined';
import LockIcon from '@mui/icons-material/Lock';
import PauseCircleOutlineIcon from '@mui/icons-material/PauseCircleOutline';
import WifiOffIcon from '@mui/icons-material/WifiOff';
import SyncProblemIcon from '@mui/icons-material/SyncProblem';
import ArrowBackOutlinedIcon from '@mui/icons-material/ArrowBackOutlined';
import { ScreenLogo } from './ScreenLogo';
import RemoveShoppingCartOutlinedIcon from '@mui/icons-material/RemoveShoppingCartOutlined';
import PaymentsOutlinedIcon from '@mui/icons-material/PaymentsOutlined';
import { Badge, Box, Button, type ButtonProps, Stack, Typography, useMediaQuery, useTheme } from '@mui/material';
import { type ReactNode, useEffect } from 'react';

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
      data-top-action=""
      aria-label={rest['aria-label'] ?? label}
      title={label}
      startIcon={icon}
      sx={{ minHeight: 44, whiteSpace: 'nowrap', flex: 'none', [NARROW]: { minWidth: 44, px: 1.25, '& .MuiButton-startIcon': { m: 0 } }, ...(rest.sx as object) }}
    >
      <Box component="span" className="pos-action-label" sx={{ [NARROW]: { display: 'none' } }}>
        {text ?? label}
      </Box>
    </Button>
  );
}

function CallsMenu({ calls, onDelivery }: { calls: PhoneNotice[]; onDelivery?(): void }) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const active = calls.filter(c => !c.missed);
  const count = active.length || calls.length;
  const caption = active.length ? panelText(kinds.PHONE) : panelText('Çağrı kaydı');
  const label = panelText('Telefon') + ' · ' + caption + ' (' + count + ')';
  return <>
    <TopButton label={label} text={panelText('Telefon')} color="inherit" aria-haspopup="dialog"
      icon={<Badge color={active.length ? 'error' : 'warning'} badgeContent={count} max={99}>
        {active.length ? <PhoneCallbackOutlinedIcon /> : <PhoneMissedOutlinedIcon />}
      </Badge>}
      onClick={() => setOpen(true)} />
    <Dialog open={open} onClose={() => setOpen(false)} fullWidth maxWidth="xs" aria-label={label}>
      <DialogTitle>{panelText('Telefon')} ({calls.length})</DialogTitle>
      <DialogContent dividers>
        <Stack component="ul" sx={{ m: 0, p: 0, fontVariantNumeric: 'tabular-nums' }}>
          {calls.map(call => (
            <Stack component="li" direction="row" key={call.id} alignItems="center" spacing={1.5} sx={{ minHeight: 48 }}>
              {call.missed ? <PhoneMissedOutlinedIcon color="warning" titleAccess={panelText('Çağrı kaydı')} /> : <PhoneCallbackOutlinedIcon />}
              <Typography component="b" dir="ltr" sx={{ flex: 1 }}>••• {call.phone.slice(-4)}</Typography>
              {call.createdAt && <time dateTime={call.createdAt}>{timeOf(call.createdAt)}</time>}
            </Stack>
          ))}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button sx={{ minHeight: 48 }} onClick={() => setOpen(false)}>{t('Kapat', 'Close')}</Button>
        <Button variant="contained" sx={{ minHeight: 48 }} href={onDelivery ? undefined : '/satis/paket'}
          onClick={() => { setOpen(false); onDelivery?.(); }}>{t('Paket servis', 'Delivery')}</Button>
      </DialogActions>
    </Dialog>
  </>;
}

export function TopBar({
  branchName,
  terminalName,
  staffName,
  staffInitials,
  openCount,
  openCountLimited,
  online,
  onOpenTickets,
  onRecent,
  onLock,
  trail,
  scanner,
  search,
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
  openCountLimited?: boolean;
  online: boolean;
  onOpenTickets(): void;
  onRecent?(): void;
  onLock(): void;
  // ---- POS-3 ----
  trail?: { area?: string | null; table?: string | null; ticket: string };
  scanner?: ReactNode;
  search?: ReactNode;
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
  const register = useRegister();
  const countLabel = openCountLimited && openCount > 0 ? `${openCount}+` : String(openCount);
  const compact = useMediaQuery(useTheme().breakpoints.down('md'));
  const deliveries = useContext(OpenDeliveryCount);
  const calls = useContext(PhoneNotices);
  const incoming = online ? calls.filter(c => c.announce && !c.missed) : [];
  const now = useClock();
  const location = [trail?.area, trail?.table].filter((part): part is string => !!part);
  const details = trail?.ticket ? [...location, trail.ticket] : location;
  const visiblePath = trail?.table ? location : [branchName, modeLabel, ...details];
  // D1-15: kabuk durum verirse üç parçalı gösterge, yoksa POS-1/3 rozetleri.
  const shell = usePosShell();
  const narrowPhone = useMediaQuery('(max-width: 439.95px)');
  const waitingInMenu = narrowPhone && !!(shell || menu?.length);
  const { t } = useLanguage();
  const waitingLabel = t('Bekleyenler', 'Open tickets') + (openCount ? ` (${countLabel})` : '');
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.repeat || e.defaultPrevented || e.isComposing) return;
      if (document.querySelector('[role="dialog"], [role="menu"], [role="alertdialog"]') ||
        (e.target instanceof HTMLElement && (e.target.isContentEditable || e.target.closest('input,textarea,select,[role="textbox"]')))) return;
      const run = e.code === 'KeyL' ? onLock : !hideTicketButtons && e.code === 'KeyB' ? onOpenTickets : null;
      if (run) { e.preventDefault(); run(); }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onLock, onOpenTickets, hideTicketButtons]);
  return (
    <Box
      component="header"
      sx={{
        display: 'flex',
        alignItems: 'center',
        gap: { xs: 0.5, xl: 1 },
        position: 'relative',
        pl: search ? { xs: 1, md: 'calc(var(--rail-width, 0px) + 12px)' } : { xs: 1, lg: 2 },
        pr: { xs: 1, lg: 2 },
        minHeight: { xs: 56, md: 74 },
        bgcolor: ds.surface, color: ds.ink,
        ...(search && {
          '& [data-top-action]': { minWidth: 44, px: 1, borderRadius: '50%',
            '& .MuiButton-startIcon': { m: 0 }, '& .pos-action-label': { display: 'none' } },
        }),
        borderBottom: `1px solid ${ds.line}`,
        flexWrap: 'wrap', py: search ? { xs: 0.5, md: 0 } : 0.5,
        '& > .pos-clock': { display: { xs: 'none', [search ? 'xl' : 'lg']: 'block' } },
        '& > .pos-user': { display: { xs: 'none', md: 'flex' } },
        '& > .pos-title': { flex: { xs: '1 1 90px', sm: '1 1 112px' } },
        ...(search && {
          '@media (max-width: 599.95px)': {
            '&&': { columnGap: 0, px: 0.5 },
            '&& > .pos-title': { flexBasis: 60 },
          },
        }),
        '& > .pos-user > div:last-child': { display: { xs: 'none', lg: 'block' } },
        '& .pos-lock': { minWidth: 44, width: 44, px: 0, '& .MuiButton-startIcon': { m: 0 }, '& span:last-child': { display: 'none' } },
        '& .pos-status [role="status"][aria-label]': { display: { xs: 'none', [search ? 'xl' : 'lg']: 'flex' } },
        '& .pos-status button': { minWidth: 44, border: 0, px: 0.75, '& > .pos-connection-label': { display: { xs: 'none', [search && online && shell?.status?.internet === 'ok' ? 'xl' : 'md']: 'inline' } } },
      }}
    >
      {search && <Box sx={{
        display: { xs: 'none', md: 'grid' }, placeItems: 'center',
        position: 'absolute', left: 0, top: 0, bottom: '-1px',
        width: 'var(--rail-width, 0px)', overflow: 'hidden',
        bgcolor: registerActions.panel, color: ds.button,
      }}>
        <ScreenLogo size={46} fallback={
          <img src="/icons/icon.svg" width={46} height={46} alt="" />
        } />
      </Box>}
      {onFloor ? (
        <TopButton onClick={onFloor} color="inherit" icon={<ArrowBackOutlinedIcon />} aria-keyshortcuts="Escape" label={t('Masalar', 'Tables')} sx={{ borderRadius: '12px', mr: 0.5 }} />
      ) : !search && <Box aria-hidden sx={{ display: { xs: 'none', sm: 'grid' }, placeItems: 'center', width: 40, height: 40, borderRadius: '12px', bgcolor: ds.accentSoft, color: ds.accent }}><StorefrontRoundedIcon /></Box>}
      <Box className="pos-title" sx={{ minWidth: 0, mr: 'auto', flex: '1 1 auto' }}>
        <Typography component="h1" noWrap title={`${branchName} · ${terminalName}`} sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, fontSize: { xs: 16, lg: 20 }, letterSpacing: '-.035em', lineHeight: 1.2 }}>
          {trail?.table || terminalName}
        </Typography>
        <Box sx={{ position: 'relative', containerType: 'inline-size' }}>
          <Typography variant="caption" color="text.secondary" noWrap component="nav" aria-label={t('Sayfa yolu', 'Page path')}
            sx={{
              display: 'flex', opacity: incoming.length ? 0 : 1,
              '& > span': { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'pre' },
              ...(!!trail?.ticket && !trail.table && {
                '@media (max-width: 599.95px)': {
                  '& > span:not([aria-current])': { position: 'absolute', clipPath: 'inset(50%)', width: '1px', height: '1px' },
                  '& > [aria-current] > span': { display: 'none' },
                },
              }),
              '& > [aria-current]': { flexShrink: 0, maxWidth: '75%' },
            }}
            title={[branchName, terminalName, modeLabel, ...details].join(' › ')}>
            {visiblePath.map((part, i, path) =>
              <span key={i} aria-current={i === path.length - 1 ? 'page' : undefined}>{i > 0 && <span>{trail ? ' › ' : ' / '}</span>}{part}</span>)}
          </Typography>
          <Box role={incoming.length ? 'status' : undefined} aria-live="polite" aria-atomic="true"
            sx={{ position: 'absolute', inset: 0, pointerEvents: 'none', overflow: 'hidden' }}>
            {incoming.length > 0 && <Box key={incoming[0].id} sx={{
              display: 'flex', width: 'fit-content', maxWidth: '100%', alignItems: 'center', gap: 0.5,
              bgcolor: 'info.main', color: 'info.contrastText', borderRadius: 1, px: 0.5,
              fontSize: 12, lineHeight: '18px', fontWeight: 700, whiteSpace: 'nowrap',
              '@container (max-width: 154px)': { '& > span': { position: 'absolute', clipPath: 'inset(50%)' } },
            }}>
              <span>{panelText(kinds.PHONE)}</span>
              <bdi dir="ltr">••• {incoming[0].phone.slice(-4)}</bdi>
              {incoming.length > 1 && <span>+{incoming.length - 1}</span>}
            </Box>}
          </Box>
        </Box>
      </Box>
      {search && <Box sx={{
        flex: '3 1 280px', minWidth: 240, maxWidth: 540, mx: 'auto',
        [NARROW]: { order: 1, flex: '1 1 100%', minWidth: 0, maxWidth: '100%', pb: 0.5 },
      }}>{search}</Box>}
      {register && !hideTicketButtons && <TopButton color="inherit" icon={<Badge color="warning" badgeContent={search && openCount ? countLabel : 0} max={99}><ReceiptLongIcon /></Badge>}
        label={t('Adisyonlar', 'Tickets') + (openCount ? ' · '+countLabel : '')} onClick={onOpenTickets}
        aria-keyshortcuts="Alt+B" sx={{ display: { xs: 'none', lg: 'inline-flex' } }} />}
      {scanner && <Box sx={{ display: 'flex', '& button': { px: 1, minWidth: 44, minHeight: 44 } }}>{scanner}</Box>}
      {/* D1-15 + POS-10a: tek gösterge — internet parçası bağlantı göstergesi (kuyruk, çakışma, panel), yanında köprü ve cihaz. */}
      <Box className="pos-status" sx={{ minWidth: 0, maxWidth: '100%', display: 'flex' }}>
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
      </Box>
      {online && calls.length > 0 && <CallsMenu calls={calls} onDelivery={onDelivery} />}
      {shell?.deliveryShortcut === false && !deliveries ? null : online ? (
        <TopButton sx={{ bgcolor: search ? 'transparent' : ds.accentSoft, color: search ? ds.ink : ds.accent, borderRadius: '8px', '&:hover': { bgcolor: ds.surface2 } }} href="/satis/paket" onClick={onDelivery ? (event) => { event.preventDefault(); onDelivery(); } : undefined} color="inherit" icon={<Badge color="warning" badgeContent={deliveries} max={99}><LocalShippingOutlinedIcon /></Badge>} label={t('Paket servis', 'Delivery')} />
      ) : (
        // POS-10a: paket servis ve platform siparişleri internet ister (kesikken açılmaz).
        <Box component="span" title={t('İnternet gerekli: paket servis bağlantı gelince açılır.', 'Internet required: delivery opens when back online.')} sx={{ display: 'inline-flex' }}>
          <TopButton disabled color="inherit" icon={<Badge color="warning" badgeContent={deliveries} max={99}><LocalShippingOutlinedIcon /></Badge>} label={t('Paket servis', 'Delivery')} aria-label={t('Paket servis (İnternet gerekli)', 'Delivery (internet required)')} />
        </Box>
      )}
      {!register && onStockOut && <TopButton variant="outlined" color="inherit" onClick={onStockOut} icon={<RemoveShoppingCartOutlinedIcon />} sx={{ borderColor: ds.line2 }} label={t('Tükendi', 'Sold out')} />}
      {!register && !hideTicketButtons && (
        <>
          <TopButton
            variant="outlined"
            color="inherit"
            onClick={onOpenTickets}
            aria-keyshortcuts="Alt+B"
            icon={
              <Badge color="warning" badgeContent={countLabel} invisible={!openCount} sx={{ '& .MuiBadge-badge': { display: 'none', [NARROW]: { display: 'flex' } } }}>
                <PauseCircleOutlineIcon />
              </Badge>
            }
            sx={{ borderColor: ds.line2 }}
            label={`${t('Bekleyenler', 'Open tickets')} (${countLabel})`}
          />
          {onRecent && <TopButton variant="outlined" color="inherit" onClick={onRecent} icon={<HistoryIcon />} sx={{ borderColor: ds.line2, ...(shell?.onHistory ? { display: { xs: 'inline-flex', md: 'none', lg: 'inline-flex' } } : {}) }} label={t('Son satışlar', 'Recent sales')} />}
        </>
      )}
      {register && !hideTicketButtons && openCount > 0 && !waitingInMenu && (
        <TopButton color="inherit" sx={{ display: { lg: 'none' } }} icon={<PauseCircleOutlineIcon />} label={waitingLabel} onClick={onOpenTickets} aria-keyshortcuts="Alt+B" />
      )}
      {register && (hideTicketButtons ? shell?.onHistory : onRecent) && <TopButton color="inherit" icon={<HistoryIcon />} label={t('Son satışlar', 'Recent sales')} onClick={hideTicketButtons ? shell?.onHistory : onRecent} sx={{ display: { xs: 'none', md: 'inline-flex' } }} />}
      {register && <Button color="inherit" onClick={register.toggle} aria-label={register.mode === 'light' ? t('Koyu mod', 'Dark mode') : t('Açık mod', 'Light mode')}
        sx={{ minWidth: 44, height: 44, p: 0, borderRadius: '50%', display: { xs: 'none', md: 'flex' } }}>
        {register.mode === 'light' ? <DarkModeOutlinedIcon /> : <LightModeOutlinedIcon />}
      </Button>}
      <Button className="pos-user" color="inherit" onClick={onLock} aria-label={t('Kullanıcı değiştir', 'Switch user')} title={t('Kullanıcı değiştir', 'Switch user')} sx={{ minHeight: 48, gap: 1, px: 0.5 }}>
        <Initials text={staffInitials} size={42} />
        <Box sx={{ display: { xs: 'none', sm: 'block' }, textAlign: 'left' }}>
          <Typography variant="body2" fontWeight={600} noWrap sx={{ maxWidth: 120 }} aria-label={`${t('Personel', 'Staff')}: ${staffName}`}>
            {staffName}
          </Typography>
          <Typography variant="caption" color="text.secondary" component="p" sx={{ lineHeight: 1.1 }}>
            {t('Personel', 'Cashier')}
          </Typography>
        </Box>
      </Button>
      <Typography className="pos-clock" sx={{ ...displayNumberSx, fontSize: 15, color: ds.ink2, px: 0.5 }} aria-label={t('Saat', 'Clock')}>
        {timeOf(now)}
      </Typography>
      <TopButton className="pos-lock" aria-keyshortcuts="Alt+L" color="inherit" onClick={onLock} icon={<LockIcon />} aria-label={t('Ekranı kilitle', 'Lock screen')} label={t('Kilitle', 'Lock')} />
      {(shell || !!menu?.length) && <MoreMenu extra={[
        ...(compact && register && !hideTicketButtons && onRecent ? [{ key: 'recent', label: t('Son satışlar', 'Recent sales'), icon: <HistoryIcon />, run: onRecent }] : []),
        ...(register && !hideTicketButtons && (!openCount || waitingInMenu) ? [{ key: 'open', label: waitingLabel, icon: <PauseCircleOutlineIcon />, run: onOpenTickets }] : []),
        ...(register && onStockOut && !shell?.onStockOut ? [{ key: 'availability', label: t('Tükendi', 'Sold out'), icon: <RemoveShoppingCartOutlinedIcon />, run: onStockOut }] : []),
        ...(menu ?? []).map(m => ({ key: m.label, label: m.label, run: m.onClick, icon: <PaymentsOutlinedIcon /> })),
        { key: 'kitchen', label: t('Mutfak ekranı', 'Kitchen display'), run: () => window.open('/mutfak', '_blank', 'noopener'), icon: <ReceiptLongIcon /> },
      ]} />}
      <PendingPinNotice />
    </Box>
  );
}
