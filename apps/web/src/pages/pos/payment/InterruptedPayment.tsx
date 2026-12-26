import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Snackbar, Typography } from '@mui/material';
import { useEffect, useState } from 'react';

import { fmtMoney } from '../../../lib/format';
import type { PrintReview } from '../offline/printReview';
import type { OfflineRuntime } from '../offline/runtime';
import { useLanguage } from '../terminalLanguage';

export function InterruptedPayment({ rt, terminalId, member }: { rt: OfflineRuntime; terminalId: string; member: string }) {
  const { t } = useLanguage();
  const [entry, setEntry] = useState<PrintReview>();
  const [approver, setApprover] = useState<string>();
  const [missing, setMissing] = useState<string>();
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
  useEffect(() => {
    setMissing(undefined);
    if (!busy) setApprover(undefined);
    if (!entry || entry.terminalId !== terminalId || busy) return;
    let active = true;
    let checking = false;
    const current = () => active && rt.staff?.membershipId === member && rt.terminalId === terminalId;
    const check = async () => {
      if (checking || !current()) return;
      checking = true;
      try {
        if (rt.offline && entry.membershipId !== member && rt.db.persistent) {
          const saved = await rt.snapshots.loadOps(terminalId, member);
          if (current() && rt.offline) setApprover(saved?.ops.can.approve === true ? member : undefined);
          return;
        }
        const result = await rt.inspectPaymentReview(entry, member);
        if (!current()) return;
        setMissing(result === 'missing' ? entry.opId : undefined);
        if (result !== 'recorded') return;
        await rt.log.add('report', `Ödeme sunucuda doğrulandı · ${entry.opId} · ${entry.membershipId} → ${member}`);
        if (!current()) return;
        await rt.printReviews.remove(terminalId, entry.opId);
        const [next] = await rt.printReviews.interrupted(terminalId);
        if (current()) {
          setOpen(false);
          setEntry(next);
        }
      } catch { if (current()) setError(true); }
      finally { checking = false; }
    };
    void check();
    let offline = rt.offline;
    const off = rt.conn.subscribe(() => {
      if (offline === rt.offline) return;
      offline = rt.offline;
      setApprover(undefined);
      setMissing(undefined);
      void check();
    });
    const timer = setInterval(() => void check(), 30_000);
    return () => { active = false; off(); clearInterval(timer); };
  }, [rt, entry, terminalId, member, busy]);
  if (!entry || entry.terminalId !== terminalId) return error
    ? <Snackbar open><Alert severity="warning">{t('Ödeme kayıtları okunamadı. Tahsilat yapmayın.', 'Cannot read payment records. Do not collect payment.')}</Alert></Snackbar>
    : null;
  const own = entry.membershipId === member;
  const allowed = own || (rt.offline && member === approver);
  const recorded = !!rt.outbox.byOp(entry.opId);
  const label = `${entry.ticket} · ${fmtMoney(entry.amount)}`;
  const resolve = async (found: boolean) => {
    if (busy || !allowed || rt.staff?.membershipId !== member || rt.terminalId !== terminalId) return;
    setBusy(true);
    try {
      if (!own && (!found || !rt.db.persistent || !rt.offline ||
          (await rt.snapshots.loadOps(terminalId, member))?.ops.can.approve !== true || !rt.offline)) throw new Error();
      if (!found && (await rt.inspectPaymentReview(entry, member) !== 'missing' ||
          rt.outbox.byOp(entry.opId) || rt.offline)) throw new Error();
      if (rt.staff?.membershipId !== member || rt.terminalId !== terminalId) return;
      await rt.log.add('report', `${label} · ${found ? 'Ödeme kaydı doğrulandı' : 'Para alınmadı veya iade edildi'} · ${entry.opId} · ${entry.membershipId} → ${member}`);
      if (rt.staff?.membershipId !== member || rt.terminalId !== terminalId || (!own && !rt.offline)) return;
      await rt.printReviews.remove(terminalId, entry.opId);
      const [next] = await rt.printReviews.interrupted(terminalId);
      setEntry(next);
      setOpen(false);
      setError(false);
    } catch { setError(true); }
    finally { setBusy(false); }
  };
  return <>
    <Snackbar open={!open || !allowed} anchorOrigin={{ vertical: 'top', horizontal: 'center' }}>
      <Alert severity="warning" action={allowed ? <Button color="inherit" sx={{ minHeight: 44 }} onClick={() => setOpen(true)}>{t('Kontrol et', 'Review')}</Button> : undefined}>
        {error && !allowed ? t('Kayıt güncellenemedi.', 'Could not update the record.') : allowed ? label + ' · ' + t('Ödeme belirsiz. Tekrar para almayın.', 'Payment uncertain. Do not collect again.')
          : [label, entry.staffName, t('Önceki kasiyerin kontrol etmesi gereken ödeme var.', 'The previous cashier must review a payment.')].filter(Boolean).join(' · ')}
      </Alert>
    </Snackbar>
    <Dialog open={allowed && open} onClose={() => setOpen(false)} aria-labelledby="print-review-title">
      <DialogTitle id="print-review-title">{label}</DialogTitle>
      <DialogContent>
        <Typography>{entry.confirmation ? t('Ödeme belirsiz. Tekrar para almayın.', 'Payment uncertain. Do not collect again.') : t('Fiş basımı yarıda kaldı. Fiş tek başına ödeme kanıtı değildir.', 'Printing was interrupted. The receipt alone does not confirm payment.')}</Typography>
        <Typography sx={{ my: 1 }}>{entry.card
          ? t('Kart cihazını ve ödeme geçmişini kontrol edin. Yeniden çekim yapmayın.', 'Check the card terminal and payment history. Do not charge again.')
          : t('Çekmeceyi ve iki kasanın ödeme geçmişini kontrol edin. Tekrar nakit almayın.', 'Check the drawer and both payment histories. Do not collect cash again.')}</Typography>
        <Typography variant="body2">{new Date(entry.at).toLocaleString()} · {entry.opId.slice(-8)}</Typography>
        {recorded && <Alert severity="info">{t('Bu işlem ödeme kuyruğunda.', 'This payment is queued.')}</Alert>}
        <Alert severity="warning">{t('Seçiminiz yalnızca uyarıyı kapatır. Tahsilat veya iade oluşturmaz.', 'Your choice only clears the warning. No payment or refund will be created.')}</Alert>
        {error && allowed && <Alert severity="error">{t('Kayıt güncellenemedi.', 'Could not update the record.')}</Alert>}
      </DialogContent>
      <DialogActions sx={{ flexWrap: 'wrap', '& button': { minHeight: 48 } }}>
        <Button disabled={busy} onClick={() => setOpen(false)}>{t('Sonra', 'Later')}</Button>
        {own && !recorded && missing === entry.opId && <Button disabled={busy} onClick={() => void resolve(false)}>{t('Para alınmadı veya iade edildi', 'Not collected or returned')}</Button>}
        <Button disabled={busy} onClick={() => void resolve(true)}>{t('Kaydı doğruladım', 'I verified the record')}</Button>
      </DialogActions>
    </Dialog>
  </>;
}
