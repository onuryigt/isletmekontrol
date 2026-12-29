import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Typography } from '@mui/material';
import { useRef, useState } from 'react';
import { fmtMoney, timeOf } from '../../../lib/format';
import type { TicketPayment } from '../../../lib/pos';
import { useLanguage } from '../terminalLanguage';
import { amountsOf, SPECIAL_KINDS } from './paymentModel';
import type { PaymentDeps } from './usePayments';

export function canRestore(d: PaymentDeps, p: TicketPayment) {
  const t = d.server;
  const flags = d.ops?.can as Record<string, unknown> | undefined;
  if (!t || t.status !== 'OPEN' || !d.cashierId || !d.online || d.readOnly || !d.payAllowed ||
      flags?.takePayment !== true || flags.paymentVoid !== true || d.queue?.active || d.queue?.hubCash ||
      ('localOnly' in t && t.localOnly) || t.localPriceIssue || t.pendingTotal || t.payments.some(row => row.status === 'PENDING' || row.status === 'PENDING_DEVICE_VOID')) return false;
  return p.status === 'VOIDED' && !p.refundedAmount && !p.returnable && !SPECIAL_KINDS.has(p.kind) &&
    (p.source === 'MANUAL' || p.source === 'PANEL') && Number.isSafeInteger(p.amount) && p.amount > 0 &&
    p.amount <= amountsOf(t).remaining && p.amount <= t.total - t.paidTotal;
}

export function RestorePayment({ payment, currency, submit, cancel }: {
  payment: TicketPayment; currency?: string; submit(): Promise<void>; cancel(): void;
}) {
  const { t } = useLanguage();
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const confirm = () => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    void submit();
  };
  return <Dialog open fullWidth maxWidth="xs" onClose={busy ? undefined : cancel} aria-labelledby="restore-payment">
    <DialogTitle id="restore-payment">{t('Silinen ödemeyi geri al', 'Restore deleted payment')}</DialogTitle>
    <DialogContent>
      <Stack spacing={1.5}>
        <Typography variant="h6">{payment.name} · {fmtMoney(payment.amount, currency)}</Typography>
        <Typography>{payment.takenByName} · {timeOf(payment.createdAt)}</Typography>
        {!!payment.tip && <Typography>{t('Bahşiş', 'Tip')} · {fmtMoney(payment.tip, currency)}</Typography>}
        {payment.foreign && <Typography>
          {t('Alınan', 'Received')} {fmtMoney(payment.foreign.amount, payment.foreign.code)}
          {payment.tendered != null && <> = {fmtMoney(payment.tendered, currency)}</>}
          {payment.change > 0 && <> · {t('Para üstü', 'Change')} {fmtMoney(payment.change, currency)}</>}
        </Typography>}
        <Alert severity="warning">{t('Yalnızca daha önce alınmış parayı kayda geri ekleyin. Tekrar tahsilat yapmayın. Kalan tutar sıfırlanırsa adisyon kapanabilir.', 'Only restore money already received. Do not collect it again. The ticket may close if the balance reaches zero.')}</Alert>
      </Stack>
    </DialogContent>
    <DialogActions sx={{ '& button': { minHeight: 48 } }}>
      <Button disabled={busy} onClick={cancel}>{t('Vazgeç', 'Cancel')}</Button>
      <Button variant="contained" disabled={busy} onClick={confirm}>{t('Kaydı geri al', 'Restore record')}</Button>
    </DialogActions>
  </Dialog>;
}
