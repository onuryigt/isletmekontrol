import { operationQuote } from './offline/operationQuote';
import { useLanguage } from './terminalLanguage';
/**
 * POS-10a: çakışma ekranı. Kuyruktaki bir işlem sunucuda uygulanamadığında
 * (adisyon başka cihazda değişti, kapandı, kilitli, masa doluydu, ürün
 * reddedildi) ne olduğunu düz Türkçeyle, hangi ürünlerin beklediğini ve
 * seçenekleri gösterir (docs/pos-cevrimdisi.md §3). Hiçbir şey sessizce
 * düşmez: "Vazgeç" de onay ister ve eşitleme günlüğüne yazılır.
 */
import ReportProblemOutlinedIcon from '@mui/icons-material/ReportProblemOutlined';
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Typography } from '@mui/material';
import { useId, useState } from 'react';

import { ApiError } from '../../api/client';
import { errorText } from '../../components/common';
import { useDs } from '../../design/ds';
import { FONT_DISPLAY } from '../../design/tokens';
import { timeOf } from '../../lib/format';
import { useOffline } from './offline/OfflineContext';
import { discardRows, paymentDecisionKey, type OutboxEntry } from './offline/outbox';
import { fmtRecordedMoney } from '../../lib/format';
import { CASH_DECISION_NOTICE, type ConflictOption, OPTION_HINT, OPTION_LABEL, paymentBalanceMessage, paymentReview, payOptionText } from './offline/rebase';

/** POS-10b: geri alınamayan seçenekler ikinci dokunuşla onaylanır. */
const CONFIRM: ConflictOption[] = ['apply_amount', 'discard', 'keep_server', 'pay_part_refunded', 'pay_diff_refunded', 'pay_diff_kept'];

export function ConflictDialog() {
  const off = useOffline();
  const titleId = useId();
  const { conflicts } = off;
  const reviewing = conflicts.some(e => e.cmd?.type === 'PAY' && !e.relayed && paymentReview(e.conflict?.code));
  return (
    <Dialog open={off.conflictsOpen && conflicts.length > 0} onClose={off.closeConflicts} aria-labelledby={titleId} fullWidth maxWidth="sm" scroll="paper">
      <DialogTitle id={titleId} sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700 }}>
        {reviewing ? `Kontrol bekleyen işlem sayısı ${conflicts.length}` : `Çakışma: ${conflicts.length} işlem gönderilemedi`}
      </DialogTitle>
      <DialogContent dividers>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          Bu adisyondaki diğer işlemler kararınızı bekliyor. Diğer adisyonlarda çalışabilirsiniz.
        </Typography>
        <Stack spacing={2}>
          {conflicts.map((e) => (
            <ConflictCard key={e.conflict?.quote ? JSON.stringify(e) : `${e.seq}-${e.opId}-${e.conflict?.code}`} entry={e} />
          ))}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={off.closeConflicts} sx={{ minHeight: 48 }}>
          Sonra karar ver
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function ConflictCard({ entry }: { entry: OutboxEntry }) {
  const { t: translateNotice } = useLanguage();
  const off = useOffline();
  const ds = useDs();
  const { rt } = off;
  const c = entry.conflict!;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setConfirm] = useState<{ option: ConflictOption; key?: string } | null>(null);
  const decisionKey = (option: ConflictOption) => option === 'discard' || option === 'keep_server'
    ? JSON.stringify(discardRows(entry, off.entries, option)) : paymentDecisionKey(entry);
  const confirm = pending && pending.key === decisionKey(pending.option) ? pending.option : null;
  const affected = off.entries.filter((x) => x.ticketId === entry.ticketId);
  const items = affected.filter((x) => x.kind === 'COMMAND');
  const hasItems = items.some((x) => x.cmd?.type === 'ADD_ITEM');
  const review = entry.cmd?.type === 'PAY' && !entry.relayed && paymentReview(c.code);
  const quote = c.code === 'POS_OFFLINE_AMOUNT_CHANGED' && c.status === 409 && c.kind === 'rejected'
    ? operationQuote(entry, c.quote) : undefined;
  const options: ConflictOption[] = review ? ['verify_payment'] : c.options.filter((o) => o === 'apply_amount' ? !!quote : o !== 'to_new_ticket' || hasItems);
  const name = rt.ticketName(entry.ticketId);

  const pick = async (o: ConflictOption) => {
    if (CONFIRM.includes(o) && confirm !== o) {
      setConfirm({ option: o, key: decisionKey(o) });
      return;
    }
    // Kayıp yanıttan sonraki deneme önceki dokunuşun onayını devralmasın.
    setConfirm(null);
    setBusy(true);
    setError(null);
    try {
      if (o === 'discard' || o === 'keep_server') {
        await rt.engine.resolve(entry.seq, o, entry, pending!.key);
      } else await rt.engine.resolve(entry.seq, o, entry);
    } catch (err) {
      setError(err instanceof ApiError && err.code === 'POS_QUEUE_CHANGED'
        ? translateNotice('Bekleyen işlemler değişti. Listeyi yeniden kontrol edin.', 'The queue changed. Review the list again.')
        : errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const dropCount = confirm === 'discard' ? discardRows(entry, affected, 'discard').length : 0;
  const pay = c.kind === 'payment' ? c.pay : undefined;
  const currency = pay?.currency ?? entry.paymentCurrency;
  const money = (n: number) => fmtRecordedMoney(n, currency);
  // Eski kayıtta başlığa sabit lira simgesi yazılmış olabilir.
  const message = pay && c.message?.startsWith('Ödeme işlenemedi: sunucuda kalan ')
    ? paymentBalanceMessage({ ...pay, currency }) : c.message;
  const text = (o: ConflictOption) => {
    if (o === 'apply_amount' && quote) return {
      label: translateNotice(OPTION_LABEL[o], 'Apply updated amount'),
      hint: money(quote.expectedAmount) + ' → ' + money(quote.amount),
    };
    if (entry.cashDiffRequest && !review) return { label: 'Onaylı kasa farkı kaydını tamamla', hint: 'Aynı kayıt gönderilir. Müşteriye ikinci kez para vermeyin.' };
    return pay ? payOptionText(o, pay, money) : { label: OPTION_LABEL[o], hint: OPTION_HINT[o] };
  };
  return (
    <Box component="section" aria-label={`Çakışma: ${name}`} sx={{ p: 1.5, borderRadius: '12px', border: `1px solid ${ds.critSoft}`, bgcolor: ds.surface }}>
      <Stack direction="row" spacing={1} alignItems="flex-start">
        <ReportProblemOutlinedIcon sx={{ color: ds.crit, mt: '2px' }} aria-hidden />
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Typography fontWeight={700}>{name}</Typography>
          {entry.cmd?.type === 'PAY' && entry.moveNotice && <Typography variant="body2">{entry.moveNotice}</Typography>}
          <Typography sx={{ fontWeight: 600 }}>{c.code === 'POS_CASH_DECISION_REQUIRED' ? translateNotice(CASH_DECISION_NOTICE.tr, CASH_DECISION_NOTICE.en) : paymentReview(c.code, c.message) || message}</Typography>
          <Typography variant="body2" color="text.secondary">
            {entry.staffName} · {timeOf(entry.createdAt)} · {rt.describe(entry)}
          </Typography>
        </Box>
      </Stack>
      {entry.cashDiffRequest && !review && (
        <Alert severity="warning" role="note" aria-label="Onaylanan kasa farkı" sx={{ mt: 1 }}>
          {entry.cashDiffRequest.resolution === 'REFUNDED' ? 'İade kaydı' : 'Kasada kalan fark'}
          {' · '}<b>{money(entry.cashDiffRequest.amount)}</b>
          {entry.cashDiffRequest.reason === 'OVERPAID' && pay?.remaining != null && (
            <Box>Adisyona işlenecek tutar · <b>{money(pay.remaining)}</b></Box>
          )}
          <Box>Sunucudan yanıt bekleniyor. Yeniden para almayın veya iade yapmayın.</Box>
        </Alert>
      )}
      {pay && !review && !entry.cashDiffRequest && (
        <Alert severity="info" icon={false} sx={{ mt: 1 }} role="note">
          Bu cihazda alınan: <b>{money(pay.amount)}</b>
          {pay.expectedRemaining !== null ? ` (o an kalan ${money(pay.expectedRemaining)})` : ''}.{' '}
          {pay.closed ? 'Adisyon artık açık değil.' : pay.remaining !== null ? `Sunucudaki güncel kalan: ${money(pay.remaining)}.` : ''} Ödeme kaydı silinmez: ya adisyona işlenir ya kasa farkı olarak kaydedilir.
        </Alert>
      )}
      {items.length > 0 && (
        <Box sx={{ mt: 1 }}>
          <Typography variant="body2" fontWeight={600}>
            Bekleyen işlemler ({items.length}):
          </Typography>
          <Box component="ul" sx={{ m: 0, pl: 3 }}>
            {items.map((x) => (
              <Typography component="li" variant="body2" key={x.seq}>
                {rt.describe(x)} · {x.staffName} · {timeOf(x.createdAt)}
              </Typography>
            ))}
          </Box>
        </Box>
      )}
      <Typography variant="body2" fontWeight={600} sx={{ mt: 1.5, mb: 0.75 }}>
        Ne yapabilirsiniz:
      </Typography>
      {error && (
        <Alert severity="error" sx={{ mb: 1 }}>
          {error}
        </Alert>
      )}
      {confirm && (
        <Alert severity="warning" sx={{ mb: 1 }}>
          {confirm === 'apply_amount' && quote
            ? <>{translateNotice('Yeni tutarı onaylayın', 'Confirm the new amount')} · <b>{money(quote.amount)}</b></>
            : entry.cashDiffRequest && !review
            ? 'Aynı kaydı yeniden göndermek için bir kez daha dokunun.'
            : confirm === 'discard'
            ? `${dropCount} işlem gönderilmeyecek. Kim, ne zaman vazgeçti eşitleme günlüğüne yazılır. Onaylamak için yeniden dokunun.`
            : confirm === 'keep_server'
              ? 'Sizin değişikliğiniz düşecek, diğer cihazdaki hal kalacak. Onaylamak için yeniden dokunun.'
              : `${text(confirm).label}: kasa farkı kaydı yazılır ve gün sonunda görünür. Onaylamak için yeniden dokunun.`}
          {confirm === 'discard' && affected.some(row => row.cmd?.type === 'PAY') && (
            <Box sx={{ fontWeight: 700 }}>{translateNotice('Ödeme kayıtları silinmeyecek.', 'Payment records will be kept.')}</Box>
          )}
        </Alert>
      )}
      <Box sx={{ display: 'grid', gap: 1 }}>
        {options.map((o) => (
          <Button
            key={o}
            variant={o === options[0] ? 'contained' : 'outlined'}
            color={o === 'discard' ? 'error' : 'primary'}
            disabled={busy}
            onClick={() => void pick(o)}
            sx={{ minHeight: 52, justifyContent: 'flex-start', textAlign: 'left', flexDirection: 'column', alignItems: 'flex-start', py: 0.75 }}
          >
            <Box component="span" sx={{ fontWeight: 700 }}>
              {confirm === o ? `${text(o).label}: onayla` : text(o).label}
            </Box>
            <Box component="span" sx={{ fontSize: 12, fontWeight: 400, opacity: 0.85, textTransform: 'none' }}>
              {text(o).hint}
            </Box>
          </Button>
        ))}
      </Box>
    </Box>
  );
}
