/**
 * Genel bakışın dönem görünümü (51. aşama). Dönem (bugün, dün, bu hafta,
 * geçen hafta, bu ay, geçen ay ya da özel aralık) ve şube adres çubuğunda
 * durur; bütün kartlar o döneme ve bir önceki eş döneme göre hesaplanır.
 * Kartlar yetkiye göre çıkar: satış izni olmayan ciro kartını, ücret izni
 * olmayan maliyet kartını hiç görmez (sunucu da vermez).
 */
import { Box, Grid, Link, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { type ReactNode, useMemo } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { BarChart } from '../../../components/charts/BarChart';
import { ErrorAlert } from '../../../components/common';
import { CurrencyTotals, MixedCurrencyNotice } from '../../../components/MixedCurrencyNotice';
import { DateRangeField } from '../../../components/table/DateRangeField';
import { useUrlFilters } from '../../../components/table/useUrlFilters';
import { SectionCard, StatTile, type Status, StatusBadge } from '../../../components/ui';
import { useDs } from '../../../design/ds';
import { isDay } from '../../../lib/dateRange';
import { fmtChange, fmtDate, fmtDateTime, fmtDay, fmtDuration, fmtMoneyWhole, fmtPct } from '../../../lib/format';
import { useInvoiceSummary, LEDGER_READERS } from '../../../lib/ledger';
import { moduleOn } from '../../../lib/modules';
import { agoText, canCompareLabor, FRESHNESS_LABEL, type FreshnessState, isMissing, PANO_MAX_DAYS, PANO_PRESETS, type PanoFilter, type PanoPeriod, type PanoPreset, qs, useActivity, usePanoFreshness, usePanoPeriod } from '../../../lib/pano';
import { can, canAny } from '../../../lib/permissions';
import { useBranches, useBusinesses } from '../../../lib/queries';
import { useAccess } from '../../../lib/session';
import { DrawerPulse, MissingRecipes } from '../../pos/drawer/Panel';
import { BranchChanges, BranchDataRows, lateCount, sourceErrors, StockEstimate } from './PanoAttention';
import { PanoBreakdowns } from './PanoBreakdowns';
import { BirthdaysCard, LeavesCard, LiveBadge, RecentEntriesCard, StockPulseRows } from './PanoPeopleCards';
import { useStockOverview } from '../../../lib/stock';
import { BranchSelect } from '../BranchFilter';
import { navFor } from '../PanelLayout';
import { PanoShortcuts } from './PanoShortcuts';
import { MemberBirthdaysCard } from '../loyalty/LoyaltyBirthday';
import { currentLocale, t as translate, tx } from '../../../i18n';

const PRESET_BUTTONS: { key: Exclude<PanoPreset, 'custom'>; label: string }[] = [
  { key: 'today', label: tx('Bugün') },
  { key: 'yesterday', label: tx('Dün') },
  { key: 'thisWeek', label: tx('Bu hafta') },
  { key: 'lastWeek', label: tx('Geçen hafta') },
  { key: 'thisMonth', label: tx('Bu ay') },
  { key: 'lastMonth', label: tx('Geçen ay') },
  { key: 'last7', label: tx('Son 7 gün') },
  { key: 'last30', label: tx('Son 30 gün') },
];
const PRESETS = new Set<string>(PANO_PRESETS);

/** Kısayol ızgarasında sırayla aranan sayfalar (yetki ve modüle göre süzülür). */
export const SHORTCUT_PATHS = [
  '/panel/onaylar',
  '/panel/vardiya',
  '/panel/giris-cikis',
  '/panel/kisiler',
  '/panel/gorevler',
  '/panel/izinler',
  '/panel/puantaj',
  '/panel/satislar',
  '/panel/fisler',
  '/panel/finans/kasa-kapanisi',
  '/panel/finans/faturalar',
  '/panel/stok/durum',
  '/panel/denetimler',
  '/panel/raporlar',
];

const FRESH_TONE: Record<FreshnessState, Status> = { FRESH: 'ahead', LATE: 'behind', STALE: 'critical', NEVER: 'locked', ERROR: 'critical' };

/** Önceki döneme göre fark notu: bugünü içeriyorsa "aynı saate kadar". */
export function comparisonNote(p: PanoPeriod): string {
  const prev = p.period.previous;
  const range = prev.from === prev.to ? fmtDate(prev.from) : `${fmtDate(prev.from)} – ${fmtDate(prev.to)}`;
  return p.sameTimeCompared ? translate('{range}, aynı saate kadar', { range }) : range;
}

function Shortcuts() {
  const { data: access } = useAccess();
  const items = useMemo(() => {
    const visible = new Map(navFor(access).groups.flatMap((g) => g.items).map((i) => [i.to, i]));
    return SHORTCUT_PATHS.flatMap((p) => (visible.has(p) ? [visible.get(p)!] : []));
  }, [access]);
  // rapor3: kişinin kendi rapor kısayolları önce gelir (PanoShortcuts.tsx).
  return <PanoShortcuts fixed={items} />;
}

function TableHeadRow({ cells }: { cells: { label: string; align?: 'right'; hideXs?: boolean }[] }) {
  return (
    <TableHead>
      <TableRow>
        {cells.map((c) => (
          <TableCell key={c.label} align={c.align} sx={c.hideXs ? { display: { xs: 'none', sm: 'table-cell' } } : undefined}>
            {c.label}
          </TableCell>
        ))}
      </TableRow>
    </TableHead>
  );
}

const num = { fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' } as const;

function ChangeCell({ pct, good }: { pct: number | null; good: 'up' | 'down' }) {
  const ds = useDs();
  const color = pct === null || pct === 0 ? ds.ink2 : (pct > 0) === (good === 'up') ? ds.good : ds.crit;
  return (
    <TableCell align="right" sx={{ ...num, color, fontWeight: 500 }}>
      {fmtChange(pct)}
    </TableCell>
  );
}

function SalesCards({ d }: { d: PanoPeriod }) {
  const s = d.sales!;
  const t = s.total;
  const note = translate('önceki döneme göre ({comparisonNote})', { comparisonNote: comparisonNote(d) });
  return (
    <>
      <Grid size={{ xs: 12, md: 6 }}>
        <StatTile size="lg" label={translate('Net satış · {label}', { label: d.period.label })} value={fmtMoneyWhole(t.net, d.currency)} change={fmtChange(t.changePct)} trend={t.changePct === null ? 'neutral' : t.changePct >= 0 ? 'good' : 'bad'} note={note} />
      </Grid>
      <Grid size={{ xs: 6, md: 3 }}>
        <StatTile label={translate('Fiş')} value={t.receipts.toLocaleString(currentLocale())} />
      </Grid>
      <Grid size={{ xs: 6, md: 3 }}>
        <StatTile label={translate('Sepet ortalaması')} value={fmtMoneyWhole(t.avgBasket, d.currency)} />
      </Grid>
      {s.daily.length > 1 && (
        <Grid size={{ xs: 12 }}>
          <SectionCard title={translate('Günlere göre net satış')} subtitle={`${fmtDate(d.period.from)} – ${fmtDate(d.period.to)}`}>
            <BarChart
              title={translate('Günlere göre net satış')}
              axis={(v) => fmtMoneyWhole(v, d.currency)}
              points={s.daily.map((x) => ({
                key: x.day,
                label: String(Number(x.day.slice(8))),
                value: Math.max(0, x.net),
                title: fmtDay(x.day),
                detail: `${fmtMoneyWhole(x.net, d.currency)}${x.previousNet !== null && x.previousDay ? ' · ' + translate('önceki: {tutar} ({gun})', { tutar: fmtMoneyWhole(x.previousNet, d.currency), gun: fmtDay(x.previousDay) }) : ''}`,
              }))}
            />
          </SectionCard>
        </Grid>
      )}
      {s.branches.length > 1 && (
        <Grid size={{ xs: 12, md: 6 }}>
          <SectionCard title={translate('Şubelere göre satış')} padding={2}>
            <TableContainer>
              <Table size="small" aria-label={translate('Şubelere göre satış')}>
                <TableHeadRow cells={[{ label: translate('Şube') }, { label: translate('Net'), align: 'right' }, { label: translate('Fark'), align: 'right' }, { label: translate('Fiş'), align: 'right', hideXs: true }]} />
                <TableBody>
                  {s.branches.map((b) => (
                    <TableRow key={b.id}>
                      <TableCell>{b.name}</TableCell>
                      <TableCell align="right" sx={num}>
                        {fmtMoneyWhole(b.net, d.currency)}
                      </TableCell>
                      <ChangeCell pct={b.changePct} good="up" />
                      <TableCell align="right" sx={{ ...num, display: { xs: 'none', sm: 'table-cell' } }}>
                        {b.receipts.toLocaleString(currentLocale())}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          </SectionCard>
        </Grid>
      )}
    </>
  );
}

function LaborCard({ d }: { d: PanoPeriod }) {
  const l = d.labor!;
  const compareLabor = !!d.sales && canCompareLabor(d);
  return (
    <Grid size={{ xs: 12, md: d.sales && d.sales.branches.length > 1 ? 6 : 12 }}>
      <SectionCard
        title={translate('Personel maliyeti')}
        subtitle={[fmtMoneyWhole(l.total.cost, d.laborCurrency), fmtDuration(l.total.minutes), ...(compareLabor && l.total.ratio !== null ? [translate('cironun {oran}\'i', { oran: fmtPct(l.total.ratio) })] : []), translate('önceki döneme göre {degisim}', { degisim: fmtChange(l.total.changePct) })].join(' · ')}
        action={
          <Link component={RouterLink} to="/panel/personel-maliyeti" underline="hover" sx={{ fontSize: 14, whiteSpace: 'nowrap' }}>
            {translate('Ayrıntı')}
          </Link>
        }
        padding={2}
      >
        {l.branches.length === 0 ? (
          <Typography color="text.secondary">{translate('Bu dönemde çalışma kaydı yok.')}</Typography>
        ) : (
          <TableContainer>
            <Table size="small" aria-label={translate('Şubelere göre personel maliyeti')}>
              <TableHeadRow cells={[{ label: translate('Şube') }, { label: translate('Maliyet'), align: 'right' }, { label: translate('Fark'), align: 'right' }, { label: translate('Ciroya oran'), align: 'right', hideXs: true }]} />
              <TableBody>
                {l.branches.map((b) => (
                  <TableRow key={b.id}>
                    <TableCell>{b.name}</TableCell>
                    <TableCell align="right" sx={num}>
                      {fmtMoneyWhole(b.cost, d.laborCurrency)}
                    </TableCell>
                    <ChangeCell pct={b.changePct} good="down" />
                    <TableCell align="right" sx={{ ...num, display: { xs: 'none', sm: 'table-cell' } }}>
                      {!compareLabor || b.ratio === null ? '–' : fmtPct(b.ratio)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
        {l.missingRates.length > 0 && (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            {translate('{n} kişinin ücreti girilmemiş, maliyete katılmadı: {kisiler}', { n: l.missingRates.length, kisiler: l.missingRates.slice(0, 3).map((m) => m.personName).join(', ') })}
            {l.missingRates.length > 3 ? ` ${translate('ve diğerleri')}` : ''}.
          </Typography>
        )}
      </SectionCard>
    </Grid>
  );
}

function TrendCard({ d }: { d: PanoPeriod }) {
  const t = d.trend!;
  return (
    <Grid size={{ xs: 12 }}>
      <Box data-tour="pano-trend">
        <SectionCard title={translate('Haftalık satış eğilimi')} subtitle={t.sentence}>
          <BarChart
            title={translate('Haftalık net satış')}
            axis={(v) => fmtMoneyWhole(v, d.currency)}
            points={t.weeks.map((w) => ({
              key: w.week,
              label: `${Number(w.week.slice(8))}.${Number(w.week.slice(5, 7))}`,
              value: Math.max(0, w.net),
              title: w.partial ? translate('{tarih} haftası (sürüyor)', { tarih: fmtDate(w.week) }) : translate('{tarih} haftası', { tarih: fmtDate(w.week) }),
              detail: fmtMoneyWhole(w.net, d.currency),
            }))}
          />
        </SectionCard>
      </Box>
    </Grid>
  );
}

function FreshnessCard({ branchId }: { branchId?: string }) {
  const q = usePanoFreshness(branchId);
  const { data: access } = useAccess();
  if (q.error && isMissing(q.error)) return null;
  const f = q.data;
  if (!f || (!f.sources.length && !f.branches?.length)) return null;
  const bad = lateCount(f);
  const errors = sourceErrors(f);
  // İlk altı kaydın dışında kalan hatalar da başta görünsün. Yanıt dizisini değiştirme.
  const sources = errors ? [...f.sources.filter(s => s.state === 'ERROR'), ...f.sources.filter(s => s.state !== 'ERROR')] : f.sources;
  return (
    <SectionCard
      title={translate('Kasa verisi')}
      subtitle={f.branches?.length
        ? [translate('{n} şube · {m} gecikme', { n: f.branchTotal ?? f.branches.length, m: bad }),
            errors ? translate('{n} kaynakta sorun var', { n: errors }) : ''].filter(Boolean).join(' · ')
        : bad ? translate('{n} kaynakta sorun var', { n: bad }) : translate('Bütün kaynaklardan veri geliyor')}
      action={can(access, 'SALES_MANAGE') && (
        <Link component={RouterLink} to="/panel/satis-kaynaklari" underline="hover" sx={{ fontSize: 14, whiteSpace: 'nowrap' }}>
          {translate('Kaynaklar')}
        </Link>
      )}
      padding={2}
    >
      <BranchDataRows f={f}>
        <Stack spacing={1}>
          {sources.slice(0, Math.max(6, errors)).map((s) => (
            <Stack key={s.id} direction="row" spacing={1} alignItems="center" justifyContent="space-between">
              <Box sx={{ minWidth: 0 }}>
                <Typography sx={{ fontSize: 14, overflowWrap: 'anywhere' }}>
                  {s.name}
                  {s.branchName ? ` · ${s.branchName}` : ''}
                </Typography>
                <Typography variant="caption" color="text.secondary" component="p" sx={{ overflowWrap: 'anywhere' }}>
                  {translate('Son veri {zaman}', { zaman: agoText(s.minutesSince) })}
                  {s.error ? ` · ${s.error}` : ''}
                </Typography>
              </Box>
              <StatusBadge status={FRESH_TONE[s.state]} label={translate(FRESHNESS_LABEL[s.state])} />
            </Stack>
          ))}
        </Stack>
      </BranchDataRows>
    </SectionCard>
  );
}

function StockCard({ branchId, filter, range }: { branchId?: string; filter: PanoFilter; range: { from: string; to: string } | null }) {
  const { data: access } = useAccess();
  const stockModule = moduleOn(access, 'STOCK');
  const q = useStockOverview({ branchId });
  // Stok modülü kapalıysa kart gizlenmez: neden boş olduğu ve nereden açılacağı söylenir.
  if (!stockModule)
    return (
      <SectionCard title={translate('Stok nabzı')} padding={2}>
        <Typography variant="body2" color="text.secondary">
          {translate('Stok modülü kapalı. Satış, zayi ve ikramın maliyetini görmek için modülü açın.')}
        </Typography>
        {can(access, 'BUSINESS_UPDATE') && (
          <Link component={RouterLink} to="/panel/ayarlar/moduller" underline="hover" sx={{ fontSize: 14 }}>
            {translate('Modülleri yönet')}
          </Link>
        )}
      </SectionCard>
    );
  if (q.error && isMissing(q.error)) return null;
  const s = q.data;
  if (!s) return null;
  return (
    <SectionCard
      title={translate('Stok nabzı')}
      subtitle={translate('{fmtMoneyWhole} stok değeri · {productCount} ürün', { fmtMoneyWhole: fmtMoneyWhole(s.stockValue), productCount: s.productCount })}
      action={
        <Link component={RouterLink} to={`/panel/stok/durum${qs({ sube: branchId })}`} underline="hover" sx={{ fontSize: 14, whiteSpace: 'nowrap' }}>
          {translate('Stok durumu')}
        </Link>
      }
      padding={2}
    >
      <StockPulseRows filter={filter} range={range} />
      <Stack direction="row" spacing={1} sx={{ mb: 1 }} useFlexGap flexWrap="wrap">
        <StatusBadge status={s.criticalCount ? 'behind' : 'ahead'} label={s.criticalCount ? translate('{criticalCount} ürün kritik seviyede', { criticalCount: s.criticalCount }) : translate('Kritik ürün yok')} />
        {s.wasteWeek.count > 0 && <StatusBadge status="ontrack" label={translate('Bu hafta {count} zayi · {fmtMoneyWhole}', { count: s.wasteWeek.count, fmtMoneyWhole: fmtMoneyWhole(s.wasteWeek.cost) })} />}
      </Stack>
      {can(access, 'POS_REPORTS_VIEW') && <MissingRecipes branchId={branchId}/>}
      {s.critical.slice(0, 4).map((c) => (
        <Box key={`${c.productId}-${c.branchId}`} sx={{ py: 1, borderTop: 1, borderColor: 'divider', overflowWrap: 'anywhere' }}>
          <Stack direction="row" alignItems="baseline" justifyContent="space-between" flexWrap="wrap" useFlexGap gap={0.5} sx={{ fontSize: 14 }}>
            <Link component={RouterLink} to={`/panel/stok/urunler/${c.productId}`} underline="hover" color="text.primary" fontWeight={600}>
              {c.name} <Box component="span" sx={{ color: 'text.secondary', fontWeight: 400 }}>· {c.branchName}</Box>
            </Link>
            <Box component="bdi" sx={{ ...num, color: 'text.secondary' }}>
              {c.quantity.toLocaleString(currentLocale())} / {c.criticalLevel.toLocaleString(currentLocale())} {c.unit}
            </Box>
          </Stack>
          <StockEstimate outlook={c.outlook} unit={c.unit} />
        </Box>
      ))}
    </SectionCard>
  );
}

/**
 * Fatura durumu (ödenecek, tahsil edilecek, vadesi geçmiş, onay bekleyen).
 * Eskiden ayrı "Faturalar" kartıydı ve son faturaları da listeliyordu; aynı
 * faturalar "Son muhasebe kayıtları" kartında da çıktığı için liste oradan,
 * durum şeridi bu kartın başında gösterilir.
 */
function InvoiceSummaryStrip({ branchId }: { branchId?: string }) {
  const summary = useInvoiceSummary({ branchId });
  if (summary.error && isMissing(summary.error)) return null;
  const s = summary.data;
  if (!s) return null;
  return (
    <Box aria-label={translate('Fatura durumu')} role="group" sx={{ mb: 1.5 }}>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 0.75 }}>
        {translate('Ödenecek')}{' '}<Box component="span" sx={num}>{fmtMoneyWhole(s.payable)}</Box>{' · '}{translate('tahsil edilecek')}{' '}<Box component="span" sx={num}>{fmtMoneyWhole(s.receivable)}</Box>
      </Typography>
      <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
        {s.overduePayable.count > 0 && (
          <Link component={RouterLink} to="/panel/finans/faturalar?vade=OVERDUE" underline="none">
            <StatusBadge status="critical" label={translate('{count} vadesi geçmiş · {fmtMoneyWhole}', { count: s.overduePayable.count, fmtMoneyWhole: fmtMoneyWhole(s.overduePayable.amount) })} />
          </Link>
        )}
        {s.awaitingApproval > 0 && (
          <Link component={RouterLink} to="/panel/finans/faturalar?durum=PENDING" underline="none">
            <StatusBadge status="behind" label={translate('{awaitingApproval} onay bekliyor', { awaitingApproval: s.awaitingApproval })} />
          </Link>
        )}
        {s.soonPayable.count > 0 && <StatusBadge status="info" label={translate('{dueSoonDays} gün içinde {count} ödeme', { dueSoonDays: s.dueSoonDays, count: s.soonPayable.count })} />}
      </Stack>
    </Box>
  );
}

function ActivityCard() {
  const q = useActivity({ limit: 8 });
  if (q.error && isMissing(q.error)) return null;
  const items = q.data?.items ?? [];
  if (!q.data) return null;
  return (
    <SectionCard
      title={translate('Durum akışı')}
      action={
        <Link component={RouterLink} to="/panel/akis" underline="hover" sx={{ fontSize: 14, whiteSpace: 'nowrap' }}>
          {translate('Tümü')}
        </Link>
      }
      padding={2}
    >
      {items.length === 0 ? (
        <Typography color="text.secondary">{translate('Son günlerde kayıtlı işlem yok.')}</Typography>
      ) : (
        <Stack spacing={0.75}>
          {items.map((a) => (
            <Box key={a.id} sx={{ fontSize: 14 }}>
              <Box component="span" sx={{ fontWeight: 500 }}>
                {a.actorName}
              </Box>{' '}
              <Box component="span" sx={{ color: 'text.secondary' }}>
                · {a.label}
                {a.subject ? `: ${a.subject}` : ''}
              </Box>
              <Typography variant="caption" color="text.secondary" component="p" sx={num}>
                {fmtDateTime(a.at)}
                {a.branchName ? ` · ${a.branchName}` : ''}
              </Typography>
            </Box>
          ))}
        </Stack>
      )}
    </SectionCard>
  );
}

function Card({ children }: { children: ReactNode }) {
  return <Grid size={{ xs: 12, md: 6 }}>{children}</Grid>;
}

export function PanoSection() {
  const { data: access } = useAccess();
  if (!access?.role.isOwner && !can(access, 'PANO_VIEW')) return null;
  return <PeriodContent />;
}

function PeriodContent() {
  const { data: access } = useAccess();
  const periodAllowed = can(access, 'SALES_VIEW') || can(access, 'PAYROLL_VIEW');
  const { values, set } = useUrlFilters({
    donem: { default: 'today', valid: (v) => PRESETS.has(v) },
    bas: { default: '', valid: isDay },
    bit: { default: '', valid: isDay },
    sube: { default: '' },
  });
  const preset = (values.donem === 'custom' && !(values.bas && values.bit) ? 'today' : values.donem) as PanoPreset;
  const branchId = values.sube || undefined;
  const period = usePanoPeriod({ preset, from: values.bas, to: values.bit, branchId }, periodAllowed);
  const branches = useBranches(can(access, 'BRANCH_VIEW'));
  const businesses = useBusinesses(can(access, 'BUSINESS_VIEW'));
  const mixedSales = (period.data?.currencies?.length ?? 0) > 1;
  const mixedLabor = (period.data?.laborCurrencies?.length ?? 0) > 1;
  const d = period.data && {
    ...period.data,
    ...(mixedSales && { sales: null, trend: null }),
    ...(mixedLabor && { labor: null }),
  };
  const salesOn = moduleOn(access, 'SALES') && can(access, 'SALES_VIEW');
  // Stok modülü kapalıyken de kart ("stok kapalı" notuyla) modülü açabilecek kişiye görünür.
  const stockOn = can(access, 'STOCK_VIEW') || (!moduleOn(access, 'STOCK') && can(access, 'BUSINESS_UPDATE'));
  const ledgerOn = canAny(access, LEDGER_READERS);
  const missing = period.error && isMissing(period.error);
  const range = d ? { from: d.period.from, to: d.period.to } : values.bas && values.bit ? { from: values.bas, to: values.bit } : null;
  const filter: PanoFilter = { preset, from: values.bas, to: values.bit, branchId };
  const multiBranch = !branchId && (branches.data?.length ?? 0) > 1;
  const live = d ? d.period.includesToday : preset === 'today' || preset === 'thisWeek' || preset === 'thisMonth' || preset === 'last7' || preset === 'last30';
  const fresh = usePanoFreshness(branchId, salesOn);
  const errors = fresh.data ? sourceErrors(fresh.data) : 0;
  const lagging = !!fresh.data && lateCount(fresh.data) > 0;

  return (
    <Box component="section" aria-label={translate('Dönem görünümü')} sx={{ mb: 3 }}>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} sx={{ mb: 2 }} data-tour="pano-period" useFlexGap flexWrap="wrap">
        <ToggleButtonGroup
          size="small"
          exclusive
          value={preset === 'custom' ? null : preset}
          onChange={(_, v: string | null) => v && set({ donem: v, bas: null, bit: null })}
          aria-label={translate('Dönem')}
          sx={{ flexWrap: 'wrap' }}
        >
          {PRESET_BUTTONS.map((p) => (
            <ToggleButton key={p.key} value={p.key}>
              {translate(p.label)}
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
        <DateRangeField
          label={translate('Özel aralık')}
          value={range ?? { from: values.bas || new Date().toISOString().slice(0, 10), to: values.bit || new Date().toISOString().slice(0, 10) }}
          presets={['custom']}
          maxDays={PANO_MAX_DAYS}
          onChange={(r) => set({ donem: 'custom', bas: r.from, bit: r.to })}
        />
        {(branches.data?.length ?? 0) > 1 && (
          <Box sx={{ '& .MuiInputBase-root': { height: 36 } }}>
            <BranchSelect branches={branches.data ?? []} businesses={businesses.data ?? []} value={values.sube} onChange={(id) => set({ sube: id })} allLabel={translate('Bütün şubeler')} />
          </Box>
        )}
        <Box sx={{ ml: { md: 'auto' } }}>
          <LiveBadge live={live} lagging={lagging} errors={errors} />
        </Box>
      </Stack>
      {can(access, 'POS_REPORTS_VIEW') && <DrawerPulse branchId={branchId}/>}
      {period.error && !missing && <ErrorAlert error={period.error} onRetry={() => period.refetch()} />}
      <Grid container spacing={2}>
        {mixedSales && d && (
          <Grid size={{ xs: 12 }}>
            <SectionCard title={translate('Net satış · {label}', { label: d.period.label })} padding={2}>
              <CurrencyTotals totals={d.currencyTotals} />
            </SectionCard>
          </Grid>
        )}
        {d?.sales && <SalesCards d={d} />}
        {d?.sales && salesOn && <PanoBreakdowns range={{ from: d.period.from, to: d.period.to, branchId }} compare={{ from: d.period.previous.from, to: d.period.previous.to, complete: !d.period.includesToday }} />}
        {mixedLabor && d && (
          <Grid size={{ xs: 12 }}>
            <Typography variant="subtitle2">{translate('Personel maliyeti')}</Typography>
            <MixedCurrencyNotice currencies={d.laborCurrencies} compact />
          </Grid>
        )}
        {d?.labor && <LaborCard d={d} />}
        {salesOn && d?.trend && d.trend.weeks.some((w) => w.net !== 0) && <TrendCard d={d} />}
        {salesOn && !mixedSales && d?.trend?.movers && (
          <Grid size={{ xs: 12 }}>
            <BranchChanges movers={d.trend.movers} currency={d.currency === undefined ? d.currencies?.[0] : d.currency} />
          </Grid>
        )}
        {salesOn && (
          <Card>
            <FreshnessCard branchId={branchId} />
          </Card>
        )}
        {stockOn && (
          <Card>
            <StockCard branchId={branchId} filter={filter} range={range} />
          </Card>
        )}
        {ledgerOn || canAny(access, ['FINANCE_VIEW', 'FINANCE_MANAGE']) ? (
          <Card>
            <RecentEntriesCard branchId={branchId} multiBranch={multiBranch} summary={ledgerOn ? <InvoiceSummaryStrip branchId={branchId} /> : null} />
          </Card>
        ) : null}
        {can(access, 'LEAVE_APPROVE') && (
          <Card>
            <LeavesCard branchId={branchId} />
          </Card>
        )}
        {can(access, 'PERSONNEL_VIEW') && (
          <Card>
            <BirthdaysCard branchId={branchId} />
          </Card>
        )}
        {moduleOn(access, 'LOYALTY') && can(access, 'LOYALTY_MANAGE') && (
          <Card>
            <MemberBirthdaysCard />
          </Card>
        )}
        <Card>
          <ActivityCard />
        </Card>
        <Shortcuts />
      </Grid>
      {d && (
        <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1 }}>
          {d.period.label}: {fmtDate(d.period.from)}
          {d.period.from !== d.period.to ? ` – ${fmtDate(d.period.to)}` : ''} · {translate('{zaman} itibarıyla', { zaman: fmtDateTime(d.asOf) })}
        </Typography>
      )}
    </Box>
  );
}
