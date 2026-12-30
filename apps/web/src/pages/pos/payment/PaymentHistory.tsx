/**
 * Ödeme geçmişi: her ödemenin yöntemi, tutarı, bahşişi, alınan/para üstü,
 * durum rozeti, alan kişi, saat, son 4 / onay kodu. Açık adisyonda başarılı
 * ödemede "Sil" (sebep + gerekirse yönetici onayı) ve "Yöntemi düzelt";
 * kasası sayılmış ödemede ikisinin yerine "İade et".
 */
import { personLabel, useLanguage } from '../terminalLanguage';
import { Box, Button, Chip, Stack, Typography } from '@mui/material';

import { useDs } from '../../../design/ds';
import { fmtMoney, timeOf } from '../../../lib/format';
import type { PaymentStatus, TicketPayment } from '../../../lib/pos';
import { MODE_LABEL, paymentStatus, SPECIAL_KINDS, STATUS_LABEL } from './paymentModel';

export function PaymentHistory({
  currency,
  payments,
  editable,
  restore,
  onVoid,
  onReturn,
  onEdit,
  onWait,
}: {
  currency?: string;
  payments: readonly TicketPayment[];
  /** Adisyon açık: silme ve düzeltme yapılabilir. */
  editable: boolean;
  restore?(payment: TicketPayment): (() => void) | undefined;
  onVoid?(p: TicketPayment): void;
  /** Kasası sayılmış ödeme: para açık kasadan geri verilir. */
  onReturn?(p: TicketPayment): void;
  onEdit?(p: TicketPayment): void;
  /** Bekleyen ödemenin bekleme ekranı. */
  onWait?(p: TicketPayment): void;
}) {
  const ds = useDs();
  const { t } = useLanguage();
  const tone: Record<PaymentStatus, { bg: string; fg: string }> = {
    SUCCESS: { bg: ds.goodSoft, fg: ds.good },
    PENDING: { bg: ds.warnSoft, fg: ds.warn },
    FAILED: { bg: ds.critSoft, fg: ds.crit },
    VOIDED: { bg: ds.surface2, fg: ds.ink3 },
    PENDING_DEVICE_VOID: { bg: ds.warnSoft, fg: ds.warn },
    RETURNED: { bg: ds.surface2, fg: ds.ink3 },
  };
  if (!payments.length)
    return (
      <Typography variant="body2" color="text.secondary" sx={{ px: 1.5, py: 2 }}>
        {t('Henüz ödeme alınmadı.', 'No payments yet.')}
      </Typography>
    );
  return (
    <Box component="ul" aria-label={t('Ödeme geçmişi', 'Payment history')} sx={{ listStyle: 'none', m: 0, p: 0 }}>
      {payments.map((p) => {
        const st = paymentStatus(p);
        const undo = editable && st === 'VOIDED' && restore?.(p);
        const gone = st === 'VOIDED' || st === 'FAILED' || st === 'RETURNED';
        const detail = [
          p.takenByName,
          timeOf(p.createdAt),
          p.mode && p.mode !== 'FULL' ? t(MODE_LABEL[p.mode], { AMOUNT: 'Partial', ITEMS: 'By item', SPLIT: 'Split' }[p.mode]) : null,
          p.splitLabel ? personLabel(t, p.splitLabel) : (p.splitPart && p.splitOf ? t('Kişi {n}', 'Person {n}', { n: `${p.splitPart}/${p.splitOf}` }) : null),
          p.foreign ? fmtMoney(p.foreign.amount, p.foreign.code) + ' × ' + p.foreign.rate.toLocaleString('tr-TR', { maximumFractionDigits: 6 }) : null,
          p.tendered ? `${t('alınan', 'received')} ${fmtMoney(p.tendered, currency)}` : null,
          p.change ? `${t('para üstü', 'change returned')} ${fmtMoney(p.change, currency)}` : null,
          p.cardLast4 ? `•••• ${p.cardLast4}` : null,
          p.authCode ? `${t('onay', 'approval')} ${p.authCode}` : null,
          p.partyName ? `${t('cari', 'account')}: ${p.partyName}` : null,
          p.staffName ? `${t('personel', 'staff')}: ${p.staffName}` : null,
          p.reason ? `${t('sebep', 'reason')}: ${p.reason}` : null,
          p.edited ? t('düzeltildi', 'corrected') : null,
        ].filter(Boolean);
        return (
          <Box component="li" key={p.id} sx={{ px: 1.5, py: 1, borderBottom: `1px solid ${ds.line}`, opacity: gone ? 0.65 : 1 }}>
            <Stack direction="row" alignItems="center" spacing={1}>
              <Typography sx={{ fontWeight: 700, flex: 1, minWidth: 0 }} noWrap>
                {p.name}
              </Typography>
              <Chip size="small" label={t(STATUS_LABEL[st], { SUCCESS: 'Successful', PENDING: 'Pending', FAILED: 'Failed', VOIDED: 'Deleted', PENDING_DEVICE_VOID: 'Waiting for device cancellation', RETURNED: 'Refunded' }[st])} sx={{ bgcolor: tone[st].bg, color: tone[st].fg, fontWeight: 700 }} />
              <Typography sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums', textDecoration: gone ? 'line-through' : 'none' }}>
                {fmtMoney(p.amount, currency)}
                {p.tip ? (
                  <Box component="span" sx={{ color: ds.ink2, fontWeight: 500 }}>
                    {' '}
                    + {fmtMoney(p.tip, currency)} {t('bahşiş', 'tip')}
                  </Box>
                ) : null}
              </Typography>
            </Stack>
            <Typography variant="body2" sx={{ color: ds.ink3 }}>
              {detail.join(' · ')}
            </Typography>
            {st === 'FAILED' && p.failureMessage && (
              <Typography variant="body2" sx={{ color: ds.crit }}>
                {p.failureMessage}
              </Typography>
            )}
            {st === 'VOIDED' && (p.voidedByName || p.voidReason) && (
              <Typography variant="body2" sx={{ color: ds.ink3 }}>
                {t('Silen', 'Deleted by')}: {p.voidedByName ?? '—'}
                {p.voidReason ? ` · ${p.voidReason}` : ''}
              </Typography>
            )}
            {undo && <Button variant="outlined" onClick={undo} aria-label={t('{payment} ödemesini geri al', 'Undo payment: {payment}', { payment: `${p.name} ${fmtMoney(p.amount, currency)}` })} sx={{ mt: 1, minHeight: 48 }}>
              {t('Geri al', 'Undo')}
            </Button>}
            {editable && (st === 'SUCCESS' || st === 'PENDING') && (
              <Stack direction="row" spacing={1} sx={{ mt: 0.5 }}>
                {st === 'PENDING' && onWait && (
                  <Button size="small" variant="outlined" color="inherit" onClick={() => onWait(p)} sx={{ minHeight: 44, borderColor: ds.line2 }}>
                    {t('Terminal durumu', 'Terminal status')}
                  </Button>
                )}
                {st === 'SUCCESS' && !p.returnable && onEdit && !SPECIAL_KINDS.has(p.kind) && (
                  <Button size="small" variant="outlined" color="inherit" onClick={() => onEdit(p)} aria-label={t('{payment} yöntemini düzelt', 'Correct method: {payment}', { payment: `${p.name} ${fmtMoney(p.amount, currency)}` })} sx={{ minHeight: 44, borderColor: ds.line2 }}>
                    {t('Yöntemi düzelt', 'Correct method')}
                  </Button>
                )}
                {p.returnable && onReturn && (
                  <Button size="small" variant="outlined" color="error" onClick={() => onReturn(p)} aria-label={t('{payment} ödemesini iade et', 'Refund payment: {payment}', { payment: `${p.name} ${fmtMoney(p.amount, currency)}` })} sx={{ minHeight: 44 }}>
                    {t('İade et', 'Refund')}
                  </Button>
                )}
                {st === 'SUCCESS' && !p.returnable && onVoid && (
                  <Button size="small" variant="outlined" color="error" onClick={() => onVoid(p)} aria-label={t('{payment} ödemesini sil', 'Delete payment: {payment}', { payment: `${p.name} ${fmtMoney(p.amount, currency)}` })} sx={{ minHeight: 44 }}>
                    {t('Sil', 'Delete')}
                  </Button>
                )}
              </Stack>
            )}
          </Box>
        );
      })}
    </Box>
  );
}
