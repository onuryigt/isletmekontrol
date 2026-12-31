/**
 * Bir farkın nereden geldiğini anlatan pencere: hesap satırları, olası nedenler.
 * Stok sayımı ve kasa kapanışı aynı düzeni kullanır.
 */
import { Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Link, Stack, type Theme, Typography, useMediaQuery } from '@mui/material';
import { type ReactNode, useId } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { t as translate } from '../i18n';
import { ErrorAlert, Loading, useSteadyClose } from './common';
import { QuickTaskButton, type QuickTaskProps } from './QuickTask';

export function WhyRow({ label, note, value, to, strong, tone }: { label: string; note?: string; value: string; to?: string; strong?: boolean; tone?: string }) {
  return (
    <Stack direction="row" spacing={2} alignItems="center" justifyContent="space-between" sx={{ minHeight: 44, pb: note ? 0.75 : 0, borderTop: strong ? 1 : 0, borderColor: 'divider' }}>
      <Box sx={{ minWidth: 0 }}>
        {to ? (
          <Link component={RouterLink} to={to} sx={{ display: 'inline-flex', alignItems: 'center', minHeight: 44 }}>{label}</Link>
        ) : (
          <Typography component="span" sx={{ fontWeight: strong ? 600 : undefined }}>{label}</Typography>
        )}
        {note && <Typography variant="caption" color="text.secondary" display="block">{note}</Typography>}
      </Box>
      <Typography component="span" sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', fontWeight: strong ? 600 : undefined, color: tone }}>{value}</Typography>
    </Stack>
  );
}

export function WhyReason({ text, to, action }: { text: string; to?: string; action?: string }) {
  return (
    <Box component="li" sx={{ mb: 1 }}>
      <Typography component="span">{text}</Typography>
      {to && action && (
        <Box>
          <Link component={RouterLink} to={to} sx={{ display: 'inline-flex', alignItems: 'center', minHeight: 44 }}>{action}</Link>
        </Box>
      )}
    </Box>
  );
}

/** Nedenler listesi; bulunamadıysa bunu açıkça söyler. */
export function WhyReasons({ items, none }: { items: ReactNode[]; none: string }) {
  return items.length ? <Box component="ul" sx={{ m: 0, paddingInlineStart: 2.5 }}>{items}</Box> : <Typography color="text.secondary">{none}</Typography>;
}

/** `title` görünür başlıktır; hesabın kendisi gibi başlıksız bölümde `label` verilir. */
export function WhySection({ title, label, children }: { title?: string; label?: string; children: ReactNode }) {
  return (
    <Box component="section" aria-label={title ?? label}>
      {title && <Typography variant="subtitle2" gutterBottom>{title}</Typography>}
      {children}
    </Box>
  );
}

export function WhyDialog({ title, error, retry, onClose, task, children }: { title: string; error: unknown; retry(): void; onClose(): void; /** Farkı araştırma görevi; sonuç gelmeden gösterilmez. */ task?: QuickTaskProps; children: ReactNode }) {
  const id = useId();
  const fullScreen = useMediaQuery((t: Theme) => t.breakpoints.down('sm'));
  const steady = useSteadyClose(true, onClose);
  return (
    <Dialog open onClose={steady} fullWidth maxWidth="sm" fullScreen={fullScreen} aria-labelledby={id}>
      <DialogTitle id={id}>{title}</DialogTitle>
      <DialogContent>
        <ErrorAlert error={error} onRetry={retry} />
        {children || (!error && <Loading />)}
      </DialogContent>
      <DialogActions sx={{ justifyContent: 'space-between' }}>
        {task ? <QuickTaskButton {...task} /> : <span />}
        <Button onClick={onClose}>{translate('Kapat')}</Button>
      </DialogActions>
    </Dialog>
  );
}
