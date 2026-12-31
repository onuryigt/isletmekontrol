/**
 * Kart terminali bekleme ekranı (Kardo kod/B §1.9, bizde iptal ayrı):
 * 10. sn'de "Kontrol et" (durumu yoklar), 90. sn'de "Kapat (ödeme beklemede
 * kalır)" ve "İptal et" (cihazda iptal). Sonuç adisyondan okunur (canlı akış
 * ya da yoklama): onay → kapanır; ret → hata metni, "Yeniden dene" ve
 * "Başka yöntem".
 */
import CreditCardIcon from '@mui/icons-material/CreditCard';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutline';
import { Alert, Box, Button, CircularProgress, Dialog, DialogContent, DialogTitle, Stack, Typography } from '@mui/material';
import { useEffect, useId, useRef, useState } from 'react';

import { useDs } from '../../../design/ds';
import { FONT_DISPLAY } from '../../../design/tokens';
import { fmtMoney } from '../../../lib/format';
import type { Ticket } from '../../../lib/pos';
import type { PosApi } from '../posApi';
import { useLanguage } from '../terminalLanguage';
import { displayNumberSx } from '../ui';
import { ticketOf } from './directCommand';
import { paymentQr, paymentStatus, payErrorText } from './paymentModel';

/** Kardo ile aynı süreler (sunucu `card-terminal.ts`). */
export const CHECK_AFTER_MS = 10_000;
export const CLOSE_AFTER_MS = 90_000;

export function TerminalWait({
  currency,
  api,
  ticket,
  paymentId,
  onTicket,
  onDone,
  onClose,
  onRetry,
  onOther,
}: {
  currency?: string;
  api: PosApi;
  ticket: Ticket;
  paymentId: string;
  onTicket(t: Ticket): void;
  /** Ödeme onaylandı. */
  onDone(t: Ticket): void;
  /** Kapat: ödeme bekleyende kalır. */
  onClose(): void;
  onRetry?(): void;
  onOther(): void;
}) {
  const { t: tr } = useLanguage();
  const ds = useDs();
  const titleId = useId();
  const startRef = useRef(Date.now());
  const [elapsed, setElapsed] = useState(0);
  const [busy, setBusy] = useState<'check' | 'cancel' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const payment = ticket.payments.find((p) => p.id === paymentId) ?? null;
  const status = payment ? paymentStatus(payment) : 'PENDING';
  const doneRef = useRef(false);

  useEffect(() => {
    const t = setInterval(() => setElapsed(Date.now() - startRef.current), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (status === 'SUCCESS' && !doneRef.current) {
      doneRef.current = true;
      onDone(ticket);
    }
  }, [status, ticket, onDone]);

  const act = async (kind: 'check' | 'cancel') => {
    setBusy(kind);
    setError(null);
    try {
      const res = kind === 'check' ? await api.checkPayment(ticket.id, paymentId) : await api.cancelPayment(ticket.id, paymentId);
      const t = ticketOf(res);
      if (t) onTicket(t);
    } catch (err) {
      setError(payErrorText(err, tr));
    } finally {
      setBusy(null);
    }
  };

  const qr = paymentQr(payment, Date.now());
  const bankQr = payment?.source === 'QR';
  const check = useRef(act);
  check.current = act;
  useEffect(() => {
    if (!bankQr || status !== 'PENDING' || busy) return;
    const timer = setTimeout(() => void check.current('check'), 500);
    return () => clearTimeout(timer);
  }, [bankQr, status, busy]);

  const failed = status === 'FAILED' || status === 'VOIDED';
  const secs = Math.floor(elapsed / 1000);
  const amount = (payment?.amount ?? 0) + (payment?.tip ?? 0);
  return (
    <Dialog open aria-labelledby={titleId} fullWidth maxWidth="xs" onClose={elapsed >= CLOSE_AFTER_MS || failed ? onClose : undefined}>
      <DialogTitle id={titleId} sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700 }}>
        {failed ? tr('Ödeme geçmedi', 'Payment failed') : tr('Terminal bekleniyor', 'Waiting for the terminal')}
      </DialogTitle>
      <DialogContent>
        <Stack alignItems="center" spacing={1.5} sx={{ textAlign: 'center', py: 1 }}>
          {qr ? <Box component="img" alt={tr('Ödeme karekodu', 'Payment QR code')} src={qr.image} sx={{ width: 220, maxWidth: '100%' }} /> : failed ? <ErrorOutlineIcon sx={{ fontSize: 56, color: ds.crit }} /> : (
            <Box sx={{ position: 'relative', display: 'grid', placeItems: 'center' }}>
              <CircularProgress size={72} thickness={3} aria-hidden />
              <CreditCardIcon sx={{ position: 'absolute', fontSize: 32, color: ds.accent }} />
            </Box>
          )}
          <Typography sx={{ ...displayNumberSx, fontSize: 36 }} aria-label={tr('Çekilecek tutar', 'Amount to charge')}>
            {fmtMoney(amount, currency)}
          </Typography>
          <Typography color="text.secondary">
            {payment?.name ?? tr('Kart', 'Card')}
            {payment?.tip ? ` · ${tr('bahşiş {amount} dahil', 'including {amount} tip', { amount: fmtMoney(payment.tip, currency) })}` : ''}
          </Typography>
          <Box role="status" aria-live="polite">
            {failed ? (
              <Alert severity="error" sx={{ textAlign: 'left' }}>
                {payment?.failureMessage || tr('Ödeme reddedildi ya da iptal edildi.', 'The payment was declined or cancelled.')}
                {payment?.failureCode ? ` (${payment.failureCode})` : ''}
              </Alert>
            ) : (
              <Typography sx={{ color: ds.ink2 }}>{bankQr ? (qr ? tr('Müşteri karekodu okutsun.', 'Ask the customer to scan the code.') : tr('Banka yanıtı bekleniyor.', 'Waiting for the bank.')) : tr('Müşteri kartı cihaza okutsun.', 'Ask the customer to present the card.')} {secs > 0 ? tr('{n} sn', '{n} s', { n: secs }) : ''}</Typography>
            )}
          </Box>
          {error && (
            <Alert severity="error" sx={{ width: '100%' }}>
              {error}
            </Alert>
          )}
        </Stack>
        {failed ? (
          <Stack spacing={1} sx={{ mt: 2 }}>
            {!onRetry && <Typography variant="body2">{tr('Tutarı ve ödeme yöntemini yeniden kontrol edin.', 'Check the amount and the payment method again.')}</Typography>}
            <Stack direction="row" spacing={1}>
              <Button onClick={onOther} variant={onRetry ? 'text' : 'contained'} sx={{ flex: 1, minHeight: 52 }}>
                {onRetry ? tr('Başka yöntem', 'Another method') : tr('Ödeme ekranına dön', 'Back to payment')}
              </Button>
              {onRetry && <Button variant="contained" onClick={onRetry} sx={{ flex: 1, minHeight: 52, fontWeight: 700 }} autoFocus>
                {tr('Yeniden dene', 'Try again')}
              </Button>}
            </Stack>
          </Stack>
        ) : (
          <Stack spacing={1} sx={{ mt: 2 }}>
            {elapsed >= CHECK_AFTER_MS && (
              <Button variant="contained" onClick={() => void act('check')} disabled={!!busy} sx={{ minHeight: 52, fontWeight: 700 }}>
                {busy === 'check' ? tr('Kontrol ediliyor…', 'Checking…') : tr('Kontrol et', 'Check status')}
              </Button>
            )}
            {elapsed >= CLOSE_AFTER_MS && (
              <Stack direction="row" spacing={1}>
                <Button color="error" variant="outlined" onClick={() => void act('cancel')} disabled={!!busy} sx={{ flex: 1, minHeight: 52 }}>
                  {busy === 'cancel' ? tr('İptal ediliyor…', 'Cancelling…') : tr('İptal et', 'Cancel payment')}
                </Button>
                <Button variant="outlined" color="inherit" onClick={onClose} disabled={!!busy} sx={{ flex: 1, minHeight: 52, borderColor: ds.line2 }}>
                  {tr('Kapat (ödeme beklemede kalır)', 'Close (payment stays pending)')}
                </Button>
              </Stack>
            )}
            {elapsed < CHECK_AFTER_MS && (
              <Typography variant="body2" color="text.secondary" sx={{ textAlign: 'center' }}>
                {tr('Yanıt gelmezse 10 sn sonra "Kontrol et" açılır.', 'If there is no response, “Check status” appears after 10 seconds.')}
              </Typography>
            )}
          </Stack>
        )}
      </DialogContent>
    </Dialog>
  );
}
