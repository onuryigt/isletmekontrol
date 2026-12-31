/**
 * Bugün ne kadar üretmeli: haftanın aynı günlerindeki kullanım, eldeki stok ve
 * açık iş emirlerinden eksik kalan yarı mamuller; dokununca iş emri dolu açılır.
 * İlk açılışta söylenecek bir şey yoksa ya da sunucu eskiyse hiç görünmez.
 */
import { Alert, Box, Button, Card, Chip, Stack, Typography } from '@mui/material';
import { useState } from 'react';

import { t } from '../../../i18n';
import { fmtDay, fmtNumber } from '../../../lib/format';
import { type ProductionSuggestion, useProductionSuggestions } from '../../../lib/production';
import { fmtQty } from '../../../lib/stock';

/** İlk bakışta gösterilen ürün sayısı. */
const FIRST = 3;
const DAYS = 2;

/** Ortalama, tartı kesinliğinde yazılmaz. */
const average = (n: number) => fmtNumber(n, n < 1 ? 3 : 1);
const daysLabel = (n: number) => (n === 1 ? t('Bugün') : n === 2 ? t('Bugün ve yarın') : t('{n} gün', { n }));

function basisText([first]: ProductionSuggestion['expected']) {
  return first.sameWeekday ? t('Son haftaların aynı günlerine göre ({n} gün).', { n: first.basis }) : t('Kayıt az olduğu için son {n} günün ortalamasına göre.', { n: first.basis });
}

function SuggestionRow({ s, showBranch, onCreate }: { s: ProductionSuggestion; showBranch: boolean; onCreate?(s: ProductionSuggestion): void }) {
  const birim = s.product.unit;
  const [first, ...next] = s.expected;
  return (
    <Box component="li" sx={{ py: 1.25, borderTop: 1, borderColor: 'divider' }}>
      <Stack direction="row" spacing={2} justifyContent="space-between" alignItems="flex-start">
        <Box sx={{ minWidth: 0 }}>
          <Typography sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{s.recipe.name}</Typography>
          {showBranch && (
            <Typography variant="body2" color="text.secondary">
              {s.branch.name}
            </Typography>
          )}
          {s.today && <Chip size="small" color="warning" label={t('Bugüne yetmiyor')} sx={{ mt: 0.5 }} />}
        </Box>
        <Box sx={{ textAlign: 'end', flexShrink: 0 }}>
          <Typography sx={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{t('{miktar} {birim} üretin', { miktar: fmtQty(s.quantity), birim })}</Typography>
          <Typography variant="body2" color="text.secondary">
            {t('Reçetenin {n} katı', { n: s.batches })}
          </Typography>
        </Box>
      </Stack>
      <Typography variant="body2" sx={{ mt: 0.5 }}>
        {t('{gereken} {birim} gerekiyor, elde {stok} {birim} var.', { gereken: fmtQty(s.need), stok: fmtQty(s.stock), birim })}{' '}
        {!!s.expiring && t('Bunun {miktar} {birim} kadarının son günü, kullanılmadan gelecek.', { miktar: fmtQty(s.expiring), birim })}{' '}
        {s.open > 0 && t('Açık iş emirlerinden {miktar} {birim} gelecek.', { miktar: fmtQty(s.open), birim })}{' '}
        {!!s.late && t('Günü geçmiş ve başlatılmamış {miktar} {birim} iş emri var; hesaba katılmadı.', { miktar: fmtQty(s.late), birim })}
      </Typography>
      <Typography variant="body2" color="text.secondary">
        {t('Bugün genelde {beklenen} {birim} gider, şu ana kadar {giden} {birim} gitti.', { beklenen: average(first.quantity), giden: fmtQty(s.usedToday), birim })}{' '}
        {next.map((d) => t('{gun}: {miktar} {birim}.', { gun: fmtDay(d.day), miktar: average(d.quantity), birim })).join(' ')} {basisText(s.expected)}
      </Typography>
      {s.short.length > 0 && (
        <Typography variant="body2" color="warning.main">
          {t('Şubede yetmeyen malzeme: {liste}', { liste: s.short.join(', ') })}
        </Typography>
      )}
      {onCreate && (
        <Button onClick={() => onCreate(s)} aria-label={t('{ad}: iş emrini hazırla', { ad: s.recipe.name })} sx={{ minHeight: 44 }}>
          {t('İş emrini hazırla')}
        </Button>
      )}
    </Box>
  );
}

export function ProductionSuggest({ businessId, branchId, onCreate }: { businessId?: string; branchId?: string; onCreate?(s: ProductionSuggestion): void }) {
  const [days, setDays] = useState(DAYS);
  const [all, setAll] = useState(false);
  const d = useProductionSuggestions({ businessId, branchId, days }).data;
  // Gün seçimi değiştirildiyse kart yerinde kalır; yoksa seçim geri alınamazdı.
  if (!d?.items || (!d.items.length && days === DAYS)) return null;
  const rows = all ? d.items : d.items.slice(0, FIRST);
  return (
    <Card component="section" aria-label={t('Üretim önerisi')} sx={{ p: 2, mb: 2 }}>
      <Typography variant="subtitle1" component="h2">
        {d.items.length ? t('{n} yarı mamul için üretim gerekiyor', { n: d.items.length }) : t('Bu günler için eksik yok')}
      </Typography>
      <Stack direction="row" useFlexGap flexWrap="wrap" role="group" aria-label={t('Kaç gün için')} sx={{ gap: 0.75, my: 1 }}>
        {[1, 2, 3].map((n) => (
          <Chip key={n} label={daysLabel(n)} clickable color={days === n ? 'primary' : 'default'} variant={days === n ? 'filled' : 'outlined'} onClick={() => setDays(n)} aria-pressed={days === n} />
        ))}
      </Stack>
      <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }}>
        {rows.map((s) => (
          <SuggestionRow key={`${s.branch.id}${s.recipe.id}`} s={s} showBranch={!branchId} onCreate={onCreate} />
        ))}
      </Box>
      {d.items.length > FIRST && (
        <Button onClick={() => setAll(!all)} aria-expanded={all} sx={{ minHeight: 44 }}>
          {all ? t('Daha az göster') : t('Hepsini göster ({n})', { n: d.items.length })}
        </Button>
      )}
      {d.unknown > 0 && (
        <Alert severity="info" sx={{ mt: 1 }}>
          {t('{n} yarı mamulde kullanım güvenilir bilinmediği için öneri yok: kayıt bir haftadan az ya da bazı satışlar stoktan düşmedi.', { n: d.unknown })}
        </Alert>
      )}
    </Card>
  );
}
