/** Fiyatı değişecek ürünlerden son günlerde zaten zam görenler: uyarır, kaydı engellemez. */
import { Alert, Box } from '@mui/material';
import { useQuery } from '@tanstack/react-query';

import { fmtDateTime, fmtMoney, fmtNumber } from '../../../lib/format';
import type { MenuAdmin, RecentIncrease } from '../../../lib/pos';
import { useSession } from '../../../lib/session';
import { t } from '../../../i18n';

export function RecentIncreases({ days = 7, rows, branches }: { days?: number; rows: RecentIncrease[] | undefined; branches: MenuAdmin['branches'] }) {
  if (!rows?.length) return null;
  const items = new Set(rows.map((r) => r.itemId)).size;
  const nameOf = (r: RecentIncrease) => {
    const branch = r.branchId && branches.find((b) => b.id === r.branchId)?.name;
    return branch ? `${r.name} (${branch})` : r.name;
  };
  return (
    <Alert severity="warning" sx={{ overflowWrap: 'anywhere' }}>
      <b>{t('{adet} ürünün fiyatı son {gun} günde zaten arttı.', { adet: fmtNumber(items), gun: days })}</b>
      <Box component="ul" tabIndex={0} aria-label={t('Yakında zam görmüş ürünler')} sx={{ m: 0, mt: 0.5, pl: 2, maxHeight: 180, overflow: 'auto' }}>
        {rows.map((r) => (
          <li key={r.itemId + (r.branchId ?? '')}>
            {nameOf(r)}: {fmtMoney(r.oldPrice)} → {fmtMoney(r.newPrice)} · {fmtDateTime(r.changedAt)}
            {r.changedByName ? ` · ${r.changedByName}` : ''}
          </li>
        ))}
      </Box>
    </Alert>
  );
}

/** Toplu fiyat onayında yakın zam denetimi; eski sunucuda (`bulkMax` yok) hiç sorulmaz. */
export function RecentIncreaseCheck({ menu, items }: { menu: MenuAdmin; items: { id: string; price?: number; taxRateBp?: number }[] }) {
  const { api, accountId } = useSession();
  const businessId = menu.business.id;
  const q = useQuery({
    queryKey: ['pos-bulk-price-preview', accountId, businessId, items],
    queryFn: () => api.post<{ recentDays: number; recentIncreases: RecentIncrease[] }>('/pos/menu/items/bulk/preview', { businessId, items }),
    enabled: !!accountId && !!menu.bulkMax && items.some((i) => i.price !== undefined),
    retry: false,
    gcTime: 0,
  });
  return (
    <Box aria-live="polite">
      {q.isError && <Alert severity="info">{t('Yakın tarihli zamlar denetlenemedi; kaydedebilirsiniz.')}</Alert>}
      <RecentIncreases days={q.data?.recentDays} rows={q.data?.recentIncreases} branches={menu.branches} />
    </Box>
  );
}
