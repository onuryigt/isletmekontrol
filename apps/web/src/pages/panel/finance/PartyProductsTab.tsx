/**
 * Carinin satış ekranında hesabına yazdırarak aldığı ürünler. Hesabın yarısı
 * cariye yazıldıysa miktar da yarımdır. Sözleşme: docs/sozlesme/cari-adisyon-secimi.md §6
 */
import { Alert, Box, Stack, Typography } from '@mui/material';
import { useState } from 'react';

import { EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { SectionCard } from '../../../components/ui';
import { t, tx } from '../../../i18n';
import { financeQs } from '../../../lib/finance';
import { fmtDate, fmtMoney } from '../../../lib/format';
import { type PartyProduct, useDroppedProducts, usePartyProducts } from '../../../lib/ledger';
import { fmtQty } from '../../../lib/stock';
import { type Column, ResponsiveTable } from '../purchasing/parts';
import { DayField, ExportButtons } from './common';

const KIND_LABEL: Record<Exclude<PartyProduct['kind'], 'PRODUCT'>, string> = {
  SERVICE: tx('Servis ücreti'),
  UNLISTED: tx('Ürünü kayıtlı olmayan satış'),
};

const nameOf = (r: PartyProduct) => r.name ?? t(r.kind === 'SERVICE' ? KIND_LABEL.SERVICE : KIND_LABEL.UNLISTED);

const columns = (): Column<PartyProduct>[] => [
  { id: 'name', header: t('Ürün'), primary: true, cell: (r) => <Typography variant="body2" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{nameOf(r)}</Typography> },
  { id: 'quantity', header: t('Miktar'), align: 'right', cell: (r) => (r.quantity === null ? '–' : fmtQty(r.quantity)) },
  { id: 'amount', header: t('Tutar'), align: 'right', cell: (r) => fmtMoney(r.amount) },
  { id: 'last', header: t('Son alış'), align: 'right', cell: (r) => (r.lastPurchase ? fmtDate(r.lastPurchase) : '–') },
];

/** Cari gelmeye devam ederken almayı bıraktığı ürünler; yoksa görünmez. */
function Dropped({ partyId }: { partyId: string }) {
  const q = useDroppedProducts(partyId, true);
  if (q.error) return <Box sx={{ mb: 2 }}><ErrorAlert error={q.error} onRetry={() => q.refetch()} /></Box>;
  if (!q.data?.items.length) return null;
  return (
    <Box sx={{ mb: 2 }}>
      <SectionCard title={t('Almayı bıraktığı ürünler')} subtitle={t('Son {n} gündeki alışverişlerinden. Gelmeye devam ediyor ama bunları artık almıyor; başka ürüne geçmiş ya da başka yerden alıyor olabilir, kendisine sorun.', { n: q.data.days })}>
        <Stack spacing={1.5}>
          {q.data.items.map((r) => (
            <Box key={r.menuItemId}>
              <Typography fontWeight={600} sx={{ overflowWrap: 'anywhere' }}>{r.name}</Typography>
              <Typography variant="body2" color="text.secondary">
                {t('{of} alışveriş gününün {days} gününde alıyordu, ayda yaklaşık {tutar}. Son alış {gun}; sonraki {since} alışveriş gününde almadı.', { of: r.of, days: r.days, tutar: fmtMoney(r.monthly), gun: fmtDate(r.lastPurchase), since: r.since })}
              </Typography>
            </Box>
          ))}
        </Stack>
      </SectionCard>
    </Box>
  );
}

export function PartyProductsTab({ partyId }: { partyId: string }) {
  const [range, setRange] = useState({ from: '', to: '' });
  const rangeError = range.from && range.to && range.from > range.to ? t('Başlangıç günü bitişten sonra olamaz.') : null;
  const q = usePartyProducts(partyId, range, !rangeError);
  const d = rangeError ? undefined : q.data;
  return (
    <>
      {q.data?.dropped && <Dropped partyId={partyId} />}
      <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap" alignItems="center" sx={{ mb: 2 }}>
        <DayField label={t('Başlangıç')} value={range.from} onChange={(from) => setRange({ ...range, from })} />
        <DayField label={t('Bitiş')} value={range.to} onChange={(to) => setRange({ ...range, to })} />
        <Box sx={{ flex: 1 }} />
        <ExportButtons path={`/finance/parties/${partyId}/pos-products/export${financeQs(range)}`} name="carinin-aldigi-urunler" disabled={!d?.items.length} />
      </Stack>
      {rangeError && <Alert severity="warning">{rangeError}</Alert>}
      {q.isPending && !rangeError && <Loading />}
      <ErrorAlert error={q.error} onRetry={() => q.refetch()} />
      {d &&
        (d.items.length ? (
          <>
            <Typography variant="body2" sx={{ mb: 1 }}>
              {t('Toplam {tutar}', { tutar: fmtMoney(d.total) })}
            </Typography>
            <ResponsiveTable label={t('Aldığı ürünler')} rows={d.items} columns={columns()} rowKey={(r) => `${r.kind}:${r.menuItemId ?? r.name ?? ''}`} />
            <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>
              {t('Hesabın bir kısmı cariye yazıldıysa miktar da o oranda sayılır; iadeler düşülür.')}
            </Typography>
          </>
        ) : (
          <EmptyState title={t('Bu dönemde cariye yazılan satış yok')} text={t('Satış ekranında bu carinin hesabına yazılan ürünler burada görünür.')} />
        ))}
    </>
  );
}
