import { Box, Stack, Typography } from '@mui/material';
import type { ReactNode } from 'react';

import { SectionCard, StatusBadge, type Status } from '../../../components/ui';
import { currentLocale, t, tx } from '../../../i18n';
import { fmtChange, fmtDate, fmtDateTime, fmtMoney } from '../../../lib/format';
import { agoText, FRESHNESS_LABEL, type BranchFreshness, type BranchMovers, type PanoFreshness } from '../../../lib/pano';
import type { StockOutlook } from '../../../lib/stock';

const summary = { display: 'list-item', minHeight: 44, py: 1.25, lineHeight: '24px', overflowWrap: 'anywhere' as const, cursor: 'pointer', fontSize: 14, fontWeight: 600 };
const row = { py: 1.25, minWidth: 0, overflowWrap: 'anywhere', '& + &': { borderTop: 1, borderColor: 'divider' } } as const;

export function lateCount(f: PanoFreshness) {
  if (f.branches?.length) return f.lateCount ?? f.branches.filter(b => b.late).length;
  return f.sources.filter(s => s.state !== 'FRESH').length;
}

// Bir satış kaynağı birden çok şubeye hizmet edebilir. Hata adedini gecikme sayısına katma.
export function sourceErrors(f: PanoFreshness) {
  return f.sources.filter(s => s.state === 'ERROR').length;
}

function branchStatus(b: BranchFreshness): [Status, string] {
  if (b.state === 'NO_SOURCE') return ['locked', t('Kaynak belirsiz')];
  if (b.state === 'PAUSED') return ['locked', t('Durduruldu')];
  if (b.state === 'ERROR') return ['critical', t(FRESHNESS_LABEL.ERROR)];
  if (b.state === 'NEVER' && b.late) return ['behind', t(FRESHNESS_LABEL.NEVER)];
  if (b.late) return ['behind', t('Gecikmeli')];
  if (b.openNow === false) return ['locked', t('Mesai dışında')];
  // Sessizlik süresinin hesabında kapalı saatleri yalnız sunucu ayıklar.
  if (b.state === 'FRESH') return ['ahead', t(FRESHNESS_LABEL.FRESH)];
  if (b.state === 'NEVER') return ['locked', t(FRESHNESS_LABEL.NEVER)];
  if (b.limitMinutes == null) return ['locked', t('Gecikme uyarısı kapalı')];
  return ['locked', t('Gecikme sınırı aşılmadı')];
}

function BranchRow({ b }: { b: BranchFreshness }) {
  const [tone, label] = branchStatus(b);
  const timing = b.minutesSince != null ? t('Son veri {zaman}', { zaman: agoText(b.minutesSince) })
    : b.lastSaleAt ? `${t('Son satış')} · ${fmtDateTime(b.lastSaleAt)}` : null;
  return (
    <Box sx={row}>
      <Stack direction="row" alignItems="center" justifyContent="space-between" useFlexGap flexWrap="wrap" gap={0.75}>
        <Typography variant="body2" fontWeight={650}>{b.branchName}</Typography>
        <StatusBadge status={tone} label={label} />
      </Stack>
      <Typography variant="caption" color="text.secondary" component="p">
        {[b.businessName, b.sourceName, timing].filter(Boolean).join(' · ')}
      </Typography>
    </Box>
  );
}

export function BranchDataRows({ f, children }: { f: PanoFreshness; children: ReactNode }) {
  const branches = f.branches ?? [];
  if (!branches.length) return <>{children}</>;
  const total = f.branchTotal ?? branches.length;
  return (
    <>
      {branches.slice(0, 4).map(b => <BranchRow key={b.branchId} b={b} />)}
      {branches.length > 4 && (
        <details>
          <Box component="summary" sx={summary}>{t('Diğer şubeler')} ({branches.length - 4})</Box>
          {branches.slice(4).map(b => <BranchRow key={b.branchId} b={b} />)}
        </details>
      )}
      {total > branches.length && <Typography variant="caption" color="text.secondary">{t('{n} şubeden ilk {m} tanesi gösteriliyor', { n: total, m: branches.length })}</Typography>}
      {!!f.sources.length && <details open={sourceErrors(f) > 0}><Box component="summary" sx={summary}>{t('Kaynaklar')}</Box>{children}</details>}
    </>
  );
}

const reasons = {
  NO_USE: tx('Tüketim kaydı yok'),
  SHORT_HISTORY: tx('Tahmin için geçmiş yetersiz'),
  SALES_NOT_DEDUCTED: tx('Bazı satışlar stoktan düşülmedi'),
  PRODUCTION: tx('Üretim hareketi var'),
  TRANSFER: tx('Transfer hareketi var'),
  OUT: tx('Stok bitti'),
};

export function StockEstimate({ outlook: o, unit }: { outlook?: StockOutlook | null; unit: string }) {
  if (!o) return null;
  if (o.state !== 'DAYS') {
    if (!Object.hasOwn(reasons, o.state)) return null;
    return <Typography component="p" variant="caption" color={o.state === 'OUT' || o.state === 'SALES_NOT_DEDUCTED' ? 'error.main' : 'text.secondary'}>{t(reasons[o.state])}</Typography>;
  }
  if (o.daysLeft == null || !Number.isFinite(o.daysLeft) || o.daysLeft < 0) return null;
  const duration = o.daysLeft < 1 ? t('Bir günden az yeter') : t('Yaklaşık {n} gün yeter', { n: o.daysLeft.toLocaleString(currentLocale()) });
  return (
    <Typography component="p" variant="caption" color="text.secondary">
      <Box component="span" sx={{ fontWeight: 650, color: o.daysLeft < 1 ? 'warning.main' : 'text.primary' }}>{duration}</Box>
      {o.dailyUse != null && o.dailyUse > 0 && o.historyDays > 0 && ' · ' + t('Son {n} günde günlük {m} {unit}', { n: o.historyDays, m: o.dailyUse.toLocaleString(currentLocale()), unit })}
    </Typography>
  );
}

const noCompare = {
  NO_SALES_LAST_WEEK: tx('Geçen hafta satış yok'),
  NO_SALES_PREVIOUS_WEEK: tx('Önceki hafta satış yok'),
  NO_POSITIVE_BASE: tx('Önceki net satış sıfır veya negatif'),
  NO_SALES: tx('İki haftada da satış yok'),
};

export function BranchChanges({ movers: m, currency }: { movers: BranchMovers; currency?: string | null }) {
  const dates = m.comparison;
  const compared = (title: string, count: number, rows: BranchMovers['rising']) => (
    <Box sx={{ minWidth: 0 }}>
      <Typography component="h3" variant="subtitle2">{title} ({count})</Typography>
      {rows.map(b => (
        <Box key={b.id} sx={row}>
          <Stack direction="row" gap={1} justifyContent="space-between" alignItems="baseline">
            <Typography variant="body2" fontWeight={650} sx={{ minWidth: 0 }}>{b.name}</Typography>
            <Typography component="bdi" variant="body2" fontWeight={700} sx={{ whiteSpace: 'nowrap', flexShrink: 0, fontVariantNumeric: 'tabular-nums', color: b.changePct > 0 ? 'success.main' : 'error.main' }}>{fmtChange(b.changePct)}</Typography>
          </Stack>
          <Typography component="p" variant="caption" color="text.secondary">
            {b.businessName}
            {currency && <bdi dir="ltr"> · {fmtMoney(b.previousNet, currency)} → {fmtMoney(b.net, currency)}</bdi>}
          </Typography>
        </Box>
      ))}
      {count > rows.length && <Typography variant="caption" color="text.secondary">{t('İlk {n} şube gösteriliyor', { n: rows.length })}</Typography>}
    </Box>
  );
  return (
    <SectionCard title={t('Şubelerde haftalık değişim')} subtitle={
      <bdi dir="ltr">{fmtDate(dates.previousFrom)} – {fmtDate(dates.previousTo)} → {fmtDate(dates.from)} – {fmtDate(dates.to)}</bdi>
    }>
      <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))' } }}>
        {compared(t('Satışı artan'), m.risingCount, m.rising)}
        {compared(t('Satışı düşen'), m.fallingCount, m.falling)}
      </Box>
      {m.unchangedCount > 0 && <Typography variant="body2" color="text.secondary">{t('{n} şubenin satışı değişmedi', { n: m.unchangedCount })}</Typography>}
      {m.notComparedCount > 0 && (
        <details open={!m.risingCount && !m.fallingCount}>
          <Box component="summary" sx={summary}>{t('Karşılaştırılamayan şubeler')} ({m.notComparedCount})</Box>
          {m.notCompared.map(b => (
            <Stack key={b.id} direction={{ xs: 'column', sm: 'row' }} gap={0.5} justifyContent="space-between" sx={row}>
              <Typography variant="body2">{b.name} · {b.businessName}</Typography>
              <Typography variant="body2" color="text.secondary">{Object.hasOwn(noCompare, b.reason) ? t(noCompare[b.reason]) : '—'}</Typography>
            </Stack>
          ))}
          {m.notCompared.length < m.notComparedCount && <Typography variant="caption">{t('İlk {n} şube gösteriliyor', { n: m.notCompared.length })}</Typography>}
        </details>
      )}
    </SectionCard>
  );
}
