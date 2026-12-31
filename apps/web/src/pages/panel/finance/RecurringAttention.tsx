/**
 * Gözden geçirilecek sabit maliyetler: ödenen tutar tanımdakinden ayrıldıysa,
 * son fatura arttıysa ya da bitiş günü geldiyse söyler; tutarı onayla yerinde
 * düzeltir (docs/sozlesme/sabit-maliyet-gozden-gecir.md). Söylenecek bir şey
 * yoksa ya da sunucu eskiyse görünmez.
 */
import { Alert, Box, Button, Card, Link, Stack, Typography } from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ConfirmDialog } from '../../../components/common';
import { t } from '../../../i18n';
import { FINANCE_INVALIDATE, type RecurringAttentionItem, useRecurringAttention } from '../../../lib/finance';
import { fmtDate, fmtMoney, fmtPct } from '../../../lib/format';
import { useAccountMutation } from '../../../lib/queries';
import { recurringCostPath } from './recurringPath';

/** İlk bakışta gösterilen satır sayısı. */
const FIRST = 3;

function lines(i: RecurringAttentionItem): string[] {
  const out: string[] = [];
  if (i.drift)
    out.push(
      i.drift.payments > 1
        ? t('Tanımda {plan} yazıyor, son {n} ödemenin ortalaması {gercek}.', { plan: fmtMoney(i.drift.planned), n: i.drift.payments, gercek: fmtMoney(i.drift.actual) })
        : t('Tanımda {plan} yazıyor, son ödeme {gercek}.', { plan: fmtMoney(i.drift.planned), gercek: fmtMoney(i.drift.actual) }),
    );
  if (i.rise) {
    out.push(t('{gun} ödemesi {tutar}: önceki 3 ödemenin ortalamasından {oran} fazla.', { gun: fmtDate(i.rise.day), tutar: fmtMoney(i.rise.amount), oran: fmtPct(i.rise.pct) }));
    if (i.rise.yearAgo !== null) out.push(t('Geçen yıl aynı dönemde {tutar} ödenmişti.', { tutar: fmtMoney(i.rise.yearAgo) }));
  }
  if (i.ending) {
    const gun = fmtDate(i.ending.day);
    if (i.ending.daysLeft < 0) out.push(t('{gun} günü bitti, yeni ödeme takvime yazılmıyor. Sürüyorsa bitiş gününü değiştirin, bittiyse arşivleyin.', { gun }));
    else out.push(t('{gun} günü bitiyor ({n} gün kaldı). Yenilenecekse yeni tutarı ve bitiş gününü yazın.', { gun, n: i.ending.daysLeft }));
  }
  return out;
}

export function RecurringAttention({ branchId, manyBranches }: { branchId: string; manyBranches: boolean }) {
  const qc = useQueryClient();
  const d = useRecurringAttention({ branchId }).data;
  const [all, setAll] = useState(false);
  const [chosen, setFixing] = useState<RecurringAttentionItem | null>(null);
  // Tutar bu arada değiştiyse pencere listeyle birlikte yenilenir; yeniden denemek eski tutarı göndermez.
  const now = chosen && d?.items?.find((i) => i.id === chosen.id);
  const save = useAccountMutation((api, i: RecurringAttentionItem) => api.patch(`/finance/recurring-costs/${i.id}`, { amount: i.drift!.actual, expectedAmount: i.drift!.planned }), FINANCE_INVALIDATE);
  // Başkası aynı düzeltmeyi yaptıysa satır listeden düşer: gönderilecek bir şey kalmamıştır.
  const settled = save.isError && !!chosen && !!d && !now?.drift;
  const fixing = settled ? null : now?.drift ? now : chosen;
  const close = () => {
    save.reset();
    setFixing(null);
  };
  const notice = settled && <Alert severity="info" onClose={close} sx={{ mb: 2 }}>{t('{ad} bu arada güncellenmiş, düzeltilecek tutar kalmadı.', { ad: chosen.name })}</Alert>;
  if (!d?.items?.length) return notice || null;
  const rows = all ? d.items : d.items.slice(0, FIRST);
  return (
    <Card component="section" aria-label={t('Gözden geçirilecek sabit maliyetler')} sx={{ p: 2, mb: 2 }}>
      {notice}
      <Typography variant="subtitle1" component="h2">
        {t('Gözden geçirilecek {n} sabit maliyet', { n: d.items.length })}
      </Typography>
      {d.monthlyEffect !== 0 && (
        <Typography variant="body2" color="text.secondary">
          {t(d.monthlyEffect > 0 ? 'Tanımlar eski kaldığı için aylık gider tahmini {tutar} az, tahmini kâr o kadar yüksek görünüyor.' : 'Tanımlar eski kaldığı için aylık gider tahmini {tutar} fazla, tahmini kâr o kadar düşük görünüyor.', { tutar: fmtMoney(Math.abs(d.monthlyEffect)) })}
        </Typography>
      )}
      <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0, mt: 1 }}>
        {rows.map((i) => (
          <Stack component="li" key={i.id} direction={{ xs: 'column', sm: 'row' }} alignItems={{ xs: 'flex-start', sm: 'center' }} justifyContent="space-between" sx={{ py: 1, borderTop: 1, borderColor: 'divider', columnGap: 2 }}>
            <Box sx={{ minWidth: 0 }}>
              <Link component={RouterLink} to={recurringCostPath(i.id)} sx={{ fontWeight: 600, display: 'inline-flex', alignItems: 'center', minHeight: 44, overflowWrap: 'anywhere' }}>
                {manyBranches ? `${i.name} · ${i.branch.name}` : i.name}
              </Link>
              {lines(i).map((x) => (
                <Typography key={x} variant="body2">
                  {x}
                </Typography>
              ))}
            </Box>
            {i.drift && i.canManage && (
              <Button variant="outlined" onClick={() => setFixing(i)} aria-label={t('{ad}: tutarı {tutar} yap', { ad: i.name, tutar: fmtMoney(i.drift.actual) })} sx={{ minHeight: 44, flexShrink: 0 }}>
                {t('Tutarı {tutar} yap', { tutar: fmtMoney(i.drift.actual) })}
              </Button>
            )}
          </Stack>
        ))}
      </Box>
      {d.items.length > FIRST && (
        <Button onClick={() => setAll(!all)} aria-expanded={all} sx={{ minHeight: 44 }}>
          {all ? t('Daha az göster') : t('Hepsini göster ({n})', { n: d.items.length })}
        </Button>
      )}
      {fixing?.drift && (
        <ConfirmDialog
          open
          title={t('{ad} tutarı değişsin mi?', { ad: fixing.name })}
          text={t('Tanımdaki tutar {eski} yerine {yeni} olur. Bugünden sonraki bekleyen ödemeler yeni tutarla yazılır; ödenmişler değişmez.', { eski: fmtMoney(fixing.drift.planned), yeni: fmtMoney(fixing.drift.actual) })}
          confirmLabel={t('Tutarı değiştir')}
          busy={save.isPending}
          error={save.error}
          onConfirm={() => save.mutate(fixing, { onSuccess: () => setFixing(null), onError: () => FINANCE_INVALIDATE.forEach((k) => void qc.invalidateQueries({ queryKey: [k] })) })}
          onClose={close}
        />
      )}
    </Card>
  );
}
