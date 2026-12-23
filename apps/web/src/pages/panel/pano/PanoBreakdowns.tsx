/**
 * Pano dağılım kartları: kanal ve ödeme dağılımı, en çok satan ürünler ve
 * açık adisyonlar. Rakamlar derin satış raporlarının uçlarından gelir; kartın
 * "Raporu gör" bağlantısı aynı dönem ve şubeyle o rapora açılır, iki ekran
 * hiçbir zaman farklı sayı göstermez.
 */
import { Box, Grid, Link, Skeleton, Stack, Typography } from '@mui/material';
import { Link as RouterLink } from 'react-router-dom';

import { salesKey, useShownSales } from '../SalesCopies';
import { ErrorAlert } from '../../../components/common';
import { SectionCard } from '../../../components/ui';
import { useDs } from '../../../design/ds';
import { fmtChange, fmtDate, fmtMoneyWhole } from '../../../lib/format';
import { reportQs, type ReportRow, useSalesReport } from '../../../lib/salesReports';
import { currentLocale, t } from '../../../i18n';

export interface BreakdownRange {
  from: string;
  to: string;
  branchId?: string;
  timeZone?: string;
}

/**
 * u-pano: kanal ve ödeme kartlarının kıyas dönemi (panonun "önceki eş dönemi").
 * `complete` yalnız iki dönem de tamamlanmışsa doğrudur: bugünü içeren dönemde
 * önceki dönem tam gün, bu dönem yarım olduğundan tutar farkı yazılmaz, yalnız
 * pay (puan) farkı yazılır.
 */
export interface BreakdownCompare {
  from: string;
  to: string;
  complete: boolean;
}

export interface ShareChange {
  /** Önceki dönemdeki tutar (kuruş); kalem önceki dönemde yoksa 0. */
  previousAmount: number;
  /** Pay farkı (yüzde puanı, bir ondalık). */
  sharePoints: number;
  /** Tutar değişimi (%); önceki dönem sıfırsa ya da dönem tamamlanmamışsa null. */
  amountPct: number | null;
  /** Kalem önceki dönemde hiç yoktu. */
  isNew: boolean;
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
      label: t('Diğer'),
      amount: rest.reduce((a, r) => a + r.amount, 0),
      share: Math.round(rest.reduce((a, r) => a + r.share, 0) * 10) / 10,
      receipts: rest.reduce((a, r) => a + r.receipts, 0),
    },
  ];
}

/**
 * Gösterilen kalemlerin önceki döneme göre değişimi. Kalemler adla eşlenir;
 * "Diğer" önceki dönemde gösterilen adların dışında kalan her şeydir.
 * Pay önceki dönemin toplamına göre yeniden hesaplanır (rapordaki pay
 * yuvarlanmış olduğu için).
 */
export function shareChanges(items: ShareItem[], previousRows: ReportRow[], complete: boolean): Map<string, ShareChange> {
  const prev = new Map<string, number>();
  for (const r of previousRows) {
    const label = String(r.label ?? '—');
    prev.set(label, (prev.get(label) ?? 0) + (Number(r.amount) || 0));
  }
  const prevTotal = [...prev.values()].reduce((a, v) => a + Math.max(0, v), 0);
  const curTotal = items.reduce((a, r) => a + Math.max(0, r.amount), 0);
  const named = new Set(items.map((r) => r.label));
  const out = new Map<string, ShareChange>();
  for (const it of items) {
    const before =
      it.label === 'Diğer' && !prev.has('Diğer') ? [...prev.entries()].filter(([k]) => !named.has(k)).reduce((a, [, v]) => a + v, 0) : (prev.get(it.label) ?? 0);
    const curShare = curTotal > 0 ? (Math.max(0, it.amount) / curTotal) * 100 : 0;
    const prevShare = prevTotal > 0 ? (Math.max(0, before) / prevTotal) * 100 : 0;
    out.set(it.label, {
      previousAmount: before,
      sharePoints: Math.round((curShare - prevShare) * 10) / 10,
      amountPct: complete && before > 0 ? Math.round(((it.amount - before) / before) * 1000) / 10 : null,
      isNew: before === 0 && prevTotal > 0,
    });
  }
  return out;
}

/** "+4,2 puan" / "−1 puan" / "aynı". */
export function pointsText(v: number): string {
  if (v === 0) return t('aynı');
  return `${v > 0 ? '+' : '−'}${Math.abs(v).toLocaleString(currentLocale(), { maximumFractionDigits: 1 })} puan`;
}

const pctText = (v: number) => `%${v.toLocaleString(currentLocale(), { maximumFractionDigits: 1 })}`;

function ReportLink({ to, label }: { to: string; label: string }) {
  return (
    <Link component={RouterLink} to={to} underline="hover" sx={{ fontSize: 14, whiteSpace: 'nowrap' }} aria-label={label}>
      {t('Raporu gör →')}
    </Link>
  );
}

function CardSkeleton() {
  return (
    <Stack spacing={1} aria-busy="true" aria-label={t('Yükleniyor')}>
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
export function ShareBar({ items, label, changes, currency }: { currency?: string | null; items: ShareItem[]; label: string; changes?: Map<string, ShareChange> }) {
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
            {changes?.has(r.label) && <ChangeText currency={currency} c={changes.get(r.label)!} />}
            <Box component="span" sx={{ fontVariantNumeric: 'tabular-nums', minWidth: 88, textAlign: 'right' }}>
              {fmtMoneyWhole(r.amount, currency)}
            </Box>
          </Stack>
        ))}
      </Box>
    </Box>
  );
}

/** Kalemin yanındaki kıyas: pay farkı (puan) ve tamamlanmış dönemde tutar değişimi; renk yalnız yön için. */
function ChangeText({ c, currency }: { c: ShareChange; currency?: string | null }) {
  const ds = useDs();
  const text = c.isNew ? 'yeni' : c.amountPct !== null ? `${fmtChange(c.amountPct)} · ${pointsText(c.sharePoints)}` : pointsText(c.sharePoints);
  const dir = c.isNew ? 1 : c.amountPct ?? c.sharePoints;
  const color = dir === 0 ? ds.ink3 : dir > 0 ? ds.good : ds.crit;
  return (
    <Box
      component="span"
      title={t('Önceki dönem: {fmtMoneyWhole}', { fmtMoneyWhole: fmtMoneyWhole(c.previousAmount, currency) })}
      aria-label={t('önceki döneme göre {text}, önceki dönem {fmtMoneyWhole}', { text, fmtMoneyWhole: fmtMoneyWhole(c.previousAmount, currency) })}
      sx={{ color, fontSize: 12.5, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', display: { xs: 'none', sm: 'inline' } }}
    >
      {text}
    </Box>
  );
}

function ShareCard({ title, groupBy, range, compare, empty }: { title: string; groupBy: 'channel' | 'payment'; range: BreakdownRange; compare?: BreakdownCompare; empty: string }) {
  const q = useSalesReport('register', breakdownQs(range, { groupBy }));
  const prevQs = compare ? breakdownQs({ from: compare.from, to: compare.to, branchId: range.branchId }, { groupBy }) : '';
  const p = useSalesReport('register', prevQs, !!compare);
  const items = q.data ? topShares(q.data.rows) : [];
  useShownSales('payments', groupBy === 'payment' && !q.error && !q.isPlaceholderData && q.data
    ? salesKey(range, q.data.currency, items.map(x => [x.label, x.amount, x.share]))
    : null);
  // Kıyas gelmezse ya da hata verirse kart kıyassız çizilir; asıl sayılar beklemez.
  const changes = compare && !p.error && !p.isPlaceholderData && p.data && p.data.currency === q.data?.currency ? shareChanges(items, p.data.rows, compare.complete) : undefined;
  const subtitle = compare && !p.error && !p.isPlaceholderData && p.data && p.data.currency === q.data?.currency ? t('Önceki dönem {aralik}', { aralik: compare.from !== compare.to ? `${fmtDate(compare.from)} – ${fmtDate(compare.to)}` : fmtDate(compare.from) }) + (compare.complete ? '' : ` · ${t('pay farkı')}`) : undefined;
  return (
    <SectionCard title={title} subtitle={subtitle} action={<ReportLink to={reportHref('register', range, { groupBy })} label={t('{title}: raporu gör', { title })} />} padding={2}>
      {q.error ? <ErrorAlert error={q.error} onRetry={() => q.refetch()} /> : !q.data || q.isPlaceholderData ? <CardSkeleton /> : items.length ? <ShareBar currency={q.data.currency} items={items} label={title} changes={changes} /> : <Empty text={empty} />}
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
  useShownSales('products', !q.error && !q.isPlaceholderData && q.data
    ? salesKey(range, q.data.currency, rows.map(x => [x.label, x.quantity, x.revenue]))
    : null);
  return (
    <SectionCard title={t('En çok satanlar')} subtitle={t('Adede göre ilk 5 ürün')} action={<ReportLink to={reportHref('sell-counts', range, { groupBy: 'product' })} label={t('En çok satanlar: raporu gör')} />} padding={2}>
      {q.error ? (
        <ErrorAlert error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data || q.isPlaceholderData ? (
        <CardSkeleton />
      ) : rows.length ? (
        <Box component="ol" sx={{ m: 0, pl: 2.5 }}>
          {rows.map((r) => (
            <Box component="li" key={r.label} sx={{ py: 0.4, fontSize: 14 }}>
              <Stack direction="row" spacing={1}>
                <Box sx={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.label}</Box>
                <Box component="span" sx={{ color: 'text.secondary', fontVariantNumeric: 'tabular-nums' }}>
                  {t('{n} adet', { n: r.quantity.toLocaleString(currentLocale()) })}
                </Box>
                <Box component="span" sx={{ fontVariantNumeric: 'tabular-nums', minWidth: 88, textAlign: 'right' }}>
                  {fmtMoneyWhole(r.revenue, q.data?.currency)}
                </Box>
              </Stack>
            </Box>
          ))}
        </Box>
      ) : (
        <Empty text={t('Bu dönemde satılan ürün yok.')} />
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
    <SectionCard title={t('Açık adisyonlar')} subtitle={t('Henüz kapanmamış; ciroya katılmaz')} action={<ReportLink to={reportHref('open-checks', range)} label={t('Açık adisyonlar: raporu gör')} />} padding={2}>
      {q.error ? (
        <ErrorAlert error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data || q.isPlaceholderData ? (
        <CardSkeleton />
      ) : count ? (
        <Stack direction="row" spacing={3} alignItems="baseline">
          <Box>
            <Typography component="div" sx={{ fontSize: 24, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
              {count.toLocaleString(currentLocale())}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {t('adisyon')}
            </Typography>
          </Box>
          <Box>
            <Typography component="div" sx={{ fontSize: 24, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
              {fmtMoneyWhole(total, q.data.currency)}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {t('bekleyen tutar')}
            </Typography>
          </Box>
        </Stack>
      ) : (
        <Empty text={t('Bu dönemde açık adisyon yok.')} />
      )}
    </SectionCard>
  );
}

/** Dört kart; her biri yarım genişlikte, dar ekranda tam genişlikte. */
export function PanoBreakdowns({ range, compare }: { range: BreakdownRange; compare?: BreakdownCompare }) {
  return (
    <>
      <Grid size={{ xs: 12, md: 6 }}>
        <ShareCard title={t('Kanal dağılımı')} groupBy="channel" range={range} compare={compare} empty={t('Bu dönemde satış yok.')} />
      </Grid>
      <Grid size={{ xs: 12, md: 6 }}>
        <ShareCard title={t('Ödeme dağılımı')} groupBy="payment" range={range} compare={compare} empty={t('Bu dönemde ödeme kaydı yok.')} />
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
