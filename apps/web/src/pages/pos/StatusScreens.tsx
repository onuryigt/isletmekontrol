/** Tam ekran durumlar: yükleniyor, modül kapalı, kullanılamıyor. */
import BlockIcon from '@mui/icons-material/Block';
import ExtensionOffIcon from '@mui/icons-material/ExtensionOff';
import { Box, Button, CircularProgress, Stack, Typography } from '@mui/material';
import type { ReactNode } from 'react';

import { ApiError } from '../../api/client';
import { errorText } from '../../components/common';
import { posPhrase } from '../../lib/posPhrases';
import LockIcon from '@mui/icons-material/Lock';
import TabletMacIcon from '@mui/icons-material/TabletMac';
import type { TerminalSettings } from '../../lib/posFloor';
import { useLanguage } from './terminalLanguage';
import { useDs } from '../../design/ds';

function FullScreen({ children, label }: { children: ReactNode; label: string }) {
  const ds = useDs();
  return (
    <Box component="main" aria-label={label} sx={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', p: 3, bgcolor: ds.bg, color: ds.ink }}>
      {children}
    </Box>
  );
}

export function LoadingScreen({ text }: { text?: string }) {
  const { t: tr } = useLanguage();
  const ds = useDs();
  return (
    <FullScreen label={tr('Yükleniyor', 'Loading')}>
      <Stack alignItems="center" spacing={2} role="status" aria-live="polite">
        <CircularProgress size={32} sx={{ color: ds.ink3 }} />
        <Typography color="text.secondary">{text ?? tr('Satış ekranı açılıyor…', 'Opening the sales screen…')}</Typography>
      </Stack>
    </FullScreen>
  );
}

/** 403 MODULE_DISABLED: hangi modül, kim açar. */
export function ModuleDisabledScreen({ error, onRetry }: { error: unknown; onRetry(): void }) {
  const { t: tr } = useLanguage();
  const ds = useDs();
  const module = error instanceof ApiError ? String((error.details as { module?: string } | undefined)?.module ?? 'POS') : 'POS';
  const label = module === 'SALES' ? tr('Satışlar', 'Sales') : module === 'POS' ? tr('Satış ekranı', 'Sales screen') : module;
  return (
    <FullScreen label={tr('Modül kapalı', 'Module off')}>
      <Stack spacing={2} alignItems="center" textAlign="center" sx={{ maxWidth: 520 }}>
        <Box sx={{ width: 64, height: 64, borderRadius: '16px', display: 'grid', placeItems: 'center', bgcolor: ds.warnSoft, color: ds.warn }}>
          <ExtensionOffIcon fontSize="large" />
        </Box>
        <Typography variant="h4" component="h1" fontWeight={700}>
          {tr('{name} modülü kapalı', 'The {name} module is off', { name: label })}
        </Typography>
        <Typography color="text.secondary">
          {module === 'SALES'
            ? tr('Satış ekranı satışları Satışlar modülüne yazar; bu modül kapalıyken satış alınamaz.', 'The sales screen records sales in the Sales module; no sales can be made while it is off.')
            : tr('Bu hesapta satış ekranı kullanıma açık değil.', 'The sales screen is not enabled for this account.')}{' '}
          {tr('Hesap sahibi {name} modülünü şu sayfadan açabilir:', 'The account owner can turn on the {name} module here:', { name: label })} <b>{tr('Panel › Ayarlar › Modüller', 'Panel › Settings › Modules')}</b>
        </Typography>
        <Button variant="outlined" size="large" onClick={onRetry}>
          {tr('Tekrar dene', 'Try again')}
        </Button>
      </Stack>
    </FullScreen>
  );
}

/** Terminal açılırken alınan diğer hatalar (şube kapalı, salt okunur, bağlantı). */
export function ErrorScreen({ error, onRetry, onUnpair, offline = false, queued = 0 }: { error: unknown; onRetry(): void; onUnpair?(): void; /** Bağlantı yok: eşlemenin neden kaldırılamadığı yazılır. */ offline?: boolean; /** Gönderilmeyi bekleyen işlem sayısı. */ queued?: number }) {
  const { t: tr } = useLanguage();
  const ds = useDs();
  const note = offline
    ? tr('Bu cihazda çevrimdışı açılış için kayıtlı veri yok: internet varken satış ekranı bir kez açılmalı. İnternet yokken eşleme kaldırılamaz.', 'This device has no saved data to open offline: open the sales screen once while online. It cannot be unpaired without internet.')
    : queued
      ? tr('Kuyrukta gönderilmemiş {n} işlem var; gönderilene kadar eşleme kaldırılamaz.', '{n} actions are waiting to be sent; the device cannot be unpaired until they are sent.', { n: queued })
      : null;
  return (
    <FullScreen label={tr('Satış ekranı açılamadı', 'The sales screen could not be opened')}>
      <Stack spacing={2} alignItems="center" textAlign="center" sx={{ maxWidth: 520 }}>
        <Box sx={{ width: 64, height: 64, borderRadius: '16px', display: 'grid', placeItems: 'center', bgcolor: ds.critSoft, color: ds.crit }}>
          <BlockIcon fontSize="large" />
        </Box>
        <Typography variant="h5" component="h1" fontWeight={700}>
          {tr('Satış ekranı açılamadı', 'The sales screen could not be opened')}
        </Typography>
        <Typography role="alert" color="text.secondary">
          {posPhrase(errorText(error), tr)}
        </Typography>
        {note && <Typography color="text.secondary">{note}</Typography>}
        <Stack direction="row" spacing={1.5}>
          <Button variant="contained" size="large" onClick={onRetry}>
            {tr('Tekrar dene', 'Try again')}
          </Button>
          {onUnpair && (
            <Button size="large" onClick={onUnpair}>
              {tr('Eşlemeyi kaldır', 'Unpair')}
            </Button>
          )}
        </Stack>
      </Stack>
    </FullScreen>
  );
}

/** Satış yapmayan rolün terminalde ne yaptığı. */
const roleHint = (role: TerminalSettings['role'], tr: (text: string, en: string) => string) =>
  role === 'CUSTOMER_DISPLAY' ? tr('Müşteriye dönük ekranda canlı adisyon, ödeme ve slaytlar gösterilir.', 'Shows the live ticket, payment and slides to the customer.')
    : role === 'KDS' ? tr('İstasyonun sipariş kartlarını ve hazırlık sürelerini gösterir.', 'Shows the station’s order cards and preparation times.')
      : role === 'KIOSK' ? tr('Müşterinin kendi siparişi.', 'Customers place their own orders.')
        : tr('Yazıcı ve ÖKC köprüsü olarak çalışan cihaz.', 'This device runs as the printer and cash register bridge.');

/** POS-3: satış yapmayan rol (müşteri ekranı, mutfak ekranı, kiosk, köprü). */
export function RoleScreen({ cfg, terminalName, onLock }: { cfg: TerminalSettings; terminalName: string; onLock(): void }) {
  const { t: tr } = useLanguage();
  const ds = useDs();
  return (
    <FullScreen label={tr('Terminal rolü', 'Terminal role')}>
      <Stack spacing={2} alignItems="center" textAlign="center" sx={{ maxWidth: 560 }}>
        <Box sx={{ width: 64, height: 64, borderRadius: '16px', display: 'grid', placeItems: 'center', bgcolor: ds.accentSoft, color: ds.accent }}>
          <TabletMacIcon fontSize="large" />
        </Box>
        <Typography variant="h5" component="h1" fontWeight={700}>
          {terminalName}: {cfg.roleLabel}
        </Typography>
        <Typography color="text.secondary">
          {roleHint(cfg.role, tr)} {tr('Bu terminalde satış yapılmaz. Rolü profil seçerek şu sayfadan değiştirebilirsiniz:', 'No sales on this terminal. To change the role, choose a profile here:')} <b>{tr('Panel › Satış ekranı › Terminaller', 'Panel › Sales screen › Terminals')}</b>
        </Typography>
        {cfg.role === 'KDS' && <Button href="/mutfak" variant="contained">{tr('Mutfak ekranını aç', 'Open the kitchen screen')}</Button>}
        {cfg.role === 'CUSTOMER_DISPLAY' && <Button href="/satis/musteri-ekrani" variant="contained">{tr('Müşteri ekranını aç', 'Open the customer display')}</Button>}
        <Button variant="contained" size="large" startIcon={<LockIcon />} onClick={onLock}>
          {tr('Kilitle', 'Lock')}
        </Button>
      </Stack>
    </FullScreen>
  );
}
