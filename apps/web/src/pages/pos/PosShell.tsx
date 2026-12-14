/**
 * D1-3 ve D1-15: satış ekranı kabuğunun ⋮ menüsü (yetkiyle süzülen öğeler,
 * "Panele dön", sürüm) ve üç parçalı durum göstergesi (internet + canlı
 * akış, yazıcı köprüsü, ödeme cihazı / ÖKC). Menü PIN öncesinde de vardır
 * (öğeleri farklıdır). Kabuk bilgisi `PosShellContext` ile verilir; böylece
 * üst çubuğu çizen her ekran (masa planı, satış) aynı menüyü gösterir.
 */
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
import { Box, Divider, IconButton, ListItemIcon, ListItemText, Menu, MenuItem, Stack, Tooltip, Typography } from '@mui/material';
import { createContext, type ReactNode, useContext, useId, useState } from 'react';

import { APP_VERSION, SUPPORT_PHONE } from '../../config';
import { useDs } from '../../design/ds';
import { type StatusParts, statusSummary } from '../../lib/posD1a';
import { useLanguage } from './terminalLanguage';
import { HandheldSettings } from './Handheld';

export interface PosShell {
  /** Önceki adisyonlar ekranı. */
  onDrawer?(view: 'cash' | 'expense' | 'close'): void;
  onHistory?(): void;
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

/** Panele geçiş (aynı alan adı; panel oturumu yoksa giriş ister). Testte değiştirilebilir. */
export const shellNav = { go: (href: string) => window.location.assign(href) };

export const PANEL_HOME = '/panel';
export const PANEL_TERMINALS = '/panel/satis-ekrani/terminaller';
export const PANEL_HELP = '/panel/yardim';
export const PANEL_OPS_LOG = '/panel/satis-ekrani/islem-gunlugu';

interface Item {
  key: string;
  label: string;
  hint?: string;
  icon: ReactNode;
  run(): void;
}

/** ⋮ menüsü. PIN öncesi (`locked`) yalnız panel, yardım ve sürüm. */
export function MoreMenu({ locked = false, extra = [] }: { locked?: boolean; extra?: Item[] }) {
  const shell = usePosShell();
  const ds = useDs();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const id = useId();
  const close = () => setAnchor(null);
  const items: Item[] = [];
  const [handheld, setHandheld] = useState(false);
  if (!locked && shell?.onHistory) items.push({ key: 'history', label: 'Önceki adisyonlar', icon: <HistoryIcon />, run: shell.onHistory });
  if (!locked && shell?.onTicketOps) items.push({ key: 'ops', label: 'Adisyon işlemleri', hint: 'F6 · taşı, birleştir, indirim, ikram, iptal', icon: <ReceiptLongOutlinedIcon />, run: shell.onTicketOps });
  if (!locked && shell?.onStockOut) items.push({ key: 'stock', label: 'Ürün satış durumu (tükendi)', icon: <RemoveShoppingCartOutlinedIcon />, run: shell.onStockOut });
  if (!locked && shell?.onLimits) items.push({ key: 'limits', label: 'Günlük satış sınırı', icon: <FactCheckOutlinedIcon />, run: shell.onLimits });
  const { t: tr } = useLanguage();
  if (!locked && shell?.onDrawer) items.push(
    { key: 'cash', label: tr('Kasa ve vardiya','Register and shift'), icon: <CreditCardOutlinedIcon />, run: () => shell.onDrawer?.('cash') },
    { key: 'expenses', label: tr('Giderler','Expenses'), icon: <ReceiptLongOutlinedIcon />, run: () => shell.onDrawer?.('expense') },
    { key: 'end', label: tr('Gün sonu ve raporlar','Day end and reports'), icon: <FactCheckOutlinedIcon />, run: () => shell.onDrawer?.('close') },
  );
  items.push(...extra);
  if (!locked) items.push({ key: 'handheld', label: tr('El terminali', 'Handheld'), icon: <PhoneOutlinedIcon />, run: () => setHandheld(true) });
  if (locked || shell?.canManage) items.push({ key: 'terminal', label: 'Terminal ayarları', hint: 'Panelde açılır', icon: <SettingsOutlinedIcon />, run: () => shellNav.go(PANEL_TERMINALS) });
  if (!locked && shell?.canManage) items.push({ key: 'opslog', label: 'İşlem günlüğü', hint: 'Panelde açılır', icon: <FactCheckOutlinedIcon />, run: () => shellNav.go(PANEL_OPS_LOG) });
  items.push({ key: 'panel', label: 'Panele dön', icon: <DashboardOutlinedIcon />, run: () => shellNav.go(PANEL_HOME) });
  items.push({ key: 'help', label: 'Yardım ve destek', icon: <HelpOutlineIcon />, run: () => shellNav.go(PANEL_HELP) });

  return (
    <>
      {handheld && <HandheldSettings close={() => setHandheld(false)} />}
      <IconButton
        aria-label="Diğer işlemler"
        aria-haspopup="menu"
        aria-expanded={anchor ? 'true' : undefined}
        aria-controls={anchor ? id : undefined}
        onClick={(e) => setAnchor(e.currentTarget)}
        sx={{ width: 44, height: 44, border: `1px solid ${ds.line2}`, borderRadius: '10px' }}
      >
        <MoreVertIcon />
      </IconButton>
      <Menu
        id={id}
        anchorEl={anchor}
        open={!!anchor}
        onClose={close}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
        slotProps={{ paper: { sx: { minWidth: 280, mt: 0.5 } } }}
      >
        {items.map((it) => (
          <MenuItem
            key={it.key}
            onClick={() => {
              close();
              it.run();
            }}
            sx={{ minHeight: 48 }}
          >
            <ListItemIcon>{it.icon}</ListItemIcon>
            <ListItemText primary={it.label} secondary={it.hint} />
          </MenuItem>
        ))}
        <Divider />
        {SUPPORT_PHONE && (
          <MenuItem component="a" href={`tel:${SUPPORT_PHONE.replace(/\s+/g, '')}`} sx={{ minHeight: 48 }}>
            <ListItemIcon>
              <PhoneOutlinedIcon />
            </ListItemIcon>
            <ListItemText primary="Destek hattı" secondary={SUPPORT_PHONE} />
          </MenuItem>
        )}
        <Box sx={{ px: 2, py: 1 }}>
          {shell?.status && !locked && <StatusList status={shell.status} bridgeName={shell.bridgeName} />}
          <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: shell?.status && !locked ? 1 : 0 }} aria-label={`Sürüm ${APP_VERSION}`}>
            Sürüm {APP_VERSION}
          </Typography>
        </Box>
      </Menu>
    </>
  );
}

const shortAlert = (t: string) => t.replace(/ · kuyrukta (\d+) işlem$/, ' · $1');

const ICON = { internet: WifiIcon, bridge: PrintOutlinedIcon, device: CreditCardOutlinedIcon } as const;

function StatusList({ status, bridgeName }: { status: StatusParts; bridgeName?: string | null }) {
  const ds = useDs();
  const sum = statusSummary(status, { bridge: bridgeName });
  return (
    <Stack component="ul" spacing={0.5} aria-label="Bağlantı durumu" sx={{ listStyle: 'none', m: 0, p: 0 }}>
      {sum.parts.map((p) => {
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
      <Stack direction="row" spacing={0.5} alignItems="center" sx={{ flex: 'none' }}>
        {internet}
        <StatusIndicatorParts status={{ ...status, internet: 'ok', queued: 0 }} bridgeName={bridgeName} devicesOnly />
      </Stack>
    );
  }
  return <StatusIndicatorParts status={status} bridgeName={bridgeName} />;
}

function StatusIndicatorParts({ status, bridgeName, devicesOnly = false }: { status: StatusParts; bridgeName?: string | null; devicesOnly?: boolean }) {
  const ds = useDs();
  const { en, t } = useLanguage();
  const sum = statusSummary(status, { bridge: bridgeName });
  if (devicesOnly) sum.parts = sum.parts.filter((p) => p.key !== 'internet');
  const title = sum.parts.map((p) => `${p.label}: ${p.text}`).join(' · ');
  if (sum.alert) {
    const Icon = sum.alert.part === 'internet' ? (status.internet === 'offline' ? WifiOffIcon : SyncProblemIcon) : ICON[sum.alert.part];
    const err = sum.alert.severity === 'error';
    return (
      <Tooltip title={title}>
        <Stack direction="row" spacing={0.75} alignItems="center" role="status" aria-live="polite" sx={{ px: 1.25, height: 32, borderRadius: '8px', bgcolor: err ? ds.warnSoft : ds.surface2, color: err ? ds.warn : ds.ink2, flex: 'none' }}>
          <Icon sx={{ fontSize: 18 }} />
          <Typography variant="body2" fontWeight={600} noWrap>
            {/* Dar üst çubukta kısa metin: "Çevrimdışı · 3" */}
            {en && sum.alert.part === 'internet' ? (
              status.internet === 'offline' ? 'Offline' + (status.queued ? ` · ${status.queued} queued` : '') : 'Reconnecting'
            ) : sum.alert.text === shortAlert(sum.alert.text) ? (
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
