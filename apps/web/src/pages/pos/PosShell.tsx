import { registerLink } from '../../lib/roofLinks';
import ImageOutlinedIcon from '@mui/icons-material/ImageOutlined';
import { useRegister } from './RegisterWorkspace';
import GroupOutlinedIcon from '@mui/icons-material/GroupOutlined';
import ContrastOutlinedIcon from '@mui/icons-material/ContrastOutlined';
/**
 * D1-3 ve D1-15: satış ekranı kabuğunun ⋮ menüsü (yetkiyle süzülen öğeler,
 * "Panele dön", sürüm) ve üç parçalı durum göstergesi (internet + canlı
 * akış, yazıcı köprüsü, ödeme cihazı / ÖKC). Menü PIN öncesinde de vardır
 * (öğeleri farklıdır). Kabuk bilgisi `PosShellContext` ile verilir; böylece
 * üst çubuğu çizen her ekran (masa planı, satış) aynı menüyü gösterir.
 */
import CardGiftcardOutlinedIcon from '@mui/icons-material/CardGiftcardOutlined';
import CreditCardOutlinedIcon from '@mui/icons-material/CreditCardOutlined';
import DashboardOutlinedIcon from '@mui/icons-material/DashboardOutlined';
import HelpOutlineIcon from '@mui/icons-material/HelpOutline';
import FactCheckOutlinedIcon from '@mui/icons-material/FactCheckOutlined';
import HistoryIcon from '@mui/icons-material/History';
import ReceiptLongOutlinedIcon from '@mui/icons-material/ReceiptLongOutlined';
import MoreVertIcon from '@mui/icons-material/MoreVert';
import PhoneOutlinedIcon from '@mui/icons-material/PhoneOutlined';
import PrintOutlinedIcon from '@mui/icons-material/PrintOutlined';
import RemoveShoppingCartOutlinedIcon from '@mui/icons-material/RemoveShoppingCartOutlined';
import SettingsOutlinedIcon from '@mui/icons-material/SettingsOutlined';
import SyncProblemIcon from '@mui/icons-material/SyncProblem';
import WifiIcon from '@mui/icons-material/Wifi';
import WifiOffIcon from '@mui/icons-material/WifiOff';
import { Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Divider, IconButton, ListItemIcon, ListItemText, Menu, MenuItem, Stack, Tooltip, Typography } from '@mui/material';
import { createContext, type ReactNode, useContext, useEffect, useId, useState } from 'react';

import { APP_VERSION, SUPPORT_PHONE } from '../../config';
import { useDs } from '../../design/ds';
import { type StatusParts, statusSummary } from '../../lib/posD1a';
import { useOfflineOptional } from './offline/OfflineContext';
import { useLanguage } from './terminalLanguage';
import { HandheldSettings } from './Handheld';

export interface PosShell {
  deliveryShortcut?: boolean;
  /** Önceki adisyonlar ekranı. */
  onDrawer?(view: 'cash' | 'expense' | 'close'): void;
  onLooseRefund?(): void;
  onGiftDesk?(): void;
  onWaste?(): void;
  onHistory?(): void;
  /** Aynı ekran, son 30 günle: son satışlarda bulunamayan satış için. */
  onHistorySearch?(): void;
  /** Ürün satış durumu (tükendi), yetkiliyse. */
  onStockOut?(): void;
  onLimits?(): void;
  /** POS-4: açık adisyonun işlemleri (taşı, birleştir, indirim, ikram, iptal…), yetkiliyse. */
  onTicketOps?(): void;
  /** Panelde terminal ayarları (POS_MANAGE). */
  canManage?: boolean;
  status?: StatusParts;
  bridgeName?: string | null;
}

export const PosShellContext = createContext<PosShell | null>(null);
export const usePosShell = () => useContext(PosShellContext);

/** Panele geçiş (panel oturumu yoksa giriş ister). Testte değiştirilebilir. */
export const shellNav = { go: (href: string) => window.location.assign(href) };

export const PANEL_HOME = registerLink('home');
export const PANEL_TERMINALS = registerLink('terminals');
export const PANEL_HELP = registerLink('help');
export const PANEL_OPS_LOG = registerLink('log');

interface Item {
  key: string;
  label: string;
  hint?: string;
  icon: ReactNode;
  run(): void;
}

/** ⋮ menüsü. PIN öncesi (`locked`) yalnız panel, yardım ve sürüm. */
export function MoreMenu({ locked = false, businessId, extra = [] }: { businessId?: string; locked?: boolean; extra?: Item[] }) {
  const shell = usePosShell();
  const ds = useDs();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  /** Menü açıldığı andaki satırlar: sonradan gelen yetki araya satır sokup basılanı değiştirmez. */
  const [shown, setShown] = useState<Item[]>([]);
  const id = useId();
  const [shortcuts, show] = useState(false);
  const [handheld, setHandheld] = useState(false);
  const close = () => setAnchor(null);
  const { t: tr } = useLanguage();
  const register = useRegister();
  const items: Item[] = [];
  if (register && !locked) items.push({ key: 'team', label: tr('Personel ve onaylar', 'Staff and approvals') + (register.pending ? ' (' + register.pending + ')' : ''), icon: <GroupOutlinedIcon />, run: () => register.openTools(true) });
  if (register) items.push({ key: 'appearance', label: register.mode === 'dark' ? tr('Açık görünüm', 'Light mode') : tr('Koyu görünüm', 'Dark mode'), icon: <ContrastOutlinedIcon />, run: register.toggle });
  if (!locked) items.push({ key: 'keys', label: tr('Klavye kısayolları', 'Keyboard shortcuts'), icon: <HelpOutlineIcon />, run: () => show(true) });
  if (!locked && shell?.onHistory) items.push({ key: 'history', label: tr('Önceki adisyonlar', 'Previous tickets'), icon: <HistoryIcon />, run: shell.onHistory });
  if (!locked && shell?.onTicketOps) items.push({ key: 'ops', label: tr('Adisyon işlemleri', 'Ticket actions'), hint: tr('F6 · taşı, birleştir, indirim, ikram, iptal', 'F6 · move, merge, discount, comp, void'), icon: <ReceiptLongOutlinedIcon />, run: shell.onTicketOps });
  if (!locked && shell?.onStockOut) items.push({ key: 'stock', label: tr('Ürün satış durumu (tükendi)', 'Product availability (sold out)'), icon: <RemoveShoppingCartOutlinedIcon />, run: shell.onStockOut });
  if (!locked && shell?.onLooseRefund) items.push({ key: 'looseRefund', label: tr('Fişsiz iade', 'Refund without receipt'), icon: <CreditCardOutlinedIcon />, run: shell.onLooseRefund });
  if (!locked && shell?.onGiftDesk) items.push({ key: 'giftDesk', label: tr('Hediye kartı işlemleri', 'Gift card activity'), icon: <CardGiftcardOutlinedIcon />, run: shell.onGiftDesk });
  if (!locked && shell?.onWaste) items.push({ key: 'waste', label: tr('Zayi kaydı', 'Record waste'), icon: <RemoveShoppingCartOutlinedIcon />, run: shell.onWaste });
  if (!locked && shell?.onLimits) items.push({ key: 'limits', label: tr('Günlük satış sınırı', 'Daily sales limit'), icon: <FactCheckOutlinedIcon />, run: shell.onLimits });
  if (!locked && shell?.onDrawer) items.push(
    { key: 'cash', label: tr('Kasa ve vardiya','Register and shift'), icon: <CreditCardOutlinedIcon />, run: () => shell.onDrawer?.('cash') },
    { key: 'expenses', label: tr('Giderler','Expenses'), icon: <ReceiptLongOutlinedIcon />, run: () => shell.onDrawer?.('expense') },
    { key: 'end', label: tr('Gün sonu ve raporlar','Day end and reports'), icon: <FactCheckOutlinedIcon />, run: () => shell.onDrawer?.('close') },
  );
  items.push(...extra);
  if (locked) items.push({
    key: 'logo', label: tr('İşletme logosu', 'Business logo'), icon: <ImageOutlinedIcon />,
    hint: tr('Yetkili panelinde düzenle', 'Edit in the management panel'),
    run: () => shellNav.go(registerLink('businesses') + (businessId ? '?logo=' + encodeURIComponent(businessId) : '')),
  });
  if (!locked) items.push({ key: 'handheld', label: tr('El terminali', 'Handheld'), icon: <PhoneOutlinedIcon />, run: () => setHandheld(true) });
  if (locked || shell?.canManage) items.push({ key: 'terminal', label: tr('Terminal ayarları', 'Terminal settings'), hint: tr('Panelde açılır', 'Opens in the panel'), icon: <SettingsOutlinedIcon />, run: () => shellNav.go(PANEL_TERMINALS) });
  if (!locked && shell?.canManage) items.push({ key: 'opslog', label: tr('İşlem günlüğü', 'Activity log'), hint: tr('Panelde açılır', 'Opens in the panel'), icon: <FactCheckOutlinedIcon />, run: () => shellNav.go(PANEL_OPS_LOG) });
  items.push({ key: 'panel', label: tr('Panele dön', 'Back to panel'), icon: <DashboardOutlinedIcon />, run: () => shellNav.go(PANEL_HOME) });
  items.push({ key: 'help', label: tr('Yardım ve destek', 'Help and support'), icon: <HelpOutlineIcon />, run: () => shellNav.go(PANEL_HELP) });

  return (
    <>
      {handheld && <HandheldSettings close={() => setHandheld(false)} />}
      <IconButton
        aria-label={tr('Diğer işlemler', 'More actions')}
        aria-haspopup="menu"
        aria-expanded={anchor ? 'true' : undefined}
        aria-controls={anchor ? id : undefined}
        onClick={(e) => { setShown(items); setAnchor(e.currentTarget); }}
        sx={{ width: 44, height: 44, border: `1px solid ${ds.line2}`, borderRadius: '10px' }}
      >
        <MoreVertIcon />
        {!locked && !!register?.pending && <Box component="span" sx={{ position: 'absolute', right: 2, top: 2, bgcolor: ds.warnSoft, color: ds.warn, fontSize: 12, fontWeight: 700, px: 0.5, borderRadius: 2 }}>{register.pending}</Box>}
      </IconButton>
      <Menu
        id={id}
        anchorEl={anchor}
        open={!!anchor}
        onClose={close}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
        slotProps={{ paper: { sx: { minWidth: 'min(280px, 90vw)', mt: 0.5, overflowWrap: 'anywhere', '& li': { whiteSpace: 'normal' } } } }}
      >
        {shown.map((row) => {
          const it = items.find((i) => i.key === row.key);
          return (
            <MenuItem
              key={row.key}
              disabled={!it}
              onClick={() => {
                close();
                it?.run();
              }}
              sx={{ minHeight: 48 }}
            >
              <ListItemIcon>{(it ?? row).icon}</ListItemIcon>
              <ListItemText primary={(it ?? row).label} secondary={(it ?? row).hint} />
            </MenuItem>
          );
        })}
        <Divider />
        {SUPPORT_PHONE && (
          <MenuItem component="a" href={`tel:${SUPPORT_PHONE.replace(/\s+/g, '')}`} sx={{ minHeight: 48 }}>
            <ListItemIcon>
              <PhoneOutlinedIcon />
            </ListItemIcon>
            <ListItemText primary={tr('Destek hattı', 'Support phone')} secondary={SUPPORT_PHONE} />
          </MenuItem>
        )}
        <Box sx={{ px: 2, py: 1 }}>
          {shell?.status && !locked && <StatusList status={shell.status} bridgeName={shell.bridgeName} />}
          <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: shell?.status && !locked ? 1 : 0 }} aria-label={`${tr('Sürüm', 'Version')} ${APP_VERSION}`}>
            {tr('Sürüm', 'Version')} {APP_VERSION}
          </Typography>
        </Box>
      </Menu>
      {shortcuts && <Dialog open onClose={() => show(false)} aria-labelledby="pos-keys">
        <DialogTitle id="pos-keys">{tr('Klavye kısayolları', 'Keyboard shortcuts')}</DialogTitle>
        <DialogContent>
          {[
            ['Alt + L', tr('Ekranı kilitle', 'Lock screen')],
            ['Alt + B', tr('Satışta bekleyen adisyonlar', 'Open tickets during sale')],
            ['F2', tr('Satışta ürün ara', 'Search products')],
            ['F4', tr('Masalarda hızlı satış, satışta kalem işlemleri', 'Quick sale on floor, item actions in sale')],
            ['F6', tr('Adisyon işlemleri', 'Ticket actions')],
            ['F7', tr('Yetkiniz varsa ödeme ekranı', 'Payment screen if authorized')],
            ['Esc', tr('Satıştan masalara dön', 'Return to tables')],
            ['1–9 / Enter', tr('Seçenek seç / ekle', 'Choose option / add')],
          ].map(([keys, text]) => <Typography key={keys} sx={{ mb: 1 }}><kbd>{keys}</kbd> · {text}</Typography>)}
        </DialogContent>
        <DialogActions><Button onClick={() => show(false)}>{tr('Kapat', 'Close')}</Button></DialogActions>
      </Dialog>}
    </>
  );
}

const shortAlert = (t: string) => t.replace(/ · kuyrukta (\d+) işlem$/, ' · $1');

const ICON = { internet: WifiIcon, bridge: PrintOutlinedIcon, device: CreditCardOutlinedIcon } as const;

function useStatusText(status: StatusParts, bridgeName?: string | null) {
  const { language, t } = useLanguage();
  const sum = statusSummary(status, { bridge: bridgeName });
  if (language === 'tr') return sum;
  for (const p of sum.parts) {
    p.label = t(p.label, { internet: 'Internet', bridge: 'Print bridge', device: 'Payment device' }[p.key]);
    p.text = t(p.text, { ok: 'connected', down: 'disconnected', none: 'not configured', unknown: 'not monitored', offline: 'offline', degraded: 'weak connection' }[p.state]);
  }
  if (sum.alert?.part === 'bridge') sum.alert.text = t(sum.alert.text, 'Print bridge offline');
  if (sum.alert?.part === 'device') sum.alert.text = t(sum.alert.text, 'Payment device offline');
  if (sum.alert?.part === 'internet') sum.alert.text = status.internet === 'offline'
    ? t('Çevrimdışı', 'Offline') + (status.queued ? ' · ' + t('{n} kuyrukta', '{n} queued', { n: status.queued }) : '') : t('Yeniden bağlanıyor', 'Reconnecting');
  return sum;
}

function StatusList({ status, bridgeName }: { status: StatusParts; bridgeName?: string | null }) {
  const ds = useDs();
  const sum = useStatusText(status, bridgeName);
  const conn = useOfflineOptional()?.conn;
  const { t } = useLanguage();
  return (
    <Stack component="ul" spacing={0.5} aria-label={t('Bağlantı durumu', 'Connection status')} sx={{ listStyle: 'none', m: 0, p: 0 }}>
      {conn && <>
        <Typography component="li" variant="caption">{t('İnternet · Tarayıcı ağı', 'Internet · Browser network')} · {conn.browserOnline ? t('Bağlı', 'Connected') : t('Bağlantı yok', 'Offline')}</Typography>
        <Typography component="li" variant="caption">{t('Sunucu', 'Server')} · {conn.testMode ? t('Kesinti denemesi', 'Offline test') : !conn.browserOnline ? t('Yoklanamıyor', 'Unavailable') : conn.state === 'offline' ? t('Ulaşılamıyor', 'Unreachable') : conn.lastOnlineAt ? t('Yanıt alındı', 'Response received') : t('Yoklanıyor', 'Checking')}</Typography>
        <Typography component="li" variant="caption">{t('Canlı akış', 'Live stream')} · {conn.live === 'live' ? t('Bağlı', 'Connected') : conn.live === 'polling' ? t('Aralıklı yenileme', 'Polling') : t('Bekleniyor', 'Waiting')}</Typography>
      </>}
      {sum.parts.filter(p => !conn || p.key !== 'internet').map((p) => {
        const Icon = ICON[p.key];
        const bad = p.state === 'offline' || p.state === 'down' || p.state === 'degraded';
        return (
          <Stack component="li" key={p.key} direction="row" spacing={1} alignItems="center" sx={{ color: bad ? ds.warn : p.state === 'ok' ? ds.good : ds.ink3 }}>
            <Icon sx={{ fontSize: 18 }} />
            <Typography variant="caption" sx={{ color: ds.ink2 }}>
              <b>{p.label}:</b> {p.text}
            </Typography>
          </Stack>
        );
      })}
    </Stack>
  );
}

/**
 * Üst çubuktaki durum göstergesi: her şey yolundayken üç küçük simge;
 * sorun varken öncelikli (internet > köprü > cihaz) tek uyarı.
 */
export function StatusIndicator({ status, bridgeName, internet }: { status: StatusParts; bridgeName?: string | null; /** POS-10a: internet parçası olarak bağlantı göstergesi (kuyruk, çakışma, panel). */ internet?: ReactNode }) {
  if (internet) {
    // İnternet durumu, kuyruk ve çakışmalar bağlantı göstergesinde; burada yalnız köprü ve cihaz (uyarı ya da simge).
    return (
      <Stack direction="row" spacing={0.5} alignItems="center" sx={{ minWidth: 0, maxWidth: '100%', flexWrap: 'wrap' }}>
        {internet}
        <StatusIndicatorParts status={status} bridgeName={bridgeName} devicesOnly />
      </Stack>
    );
  }
  return <StatusIndicatorParts status={status} bridgeName={bridgeName} />;
}

function StatusIndicatorParts({ status, bridgeName, devicesOnly = false }: { status: StatusParts; bridgeName?: string | null; devicesOnly?: boolean }) {
  const ds = useDs();
  const { t } = useLanguage();
  const sum = useStatusText(status, bridgeName);
  if (devicesOnly) sum.parts = sum.parts.filter((p) => p.key !== 'internet');
  const title = sum.parts.map((p) => `${p.label}: ${p.text}`).join(' · ');
  if (sum.alert && (!devicesOnly || sum.alert.part !== 'internet')) {
    const Icon = sum.alert.part === 'internet' ? (status.internet === 'offline' ? WifiOffIcon : SyncProblemIcon) : ICON[sum.alert.part];
    const err = sum.alert.severity === 'error';
    return (
      <Tooltip title={title}>
        <Stack direction="row" spacing={0.75} alignItems="center" role="status" aria-live="polite" sx={{ px: 1.25, height: 32, borderRadius: '8px', bgcolor: err ? ds.warnSoft : ds.surface2, color: err ? ds.warn : ds.ink2, flex: 'none' }}>
          <Icon sx={{ fontSize: 18 }} />
          <Typography variant="body2" fontWeight={600} noWrap>
            {/* Dar üst çubukta kısa metin: "Çevrimdışı · 3" */}
            {sum.alert.text === shortAlert(sum.alert.text) ? (
              sum.alert.text
            ) : (
              <>
                <Box component="span" sx={{ display: { xs: 'none', lg: 'inline' } }}>
                  {sum.alert.text}
                </Box>
                <Box component="span" aria-hidden sx={{ display: { xs: 'inline', lg: 'none' } }}>
                  {shortAlert(sum.alert.text)}
                </Box>
              </>
            )}
          </Typography>
        </Stack>
      </Tooltip>
    );
  }
  return (
    <Tooltip title={title}>
      <Stack direction="row" spacing={0.5} alignItems="center" role="status" aria-label={`${devicesOnly ? t('Cihazlar', 'Devices') : t('Çevrimiçi', 'Online')} · ${title}`} sx={{ px: 1, height: 32, borderRadius: '8px', flex: 'none' }}>
        {sum.parts.map((p) => {
          const Icon = ICON[p.key];
          return <Icon key={p.key} aria-hidden sx={{ fontSize: 18, color: p.state === 'ok' ? ds.good : ds.ink3, opacity: p.state === 'none' ? 0.45 : 1 }} />;
        })}
      </Stack>
    </Tooltip>
  );
}

/** Uyarı sekmelerin kendi satırında kalır. İçerik ve sayaç değişimleri süreyi uzatmaz. */
export function ConnectionNotice() {
  const shell = usePosShell();
  const off = useOfflineOptional();
  const { t } = useLanguage();
  const ds = useDs();
  const part = shell?.status && statusSummary(shell.status).alert?.part;
  const issue = part === 'internet' ? shell?.status?.internet : part;
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    setExpired(false);
    if (!issue) return;
    const timer = setTimeout(() => setExpired(true), 60_000);
    return () => clearTimeout(timer);
  }, [issue]);
  if (!part || expired) return null;
  const queued = off?.pending ?? shell?.status?.queued ?? 0;
  const label = part === 'bridge' ? t('Köprüden yanıt yok', 'No bridge response')
    : part === 'device' ? t('Ödeme cihazı yanıt vermiyor', 'Payment device unavailable')
    : issue === 'degraded' ? t('Bağlantı zayıf', 'Weak connection')
    : off?.conn.testMode ? t('Kesinti denemesi', 'Offline test')
    : off?.conn.browserOnline ? t('Sunucuya ulaşılamıyor', 'Server unreachable') : t('Ağ bağlantısı yok', 'Network offline');
  return <Typography role="status" variant="body2" sx={{ gridColumn: '1 / -1', bgcolor: ds.warnSoft, color: ds.warn, textAlign: 'center', px: 1, py: 0.5 }}>
    {label}{queued > 0 && <> · {t('Gönderilmeyen işlem', 'Unsent operations')} {queued}</>}
  </Typography>;
}
