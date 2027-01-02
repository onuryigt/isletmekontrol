import { useEffect, useRef, useState } from 'react';

import { Box, Button, Stack, Typography } from '@mui/material';

import { t } from '../../../i18n';
import { fmtNumber, fmtPct } from '../../../lib/format';
import type { PosPaymentMethodUsage } from '../../../lib/pos';
import { touchSx } from './optionShared';

/** Yöntemin adının altında: kasada son günlerde kaç ödemede seçildi. */
export function MethodUseNote({ usage, id }: { usage: PosPaymentMethodUsage | undefined; id: string }) {
  const count = usage?.uses.find((u) => u.id === id)?.count;
  if (!usage || count === undefined || !usage.total) return null;
  const n = fmtNumber(usage.days);
  return (
    <Typography variant="caption" color="text.secondary" component="div">
      {count ? t('Kasada son {n} günde {sayi} ödeme ({oran})', { n, sayi: fmtNumber(count), oran: fmtPct((count / usage.total) * 100, 0) }) : t('Kasada son {n} günde kullanılmadı', { n })}
    </Typography>
  );
}

type Row = { id: string; name: string; kind: string; shortcutKey?: string | null; shortcut?: string | null };

/** Çok kullanılan yöntem geride kaldıysa öndekiyle yerini değiştirmeyi önerir. Sıra kendiliğinden değişmez. */
export function MethodSwapHint({ usage, methods, busy, onSwap }: { usage: PosPaymentMethodUsage; methods: Row[]; busy: boolean; onSwap(ids: string[]): Promise<unknown> }) {
  const [done, setDone] = useState('');
  const result = useRef<HTMLParagraphElement>(null);
  // Basılan düğme kalkınca odak sonuçta kalır.
  useEffect(() => { if (done) result.current?.focus(); }, [done]);
  const { swap } = usage;
  const front = methods.find((m) => m.id === swap?.from), back = methods.find((m) => m.id === swap?.to);
  const open = !!swap && !!front && !!back && methods.indexOf(front) < methods.indexOf(back);
  if (!open && !done) return null;
  const names = { arkadaki: back?.name ?? '', ondeki: front?.name ?? '' };
  const keyOf = (m: Row | undefined) => m?.shortcutKey ?? m?.shortcut;
  const spare = front?.kind === 'CASH' ? 'F8' : 'F9';
  // Tuş verilmemiş kasada F8 ilk nakde, F9 ilk karta gider (`methodKeys`).
  const keyMoves = swap?.reason === 'MAIN' && !keyOf(front) && !keyOf(back) && !methods.some((m) => keyOf(m) === spare);
  return (
    <Box sx={{ mb: 2, p: 2, borderRadius: 2, bgcolor: 'action.hover' }}>
      {done && <Typography ref={result} tabIndex={-1} role="status" variant="body2" sx={{ overflowWrap: 'anywhere', outline: 'none', mb: open ? 1.5 : 0 }}>{done}</Typography>}
      {open && <>
        <Typography component="h3" variant="subtitle1" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{t('{arkadaki} daha çok kullanılıyor ama geride duruyor', names)}</Typography>
        <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
          {t('Kasada son {n} günde {arkadaki} {cok} kez, {ondeki} {az} kez seçildi.', { ...names, n: fmtNumber(usage.days), cok: fmtNumber(swap.toCount), az: fmtNumber(swap.fromCount) })}{' '}
          {swap.reason === 'MAIN' ? t('Yer değiştirirlerse adisyondaki büyük düğme {arkadaki} olur.', names) : t('Yer değiştirirlerse {arkadaki} ödeme ekranında menüyü açmadan seçilir.', names)}{' '}
          {keyMoves ? t('{tus} tuşu da {arkadaki} ile öder.', { ...names, tus: spare }) : t('Verdiğiniz kısayol tuşları değişmez.')}
        </Typography>
        <Stack direction="row" sx={{ mt: 1 }}>
          <Button size="small" variant="outlined" disabled={busy} sx={touchSx} onClick={() => {
            // Hata sayfanın üstünde görünür.
            onSwap(methods.map((m) => (m === front ? back.id : m === back ? front.id : m.id))).then(() => setDone(t('{arkadaki} ile {ondeki} yer değiştirdi.', names)), () => undefined);
          }}>{t('Yerlerini değiştir')}</Button>
        </Stack>
      </>}
    </Box>
  );
}
