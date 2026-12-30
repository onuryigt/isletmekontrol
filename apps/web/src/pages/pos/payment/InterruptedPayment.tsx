import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Snackbar, Typography } from '@mui/material';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { ApiError } from '../../../api/client';
import { errorCode } from '../../../lib/posTicketOps';
import { ApprovalDialog } from '../ApprovalDialog';
import { fmtRecordedMoney } from '../../../lib/format';
import { posPhrase } from '../../../lib/posPhrases';
import type { PrintReview } from '../offline/printReview';
import type { ChargeChange, RecordOptions } from '../offline/externalReview';
import type { OpStatus } from '../offline/sync';
import type { OfflineRuntime } from '../offline/runtime';
import { useLanguage } from '../terminalLanguage';

type ReviewProps = { rt: OfflineRuntime; terminalId: string; member: string };

export function InterruptedPayment(props: ReviewProps) {
  // İşlem kaydı kasada korunur. Açık pencere ve yetki sorguları yalnız o oturuma aittir.
  return <PaymentReviewSession key={JSON.stringify([props.terminalId, props.member])} {...props} />;
}

function PaymentReviewSession({ rt, terminalId, member }: ReviewProps) {
  const { t } = useLanguage();
  // Kart işlemi ekran kapandıktan sonra da kayıt defterinde tamamlanabilir.
  // Geç yanıtlar yalnız işlemi başlatan görünümü güncelleyebilir.
  const view = useRef<OfflineRuntime | null>(null);
  useLayoutEffect(() => {
    view.current = rt;
    return () => { view.current = null; };
  }, [rt]);
  const [queue, setQueue] = useState<PrintReview[]>([]);
  const [entry, setEntry] = useState<PrintReview>();
  const [approver, setApprover] = useState<string>();
  const [cannotRecord, setCannotRecord] = useState<string>();
  const [deviceSupport, setDeviceSupport] = useState<string>();
  const [returnFor, setReturnFor] = useState<string>();
  const [returnConflict, setReturnConflict] = useState<string>();
  const [closedCharge, setClosedCharge] = useState<string>();
  const [missing, setMissing] = useState<string>();
  const [open, setOpen] = useState(false);
  const [chargePin, setChargePin] = useState<string>();
  const [cashSupport, setCashSupport] = useState<string>();
  const [supports, setSupports] = useState<string>();
  const [changed, setChanged] = useState<{ scope: string; change: ChargeChange }>();
  const [pinFor, setPinFor] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [difference, setDifference] = useState<OpStatus>();
  const [reason, setReason] = useState<{ id: string; status: number; message?: string }>();
  const [error, setError] = useState(false);
  useEffect(() => { setError(false); }, [entry?.opId]);
  useEffect(() => {
    let generation = 0;
    const refresh = async () => {
      const turn = ++generation;
      try {
        const rows = await rt.printReviews.interrupted(terminalId);
        if (turn === generation) {
          setQueue(rows);
          setEntry(prev => rows.find(r => r.opId === prev?.opId) ?? rows[0]);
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
    if (!busy) setApprover(undefined);
    if (!entry || entry.terminalId !== terminalId || busy) return;
    let active = true;
    let checking = false;
    const current = () => active && rt.staff?.membershipId === member && rt.terminalId === terminalId;
    const check = async () => {
      if (checking || !current()) return;
      checking = true;
      try {
        if (entry.membershipId !== member && rt.db.persistent) {
          const saved = await rt.snapshots.loadOps(terminalId, member);
          if (current()) setApprover(saved?.ops.can.approve === true ? member : undefined);
        }
        const pending = await rt.printReviews.interrupted(terminalId);
        const completed = new Set<string>();
        for (const row of pending) {
          if (!current()) return;
          try {
            let diff: OpStatus | undefined;
            const result = await rt.inspectPaymentReview(row, member, row.abandonBy === member, undefined, false, status => { diff = status; });
            if (!current()) return;
            if (row.opId === entry.opId) {
              setClosedCharge(result === 'closedCharge' ? row.opId : undefined);
              setMissing(result === 'missing' || result === 'closedCharge' ? row.opId : undefined);
              if (entry.external !== row.external || entry.returnedBy !== row.returnedBy) setEntry(row);
              if (result === 'reviewReturn') setReturnConflict(row.opId);
              if (row.external === 'CHARGED') {
                const blocked = result === 'closedCharge' || (result === 'missing' && await rt.cannotRecordCharge(row, member).catch(() => false));
                if (!current()) return;
                setCannotRecord(blocked ? row.opId : undefined);
              }
              setDeviceSupport((result === 'missing' || result === 'closedCharge') && diff?.acceptsDeviceReturn === true
                ? JSON.stringify([row.opId, member, terminalId]) : undefined);
              setDifference(result === 'difference' ? diff : undefined);
              setCashSupport(result === 'missing' && diff?.acceptsCashStarter ? JSON.stringify([row.opId, member, terminalId]) : undefined);
              setSupports(result === 'missing' && diff?.acceptsStartedBy ? JSON.stringify([row.opId, member, terminalId]) : undefined);
            }
            if (result !== 'recorded' && result !== 'abandoned' && result !== 'failed' && result !== 'reversed') continue;
            await rt.log.add('report', `${result === 'recorded' ? 'Ödeme sunucuda doğrulandı' : result === 'reversed' ? 'İptal veya iade sunucuda doğrulandı' : result === 'failed' ? 'Ödeme başarısız' : 'İşlem sunucuda kapatıldı'} · ${row.opId} · ${row.membershipId} → ${member}`);
            if (!current()) return;
            await rt.finishPaymentReview(row);
            completed.add(row.opId);
          } catch (err) {
            if (!current()) return;
            if (row.opId === entry.opId) {
              setError(true);
              if (err instanceof ApiError) setReason({ id: row.opId, status: err.status });
            }
          }
        }
        if (completed.size && current()) setQueue(rows => rows.filter(r => !completed.has(r.opId)));
        if (completed.has(entry.opId) && current()) {
          const [next] = await rt.printReviews.interrupted(terminalId);
          if (current()) {
            setOpen(false);
            setEntry(next);
          }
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
      setCashSupport(undefined);
      setSupports(undefined);
      setDeviceSupport(undefined);
      setChargePin(undefined);
      setChanged(undefined);
      void check();
    });
    const timer = setInterval(() => void check(), 30_000);
    return () => { active = false; off(); clearInterval(timer); };
  }, [rt, entry, terminalId, member, busy]);
  if (!entry || entry.terminalId !== terminalId) return error
    ? <Snackbar open><Alert severity="warning">{t('Ödeme kayıtları okunamadı. Tahsilat yapmayın.', 'Cannot read payment records. Do not collect payment.')}</Alert></Snackbar>
    : null;
  const own = entry.membershipId === member;
  const local = own || member === approver;
  const allowed = local || (!rt.offline && missing === entry.opId) || busy;
  const scope = JSON.stringify([entry.opId, member, terminalId]);
  const deviceSupported = deviceSupport === scope;
  const returning = returnFor === scope && entry.external === 'CHARGED' && (own || deviceSupported);
  const remote = !!entry.originTerminalId;
  const source = remote && <>{entry.external === 'CHARGED' ? t('Çekimi bildiren kasa', 'Reporting till') : t('İşlemi başlatan kasa', 'Originating till')} · <bdi>{entry.originTerminalName || t('Diğer kasa', 'Other till')}</bdi></>;
  const recorded = !!rt.outbox.byOp(entry.opId);
  const money = (n: number) => fmtRecordedMoney(n, entry.paymentCurrency);
  const label = `${entry.ticket} · ${money(entry.amount)}`;
  const parts = difference?.clientOpId === entry.opId ? [difference.cashDiff, difference.cashDiffRest]
    .filter((part): part is NonNullable<OpStatus['cashDiff']> => !!part && !!part.id && Number.isSafeInteger(part.amount) && part.amount > 0) : [];
  const sum = parts.reduce((n, part) => n + part.amount, 0);
  const defer = rt.offline && rt.db.persistent && !entry.abandonBy;
  const change = changed?.scope === scope ? changed.change : undefined;
  const cash = rt.canRecoverCash(entry, member, true);
  const pendingRemote = remote && entry.card && !entry.external && supports === scope && !entry.returnedBy && !entry.abandonBy;
  const canRecord = pendingRemote || (cash && cashSupport === scope) || (!remote && own) || (entry.external === 'CHARGED' && supports === scope);
  const remoteAction = pendingRemote ? t('Karttan çekildi, hesaba yaz', 'Card charged, record payment') : t('Yetkiliyle çöz', 'Review with manager');
  const current = () => view.current === rt && rt.staff?.membershipId === member && rt.terminalId === terminalId;
  const recordExternal = async (approval?: RecordOptions['approval']) => {
    if (busy || !current() || !canRecord || rt.offline || missing !== entry.opId || (approval && chargePin !== scope)) return;
    setBusy(true);
    setError(false);
    setReason(undefined);
    try {
      let updated = false;
      const options: RecordOptions = {
        accepted: change?.key, approval,
        onChange: next => {
          if (!current()) return;
          updated = true;
          setChanged({ scope, change: next });
          setChargePin(undefined);
        },
      };
      const ok = cash ? await rt.recoverCash(entry, member, options) : await rt.recordExternal(entry, member, options);
      if (updated || !current()) return;
      if (!ok) throw new Error();
      setError(false);
      setChargePin(undefined);
      setChanged(undefined);
      setOpen(false);
    } catch (err) {
      if (!current()) return;
      if (!own && !approval && errorCode(err) === 'POS_CHARGE_APPROVAL_REQUIRED') {
        setChargePin(scope);
        return;
      }
      if (approval && err instanceof ApiError && (err.status === 403 || err.status === 423)) throw err;
      setChargePin(undefined);
      setChanged(undefined);
      if (err instanceof ApiError && err.status === 403) setReason({ id: entry.opId, status: err.status });
      if (err instanceof ApiError && (err.status === 409 || ['POS_PAYMENT_ABANDONED', 'POS_OP_APPLIED', 'POS_CARD_ROUTE_CHANGED',
        'PAYMENT_EXCEEDS_REMAINING', 'PAYMENT_PENDING', 'POS_ABANDON_STARTER_INVALID'].includes(err.code ?? ''))) {
        setMissing(undefined);
        setReason({ id: entry.opId, status: err.status, message: err.message });
      }
      setError(true);
    } finally { if (view.current === rt) setBusy(false); }
  };
  const resolve = async (approval?: { membershipId: string; pin: string }) => {
    if (busy || !allowed || !current() || rt.outbox.byOp(entry.opId)) return;
    if (entry.external === 'CHARGED' && (!returning || rt.offline || (remote ? !deviceSupported : cannotRecord !== entry.opId) || missing !== entry.opId)) return;
    setBusy(true);
    try {
      if (rt.offline && !own && (await rt.snapshots.loadOps(terminalId, member))?.ops.can.approve !== true) throw new Error();
      if (!current() || rt.outbox.byOp(entry.opId)) return;
      if (approval && (rt.offline || pinFor !== scope)) throw new Error();
      if (!approval && local && defer && rt.offline) {
        await rt.printReviews.deferAbandon(entry, member);
        await rt.log.add('report', `${label} · Alınmadı kararı sunucuyu bekliyor · ${entry.opId} · ${entry.membershipId} → ${member}`);
      } else {
        const result = await rt.inspectPaymentReview(entry, member, true, approval, returning);
        if (!current()) return;
        if (result === 'missing' || result === 'closedCharge') {
          rt.printReviews.refresh();
          return;
        }
        if (result === 'reviewReturn') { setPinFor(undefined); setReturnConflict(entry.opId); return; }
        if (result !== 'recorded' && result !== 'abandoned' && result !== 'failed' && result !== 'reversed' && result !== 'localRejected') throw new Error();
        if (returning) await rt.log.add('report', `${label} · Harici cihaz iptal/iade teyidi · ${entry.opId} · ${member}`);
        await rt.log.add('report', `${label} · ${result === 'localRejected' ? 'Çekim yapılmadı, yerelde kapatıldı' : result} · ${entry.opId} · ${entry.membershipId} → ${member}`);
        await rt.finishPaymentReview(entry);
      }
      const rows = await rt.printReviews.interrupted(terminalId);
      if (!current()) return;
      setQueue(rows);
      setEntry(rows[0]);
      setOpen(false);
      setError(false);
      setPinFor(undefined);
    } catch (err) {
      if (!current()) return;
      if (err instanceof ApiError) setReason({ id: entry.opId, status: err.status });
      if (approval) throw err;
      if (!rt.offline && errorCode(err) === 'POS_ABANDON_APPROVAL_REQUIRED') setPinFor(scope);
      else setError(true);
    }
    finally { if (view.current === rt) setBusy(false); }
  };
  const nextRecord = queue.length > 1 && <Button color="inherit" sx={{ minHeight: 44 }} disabled={busy} onClick={async () => {
    if (busy) return;
    setBusy(true);
    try {
      const rows = await rt.printReviews.interrupted(terminalId);
      if (!current()) return;
      const index = rows.findIndex(r => r.opId === entry.opId);
      setQueue(rows);
      setEntry(rows[index + 1] ?? rows[0]);
      setApprover(undefined);
      setReturnFor(undefined);
      setReturnConflict(undefined);
      setClosedCharge(undefined);
      setCannotRecord(undefined);
      setChanged(undefined);
      setPinFor(undefined);
      setChargePin(undefined);
      setMissing(undefined);
      setCashSupport(undefined);
      setSupports(undefined);
      setDeviceSupport(undefined);
      setDifference(undefined);
      setReason(undefined);
      setError(false);
      if (!rows.length) setOpen(false);
    } catch { if (current()) setError(true); }
    finally { if (view.current === rt) setBusy(false); }
  }}>{t('Sonraki kayıt', 'Next record')}</Button>;
  return <>
    <Snackbar open={!open || !allowed} anchorOrigin={{ vertical: 'top', horizontal: 'center' }}>
      <Alert severity="warning" sx={{ overflowWrap: 'anywhere' }} action={allowed ? <Button color="inherit" sx={{ minHeight: 44 }} onClick={() => { setReturnFor(undefined); setChanged(undefined); setOpen(true); }}>{t('Kontrol et', 'Review')}</Button> : nextRecord}>
        {remote ? <>{label} · {source} · {t('Ödeme belirsiz. Tekrar para almayın.', 'Payment uncertain. Do not collect again.')}</> : error && !allowed ? t('Kayıt güncellenemedi.', 'Could not update the record.') : allowed ? label + ' · ' + t('Ödeme belirsiz. Tekrar para almayın.', 'Payment uncertain. Do not collect again.')
          : [label, entry.staffName, t('Önceki kasiyerin kontrol etmesi gereken ödeme var.', 'The previous cashier must review a payment.')].filter(Boolean).join(' · ')}
      </Alert>
    </Snackbar>
    <Dialog open={allowed && open && pinFor !== scope && chargePin !== scope} onClose={() => setOpen(false)} aria-labelledby="print-review-title">
      <DialogTitle id="print-review-title">{label}</DialogTitle>
      <DialogContent>
        {remote && entry.awaitingDeviceReport && returnConflict !== entry.opId && <Alert severity="warning">{t('Cihaz iadesi bildirildi. Sunucu onayı bekleniyor. Tekrar iade yapmayın.', 'Device return reported. Waiting for server confirmation. Do not refund again.')}</Alert>}
        {remote && returnConflict === entry.opId && <Alert severity="error">{t('Çekim sunucuda kayıtlı. Cihaz iadesini yöneticiyle karşılaştırın. Tekrar iade yapmayın.', 'Charge recorded on server. Reconcile with a manager. Do not refund again.')}</Alert>}
        {remote ? <Alert severity="warning" sx={{ overflowWrap: 'anywhere' }}>
          <strong>{source}</strong>
          <Typography>{t('İşlemi o kasada kontrol edin. Kasaya erişemiyorsanız cihaz fişini ve işlem numarasını yöneticiye iletin.', 'Check the transaction on that till. If it is unavailable, give the terminal slip and transaction reference to a manager.')}</Typography>
        </Alert> : returnConflict === entry.opId ? <Alert severity="error">{t('Çekim sunucuda kayıtlı. Cihaz iadesini yöneticiyle karşılaştırın. Tekrar iade yapmayın.', 'Charge recorded on server. Reconcile with a manager. Do not refund again.')}</Alert>
          : entry.returnedBy ? <Alert severity="warning">{t('Cihaz iadesi bildirildi. Sunucu onayı bekleniyor. Tekrar iade yapmayın.', 'Device return reported. Waiting for server confirmation. Do not refund again.')}</Alert>
          : closedCharge === entry.opId ? <Alert severity="warning">{t('Kart çekildi ancak işlem kapatılmış. Tekrar tahsil etmeyin. Cihaz fişini kontrol edin ve cihazdan iptal veya iade yapın. Bu ekran bankaya talimat göndermez.', 'Card charged but the payment attempt was closed. Do not collect again. Check the terminal slip and reverse or refund on the device. This screen does not issue a refund.')}</Alert>
          : cannotRecord === entry.opId ? <Alert severity="warning">{t('Kart çekildi ancak hesaba yazılamadı. Önce cihaz fişini ve ödeme geçmişini kontrol edin. Gerekirse cihazdan iptal veya iade yapın. Bu ekran bankaya talimat göndermez.', 'Charge not recorded. Check the terminal slip and payment history before any reversal. This screen does not issue a refund.')}</Alert>
          : entry.external && <Alert severity="warning">{entry.external === 'ASK'
          ? t('Karttan para çekildi mi? Cihazın son işlemini kontrol edin.', 'Was the card charged? Check the last terminal transaction.')
          : t('Kart çekimi onaylandı. Kayıt doğrulanana kadar tekrar çekim yapmayın.', 'Charge confirmed. Do not charge again while the record is being checked.')}</Alert>}
        <Typography>{entry.confirmation ? t('Ödeme belirsiz. Tekrar para almayın.', 'Payment uncertain. Do not collect again.') : t('Fiş basımı yarıda kaldı. Fiş tek başına ödeme kanıtı değildir.', 'Printing was interrupted. The receipt alone does not confirm payment.')}</Typography>
        {!remote && <Typography sx={{ my: 1 }}>{entry.card || entry.external
          ? t('Kart cihazını ve ödeme geçmişini kontrol edin. Yeniden çekim yapmayın.', 'Check the card terminal and payment history. Do not charge again.')
          : t('Çekmeceyi ve iki kasanın ödeme geçmişini kontrol edin. Tekrar nakit almayın.', 'Check the drawer and both payment histories. Do not collect cash again.')}</Typography>}
        <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
          {new Date(entry.at).toLocaleString()} · <bdi>{remote ? entry.opId : entry.opId.slice(-8)}</bdi>
        </Typography>
        {(entry.manualCash || change?.manualCash) && missing === entry.opId && <Alert severity="warning">
          {t('Nakdi aldıysanız işlemi kapatmayın. Yöneticiyle ödeme geçmişini ve kasayı kontrol edin. Kayıt yoksa nakdi müşteriye geri verdikten sonra işlemi kapatıp aynı payı ve onayı yeniden seçin.', 'If cash was collected, keep this open. Check payment history and the drawer with a manager. If unrecorded, return the cash before closing and selecting the same allocation and approval again.')}
        </Alert>}
        {cash && !canRecord && missing === entry.opId && <Alert severity="warning">
          {t('Nakdi alan kasiyer giriş yapıp kaydetmeli. Yeniden para almayın.', 'Ask the original cashier to sign in and record the cash. Do not collect again.')}
        </Alert>}
        {change && !change.manualCash && missing === entry.opId && cannotRecord !== entry.opId && <Alert severity="warning">
          {cash ? t('Hesap değişti. Alınan nakdi ve yeni bakiyeyi doğrulayın.', 'The bill changed. Verify the cash received and the new balance.')
            : remote ? t('Bahşiş ve kişi dağılımı aktarılmaz. Yalnızca cihaz fişi tutarla eşleşiyorsa ve iade yapılmadıysa onaylayın.', 'Tips and guest allocations are excluded. Confirm only if the terminal slip matches the amount and no refund was made.')
            : t('Hesap veya ödeme dağılımı değişti. Çekilen tutar adisyona yazılacak.', 'Bill or allocation changed. The charge will be applied as an amount.')}
          {' '}{change.cashConflict ? t('Yeni bakiye', 'New balance') : t('Kalan', 'Remaining')} {money(change.remaining)}
          {change.remaining >= entry.amount && <> · {t('Kayıttan sonra', 'After recording')} {money(change.remaining - entry.amount)}</>}
          {change.split === 'EQUAL' ? ' ' + t('Eşit bölme sona erecek.', 'Equal split will end.')
            : (change.split === 'ITEMS' || change.allocated) && ' ' + t('Tutar kişiye veya ürüne yazılmayacak. Kalanı tutarla kapatın.', 'No item or guest allocation. Settle the rest by amount.')}
        </Alert>}
        {recorded && <Alert severity="info">{t('Bu işlem ödeme kuyruğunda.', 'This payment is queued.')}</Alert>}
        {(!remote || difference?.clientOpId === entry.opId) && <Alert severity="warning">{difference?.clientOpId === entry.opId
          ? t('İşlem kasa farkında. Yeniden tahsil etmeyin.', 'Cash discrepancy recorded. Do not collect again.')
          : entry.abandonBy ? t('Alınmadı kararı sunucuda doğrulanana kadar ödeme kapalı.', 'Payment is blocked until the server confirms the decision.')
          : entry.external === 'CHARGED' ? t('Ödeme kaydı kontrol ediliyor.', 'Checking the payment record.')
          : t('Yalnız para alınmadıysa işlemi kapatın. Bu işlem iade yapmaz.', 'Only close this attempt if no money was collected. This does not issue a refund.')}</Alert>}
        {parts.length > 0 && new Set(parts.map(p => p.id)).size === parts.length && Number.isSafeInteger(sum) &&
          <div>
            {parts.map(part => <Typography key={part.id}>{part.resolution === 'REFUNDED' ? t('İade edildi', 'Refunded')
              : part.resolution === 'KEPT' ? t('Kasada kaldı', 'Kept in drawer') : t('Kontrol et', 'Review')} · {money(part.amount)}</Typography>)}
            {parts.length > 1 && <Typography>{t('Görünen farkların toplamı', 'Sum of displayed differences')} · {money(sum)}</Typography>}
          </div>}
        {(error || (reason?.id === entry.opId && reason.message)) && allowed && <Alert severity="error">{reason?.id === entry.opId && reason.message ? posPhrase(reason.message, t)
          : reason?.id === entry.opId && reason.status === 403 && cash
          ? t('Yetkili personel giriş yapıp nakit ödemeyi kaydetmeli. Yeniden para almayın.', 'Ask an authorized staff member to sign in and record the cash. Do not collect again.')
          : reason?.id === entry.opId && reason.status === 404
          ? t('Sunucuda kapatma işlemi bulunamadı. Ödeme kilitli kaldı. Sunucu sürümünü kontrol edin.', 'Close operation unavailable. Payment remains locked. Check the server version.')
          : reason?.id === entry.opId && reason.status === 400
            ? t('Sunucu kapatma bilgilerini kabul etmedi. Ödeme kilitli kaldı. İşlemi başlatan personeli kontrol edin.', 'Close request rejected. Payment remains locked. Check the original operator.')
            : t('Kayıt güncellenemedi.', 'Could not update the record.')}</Alert>}
      </DialogContent>
      <DialogActions sx={{ flexWrap: 'wrap', '& button': { minHeight: 48 } }}>
        {nextRecord}
        <Button disabled={busy} onClick={() => setOpen(false)}>{t('Sonra', 'Later')}</Button>
        {entry.external === 'CHARGED' && (remote ? deviceSupported : (own || deviceSupported) && cannotRecord === entry.opId) && !recorded && !rt.offline && missing === entry.opId && returnConflict !== entry.opId &&
          <Button disabled={busy} onClick={() => {
            if (!returning) { setChanged(undefined); setReturnFor(scope); }
            else if (deviceSupported) setPinFor(scope);
            else void resolve();
          }}>{returning
            ? t('Cihaz fişini kontrol ettim, iptal veya iade tamamlandı', 'I checked the receipt and confirmed the reversal')
            : entry.returnedBy ? t('İade bildirimini tekrar gönder', 'Retry reversal report')
            : t('Cihazdaki iptal veya iadeyi bildir', 'Report terminal reversal')}</Button>}
        {remote && !returning && returnConflict !== entry.opId && canRecord && !recorded && !rt.offline && missing === entry.opId && !entry.abandonBy && !entry.returnedBy &&
          <Button disabled={busy} onClick={() => change ? setChargePin(scope) : void recordExternal()}>
            {change ? t('Fişi doğruladım, hesaba yaz', 'Slip verified, record payment') : remoteAction} · {money(entry.amount)}
          </Button>}
        {!remote && canRecord && !entry.returnedBy && !entry.closingExternal && cannotRecord !== entry.opId && entry.external && entry.recovery && !recorded && !entry.abandonBy && !rt.offline && missing === entry.opId &&
          <Button disabled={busy} onClick={() => void recordExternal()}>{change ? t('Tutar olarak kaydet', 'Record as amount')
            : own ? t('Karttan çekildi, kaydet', 'Already charged, record payment') : t('Önceki kasiyerin çekimini kaydet', 'Record previous cashier’s charge')} · {money(entry.amount)}</Button>}
        {missing === entry.opId && !rt.offline && !recorded && cash && canRecord && !change?.manualCash &&
          <Button disabled={busy || !!change && change.remaining < entry.amount}
            onClick={() => !own && change?.cashConflict ? setChargePin(scope) : void recordExternal()}>{change ? t('Yeni bakiyeyi onayla ve kaydet', 'Confirm balance and record') : t('Para alındı, kaydet', 'Record collected cash')} · {money(entry.amount)}</Button>}
        {pendingRemote && !recorded && !rt.offline && missing === entry.opId &&
          <Button disabled={busy} onClick={() => setPinFor(scope)}>
            {t('Cihazda çekim olmadığını doğruladım, kapat', 'Verified no charge on terminal, close')}
          </Button>}
        {!remote && entry.external !== 'CHARGED' && !recorded && !entry.abandonBy && difference?.clientOpId !== entry.opId && (defer || missing === entry.opId) &&
          <Button disabled={busy} onClick={() => void resolve()}>{defer
            ? t('Para alınmadı, bağlantıyı bekle', 'Not collected, wait for connection')
            : t('Para alınmadı, işlemi kapat', 'Not collected, close attempt')}</Button>}
      </DialogActions>
    </Dialog>
    {chargePin === scope && open && !rt.offline && canRecord && (!own || remote) && <ApprovalDialog
      key={'charge' + scope}
      request={{ action: 'CHARGE_RECORD', amount: entry.amount, reasons: ['PERMISSION'], approvers: null,
        actionLabel: cash ? t('Önceki kasiyerin nakdini kaydet', 'Record previous cashier’s cash') : remote ? remoteAction : t('Önceki kasiyerin çekimini kaydet', 'Record previous cashier’s charge'), details: [] }}
      summary={[remote && entry.originTerminalName, entry.staffName, label].filter(Boolean).join(' · ')}
      loadApprovers={() => rt.paymentReviewApprovers(member, terminalId, 'CHARGE_RECORD')}
      onClose={() => { setChargePin(undefined); setChanged(undefined); }}
      onSubmit={recordExternal}
    />}
    {pinFor === scope && open && !rt.offline && <ApprovalDialog
      key={scope}
      request={{ action: 'PAYMENT_ABANDONED', amount: entry.amount, reasons: ['PERMISSION'], approvers: null,
        actionLabel: returning ? t('Cihaz iadesini doğrula', 'Confirm terminal refund') : t('Para alınmadı, işlemi kapat', 'Not collected, close attempt'), details: [] }}
      summary={[entry.originTerminalName, label].filter(Boolean).join(' · ')}
      loadApprovers={() => rt.paymentReviewApprovers(member, terminalId)}
      onClose={() => { setPinFor(undefined); setReturnFor(undefined); }}
      onSubmit={resolve}
    />}
  </>;
}
