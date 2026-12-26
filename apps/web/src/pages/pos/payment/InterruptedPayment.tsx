import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Snackbar, Typography } from '@mui/material';
import { useEffect, useState } from 'react';

import { fmtMoney } from '../../../lib/format';
import type { PrintReview } from '../offline/printReview';
import type { OfflineRuntime } from '../offline/runtime';
import { useLanguage } from '../terminalLanguage';

export function InterruptedPayment({ rt, terminalId, member }: { rt: OfflineRuntime; terminalId: string; member: string }) {
  const { t } = useLanguage();
  const [entry, setEntry] = useState<PrintReview>();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => {
    let generation = 0;
    const refresh = async () => {
      const turn = ++generation;
      try {
        const rows = await rt.printReviews.interrupted(terminalId);
        if (turn === generation) {
          setEntry(rows[0]);
          setError(false);
        }
      } catch {
        if (turn === generation) setError(true);
      }
    };
    void refresh();
    const off = rt.printReviews.onChange(() => void refresh());
    return () => { ++generation; off(); };
  }, [rt, terminalId]);
  if (!entry || entry.terminalId !== terminalId) return error
    ? <Snackbar open><Alert severity="warning">{t('Ödeme kayıtları okunamadı. Tahsilat yapmayın.', 'Cannot read payment records. Do not collect payment.')}</Alert></Snackbar>
    : null;
  const own = entry.membershipId === member;
  const recorded = !!rt.outbox.byOp(entry.opId);
  const label = `${entry.ticket} · ${fmtMoney(entry.amount)}`;
  const resolve = async (found: boolean) => {
    if (busy || !own || rt.staff?.membershipId !== member || rt.terminalId !== terminalId) return;
    setBusy(true);
    try {
      await rt.log.add('report', `${label} · ${found ? 'Ödeme kaydı doğrulandı' : 'Para alınmadı veya iade edildi'} · ${entry.opId} · ${member}`);
      await rt.printReviews.remove(terminalId, entry.opId);
      const [next] = await rt.printReviews.interrupted(terminalId);
      setEntry(next);
      setOpen(false);
      setError(false);
    } catch { setError(true); }
    finally { setBusy(false); }
  };
  return <>
    <Snackbar open={!open} anchorOrigin={{ vertical: 'top', horizontal: 'center' }}>
      <Alert severity="warning" action={own ? <Button color="inherit" sx={{ minHeight: 44 }} onClick={() => setOpen(true)}>{t('Kontrol et', 'Review')}</Button> : undefined}>
        {own ? label + ' · ' + t('Ödeme belirsiz. Tekrar para almayın.', 'Payment uncertain. Do not collect again.')
          : [label, entry.staffName, t('Önceki kasiyerin kontrol etmesi gereken ödeme var.', 'The previous cashier must review a payment.')].filter(Boolean).join(' · ')}
      </Alert>
    </Snackbar>
    <Dialog open={own && open} onClose={() => setOpen(false)} aria-labelledby="print-review-title">
      <DialogTitle id="print-review-title">{label}</DialogTitle>
      <DialogContent>
        <Typography>{entry.confirmation ? t('Ödeme belirsiz. Tekrar para almayın.', 'Payment uncertain. Do not collect again.') : t('Fiş basımı yarıda kaldı. Fiş tek başına ödeme kanıtı değildir.', 'Printing was interrupted. The receipt alone does not confirm payment.')}</Typography>
        <Typography sx={{ my: 1 }}>{entry.card
          ? t('Kart cihazını ve ödeme geçmişini kontrol edin. Yeniden çekim yapmayın.', 'Check the card terminal and payment history. Do not charge again.')
          : t('Çekmeceyi ve iki kasanın ödeme geçmişini kontrol edin. Tekrar nakit almayın.', 'Check the drawer and both payment histories. Do not collect cash again.')}</Typography>
        <Typography variant="body2">{new Date(entry.at).toLocaleString()} · {entry.opId.slice(-8)}</Typography>
        {recorded && <Alert severity="info">{t('Bu işlem ödeme kuyruğunda.', 'This payment is queued.')}</Alert>}
        <Alert severity="warning">{t('Seçiminiz yalnızca uyarıyı kapatır. Tahsilat veya iade oluşturmaz.', 'Your choice only clears the warning. No payment or refund will be created.')}</Alert>
        {error && <Alert severity="error">{t('Kayıt güncellenemedi.', 'Could not update the record.')}</Alert>}
      </DialogContent>
      <DialogActions sx={{ flexWrap: 'wrap', '& button': { minHeight: 48 } }}>
        <Button disabled={busy} onClick={() => setOpen(false)}>{t('Sonra', 'Later')}</Button>
        {!recorded && <Button disabled={busy} onClick={() => void resolve(false)}>{t('Para alınmadı veya iade edildi', 'Not collected or returned')}</Button>}
        <Button disabled={busy} onClick={() => void resolve(true)}>{t('Kaydı doğruladım', 'I verified the record')}</Button>
      </DialogActions>
    </Dialog>
  </>;
}
