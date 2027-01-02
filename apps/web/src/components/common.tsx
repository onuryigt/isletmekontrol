import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, Skeleton, Stack, Typography } from '@mui/material';
import { QueryClientContext } from '@tanstack/react-query';
import { type ReactNode, useContext, useEffect, useRef } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { isMixedCurrency, MixedCurrencyNotice } from './MixedCurrencyNotice';
import { ApiError } from '../api/client';
import { useDs } from '../design/ds';
import { t, tx } from '../i18n';
import { UserError } from '../lib/userError';

/** Sunucuya hiç ulaşılamadığında (fetch'in kendisi düştüğünde) gösterilen metin. */
export const OFFLINE_TEXT = tx('Sunucuya ulaşılamadı. İnternet bağlantınızı kontrol edip tekrar deneyin.');

export function errorText(err: unknown): string {
  if (err instanceof ApiError || err instanceof UserError) return err.message;
  if (err instanceof TypeError || (typeof navigator !== 'undefined' && navigator.onLine === false)) return t(OFFLINE_TEXT);
  return t('Bir sorun oluştu. Lütfen tekrar deneyin.');
}

/**
 * Hata kutusu. Hata bir sorgudan geliyorsa (aynı hata nesnesini taşıyan
 * etkin sorgu varsa) "Tekrar dene" düğmesi o sorguyu yeniden çalıştırır;
 * kayıt/gönderme hatalarında düğme çıkmaz, çünkü yeniden denemek işi tekrar
 * göndermek olurdu.
 */
export function ErrorAlert({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const qc = useContext(QueryClientContext);
  if (!error) return null;
  if (isMixedCurrency(error)) return <MixedCurrencyNotice error={error} />;
  // Personelin gözünden bakarken yazan ya da kişiye özel uçlar kapalıdır; bu bir arıza değildir, yeniden denemek açmaz.
  const closed = error instanceof ApiError && error.code === 'MEMBER_VIEW_READ_ONLY';
  const failed = onRetry ? [] : (qc?.getQueryCache().findAll({ predicate: (q) => q.state.error === error }) ?? []);
  const retry = closed ? undefined : onRetry ?? (failed.length ? () => failed.forEach((q) => void qc!.refetchQueries({ queryKey: q.queryKey, exact: true })) : undefined);
  return (
    <Alert
      severity={closed ? 'info' : 'error'}
      sx={{ mb: 2, alignItems: 'center' }}
      action={
        retry && (
          <Button color="inherit" size="small" onClick={retry} sx={{ fontWeight: 600, ...(onRetry && { minHeight: 48 }) }}>
            {t('Tekrar dene')}
          </Button>
        )
      }
    >
      {errorText(error)}
    </Alert>
  );
}

/** Açılamayan kayıt sayfası: neden açılmadığı ve listeye dönüş. */
export function RecordError({ error, to, label }: { error: unknown; to: string; label: string }) {
  return (
    <>
      <Button component={RouterLink} to={to} startIcon={<ArrowBackIcon />} size="small" sx={{ mb: 1 }}>
        {label}
      </Button>
      <ErrorAlert error={error} />
    </>
  );
}

/**
 * Yükleniyor durumu: dönen çember yerine içeriğin iskeleti. İlk 300 ms
 * görünmez; hızlı açılan ekranlarda yanıp sönme olmaz.
 */
export function Loading({ label = t('Yükleniyor'), rows = 3 }: { label?: string; rows?: number }) {
  return (
    <Box
      role="status"
      aria-label={label}
      aria-live="polite"
      sx={{
        py: 2,
        '@keyframes loadingIn': { from: { opacity: 0 }, to: { opacity: 1 } },
        animation: 'loadingIn 200ms ease-out 300ms both',
        '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
      }}
    >
      <Skeleton variant="rounded" height={72} sx={{ mb: 1.5 }} />
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} variant="rounded" height={40} sx={{ mb: 1, width: `${100 - i * 12}%` }} />
      ))}
    </Box>
  );
}

export function PageHeader({ title, subtitle, action }: { title: string; subtitle?: string; action?: ReactNode }) {
  return (
    <Stack direction={{ xs: 'column', sm: 'row' }} gap={{ xs: 1.5, sm: 2 }} flexWrap="wrap"
      sx={{ mb: { xs: 2, sm: 3 }, minWidth: 0, '& > *': { maxWidth: '100%' } }}
      justifyContent="space-between" alignItems={{ sm: 'center' }}>
      <Box sx={{ minWidth: 0, flex: { sm: '1 1 280px' }, overflowWrap: 'anywhere' }}>
        <Typography variant="h5" component="h1" sx={{ fontSize: { xs: 22, sm: 26 }, fontWeight: 650 }}>
          {title}
        </Typography>
        {subtitle && (
          <Typography color="text.secondary" sx={{ mt: 0.5 }}>
            {subtitle}
          </Typography>
        )}
      </Box>
      {action && <Box sx={{ display: 'flex', flexWrap: 'wrap', minWidth: 0, gap: 1,
        '& > *': { maxWidth: '100%' }, '& > .MuiStack-root': { flexWrap: 'wrap', gap: 1 }, '& > .MuiStack-root > :not(style)': { m: 0 },
        '@media (pointer: coarse)': { '& .MuiButton-root': { minHeight: 44 } },
      }}>{action}</Box>}
    </Stack>
  );
}

/** Boş durum: ne olmadığını ve ilk adımı söyler; kesik çizgili kutu yerine sakin bir yüzey. */
export function EmptyState({ title, text, action, icon }: { title: string; text?: string; action?: ReactNode; icon?: ReactNode }) {
  const ds = useDs();
  return (
    <Box sx={{ textAlign: 'center', py: 5, px: 3, bgcolor: ds.surface2, border: `1px solid ${ds.line}`, borderRadius: 3 }}>
      {icon && <Box sx={{ color: ds.ink3, mb: 1, '& svg': { fontSize: 28 } }} aria-hidden>{icon}</Box>}
      <Typography component="p" sx={{ fontWeight: 600, fontSize: 16, color: ds.ink }}>
        {title}
      </Typography>
      {text && (
        <Typography sx={{ mt: 0.75, color: ds.ink2, maxWidth: 420, mx: 'auto' }}>
          {text}
        </Typography>
      )}
      {action && <Box sx={{ mt: 2 }}>{action}</Box>}
    </Box>
  );
}

/** Düğmeye çift dokunuşun ikincisi yeni açılan pencerenin dışına düşer; onu kapatma sayma. */
export function useSteadyClose(open: boolean, onClose: () => void) {
  const openedAt = useRef(0);
  useEffect(() => {
    if (open) openedAt.current = Date.now();
  }, [open]);
  return (_e: unknown, why?: string) => { if (why !== 'backdropClick' || Date.now() - openedAt.current > 500) onClose(); };
}

export function ConfirmDialog(props: {
  open: boolean;
  title: string;
  text: string;
  confirmLabel: string;
  danger?: boolean;
  /** İşlem sürüyor: pencere de kapanmaz. */
  busy?: boolean;
  /** Onaylanamaz ama kişi vazgeçebilir (ör. tutar bu arada değişti). */
  blocked?: boolean;
  error?: unknown;
  onConfirm(): void;
  onClose(): void;
}) {
  const close = useSteadyClose(props.open, props.onClose);
  return (
    <Dialog open={props.open} onClose={props.busy ? undefined : close} maxWidth="xs" fullWidth>
      <DialogTitle>{props.title}</DialogTitle>
      <DialogContent>
        <ErrorAlert error={props.error} />
        <DialogContentText>{props.text}</DialogContentText>
      </DialogContent>
      <DialogActions>
        <Button onClick={props.onClose} disabled={props.busy}>{t('Vazgeç')}</Button>
        <Button
          variant="contained"
          color={props.danger ? 'error' : 'primary'}
          onClick={props.onConfirm}
          disabled={props.busy || props.blocked}
        >
          {props.confirmLabel}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
