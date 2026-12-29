/** Ekran açıkken düşen bildirimin kısa mesajı. Hazır rapor ve başarısız iş mesajı kapatılana kadar, ötekiler birkaç saniye kalır. */
import CloseIcon from '@mui/icons-material/Close';
import { Box, Button, IconButton, Paper, Portal, Typography } from '@mui/material';
import { useEffect, useState } from 'react';

import type { NotificationItem } from '../api/types';
import { t } from '../i18n';
import { reportFileRef } from '../lib/reportDelivery';
import { ReportNoticeDownload } from './ReportNoticeDownload';

export const TOAST_MS = 8000;

function Toast({ n, onOpen, onClose, onExpire }: { n: NotificationItem; onOpen?: () => void; onClose(): void; onExpire(): void }) {
  // Üzerindeyken ya da içi odaktayken kaybolmaz.
  const [held, setHeld] = useState(false);
  const failed = n.kind.endsWith('_FAILED');
  const stays = failed || n.kind === 'REPORT_FILE_READY';
  useEffect(() => {
    if (stays || held) return;
    const timer = setTimeout(onExpire, TOAST_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stays, held]);
  return (
    <Paper
      elevation={6}
      data-testid={`notice-toast-${n.id}`}
      onMouseEnter={() => setHeld(true)}
      onMouseLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
      sx={{ display: 'flex', alignItems: 'center', gap: 0.5, pl: 2, pr: 0.5, py: 0.5, border: 1, borderColor: failed ? 'error.main' : 'divider', pointerEvents: 'auto' }}
    >
      <Typography variant="body2" sx={{ flex: 1, minWidth: 0, fontWeight: 600, overflowWrap: 'anywhere', py: 1 }}>
        {n.title}
        {n.kind === 'REPORT_FILE_FAILED' && n.entityId && (
          <Typography component="span" variant="caption" color="text.secondary" sx={{ display: 'block' }}>
            {t('Referans kodu: {kod}', { kod: reportFileRef(n.entityId) })}
          </Typography>
        )}
      </Typography>
      {onOpen && <ReportNoticeDownload n={n} onDone={onClose} />}
      {onOpen && (
        <Button onClick={onOpen} aria-label={t('Aç: {baslik}', { baslik: n.title })} sx={{ minHeight: 44, flexShrink: 0 }}>
          {t('Aç')}
        </Button>
      )}
      <IconButton onClick={onClose} aria-label={t('Kapat: {baslik}', { baslik: n.title })} sx={{ width: 44, height: 44, flexShrink: 0 }}>
        <CloseIcon fontSize="small" />
      </IconButton>
    </Paper>
  );
}

export function NoticeToasts({ items, target, onOpen, onClose, onExpire }: { items: NotificationItem[]; target(n: NotificationItem): string | null; onOpen(n: NotificationItem): void; onClose(n: NotificationItem): void; onExpire(n: NotificationItem): void }) {
  return (
    <Portal>
      <Box
        aria-live="polite"
        sx={{ position: 'fixed', top: 72, insetInlineEnd: 16, width: 'min(380px, calc(100vw - 32px))', display: 'grid', gap: 1, zIndex: (th) => th.zIndex.snackbar, pointerEvents: 'none' }}
      >
        {items.map((n) => (
          <Toast key={n.id} n={n} onOpen={target(n) ? () => onOpen(n) : undefined} onClose={() => onClose(n)} onExpire={() => onExpire(n)} />
        ))}
      </Box>
    </Portal>
  );
}
