/**
 * Genel bakıştaki günlük kartlar: bugünün (ya da seçilen günün) satışı, dün
 * ve geçen haftanın aynı günüyle karşılaştırma, şube kırılımı ve personel
 * maliyetinin ciroya oranı. Ne görüneceğini sunucu yetkiye göre süzer:
 * satış izni olmayan ciroyu, ücret izni olmayan maliyeti hiç almaz.
 */
import { Alert, Box, Button, ButtonBase, Card, Grid, Link, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { type ReactNode, useRef, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import type { BranchAttention, DailyOverview as Overview, DayFigures } from '../../api/types';
import { HourlyChart } from '../../components/charts/HourlyChart';
import { ErrorAlert, Loading } from '../../components/common';
import { CurrencyTotals, MixedCurrencyNotice } from '../../components/MixedCurrencyNotice';
import { Meter, StatTile, type Status, StatusBadge } from '../../components/ui';
import { useDs } from '../../design/ds';
import { dayKey, fmtChange, fmtDate, fmtDateTime, fmtDuration, fmtLongDay, fmtMoneyWhole, fmtNumber, fmtPct, timeOf } from '../../lib/format';
import { canCompareLabor } from '../../lib/pano';
import { can } from '../../lib/permissions';
import { useBranches, useBusinesses } from '../../lib/queries';
import { useSharedBranch } from '../../lib/sharedBranch';
import { useAccess, useSession } from '../../lib/session';
import { AttentionList, useToday } from './AttentionList';
import { BranchSelect } from './BranchFilter';
import { MonthCosts } from './MonthCosts';
import { PeriodSales } from './PeriodSales';
import { RevenueWhyButton } from './RevenueWhyButton';
import { TeamSection } from './TeamToday';
import { t as translate } from '../../i18n';

/** Yüzde değişim, bir ondalık; önceki değer sıfırsa hesaplanmaz. */
export function pctChange(current: number, previous: number): number | null {
  if (!previous) return null;
  return Math.round(((current - previous) / Math.abs(previous)) * 1000) / 10;
}

/** Oran gösterimi: "%27,7"; hesaplanamıyorsa tire. */
export function fmtRatio(ratio: number | null | undefined): string {
  if (ratio === null || ratio === undefined) return '–';
  return fmtPct(ratio, 1);
}

/** Bugün seçiliyse karşılaştırma aynı saate kadarki kısımla yapılır. */
export function comparisonOf(o: Overview, which: 'previousDay' | 'lastWeek'): { figures: DayFigures; label: string; full: DayFigures } | null {
  if (!o.sales) return null;
  const full = o.sales.total[which];
  const same = which === 'previousDay' ? o.sales.total.previousDaySameTime : o.sales.total.lastWeekSameTime;
  const name = which === 'previousDay' ? translate('Dün') : translate('Geçen hafta aynı gün');
  if (o.isToday && same) return { figures: same, full, label: translate('{name}, bu saate kadar', { name }) };
  return { figures: full, full, label: name };
}

/** Hedefe göre durum: bugünse bu saatte beklenene, geçmiş günde hedefin kendisine göre. */
export function targetStatus(net: number, target: number, expectedNow: number | null | undefined): { status: Status; label: string } {
  if (expectedNow === null || expectedNow === undefined) {
    return net >= target ? { status: 'ahead', label: translate('Hedef tuttu') } : { status: 'behind', label: translate('Hedefin altında') };
  }
  if (expectedNow <= 0) return { status: 'ontrack', label: translate('Gün başlamadı') };
  const r = net / expectedNow;
  if (r >= 1.05) return { status: 'ahead', label: translate('Önde') };
  if (r >= 0.95) return { status: 'ontrack', label: translate('Yolunda') };
  return { status: 'behind', label: translate('Geride') };
}

/** Karşılaştırma satırı: etiket, tutar ve bugünün ona göre farkı. */
function Compare({ label, value, current, currency }: { label: string; value: number; current: number; currency?: string | null }) {
  const ds = useDs();
  const pct = pctChange(current, value);
  return (
    <Box sx={{ minWidth: 0 }}>
      <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{label}</Typography>
      <Stack direction="row" spacing={1} alignItems="baseline">
        <Typography sx={{ fontSize: 15, fontWeight: 600 }}>{fmtMoneyWhole(value, currency)}</Typography>
        {pct !== null && (
          <Typography component="span" sx={{ fontSize: 12.5, fontWeight: 600, color: pct >= 0 ? ds.good : ds.crit }}>
            {fmtChange(pct)}
          </Typography>
        )}
      </Stack>
    </Box>
  );
}

/** Ana kart: günün cirosu, karşılaştırmalar, hedef ve saatlik grafik. */
function SalesHero({ o, dayLabel, branchId, picked }: { o: Overview; dayLabel: string; branchId: string; /** Gün elle seçildi. */ picked: boolean }) {
  const ds = useDs();
  const day = o.sales!.total.day;
  const prev = comparisonOf(o, 'previousDay')!;
  const week = comparisonOf(o, 'lastWeek')!;
  const weekPct = pctChange(day.net, week.figures.net);
  const t = o.target;
  const st = t ? targetStatus(t.net, t.target, t.expectedNow) : null;
  const hourly = o.sales!.hourly;
  return (
    <Card component="section" aria-label={translate('Ciro')} sx={{ p: { xs: 2.25, sm: 3 }, height: '100%' }}>
      <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={2}>
        <Box>
          <Typography component="h3" sx={{ fontSize: 13, fontWeight: 500, color: 'text.secondary', m: 0 }}>
            {translate('{gun} net ciro', { gun: dayLabel })}
          </Typography>
          <Typography
            component="p"
            sx={(th) => ({ fontFamily: th.typography.h1.fontFamily, fontWeight: 600, fontSize: { xs: 38, sm: 48 }, letterSpacing: '-0.035em', lineHeight: 1.1, mt: 1, mb: 0 })}
          >
            {fmtMoneyWhole(day.net, o.currency)}
          </Typography>
          <Stack direction="row" spacing={0.75} alignItems="baseline" sx={{ mt: 0.75, fontSize: 13 }}>
            {weekPct !== null && (
              <Box component="span" sx={{ color: weekPct >= 0 ? ds.good : ds.crit, fontWeight: 600, whiteSpace: 'nowrap', flexShrink: 0 }}>
                {fmtChange(weekPct)}
              </Box>
            )}
            <Box component="span" sx={{ color: 'text.secondary' }}>
              {weekPct !== null ? (o.isToday ? translate('geçen haftanın aynı saatine göre') : translate('geçen haftanın aynı gününe göre')) : translate('geçen hafta aynı gün satış yoktu')}
              {` · ${translate('{n} fiş', { n: day.receipts })}`}
              {day.returns > 0 && ` · ${translate('iade {tutar}', { tutar: fmtMoneyWhole(day.returns, o.currency) })}`}
              {day.cancelledCount > 0 && ` · ${translate('{n} iptal', { n: day.cancelledCount })}`}
            </Box>
          </Stack>
          {weekPct !== null && weekPct !== 0 && <RevenueWhyButton scope={{ from: o.day, to: o.day, branchId: branchId || undefined, sameTime: o.isToday, open: true, ownDay: !picked }} compare="week" sx={{ marginInlineStart: -1 }} />}
        </Box>
        {st && <StatusBadge status={st.status} label={st.label} />}
      </Stack>

      <Stack direction="row" spacing={{ xs: 2, sm: 4 }} sx={{ mt: 2.5 }}>
        <Compare label={prev.label} value={prev.figures.net} current={day.net} currency={o.currency} />
        <Compare label={week.label} value={week.figures.net} current={day.net} currency={o.currency} />
      </Stack>

      {t && (
        <Box sx={{ mt: 2.5 }} aria-label={translate('Ciro hedefi')} component="section">
          <Stack direction="row" justifyContent="space-between" alignItems="baseline" spacing={1} sx={{ mb: 1 }}>
            <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>{o.isToday ? translate('Bugünün hedefi') : translate('{tarih} hedefi', { tarih: fmtDate(o.day) })}</Typography>
            <Typography sx={{ fontSize: 13 }}>
              {fmtMoneyWhole(t.net, o.currency)} / {fmtMoneyWhole(t.target, o.currency)} · <b>{fmtPct(t.achievement, 0)}</b>
            </Typography>
          </Stack>
          <Meter
            value={t.net}
            max={t.target}
            expected={t.expectedNow && t.target > 0 ? t.expectedNow / t.target : undefined}
            label={translate('Hedefin yüzde {achievement}\'i', { achievement: t.achievement })}
          />
          <Typography sx={{ fontSize: 12, color: 'text.secondary', mt: 0.75 }}>
            {t.expectedNow ? translate('Bu saatte beklenen {tutar}; çizgi o noktayı gösterir.', { tutar: fmtMoneyWhole(t.expectedNow, o.currency) }) : null}
            {t.branches.length < (o.sales?.branches.length ?? 0) && ` ${translate('Yalnızca hedefi olan {n} şubenin cirosu sayıldı.', { n: t.branches.length })}`}
          </Typography>
        </Box>
      )}

      {hourly && (
        <Box sx={{ mt: 3 }}>
          {hourly.day.some(v => v > 0) && <Typography variant="body2" color="text.secondary">
            {translate('En yoğun saat · {saat}', { saat: `${String(hourly.day.indexOf(Math.max(...hourly.day))).padStart(2, '0')}:00` })}
          </Typography>}
          <HourlyChart currency={o.currency} day={hourly.day} lastWeek={hourly.lastWeek} currentHour={hourly.currentHour} dayLabel={dayLabel} />
        </Box>
      )}
    </Card>
  );
}

const attentionLabel = (a: BranchAttention) => {
  if (a.count === 1) return a.critical ? translate('1 kritik uyarı') : translate('1 uyarı');
  return a.critical ? translate('{n} uyarı, {kritik} kritik', { n: a.count, kritik: a.critical }) : translate('{n} uyarı', { n: a.count });
};

interface BoardProps {
  o: Overview;
  /** Yalnız bugün; eski sunucuda yok. */
  attention?: BranchAttention[];
  /** Ana sayfayı o şubeyle açar. */
  /** Şube seçici görünmüyorsa verilmez: seçilen şubeden dönüş olmazdı. */
  onPick?(id: string): void;
}

/** Şube kartı: ciro, önceki güne göre fark, hedef, personel oranı ve bekleyen uyarılar. */
function BranchCard({ o, id, name, attention, onPick }: BoardProps & { id: string; name: string }) {
  const a = attention?.find((b) => b.branchId === id);
  const ds = useDs();
  const s = o.sales?.branches.find((b) => b.id === id);
  const l = o.labor?.branches.find((b) => b.id === id);
  const t = o.target?.branches.find((b) => b.branchId === id);
  const prev = s ? (o.isToday && s.previousDaySameTime ? s.previousDaySameTime : s.previousDay) : null;
  const pct = s && prev ? pctChange(s.day.net, prev.net) : null;
  const st = t ? targetStatus(t.net, t.target, t.expectedNow) : null;
  return (
    <Card component="article" aria-label={name} sx={{ p: 2, height: '100%', position: 'relative', '&:hover': { borderColor: 'text.secondary' } }}>
      <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
        <Typography component="h3" sx={{ fontSize: 14, fontWeight: 600, m: 0, minWidth: 0 }}>
          {/* Dokunma alanı bütün karttır. */}
          {!onPick ? name : <ButtonBase onClick={() => onPick(id)} sx={{ font: 'inherit', textAlign: 'start', overflowWrap: 'anywhere', position: 'static', '&::after': { content: '""', position: 'absolute', inset: 0 }, '&.Mui-focusVisible::after': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: -2 } }}>
            {name}
          </ButtonBase>}
        </Typography>
        {st && <StatusBadge status={st.status} label={st.label} />}
      </Stack>
      {s && (
        <Stack direction="row" spacing={1} alignItems="baseline" sx={{ mt: 1 }}>
          <Typography sx={(th) => ({ fontFamily: th.typography.h1.fontFamily, fontSize: 22, fontWeight: 600, letterSpacing: '-0.02em' })}>
            {fmtMoneyWhole(s.day.net, o.currency)}
          </Typography>
          {pct !== null && <>
            <Typography component="span" sx={{ fontSize: 12.5, fontWeight: 600, color: pct >= 0 ? ds.good : ds.crit }}>
              {fmtChange(pct)}
            </Typography>
            <Typography component="span" sx={{ fontSize: 12, color: 'text.secondary' }}>
              {o.isToday ? translate('düne göre') : translate('önceki güne göre')}
            </Typography>
          </>}
        </Stack>
      )}
      {t && (
        <Box sx={{ mt: 1.25 }}>
          <Meter value={t.net} max={t.target} expected={t.expectedNow && t.target > 0 ? t.expectedNow / t.target : undefined} label={translate('{name} hedefe ilerleme', { name })} height={6} />
          <Typography sx={{ fontSize: 12, color: 'text.secondary', mt: 0.5 }}>
            {translate('Hedefin {oran}\'i · hedef {tutar}', { oran: fmtPct(t.achievement, 0), tutar: fmtMoneyWhole(t.target, o.currency) })}
          </Typography>
        </Box>
      )}
      <Typography sx={{ fontSize: 12, color: 'text.secondary', mt: 1 }}>
        {s && translate('{receipts} fiş', { receipts: s.day.receipts })}
        {l && s && ' · '}
        {l && (o.sales && canCompareLabor(o) ? translate('personel/ciro {oran}', { oran: fmtRatio(l.day.ratio) }) : translate('personel {tutar}', { tutar: fmtMoneyWhole(l.day.cost, o.laborCurrency) }))}
      </Typography>
      {a && <Typography sx={{ fontSize: 12.5, fontWeight: 600, mt: 0.75, color: a.critical ? ds.crit : 'text.primary' }}>{attentionLabel(a)}</Typography>}
    </Card>
  );
}

/** Çok şubede kartlar kalabalıklaşır; 8'den fazlası sade bir tabloya döner. */
const CARD_LIMIT = 8;

function BranchBoard({ o, ...rest }: BoardProps) {
  const all = [...(o.sales?.branches ?? []), ...(o.labor?.branches ?? [])];
  const multiBusiness = new Set(all.map((b) => b.businessId)).size > 1;
  const ids = [...new Set(all.map((b) => b.id))];
  if (ids.length < 2) return null;
  const ref = (id: string) => all.find((b) => b.id === id)!;
  const nameOf = (id: string) => (multiBusiness ? `${ref(id).businessName} · ${ref(id).name}` : ref(id).name);
  // Ciroya göre büyükten küçüğe; ciro yoksa maliyete göre.
  const value = (id: string) => o.sales
    ? o.sales.branches.find((b) => b.id === id)?.day.net ?? 0
    : o.labor?.branches.find((b) => b.id === id)?.day.cost ?? 0;
  const sorted = [...ids].sort((a, b) => value(b) - value(a));
  return (
    <Box component="section" aria-label={translate('Şubelere göre')} sx={{ mt: 3 }}>
      <Typography variant="h6" component="h2" sx={{ mb: 1.5 }}>
        {translate('Şubeler')}
      </Typography>
      {sorted.length <= CARD_LIMIT ? (
        <Grid container spacing={2}>
          {sorted.map((id) => (
            <Grid key={id} size={{ xs: 12, sm: 6, md: 4, lg: 3 }}>
              <BranchCard o={o} id={id} name={nameOf(id)} {...rest} />
            </Grid>
          ))}
        </Grid>
      ) : (
        <BranchTable o={o} ids={sorted} nameOf={nameOf} {...rest} />
      )}
    </Box>
  );
}

function BranchTable({ o, ids, nameOf, attention, onPick }: BoardProps & { ids: string[]; nameOf: (id: string) => string }) {
  const compareLabor = !!o.sales && canCompareLabor(o);
  const targets = new Map((o.target?.branches ?? []).map((t) => [t.branchId, t]));
  return (
    <TableContainer component={Card}>
      <Table size="small" aria-label={translate('Şube tablosu')}>
        <TableHead>
          <TableRow>
            <TableCell>{translate('Şube')}</TableCell>
            {o.sales && <TableCell align="right">{translate('Net ciro')}</TableCell>}
            {o.sales && <TableCell align="right">{o.isToday ? translate('Düne göre (bu saate kadar)') : translate('Önceki güne göre')}</TableCell>}
            {targets.size > 0 && <TableCell>{translate('Hedef')}</TableCell>}
            {o.labor && <TableCell align="right">{compareLabor ? translate('Personel/ciro') : translate('Personel maliyeti')}</TableCell>}
            {attention && <TableCell>{translate('Dikkat isteyenler')}</TableCell>}
          </TableRow>
        </TableHead>
        <TableBody>
          {ids.map((id) => {
            const s = o.sales?.branches.find((b) => b.id === id);
            const l = o.labor?.branches.find((b) => b.id === id);
            const t = targets.get(id);
            const prev = s ? (o.isToday && s.previousDaySameTime ? s.previousDaySameTime : s.previousDay) : null;
            const st = t ? targetStatus(t.net, t.target, t.expectedNow) : null;
            const a = attention?.find((b) => b.branchId === id);
            return (
              <TableRow key={id}>
                <TableCell>{onPick ? <Link component="button" type="button" variant="body2" onClick={() => onPick(id)} sx={{ textAlign: 'start', minHeight: { xs: 44, md: 0 } }}>{nameOf(id)}</Link> : nameOf(id)}</TableCell>
                {o.sales && <TableCell align="right">{s ? fmtMoneyWhole(s.day.net, o.currency) : '–'}</TableCell>}
                {o.sales && <TableCell align="right">{s && prev ? fmtChange(pctChange(s.day.net, prev.net)) : '–'}</TableCell>}
                {targets.size > 0 && (
                  <TableCell>{t && st ? <StatusBadge status={st.status} label={`${st.label} · ${fmtPct(t.achievement, 0)}`} /> : '–'}</TableCell>
                )}
                {o.labor && <TableCell align="right">{l ? (compareLabor ? fmtRatio(l.day.ratio) : fmtMoneyWhole(l.day.cost, o.laborCurrency)) : '–'}</TableCell>}
                {attention && <TableCell>{a ? attentionLabel(a) : '–'}</TableCell>}
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </TableContainer>
  );
}

/** Oranın ne kadar güvenilir olduğunu söyleyen notlar. */
export function laborNotes(labor: NonNullable<Overview['labor']>): string[] {
  const notes: string[] = [];
  const n = labor.missingRates.length;
  if (n > 0) {
    const names = labor.missingRates.slice(0, 3).map((m) => m.personName).join(', ');
    notes.push(n > 3 ? translate('{n} kişinin ücreti girilmemiş ({kisiler} ve diğerleri); onların çalıştığı saatler maliyete katılmadı.', { n, kisiler: names }) : translate('{n} kişinin ücreti girilmemiş ({kisiler}); onların çalıştığı saatler maliyete katılmadı.', { n, kisiler: names }));
  }
  return notes;
}

function useOverview(day: string, branchId: string) {
  const { api, accountId } = useSession();
  const p = new URLSearchParams();
  if (day) p.set('day', day);
  if (branchId) p.set('branchId', branchId);
  const path = `/overview/daily${p.size ? `?${p}` : ''}`;
  return useQuery({
    queryKey: ['overview-daily', accountId, path],
    queryFn: () => api.get<Overview>(path),
    enabled: !!accountId,
    refetchInterval: day ? false : 5 * 60_000,
  });
}

export function DailyOverview() {
  const { data: access } = useAccess();
  const businesses = useBusinesses(can(access, 'BUSINESS_VIEW'));
  const branches = useBranches(can(access, 'BRANCH_VIEW'));
  // Bildirimden gelinirse gün ve şube bağlantıda: /panel?gun=2026-12-10&sube=…
  const [params] = useSearchParams();
  const [day, setDay] = useState(() => (/^\d{4}-\d{2}-\d{2}$/.test(params.get('gun') ?? '') ? params.get('gun')! : ''));
  const [branchId, setBranchId] = useSharedBranch(branches.data);
  const q = useOverview(day, branchId);
  const today = useToday(branchId);
  const top = useRef<HTMLDivElement>(null);
  const pick = (id: string) => {
    setBranchId(id);
    top.current?.scrollIntoView?.({ block: 'start' });
    top.current?.focus({ preventScroll: true });
  };
  const mixedSales = (q.data?.currencies?.length ?? 0) > 1;
  const mixedLabor = (q.data?.laborCurrencies?.length ?? 0) > 1;
  const o = q.data && {
    ...q.data,
    ...(mixedSales && { sales: null, target: null }),
    ...(mixedLabor && { labor: null }),
  };

  const dayLabel = o ? (o.isToday ? translate('Bugün') : fmtDate(o.day)) : '';
  const noSalesYet = o?.sales && !o.sales.lastSaleAt;
  const showAttention = !o || o.isToday;
  const presence = today.data?.presence ?? null;
  const multiBranch = !branchId && (branches.data?.length ?? 0) > 1;

  const tiles: { key: string; node: ReactNode }[] = [];
  if (o?.sales) {
    const d = o.sales.total.day;
    const week = comparisonOf(o, 'lastWeek')!;
    const basketPct = pctChange(d.avgBasket, week.figures.avgBasket);
    tiles.push({
      key: 'receipts',
      node: <StatTile label={translate('Fiş')} value={fmtNumber(d.receipts)} note={translate('geçen hafta {n}', { n: fmtNumber(week.figures.receipts) })} />,
    });
    tiles.push({
      key: 'basket',
      node: (
        <StatTile
          label={translate('Ortalama sepet')}
          value={fmtMoneyWhole(d.avgBasket, o.currency)}
          change={basketPct === null ? undefined : fmtChange(basketPct)}
          trend={basketPct === null ? 'neutral' : basketPct >= 0 ? 'good' : 'bad'}
          note={basketPct === null ? undefined : translate('geçen haftaya göre')}
        />
      ),
    });
  }
  if (o?.labor) {
    const ld = o.labor.total.day;
    tiles.push({
      key: 'labor',
      node: o.sales && canCompareLabor(o) ? (
        <StatTile label={translate('Personel maliyetinin ciroya oranı')} value={fmtRatio(ld.ratio)} note={translate('{fmtMoneyWhole} · {fmtDuration} çalışıldı', { fmtMoneyWhole: fmtMoneyWhole(ld.cost, o.laborCurrency), fmtDuration: fmtDuration(ld.minutes) })} />
      ) : (
        <StatTile
          label={translate('Personel maliyeti')}
          value={fmtMoneyWhole(ld.cost, o.laborCurrency)}
          note={translate('{fmtDuration} çalışıldı · dün {fmtMoneyWhole}', { fmtDuration: fmtDuration(ld.minutes), fmtMoneyWhole: fmtMoneyWhole(o.labor.total.previousDay.cost, o.laborCurrency) })}
        />
      ),
    });
  }
  if (presence && o?.isToday) {
    tiles.push({
      key: 'presence',
      node: (
        <StatTile
          label={translate('Şu an içeride')}
          value={translate('{n} kişi', { n: presence.inside })}
          note={presence.onBreak > 0 ? translate('{n} kişi molada', { n: presence.onBreak }) : translate('molada kimse yok')}
        />
      ),
    });
  }

  return (
    <Box ref={top} tabIndex={-1} sx={{ mb: 4, outline: 'none', scrollMarginTop: 80 }} component="section" aria-label={translate('Günlük özet')}>
      <Stack direction={{ xs: 'column', sm: 'row' }} flexWrap="wrap" gap={1.5} alignItems={{ sm: 'center' }} sx={{ mb: 2 }}>
        <Box sx={{ flex: { sm: '1 1 230px' } }}>
          <Typography variant="h6" component="h2">
            {o ? (o.isToday ? translate('Bugün') : fmtLongDay(o.day + 'T12:00:00')) : translate('Günlük özet')}
          </Typography>
          {o && (
            <Typography variant="body2" color="text.secondary">
              {o.isToday ? translate('Saat {timeOf} itibarıyla, 5 dakikada bir yenilenir', { timeOf: timeOf(o.asOf) }) : translate('Günün kapanmış rakamları')}
            </Typography>
          )}
        </Box>
        {(branches.data?.length ?? 0) > 1 && (
          <Box sx={{ width: { xs: '100%', sm: 220 }, minWidth: 0 }}>
            <BranchSelect fullWidth branches={branches.data!} businesses={businesses.data ?? []} value={branchId} onChange={setBranchId} allLabel={translate('Bütün şubeler')} />
          </Box>
        )}
        <TextField
          type="date"
          label={translate('Gün')}
          sx={{ width: { xs: '100%', sm: 180 } }}
          size="small"
          value={day || o?.day || ''}
          onChange={(e) => setDay(e.target.value)}
          slotProps={{ inputLabel: { shrink: true }, htmlInput: { max: dayKey(new Date()) } }}
        />
      </Stack>
      <ErrorAlert error={q.error} />
      {q.isPending && <Loading label={translate('Günlük özet yükleniyor')} />}
      {o && (
        <>
          {noSalesYet ? (
            <Alert
              severity="info"
              sx={{ mb: 2 }}
              action={
                can(access, 'SALES_MANAGE') && (
                  <Button component={RouterLink} to="/panel/satis-kaynaklari" size="small">
                    {translate('Satış kaynağı ekle')}
                  </Button>
                )
              }
            >
              {translate('Henüz satış verisi gelmedi. Kasanızın satış dosyasını yükleyin ya da kasayı şube anahtarıyla bağlayın; günlük ciro burada görünür.')}
            </Alert>
          ) : null}
          <Grid container spacing={2}>
            {(mixedSales || o.sales) && (
              <Grid size={{ xs: 12, lg: showAttention ? 8 : 12 }}>
                {mixedSales ? (
                  <Card component="section" aria-label={translate('Ciro')} sx={{ p: 2.5 }}>
                    <CurrencyTotals totals={o.currencyTotals} />
                  </Card>
                ) : <SalesHero o={o} dayLabel={dayLabel} branchId={branchId} picked={!!day} />}
              </Grid>
            )}
            {showAttention && (
              <Grid size={{ xs: 12, lg: o.sales || mixedSales ? 4 : 12 }}>
                <AttentionList today={today.data} failed={today.isError} showBranch={multiBranch} />
              </Grid>
            )}
            {mixedLabor && (
              <Grid size={{ xs: 12 }}>
                <Typography variant="subtitle2">{translate('Personel maliyeti')}</Typography>
                <MixedCurrencyNotice currencies={o.laborCurrencies} compact />
              </Grid>
            )}
            {tiles.map((t) => (
              <Grid key={t.key} size={{ xs: tiles.length > 1 ? 6 : 12, md: 12 / Math.min(4, tiles.length) }}>
                {t.node}
              </Grid>
            ))}
          </Grid>
          <BranchBoard o={o} attention={o.isToday ? today.data?.attention.byBranch : undefined} onPick={(branches.data?.length ?? 0) > 1 ? pick : undefined} />
          {o.isToday && <MonthCosts branchId={branchId} />}
          {o.labor &&
            laborNotes(o.labor).map((n) => (
              <Alert
                key={n}
                severity="warning"
                sx={{ mt: 2 }}
                action={
                  can(access, 'PAYROLL_MANAGE') && (
                    <Button component={RouterLink} to="/panel/kisiler" size="small">
                      {translate('Ücret gir')}
                    </Button>
                  )
                }
              >
                {n}
              </Alert>
            ))}
          <TeamSection day={day} branchId={branchId} multiBranch={multiBranch} />
          {o.sales && !noSalesYet && (
            <Box sx={{ mt: 2 }}>
              <PeriodSales day={o.day} branchId={branchId} />
            </Box>
          )}
          <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1.5 }}>
            {translate('Tutarlar KDV dahil, iadeler düşülmüş; günler {saatDilimi} saatine göre.', { saatDilimi: o.timeZone })}
            {o.sales?.lastSaleAt && ` ${translate('Son satış kaydı: {tarih}.', { tarih: fmtDateTime(o.sales.lastSaleAt) })}`}
            {o.labor && ` ${translate('Personel maliyeti giriş-çıkış kayıtlarından ve girilen ücretlerden hesaplanır; aylık ücret saate bölünür.')}`}
            {o.labor && o.labor.total.day.openRecords > 0 && ` ${translate('Hâlâ içeride olan {n} kişinin şu ana kadarki süresi sayıldı.', { n: o.labor.total.day.openRecords })}`}
          </Typography>
        </>
      )}
    </Box>
  );
}
