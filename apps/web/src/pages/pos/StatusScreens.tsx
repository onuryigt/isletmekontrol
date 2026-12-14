/** Tam ekran durumlar: yükleniyor, modül kapalı, kullanılamıyor. */
import BlockIcon from '@mui/icons-material/Block';
import ExtensionOffIcon from '@mui/icons-material/ExtensionOff';
import { Box, Button, CircularProgress, Stack, Typography } from '@mui/material';
import type { ReactNode } from 'react';

import { ApiError } from '../../api/client';
import { errorText } from '../../components/common';
import LockIcon from '@mui/icons-material/Lock';
import TabletMacIcon from '@mui/icons-material/TabletMac';
import { ROLE_HINT, type TerminalSettings } from '../../lib/posFloor';
import { useDs } from '../../design/ds';

function FullScreen({ children, label }: { children: ReactNode; label: string }) {
  const ds = useDs();
  return (
    <Box component="main" aria-label={label} sx={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', p: 3, bgcolor: ds.bg, color: ds.ink }}>
      {children}
    </Box>
  );
}

export function LoadingScreen({ text = 'Satış ekranı açılıyor…' }: { text?: string }) {
  const ds = useDs();
  return (
    <FullScreen label="Yükleniyor">
      <Stack alignItems="center" spacing={2} role="status" aria-live="polite">
        <CircularProgress size={32} sx={{ color: ds.ink3 }} />
        <Typography color="text.secondary">{text}</Typography>
      </Stack>
    </FullScreen>
  );
}

const MODULE_LABEL: Record<string, string> = { POS: 'Satış ekranı', SALES: 'Satışlar' };

/** 403 MODULE_DISABLED: hangi modül, kim açar. */
export function ModuleDisabledScreen({ error, onRetry }: { error: unknown; onRetry(): void }) {
  const ds = useDs();
  const module = error instanceof ApiError ? String((error.details as { module?: string } | undefined)?.module ?? 'POS') : 'POS';
  const label = MODULE_LABEL[module] ?? module;
  return (
    <FullScreen label="Modül kapalı">
      <Stack spacing={2} alignItems="center" textAlign="center" sx={{ maxWidth: 520 }}>
        <Box sx={{ width: 64, height: 64, borderRadius: '16px', display: 'grid', placeItems: 'center', bgcolor: ds.warnSoft, color: ds.warn }}>
          <ExtensionOffIcon fontSize="large" />
        </Box>
        <Typography variant="h4" component="h1" fontWeight={700}>
          {label} modülü kapalı
        </Typography>
        <Typography color="text.secondary">
          {module === 'SALES'
            ? 'Satış ekranı satışları Satışlar modülüne yazar; bu modül kapalıyken satış alınamaz.'
            : 'Bu hesapta satış ekranı kullanıma açık değil.'}{' '}
          Hesap sahibi <b>Panel › Ayarlar › Modüller</b> sayfasından {label} modülünü açabilir.
        </Typography>
        <Button variant="outlined" size="large" onClick={onRetry}>
          Tekrar dene
        </Button>
      </Stack>
    </FullScreen>
  );
}

/** Terminal açılırken alınan diğer hatalar (şube kapalı, salt okunur, bağlantı). */
export function ErrorScreen({ error, onRetry, onUnpair, note }: { error: unknown; onRetry(): void; onUnpair?(): void; /** POS-10a: ek açıklama (ör. kesikken eşleme kaldırılamaz). */ note?: string | null }) {
  const ds = useDs();
  return (
    <FullScreen label="Satış ekranı açılamadı">
      <Stack spacing={2} alignItems="center" textAlign="center" sx={{ maxWidth: 520 }}>
        <Box sx={{ width: 64, height: 64, borderRadius: '16px', display: 'grid', placeItems: 'center', bgcolor: ds.critSoft, color: ds.crit }}>
          <BlockIcon fontSize="large" />
        </Box>
        <Typography variant="h5" component="h1" fontWeight={700}>
          Satış ekranı açılamadı
        </Typography>
        <Typography role="alert" color="text.secondary">
          {errorText(error)}
        </Typography>
        {note && <Typography color="text.secondary">{note}</Typography>}
        <Stack direction="row" spacing={1.5}>
          <Button variant="contained" size="large" onClick={onRetry}>
            Tekrar dene
          </Button>
          {onUnpair && (
            <Button size="large" onClick={onUnpair}>
              Eşlemeyi kaldır
            </Button>
          )}
        </Stack>
      </Stack>
    </FullScreen>
  );
}

/** POS-3: satış yapmayan rol (müşteri ekranı, mutfak ekranı, kiosk, köprü). */
export function RoleScreen({ cfg, terminalName, onLock }: { cfg: TerminalSettings; terminalName: string; onLock(): void }) {
  const ds = useDs();
  return (
    <FullScreen label="Terminal rolü">
      <Stack spacing={2} alignItems="center" textAlign="center" sx={{ maxWidth: 560 }}>
        <Box sx={{ width: 64, height: 64, borderRadius: '16px', display: 'grid', placeItems: 'center', bgcolor: ds.accentSoft, color: ds.accent }}>
          <TabletMacIcon fontSize="large" />
        </Box>
        <Typography variant="h5" component="h1" fontWeight={700}>
          {terminalName}: {cfg.roleLabel}
        </Typography>
        <Typography color="text.secondary">
          {ROLE_HINT[cfg.role]} Bu terminalde satış yapılmaz. Rolü <b>Panel › Satış ekranı › Terminaller</b> sayfasından profil seçerek değiştirebilirsiniz.
        </Typography>
        {cfg.role === 'KDS' && <Button href="/mutfak" variant="contained">Mutfak ekranını aç</Button>}
        {cfg.role === 'CUSTOMER_DISPLAY' && <Button href="/satis/musteri-ekrani" variant="contained">Müşteri ekranını aç</Button>}
        <Button variant="contained" size="large" startIcon={<LockIcon />} onClick={onLock}>
          Kilitle
        </Button>
      </Stack>
    </FullScreen>
  );
}
