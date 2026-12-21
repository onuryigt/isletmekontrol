/**
 * Pano dağılım kartları: kanal ve ödeme dağılımı, en çok satan ürünler ve
 * açık adisyonlar. Rakamlar derin satış raporlarının uçlarından gelir; kartın
 * "Raporu gör" bağlantısı aynı dönem ve şubeyle o rapora açılır, iki ekran
 * hiçbir zaman farklı sayı göstermez.
 */
import { Box, Grid, Link, Skeleton, Stack, Typography } from '@mui/material';
import { Link as RouterLink } from 'react-router-dom';

import { ErrorAlert } from '../../../components/common';
import { SectionCard } from '../../../components/ui';
import { fmtMoneyWhole } from '../../../lib/format';
import { reportQs, type ReportRow, useSalesReport } from '../../../lib/salesReports';

export interface BreakdownRange {
  from: string;
  to: string;
  branchId?: string;
}

const PALETTE = ['primary.main', 'success.main', 'warning.main', 'info.main', 'secondary.main', 'error.main'];

/** Rapor sorgusu ve rapor sayfasının adresi aynı parametrelerden kurulur. */
export function breakdownQs(r: BreakdownRange, extra: Record<string, string> = {}): string {
  return reportQs({ from: r.from, to: r.to, branchId: r.branchId, ...extra });
}

export function reportHref(slug: string, r: BreakdownRange, extra: Record<string, string> = {}): string {
  return `/panel/satis-raporlari/${slug}?${breakdownQs(r, extra)}`;
}

export interface ShareItem {
  label: string;
  amount: number;
  share: number;
  receipts: number;
}

/** Rapor satırlarını paya göre sıralı ilk N kaleme indirger; kalanı "Diğer" olur. */
export function topShares(rows: ReportRow[], limit = 5): ShareItem[] {
  const items = rows
    .map((r) => ({ label: String(r.label ?? '—'), amount: Number(r.amount) || 0, share: Number(r.share) || 0, receipts: Number(r.receipts ?? r.count) || 0 }))
    .filter((r) => r.amount !== 0)
    .sort((a, b) => b.amount - a.amount);
  if (items.length <= limit) return items;
  const rest = items.slice(limit - 1);
  return [
    ...items.slice(0, limit - 1),
    {
      label: 'Diğer',
      amount: rest.reduce((a, r) => a + r.amount, 0),
      share: Math.round(rest.reduce((a, r) => a + r.share, 0) * 10) / 10,
      receipts: rest.reduce((a, r) => a + r.receipts, 0),
    },
  ];
}

const pctText = (v: number) => `%${v.toLocaleString('tr-TR', { maximumFractionDigits: 1 })}`;

function ReportLink({ to, label }: { to: string; label: string }) {
  return (
    <Link component={RouterLink} to={to} underline="hover" sx={{ fontSize: 14, whiteSpace: 'nowrap' }} aria-label={label}>
      Raporu gör →
    </Link>
  );
}

function CardSkeleton() {
  return (
    <Stack spacing={1} aria-busy="true" aria-label="Yükleniyor">
      <Skeleton variant="rounded" height={10} />
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} variant="text" height={22} />
      ))}
    </Stack>
  );
}

function Empty({ text }: { text: string }) {
  return (
    <Typography variant="body2" color="text.secondary" sx={{ py: 1 }}>
      {text}
    </Typography>
  );
}

/** Tek yatay şerit üzerinde paylar ve altında kalem listesi. */
export function ShareBar({ items, label }: { items: ShareItem[]; label: string }) {
  const total = items.reduce((a, r) => a + Math.max(0, r.amount), 0);
  return (
    <Box>
      <Box role="img" aria-label={`${label}: ${items.map((r) => `${r.label} ${pctText(r.share)}`).join(', ')}`} sx={{ display: 'flex', height: 10, borderRadius: 5, overflow: 'hidden', bgcolor: 'action.hover', mb: 1.5 }}>
        {total > 0 && items.map((r, i) => <Box key={r.label} sx={{ width: `${(Math.max(0, r.amount) / total) * 100}%`, bgcolor: PALETTE[i % PALETTE.length] }} />)}
      </Box>
      <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }}>
        {items.map((r, i) => (
          <Stack component="li" key={r.label} direction="row" alignItems="center" spacing={1} sx={{ py: 0.4, fontSize: 14 }}>
            <Box aria-hidden sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: PALETTE[i % PALETTE.length], flex: 'none' }} />
            <Box sx={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.label}</Box>
            <Box component="span" sx={{ color: 'text.secondary', fontVariantNumeric: 'tabular-nums' }}>
              {pctText(r.share)}
            </Box>
            <Box component="span" sx={{ fontVariantNumeric: 'tabular-nums', minWidth: 88, textAlign: 'right' }}>
              {fmtMoneyWhole(r.amount)}
            </Box>
          </Stack>
        ))}
      </Box>
    </Box>
  );
}

function ShareCard({ title, groupBy, range, empty }: { title: string; groupBy: 'channel' | 'payment'; range: BreakdownRange; empty: string }) {
  const q = useSalesReport('register', breakdownQs(range, { groupBy }));
  const items = q.data ? topShares(q.data.rows) : [];
  return (
    <SectionCard title={title} action={<ReportLink to={reportHref('register', range, { groupBy })} label={`${title}: raporu gör`} />} padding={2}>
      {q.error ? <ErrorAlert error={q.error} onRetry={() => q.refetch()} /> : !q.data ? <CardSkeleton /> : items.length ? <ShareBar items={items} label={title} /> : <Empty text={empty} />}
    </SectionCard>
  );
}

function TopProductsCard({ range }: { range: BreakdownRange }) {
  const q = useSalesReport('sell-counts', breakdownQs(range, { groupBy: 'product' }));
  const rows = (q.data?.rows ?? [])
    .map((r) => ({ label: String(r.label ?? '—'), quantity: Number(r.quantity) || 0, revenue: Number(r.revenue) || 0 }))
    .filter((r) => r.quantity > 0)
    .sort((a, b) => b.quantity - a.quantity || b.revenue - a.revenue)
    .slice(0, 5);
  return (
    <SectionCard title="En çok satanlar" subtitle="Adede göre ilk 5 ürün" action={<ReportLink to={reportHref('sell-counts', range, { groupBy: 'product' })} label="En çok satanlar: raporu gör" />} padding={2}>
      {q.error ? (
        <ErrorAlert error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data ? (
        <CardSkeleton />
      ) : rows.length ? (
        <Box component="ol" sx={{ m: 0, pl: 2.5 }}>
          {rows.map((r) => (
            <Box component="li" key={r.label} sx={{ py: 0.4, fontSize: 14 }}>
              <Stack direction="row" spacing={1}>
                <Box sx={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.label}</Box>
                <Box component="span" sx={{ color: 'text.secondary', fontVariantNumeric: 'tabular-nums' }}>
                  {r.quantity.toLocaleString('tr-TR')} adet
                </Box>
                <Box component="span" sx={{ fontVariantNumeric: 'tabular-nums', minWidth: 88, textAlign: 'right' }}>
                  {fmtMoneyWhole(r.revenue)}
                </Box>
              </Stack>
            </Box>
          ))}
        </Box>
      ) : (
        <Empty text="Bu dönemde satılan ürün yok." />
      )}
    </SectionCard>
  );
}

function OpenChecksCard({ range }: { range: BreakdownRange }) {
  const q = useSalesReport('open-checks', breakdownQs(range));
  const card = (key: string) => q.data?.cards?.find((c) => c.key === key)?.value;
  const count = Number(card('count') ?? q.data?.count ?? 0);
  const total = Number(card('total') ?? 0);
  return (
    <SectionCard title="Açık adisyonlar" subtitle="Henüz kapanmamış; ciroya katılmaz" action={<ReportLink to={reportHref('open-checks', range)} label="Açık adisyonlar: raporu gör" />} padding={2}>
      {q.error ? (
        <ErrorAlert error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data ? (
        <CardSkeleton />
      ) : count ? (
        <Stack direction="row" spacing={3} alignItems="baseline">
          <Box>
            <Typography component="div" sx={{ fontSize: 24, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
              {count.toLocaleString('tr-TR')}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              adisyon
            </Typography>
          </Box>
          <Box>
            <Typography component="div" sx={{ fontSize: 24, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
              {fmtMoneyWhole(total)}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              bekleyen tutar
            </Typography>
          </Box>
        </Stack>
      ) : (
        <Empty text="Bu dönemde açık adisyon yok." />
      )}
    </SectionCard>
  );
}

/** Dört kart; her biri yarım genişlikte, dar ekranda tam genişlikte. */
export function PanoBreakdowns({ range }: { range: BreakdownRange }) {
  return (
    <>
      <Grid size={{ xs: 12, md: 6 }}>
        <ShareCard title="Kanal dağılımı" groupBy="channel" range={range} empty="Bu dönemde satış yok." />
      </Grid>
      <Grid size={{ xs: 12, md: 6 }}>
        <ShareCard title="Ödeme dağılımı" groupBy="payment" range={range} empty="Bu dönemde ödeme kaydı yok." />
      </Grid>
      <Grid size={{ xs: 12, md: 6 }}>
        <TopProductsCard range={range} />
      </Grid>
      <Grid size={{ xs: 12, md: 6 }}>
        <OpenChecksCard range={range} />
      </Grid>
    </>
  );
}
