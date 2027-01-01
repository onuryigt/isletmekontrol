/**
 * Genel bakışın dönem görünümü (51. aşama). Dönem (bugün, dün, bu hafta,
 * geçen hafta, bu ay, geçen ay ya da özel aralık) ve şube adres çubuğunda
 * durur; bütün kartlar o döneme ve bir önceki eş döneme göre hesaplanır.
 * Kartlar yetkiye göre çıkar: satış izni olmayan ciro kartını, ücret izni
 * olmayan maliyet kartını hiç görmez (sunucu da vermez).
 */
import { Box, Button, Grid, Link, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { type ReactNode, useMemo, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import { BarChart } from '../../../components/charts/BarChart';
import { ErrorAlert } from '../../../components/common';
import { CurrencyTotals, MixedCurrencyNotice } from '../../../components/MixedCurrencyNotice';
import { useNarrowScreen } from '../../../components/ResponsiveTable';
import { DateRangeField } from '../../../components/table/DateRangeField';
import { useUrlFilters } from '../../../components/table/useUrlFilters';
import { SectionCard, StatTile, type Status, StatusBadge } from '../../../components/ui';
import { useDs } from '../../../design/ds';
import { isDay } from '../../../lib/dateRange';
import { fmtChange, fmtDate, fmtDateTime, fmtDay, fmtDuration, fmtMoneyWhole, fmtPct } from '../../../lib/format';
import { useInvoiceSummary, LEDGER_READERS } from '../../../lib/ledger';
import { moduleOn } from '../../../lib/modules';
import { BranchSignal, indexSignals, SignalTime } from './BranchSignal';
import { type PanoFreshness, agoText, canCompareLabor, FRESHNESS_LABEL, type FreshnessState, isMissing, PANO_MAX_DAYS, PANO_PRESETS, type PanoFilter, type PanoPeriod, type PanoPreset, useActivity, useBranchFreshness, usePanoFreshness, usePanoPeriod } from '../../../lib/pano';
import { can, canAny } from '../../../lib/permissions';
import { useBranches, useBusinesses } from '../../../lib/queries';
import { useAccess } from '../../../lib/session';
import { DrawerPulse, MissingRecipes } from '../../pos/drawer/DrawerPulse';
import { BranchMoversCard } from './BranchMoversCard';
import { PanoBreakdowns } from './PanoBreakdowns';
import { BirthdaysCard, LeavesCard, LiveBadge, RecentEntriesCard, StockPulseRows } from './PanoPeopleCards';
import { useStockOverview } from '../../../lib/stock';
import { BranchSelect } from '../BranchFilter';
import { navFor } from '../PanelLayout';
import { PanoShortcuts } from './PanoShortcuts';
import { MemberBirthdaysCard } from '../loyalty/LoyaltyBirthday';
import { coverageState } from '../stock/criticalCoverage';
import { outlookText } from '../stock/outlook';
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

/** Dönemle değişmez: başlıkta dönem adı yazılmaz. */
function OpenNowTile({ open }: { open: NonNullable<PanoPeriod['openNow']> }) {
  return <StatTile label={translate('Şu an açık masa')} value={open.tables.toLocaleString(currentLocale())} note={translate('Açık adisyon: {n}', { n: open.tickets })} />;
}

/** Dönemin saatlere dağılımı; tek günde günün kendi saatlik grafiği vardır. */
function HoursCard({ d, branchId }: { d: PanoPeriod; branchId?: string }) {
  const hours = d.sales?.hourly;
  if (!hours?.some((h) => h.net !== 0 || h.receipts > 0)) return null;
  const label = (h: number) => `${String(h).padStart(2, '0')}:00`;
  const top = hours.reduce((a, b) => (b.net > a.net ? b : a));
  const qs = new URLSearchParams({ bucket: 'hour', from: d.period.from, to: d.period.to, ...(branchId ? { branchId } : {}) });
  return (
    <Grid size={{ xs: 12 }}>
      <SectionCard
        title={translate('Saatlere göre net satış')}
        subtitle={translate('En yoğun saat · {saat}', { saat: label(top.hour) })}
        action={
          <Link component={RouterLink} to={`/panel/satis-raporlari/matrix?${qs}`} variant="body2" sx={{ fontWeight: 500 }}>
            {translate('Saatlik raporu aç')}
          </Link>
        }
      >
        <BarChart
          title={translate('Saatlere göre net satış')}
          axis={(v) => fmtMoneyWhole(v, d.currency)}
          points={hours.map((h) => ({
            key: String(h.hour),
            label: String(h.hour),
            value: Math.max(0, h.net),
            title: `${label(h.hour)}–${label((h.hour + 1) % 24)}`,
            detail: `${fmtMoneyWhole(h.net, d.currency)} · ${translate('{n} fiş', { n: h.receipts })} · ${translate('önceki dönem: {tutar}', { tutar: fmtMoneyWhole(h.previousNet, d.currency) })}`,
          }))}
        />
      </SectionCard>
    </Grid>
  );
}

function SalesCards({ d, freshness, branchId }: { d: PanoPeriod; freshness?: PanoFreshness; branchId?: string }) {
  const signals = indexSignals(freshness);
  const s = d.sales!;
  const t = s.total;
  const side = d.openNow ? { md: 4, lg: 2 } : { md: 3 };
  const note = translate('önceki döneme göre ({comparisonNote})', { comparisonNote: comparisonNote(d) });
  return (
    <>
      <Grid size={{ xs: 12, md: d.openNow ? 12 : 6, lg: 6 }}>
        <StatTile size="lg" label={translate('Net satış · {label}', { label: d.period.label })} value={fmtMoneyWhole(t.net, d.currency)} change={fmtChange(t.changePct)} trend={t.changePct === null ? 'neutral' : t.changePct >= 0 ? 'good' : 'bad'} note={note} />
      </Grid>
      <Grid size={{ xs: 6, ...side }}>
        <StatTile label={translate('Fiş')} value={t.receipts.toLocaleString(currentLocale())} />
      </Grid>
      <Grid size={{ xs: 6, ...side }}>
        <StatTile label={translate('Sepet ortalaması')} value={fmtMoneyWhole(t.avgBasket, d.currency)} />
      </Grid>
      {d.openNow && (
        <Grid size={{ xs: 12, ...side }}>
          <OpenNowTile open={d.openNow} />
        </Grid>
      )}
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
      {s.daily.length > 1 && <HoursCard d={d} branchId={branchId} />}
      {s.branches.length > 1 && (
        <Grid size={{ xs: 12, md: 6 }}>
          <SectionCard title={translate('Şubelere göre satış')} padding={2}>
            <SignalTime data={freshness} />
            <TableContainer>
              <Table size="small" aria-label={translate('Şubelere göre satış')}>
                <TableHeadRow cells={[{ label: translate('Şube') }, { label: translate('Net'), align: 'right' }, { label: translate('Fark'), align: 'right' }, { label: translate('Fiş'), align: 'right', hideXs: true }]} />
                <TableBody>
                  {s.branches.map((b) => (
                    <TableRow key={b.id}>
                      <TableCell sx={{ minWidth: 150 }}>{b.name}<BranchSignal signals={signals} id={b.id} /></TableCell>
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
  if (q.error && isMissing(q.error)) return null;
  const f = q.data;
  if (!f || !f.sources.length) return null;
  const bad = f.counts.ERROR + f.counts.STALE;
  return (
    <SectionCard
      title={translate('Kasa verisi')}
      subtitle={bad ? translate('{n} kaynakta sorun var', { n: bad }) : translate('Bütün kaynaklardan veri geliyor')}
      action={
        <Link component={RouterLink} to="/panel/satis-kaynaklari" underline="hover" sx={{ fontSize: 14, whiteSpace: 'nowrap' }}>
          {translate('Kaynaklar')}
        </Link>
      }
      padding={2}
    >
      <Stack spacing={1}>
        {f.sources.slice(0, 6).map((s) => (
          <Stack key={s.id} direction="row" spacing={1} alignItems="center" justifyContent="space-between">
            <Box sx={{ minWidth: 0 }}>
              <Typography sx={{ fontSize: 14 }} noWrap>
                {s.name}
                {s.branchName ? ` · ${s.branchName}` : ''}
              </Typography>
              <Typography variant="caption" color="text.secondary" component="p" noWrap title={s.error ?? undefined}>
                {translate('Son veri {zaman}', { zaman: agoText(s.minutesSince) })}
                {s.error ? ` · ${s.error}` : ''}
              </Typography>
            </Box>
            <StatusBadge status={FRESH_TONE[s.state]} label={translate(FRESHNESS_LABEL[s.state])} />
          </Stack>
        ))}
      </Stack>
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
        <Link component={RouterLink} to="/panel/stok/durum" underline="hover" sx={{ fontSize: 14, whiteSpace: 'nowrap' }}>
          {translate('Stok durumu')}
        </Link>
      }
      padding={2}
    >
      <StockPulseRows filter={filter} range={range} />
      <Stack direction="row" spacing={1} sx={{ mb: 1 }} useFlexGap flexWrap="wrap">
        <StatusBadge
          status={s.criticalCount ? 'behind' : coverageState(s) === 'none' ? 'locked' : 'ahead'}
          label={s.criticalCount ? translate('{criticalCount} ürün kritik seviyede', { criticalCount: s.criticalCount }) : coverageState(s) === 'none' ? translate('Kritik seviye girilmemiş') : translate('Kritik ürün yok')}
        />
        {s.wasteWeek.count > 0 && <StatusBadge status="ontrack" label={translate('Bu hafta {count} zayi · {fmtMoneyWhole}', { count: s.wasteWeek.count, fmtMoneyWhole: fmtMoneyWhole(s.wasteWeek.cost) })} />}
      </Stack>
      {can(access, 'POS_REPORTS_VIEW') && <MissingRecipes branchId={branchId}/>}
      {s.critical.slice(0, 4).map((c) => (
        <Box key={`${c.productId}-${c.branchId}`} sx={{ py: 0.5 }}>
          <Stack direction="row" justifyContent="space-between" sx={{ fontSize: 14 }}>
            <Link component={RouterLink} to={`/panel/stok/urunler/${c.productId}`} underline="hover" color="text.primary" noWrap sx={{ minWidth: 0 }}>
              {c.name}
              <Box component="span" sx={{ color: 'text.secondary' }}>
                {' '}
                · {c.branchName}
              </Box>
            </Link>
            <Box component="span" sx={{ ...num, color: 'text.secondary', ml: 1 }}>
              {c.quantity.toLocaleString(currentLocale())} / {c.criticalLevel.toLocaleString(currentLocale())} {c.unit}
            </Box>
          </Stack>
          {c.outlook && <Typography variant="caption" component="p" color="text.secondary">{outlookText(c.outlook, c.unit)}</Typography>}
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
  return <PeriodGate />;
}

const OPEN_KEY = 'ik.panoPeriodOpen';
const readOpen = () => {
  try {
    return localStorage.getItem(OPEN_KEY) === '1';
  } catch {
    return false;
  }
};

/**
 * Telefonda günlük özet zaten üstte durur; dönem görünümü açılana kadar katlıdır, istekleri de gitmez.
 * Açık bırakılırsa bu telefonda açık kalır; adreste dönem ya da şube varsa hep açıktır.
 */
function PeriodGate() {
  const { data: access } = useAccess();
  const phone = useNarrowScreen();
  const [params] = useSearchParams();
  const daily = can(access, 'SALES_VIEW') || can(access, 'PAYROLL_VIEW');
  const asked = ['donem', 'bas', 'bit', 'sube'].some((k) => params.has(k));
  // Bağlantıyla açılan görünüm, dönem "Bugün"e çekilip adres boşalınca katlanmaz.
  const [open, setOpen] = useState(() => asked || readOpen());
  const toggle = (next: boolean) => {
    try {
      localStorage.setItem(OPEN_KEY, next ? '1' : '0');
    } catch {
      // Gizli pencerede hatırlanmaz.
    }
    setOpen(next);
  };
  const folds = phone && daily;
  if (!folds || asked || open) {
    return (
      <>
        {folds && !asked && (
          <Button size="small" onClick={() => toggle(false)} sx={{ minHeight: 44, mb: 1 }}>
            {translate('Dönem görünümünü kapat')}
          </Button>
        )}
        <PeriodContent />
      </>
    );
  }
  return (
    <Box component="section" aria-label={translate('Dönem görünümü')} sx={{ mb: 3 }}>
      <Box data-tour="pano-period" sx={{ mb: 2 }}>
        <SectionCard title={translate('Dönem görünümü')} subtitle={translate('Hafta, ay ya da seçtiğiniz aralık: satış, maliyet, stok, muhasebe kayıtları ve son işlemler.')}>
          <Button variant="outlined" fullWidth onClick={() => toggle(true)} sx={{ minHeight: 44 }}>
            {translate('Dönem görünümünü aç')}
          </Button>
        </SectionCard>
      </Box>
      <Grid container spacing={2}>
        <Shortcuts />
      </Grid>
    </Box>
  );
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
  const salesAllowed = can(access, 'SALES_VIEW');
  const mixedSales = salesAllowed && (period.data?.currencies?.length ?? 0) > 1;
  const mixedLabor = (period.data?.laborCurrencies?.length ?? 0) > 1;
  const d = period.data && {
    ...period.data,
    ...((mixedSales || !salesAllowed) && { sales: null, trend: null }),
    ...(mixedLabor && { labor: null }),
  };
  const salesOn = moduleOn(access, 'SALES') && salesAllowed;
  // Stok modülü kapalıyken de kart ("stok kapalı" notuyla) modülü açabilecek kişiye görünür.
  const stockOn = can(access, 'STOCK_VIEW') || (!moduleOn(access, 'STOCK') && can(access, 'BUSINESS_UPDATE'));
  const ledgerOn = canAny(access, LEDGER_READERS);
  const missing = period.error && isMissing(period.error);
  const range = d ? { from: d.period.from, to: d.period.to } : values.bas && values.bit ? { from: values.bas, to: values.bit } : null;
  const filter: PanoFilter = { preset, from: values.bas, to: values.bit, branchId };
  const multiBranch = !branchId && (branches.data?.length ?? 0) > 1;
  const live = d ? d.period.includesToday : preset === 'today' || preset === 'thisWeek' || preset === 'thisMonth' || preset === 'last7' || preset === 'last30';
  const fresh = usePanoFreshness(branchId, salesOn);
  const shown = salesOn && d?.sales && d.sales.branches.length > 1 ? d.sales.branches.map(b => b.id) : [];
  const signals = useBranchFreshness(shown, branchId);
  const lagging = salesOn && !fresh.error && !!fresh.data && fresh.data.counts.ERROR + fresh.data.counts.STALE > 0;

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
          <LiveBadge live={live} lagging={lagging} />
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
        {d && !d.sales && d.openNow && (
          <Grid size={{ xs: 12, sm: 6, md: 4 }}>
            <OpenNowTile open={d.openNow} />
          </Grid>
        )}
        {d?.sales && <SalesCards branchId={branchId} d={d} freshness={salesOn && !signals.error ? signals.data ?? undefined : undefined} />}
        {d?.sales && salesOn && <PanoBreakdowns range={{ from: d.period.from, to: d.period.to, branchId }} compare={{ from: d.period.previous.from, to: d.period.previous.to, complete: !d.period.includesToday }} />}
        {mixedLabor && d && (
          <Grid size={{ xs: 12 }}>
            <Typography variant="subtitle2">{translate('Personel maliyeti')}</Typography>
            <MixedCurrencyNotice currencies={d.laborCurrencies} compact />
          </Grid>
        )}
        {d?.labor && <LaborCard d={d} />}
        {d?.trend && d.trend.weeks.some((w) => w.net !== 0) && <TrendCard d={d} />}
        {d?.trend?.movers && (
          <Grid size={{ xs: 12 }}>
            <BranchMoversCard movers={d.trend.movers} filter={filter} currency={d.currency} />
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
