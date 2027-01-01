/** Uygulamadaki düşük puanların fişlerinde ötekilerden belirgin çok geçen ürün, saat ve bekleme. */
import { Box, Link, Stack, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { Link as RouterLink } from 'react-router-dom';

import { ErrorAlert } from '../../../components/common';
import { SectionCard } from '../../../components/ui';
import { t as translate } from '../../../i18n';
import { fmtNumber } from '../../../lib/format';
import { useSession } from '../../../lib/session';

interface Count { bills: number; low: number }
export interface RatingCausesView { days: number | null; lowScores: (Count & { products: ({ itemId: string; name: string } & Count)[]; hours: ({ from: number; to: number } & Count)[]; wait: { low: number; others: number } | null }) | null }

const hour = (n: number) => `${String(n % 24).padStart(2, '0')}.00`;
const of = (x: Count) => translate('{n} fişin {low} tanesi düşük puan aldı.', { n: fmtNumber(x.bills), low: fmtNumber(x.low) });

/** `query`: işletme, şube ve dönem. Üçten az düşük puanda hiçbir şey göstermez. */
export function RatingCauses({ businessId, query, editItems }: { businessId: string; query: string; /** Ürün sayfasını açabilir. */ editItems: boolean }) {
  const { api, accountId } = useSession();
  const q = useQuery({ queryKey: ['mobile-ratings', accountId, 'causes', query], queryFn: () => api.get<RatingCausesView>(`/mobile-admin/ratings/causes?${query}`) });
  if (q.error) return <ErrorAlert error={q.error} />;
  const data = q.data?.lowScores;
  if (!data) return null;
  const found = data.products.length > 0 || data.hours.length > 0 || !!data.wait;
  const title = translate('Düşük puanlarda öne çıkanlar');
  return (
    <SectionCard title={title} subtitle={[q.data?.days && translate('Son {n} gün.', { n: q.data.days }), translate('Puan alan {n} fişin {low} tanesi 1-2 yıldız.', { n: fmtNumber(data.bills), low: fmtNumber(data.low) })].filter(Boolean).join(' ')}>
      <Stack spacing={1.5}>
        {!found && <Typography>{translate('Belirgin bir ürün, saat ya da bekleme farkı yok.')}</Typography>}
        {data.products.map((p) => (
          <Box key={p.itemId}>
            {editItems ? <Link component={RouterLink} to={`/panel/satis-ekrani/katalog/urun/${p.itemId}?isletme=${businessId}`} underline="hover" sx={{ display: 'inline-flex', alignItems: 'center', minHeight: { xs: 44, md: 'auto' }, fontWeight: 600, overflowWrap: 'anywhere' }}>{p.name}</Link>
              : <Typography fontWeight={600} sx={{ overflowWrap: 'anywhere' }}>{p.name}</Typography>}
            <Typography variant="body2" color="text.secondary">{of(p)}</Typography>
          </Box>
        ))}
        {data.hours.map((h) => (
          <Box key={h.from}>
            <Typography fontWeight={600}>{translate('{a}–{b} arası açılan hesaplar', { a: hour(h.from), b: hour(h.to) })}</Typography>
            <Typography variant="body2" color="text.secondary">{of(h)}</Typography>
          </Box>
        ))}
        {data.wait && (
          <Box>
            <Typography fontWeight={600}>{translate('Mutfakta bekleme')}</Typography>
            <Typography variant="body2" color="text.secondary">{translate('En uzun bekleyen ürün düşük puanlı fişlerde {a} dk, ötekilerde {b} dk bekledi.', { a: fmtNumber(data.wait.low), b: fmtNumber(data.wait.others) })}</Typography>
          </Box>
        )}
        {found && <Typography variant="caption" color="text.secondary">{translate('Birlikte görülmesi nedeni kanıtlamaz; önce buralara bakın.')}</Typography>}
      </Stack>
    </SectionCard>
  );
}
