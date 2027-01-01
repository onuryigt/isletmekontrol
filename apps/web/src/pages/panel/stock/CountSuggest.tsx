/**
 * Hangi malzemeyi saymalı: eksiye düşen, önceki sayımlarda fark veren ve son
 * sayımdan beri çok çıkan birkaç malzeme; dokununca yalnız onlarla sayım açılır.
 * Söylenecek malzeme yoksa, sunucu eskiyse ya da kör sayan bakıyorsa hiç görünmez.
 */
import { Box, Button, Card, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import { ErrorAlert } from '../../../components/common';
import { t } from '../../../i18n';
import { fmtMoney, fmtNumber } from '../../../lib/format';
import { can } from '../../../lib/permissions';
import { useAccountMutation } from '../../../lib/queries';
import { useAccess } from '../../../lib/session';
import { fmtQty } from '../../../lib/stock';
import { type CountSuggestion, STOCK2_INVALIDATE, useCountSuggestions } from '../../../lib/stock2';

/** İlk bakışta gösterilen malzeme sayısı. */
const FIRST = 3;

const amount = (quantity: number, unit: string, value: number | null) => `${fmtQty(quantity)} ${unit}${value ? ` (${fmtMoney(value)})` : ''}`;

function reasons({ product: { unit }, negative, stock, days, used, usedValue, past }: CountSuggestion) {
  const out: string[] = [];
  if (negative) out.push(t('Kayıtta {miktar} görünüyor; stok eksi olamaz.', { miktar: amount(stock, unit, null) }));
  const cikan = amount(used, unit, usedValue);
  if (days === null) out.push(used > 0 ? t('Hiç sayılmadı. Son 90 günde {cikan} çıktı.', { cikan }) : t('Hiç sayılmadı.'));
  else if (used > 0) out.push(days === 0 ? t('Bugün sayıldı, sonrasında {cikan} çıktı.', { cikan }) : t('{n} gün önce sayıldı, o günden beri {cikan} çıktı.', { n: days, cikan }));
  if (past.short + past.over > 0) {
    const fark = amount(Math.abs(past.net), unit, past.value === null ? null : Math.abs(past.value));
    if (past.counts === 1) out.push(past.short ? t('Son sayımda {fark} eksik çıktı.', { fark }) : t('Son sayımda {fark} fazla çıktı.', { fark }));
    else if (!past.over) out.push(t('Son {n} sayımın {kez} tanesinde eksik çıktı, toplam {fark}.', { n: past.counts, kez: past.short, fark }));
    else if (!past.short) out.push(t('Son {n} sayımın {kez} tanesinde fazla çıktı, toplam {fark}.', { n: past.counts, kez: past.over, fark }));
    else out.push(t('Son {n} sayımda hem eksik hem fazla çıktı.', { n: past.counts }));
  }
  return out;
}

export function CountSuggest({ businessId, branchId, warehouseId, canCreate, onOpen }: { businessId?: string; branchId?: string; warehouseId?: string; canCreate: boolean; onOpen(countId: string): void }) {
  const [picked, setPicked] = useState('');
  const [all, setAll] = useState(false);
  const list = useCountSuggestions({ businessId, branchId, warehouseId }, can(useAccess().data, 'STOCK_VIEW')).data?.warehouses;
  const create = useAccountMutation((api, body: { warehouseIds: string[]; productIds: string[] }) => api.post<{ results: { countId: string }[] }>('/stock/counts', body), STOCK2_INVALIDATE);
  if (!list?.length) return null;
  const w = list.find((x) => x.warehouse.id === picked) ?? list[0];
  const rows = all ? w.items : w.items.slice(0, FIRST);
  return (
    <Card component="section" aria-label={t('Sayım önerisi')} sx={{ p: 2, mb: 2 }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} justifyContent="space-between" alignItems={{ sm: 'flex-start' }}>
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="subtitle1" component="h2">
            {w.items.length === 1 ? t('Bütün depoyu saymadan önce şu malzemeyi sayın') : t('Bütün depoyu saymadan önce şu {n} malzemeyi sayın', { n: w.items.length })}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {w.branch.name} · {w.warehouse.name}
            {w.share !== null && w.share > 0 && ` · ${t('Çıkan tutarın %{oran} kadarı bunlarda.', { oran: fmtNumber(w.share, 1) })}`}
          </Typography>
        </Box>
        {list.length > 1 && (
          <TextField select size="small" label={t('Depo')} value={w.warehouse.id} onChange={(e) => { setPicked(e.target.value); setAll(false); create.reset(); }} sx={{ width: { sm: 260 }, flexShrink: 0 }}>
            {list.map((x) => (
              <MenuItem key={x.warehouse.id} value={x.warehouse.id}>
                {x.branch.name} · {x.warehouse.name}
              </MenuItem>
            ))}
          </TextField>
        )}
      </Stack>
      <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0, mt: 1 }}>
        {rows.map((s) => (
          <Box component="li" key={s.product.id} sx={{ py: 1, borderTop: 1, borderColor: 'divider' }}>
            <Typography sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{s.product.name}</Typography>
            <Typography variant="body2" color="text.secondary">
              {reasons(s).join(' ')}
            </Typography>
          </Box>
        ))}
      </Box>
      <Stack direction="row" useFlexGap flexWrap="wrap" sx={{ gap: 1, mt: 1 }}>
        {canCreate && (
          <Button
            variant="outlined"
            disabled={create.isPending}
            onClick={() => create.mutate({ warehouseIds: [w.warehouse.id], productIds: w.items.map((i) => i.product.id) }, { onSuccess: (r) => onOpen(r.results[0].countId) })}
            sx={{ minHeight: 44 }}
          >
            {t('Yalnız bunları say')}
          </Button>
        )}
        {w.items.length > FIRST && (
          <Button onClick={() => setAll(!all)} aria-expanded={all} sx={{ minHeight: 44 }}>
            {all ? t('Daha az göster') : t('Hepsini göster ({n})', { n: w.items.length })}
          </Button>
        )}
      </Stack>
      {w.unpriced > 0 && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
          {t('Alış fiyatı bilinmeyen {n} malzeme sıraya giremedi.', { n: w.unpriced })}
        </Typography>
      )}
      <ErrorAlert error={create.error} />
    </Card>
  );
}
