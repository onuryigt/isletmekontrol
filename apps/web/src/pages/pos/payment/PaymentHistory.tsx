/**
 * Ödeme geçmişi: her ödemenin yöntemi, tutarı, bahşişi, alınan/para üstü,
 * durum rozeti, alan kişi, saat, son 4 / onay kodu. Açık adisyonda başarılı
 * ödemede "Sil" (sebep + gerekirse yönetici onayı) ve "Yöntemi düzelt";
 * kasası sayılmış ödemede ikisinin yerine "İade et".
 */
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
        Henüz ödeme alınmadı.
      </Typography>
    );
  return (
    <Box component="ul" aria-label="Ödeme geçmişi" sx={{ listStyle: 'none', m: 0, p: 0 }}>
      {payments.map((p) => {
        const st = paymentStatus(p);
        const undo = editable && st === 'VOIDED' && restore?.(p);
        const gone = st === 'VOIDED' || st === 'FAILED' || st === 'RETURNED';
        const detail = [
          p.takenByName,
          timeOf(p.createdAt),
          p.mode && p.mode !== 'FULL' ? MODE_LABEL[p.mode] : null,
          p.splitLabel ?? (p.splitPart && p.splitOf ? `Kişi ${p.splitPart}/${p.splitOf}` : null),
          p.foreign ? fmtMoney(p.foreign.amount, p.foreign.code) + ' × ' + p.foreign.rate.toLocaleString('tr-TR', { maximumFractionDigits: 6 }) : null,
          p.tendered ? `alınan ${fmtMoney(p.tendered, currency)}` : null,
          p.change ? `para üstü ${fmtMoney(p.change, currency)}` : null,
          p.cardLast4 ? `•••• ${p.cardLast4}` : null,
          p.authCode ? `onay ${p.authCode}` : null,
          p.partyName ? `cari: ${p.partyName}` : null,
          p.staffName ? `personel: ${p.staffName}` : null,
          p.reason ? `sebep: ${p.reason}` : null,
          p.edited ? 'düzeltildi' : null,
        ].filter(Boolean);
        return (
          <Box component="li" key={p.id} sx={{ px: 1.5, py: 1, borderBottom: `1px solid ${ds.line}`, opacity: gone ? 0.65 : 1 }}>
            <Stack direction="row" alignItems="center" spacing={1}>
              <Typography sx={{ fontWeight: 700, flex: 1, minWidth: 0 }} noWrap>
                {p.name}
              </Typography>
              <Chip size="small" label={STATUS_LABEL[st]} sx={{ bgcolor: tone[st].bg, color: tone[st].fg, fontWeight: 700 }} />
              <Typography sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums', textDecoration: gone ? 'line-through' : 'none' }}>
                {fmtMoney(p.amount, currency)}
                {p.tip ? (
                  <Box component="span" sx={{ color: ds.ink2, fontWeight: 500 }}>
                    {' '}
                    + {fmtMoney(p.tip, currency)} bahşiş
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
                Silen: {p.voidedByName ?? '—'}
                {p.voidReason ? ` · ${p.voidReason}` : ''}
              </Typography>
            )}
            {undo && <Button variant="outlined" onClick={undo} aria-label={`${p.name} ${fmtMoney(p.amount, currency)} ödemesini geri al`} sx={{ mt: 1, minHeight: 48 }}>
              Geri al
            </Button>}
            {editable && (st === 'SUCCESS' || st === 'PENDING') && (
              <Stack direction="row" spacing={1} sx={{ mt: 0.5 }}>
                {st === 'PENDING' && onWait && (
                  <Button size="small" variant="outlined" color="inherit" onClick={() => onWait(p)} sx={{ minHeight: 44, borderColor: ds.line2 }}>
                    Terminal durumu
                  </Button>
                )}
                {st === 'SUCCESS' && !p.returnable && onEdit && !SPECIAL_KINDS.has(p.kind) && (
                  <Button size="small" variant="outlined" color="inherit" onClick={() => onEdit(p)} aria-label={`${p.name} ${fmtMoney(p.amount, currency)} yöntemini düzelt`} sx={{ minHeight: 44, borderColor: ds.line2 }}>
                    Yöntemi düzelt
                  </Button>
                )}
                {p.returnable && onReturn && (
                  <Button size="small" variant="outlined" color="error" onClick={() => onReturn(p)} aria-label={`${p.name} ${fmtMoney(p.amount, currency)} ödemesini iade et`} sx={{ minHeight: 44 }}>
                    İade et
                  </Button>
                )}
                {st === 'SUCCESS' && !p.returnable && onVoid && (
                  <Button size="small" variant="outlined" color="error" onClick={() => onVoid(p)} aria-label={`${p.name} ${fmtMoney(p.amount, currency)} ödemesini sil`} sx={{ minHeight: 44 }}>
                    Sil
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
