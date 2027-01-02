import { Box, Button, Stack, Typography } from '@mui/material';

import { t } from '../../../i18n';
import { fmtNumber, fmtPct } from '../../../lib/format';
import type { PosPaymentMethodUsage } from '../../../lib/pos';
import { touchSx } from './optionShared';

/** Yöntemin adının altında: kasada son günlerde kaç ödemede seçildi. */
export function MethodUseNote({ usage, id }: { usage: PosPaymentMethodUsage | undefined; id: string }) {
  const count = usage?.uses.find((u) => u.id === id)?.count;
  const total = usage?.uses.reduce((n, u) => n + u.count, 0) ?? 0;
  if (!usage || count === undefined || !total) return null;
  const n = fmtNumber(usage.days);
  return (
    <Typography variant="caption" color="text.secondary" component="div">
      {count ? t('Kasada son {n} günde {sayi} ödeme ({oran})', { n, sayi: fmtNumber(count), oran: fmtPct((count / total) * 100, 0) }) : t('Kasada son {n} günde kullanılmadı', { n })}
    </Typography>
  );
}

/** Çok kullanılan yöntem geride kaldıysa öndekiyle yerini değiştirmeyi önerir. Sıra kendiliğinden değişmez. */
export function MethodSwapHint({ usage, methods, busy, onSwap }: { usage: PosPaymentMethodUsage; methods: { id: string; name: string }[]; busy: boolean; onSwap(ids: string[]): void }) {
  const { swap } = usage;
  const front = methods.find((m) => m.id === swap?.from), back = methods.find((m) => m.id === swap?.to);
  if (!swap || !front || !back || methods.indexOf(front) > methods.indexOf(back)) return null;
  const names = { arkadaki: back.name, ondeki: front.name };
  return (
    <Box sx={{ mb: 2, p: 2, borderRadius: 2, bgcolor: 'action.hover' }}>
      <Typography component="h3" variant="subtitle1" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{t('{arkadaki} daha çok kullanılıyor ama geride duruyor', names)}</Typography>
      <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
        {t('Kasada son {n} günde {arkadaki} {cok} kez, {ondeki} {az} kez seçildi.', { ...names, n: fmtNumber(usage.days), cok: fmtNumber(swap.toCount), az: fmtNumber(swap.fromCount) })}{' '}
        {swap.reason === 'MAIN' ? t('Yer değiştirirlerse adisyondaki büyük düğme {arkadaki} olur.', names) : t('Yer değiştirirlerse {arkadaki} ödeme ekranında menüyü açmadan seçilir.', names)}{' '}
        {t('Verdiğiniz kısayol tuşları değişmez.')}
      </Typography>
      <Stack direction="row" sx={{ mt: 1 }}>
        <Button size="small" variant="outlined" disabled={busy} sx={touchSx} onClick={() => onSwap(methods.map((m) => (m === front ? back.id : m === back ? front.id : m.id)))}>{t('Yerlerini değiştir')}</Button>
      </Stack>
    </Box>
  );
}
