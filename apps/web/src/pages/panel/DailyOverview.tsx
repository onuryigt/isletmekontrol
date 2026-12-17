/**
 * Genel bakıştaki günlük kartlar: bugünün (ya da seçilen günün) satışı, dün
 * ve geçen haftanın aynı günüyle karşılaştırma, şube kırılımı ve personel
 * maliyetinin ciroya oranı. Ne görüneceğini sunucu yetkiye göre süzer:
 * satış izni olmayan ciroyu, ücret izni olmayan maliyeti hiç almaz.
 */
import { Alert, Box, Button, Card, Grid, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import type { DailyOverview as Overview, DayFigures } from '../../api/types';
import { HourlyChart } from '../../components/charts/HourlyChart';
import { ErrorAlert, Loading } from '../../components/common';
import { Meter, StatTile, type Status, StatusBadge } from '../../components/ui';
import { useDs } from '../../design/ds';
import { dayKey, fmtChange, fmtDate, fmtDateTime, fmtDuration, fmtLongDay, fmtMoneyWhole, fmtPct, timeOf } from '../../lib/format';
import { can } from '../../lib/permissions';
import { useBranches, useBusinesses } from '../../lib/queries';
import { useSharedBranch } from '../../lib/sharedBranch';
import { useAccess, useSession } from '../../lib/session';
import { AttentionList, useToday } from './AttentionList';
import { BranchSelect } from './BranchFilter';
import { PeriodSales } from './PeriodSales';
import { TeamSection } from './TeamToday';

/** Yüzde değişim, bir ondalık; önceki değer sıfırsa hesaplanmaz. */
export function pctChange(current: number, previous: number): number | null {
  if (!previous) return null;
  return Math.round(((current - previous) / Math.abs(previous)) * 1000) / 10;
}

/** Oran gösterimi: "%27,7"; hesaplanamıyorsa tire. */
export function fmtRatio(ratio: number | null | undefined): string {
  if (ratio === null || ratio === undefined) return '–';
  return `%${ratio.toLocaleString('tr-TR', { maximumFractionDigits: 1 })}`;
}

/** Bugün seçiliyse karşılaştırma aynı saate kadarki kısımla yapılır. */
export function comparisonOf(o: Overview, which: 'previousDay' | 'lastWeek'): { figures: DayFigures; label: string; full: DayFigures } | null {
  if (!o.sales) return null;
  const full = o.sales.total[which];
  const same = which === 'previousDay' ? o.sales.total.previousDaySameTime : o.sales.total.lastWeekSameTime;
  const name = which === 'previousDay' ? 'Dün' : 'Geçen hafta aynı gün';
  if (o.isToday && same) return { figures: same, full, label: `${name}, bu saate kadar` };
  return { figures: full, full, label: name };
}

/** Hedefe göre durum: bugünse bu saatte beklenene, geçmiş günde hedefin kendisine göre. */
export function targetStatus(net: number, target: number, expectedNow: number | null | undefined): { status: Status; label: string } {
  if (expectedNow === null || expectedNow === undefined) {
    return net >= target ? { status: 'ahead', label: 'Hedef tuttu' } : { status: 'behind', label: 'Hedefin altında' };
  }
  if (expectedNow <= 0) return { status: 'ontrack', label: 'Gün başlamadı' };
  const r = net / expectedNow;
  if (r >= 1.05) return { status: 'ahead', label: 'Önde' };
  if (r >= 0.95) return { status: 'ontrack', label: 'Yolunda' };
  return { status: 'behind', label: 'Geride' };
}

/** Karşılaştırma satırı: etiket, tutar ve bugünün ona göre farkı. */
function Compare({ label, value, current }: { label: string; value: number; current: number }) {
  const ds = useDs();
  const pct = pctChange(current, value);
  return (
    <Box sx={{ minWidth: 0 }}>
      <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{label}</Typography>
      <Stack direction="row" spacing={1} alignItems="baseline">
        <Typography sx={{ fontSize: 15, fontWeight: 600 }}>{fmtMoneyWhole(value)}</Typography>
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
function SalesHero({ o, dayLabel }: { o: Overview; dayLabel: string }) {
  const ds = useDs();
  const day = o.sales!.total.day;
  const prev = comparisonOf(o, 'previousDay')!;
  const week = comparisonOf(o, 'lastWeek')!;
  const weekPct = pctChange(day.net, week.figures.net);
  const t = o.target;
  const st = t ? targetStatus(t.net, t.target, t.expectedNow) : null;
  const hourly = o.sales!.hourly;
  return (
    <Card component="section" aria-label="Ciro" sx={{ p: { xs: 2.25, sm: 3 }, height: '100%' }}>
      <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={2}>
        <Box>
          <Typography component="h3" sx={{ fontSize: 13, fontWeight: 500, color: 'text.secondary', m: 0 }}>
            {`${dayLabel} net ciro`}
          </Typography>
          <Typography
            component="p"
            sx={(th) => ({ fontFamily: th.typography.h1.fontFamily, fontWeight: 600, fontSize: { xs: 38, sm: 48 }, letterSpacing: '-0.035em', lineHeight: 1.1, mt: 1, mb: 0 })}
          >
            {fmtMoneyWhole(day.net)}
          </Typography>
          <Stack direction="row" spacing={0.75} alignItems="baseline" sx={{ mt: 0.75, fontSize: 13 }}>
            {weekPct !== null && (
              <Box component="span" sx={{ color: weekPct >= 0 ? ds.good : ds.crit, fontWeight: 600 }}>
                {fmtChange(weekPct)}
              </Box>
            )}
            <Box component="span" sx={{ color: 'text.secondary' }}>
              {weekPct !== null ? (o.isToday ? 'geçen haftanın aynı saatine göre' : 'geçen haftanın aynı gününe göre') : 'geçen hafta aynı gün satış yoktu'}
              {` · ${day.receipts} fiş`}
              {day.returns > 0 && ` · iade ${fmtMoneyWhole(day.returns)}`}
              {day.cancelledCount > 0 && ` · ${day.cancelledCount} iptal`}
            </Box>
          </Stack>
        </Box>
        {st && <StatusBadge status={st.status} label={st.label} />}
      </Stack>

      <Stack direction="row" spacing={{ xs: 2, sm: 4 }} sx={{ mt: 2.5 }}>
        <Compare label={prev.label} value={prev.figures.net} current={day.net} />
        <Compare label={week.label} value={week.figures.net} current={day.net} />
      </Stack>

      {t && (
        <Box sx={{ mt: 2.5 }} aria-label="Ciro hedefi" component="section">
          <Stack direction="row" justifyContent="space-between" alignItems="baseline" spacing={1} sx={{ mb: 1 }}>
            <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>{o.isToday ? 'Bugünün hedefi' : `${fmtDate(o.day)} hedefi`}</Typography>
            <Typography sx={{ fontSize: 13 }}>
              {fmtMoneyWhole(t.net)} / {fmtMoneyWhole(t.target)} · <b>{fmtPct(t.achievement, 0)}</b>
            </Typography>
          </Stack>
          <Meter
            value={t.net}
            max={t.target}
            expected={t.expectedNow && t.target > 0 ? t.expectedNow / t.target : undefined}
            label={`Hedefin yüzde ${t.achievement}'i`}
          />
          <Typography sx={{ fontSize: 12, color: 'text.secondary', mt: 0.75 }}>
            {t.expectedNow ? `Bu saatte beklenen ${fmtMoneyWhole(t.expectedNow)}; çizgi o noktayı gösterir.` : null}
            {t.branches.length < (o.sales?.branches.length ?? 0) && ` Yalnızca hedefi olan ${t.branches.length} şubenin cirosu sayıldı.`}
          </Typography>
        </Box>
      )}

      {hourly && (
        <Box sx={{ mt: 3 }}>
          {hourly.day.some(v => v > 0) && <Typography variant="body2" color="text.secondary">
            En yoğun saat · {String(hourly.day.indexOf(Math.max(...hourly.day))).padStart(2, '0')}:00
          </Typography>}
          <HourlyChart day={hourly.day} lastWeek={hourly.lastWeek} currentHour={hourly.currentHour} dayLabel={dayLabel} />
        </Box>
      )}
    </Card>
  );
}

/** Şube kartı: ciro, önceki güne göre fark, hedef ve personel oranı. */
function BranchCard({ o, id, name }: { o: Overview; id: string; name: string }) {
  const ds = useDs();
  const s = o.sales?.branches.find((b) => b.id === id);
  const l = o.labor?.branches.find((b) => b.id === id);
  const t = o.target?.branches.find((b) => b.branchId === id);
  const prev = s ? (o.isToday && s.previousDaySameTime ? s.previousDaySameTime : s.previousDay) : null;
  const pct = s && prev ? pctChange(s.day.net, prev.net) : null;
  const st = t ? targetStatus(t.net, t.target, t.expectedNow) : null;
  return (
    <Card component="article" aria-label={name} sx={{ p: 2, height: '100%' }}>
      <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
        <Typography component="h3" sx={{ fontSize: 14, fontWeight: 600, m: 0 }}>
          {name}
        </Typography>
        {st && <StatusBadge status={st.status} label={st.label} />}
      </Stack>
      {s && (
        <Stack direction="row" spacing={1} alignItems="baseline" sx={{ mt: 1 }}>
          <Typography sx={(th) => ({ fontFamily: th.typography.h1.fontFamily, fontSize: 22, fontWeight: 600, letterSpacing: '-0.02em' })}>
            {fmtMoneyWhole(s.day.net)}
          </Typography>
          <Typography component="span" sx={{ fontSize: 12.5, fontWeight: 600, color: pct === null ? 'text.secondary' : pct >= 0 ? ds.good : ds.crit }}>
            {fmtChange(pct)}
          </Typography>
          <Typography component="span" sx={{ fontSize: 12, color: 'text.secondary' }}>
            {o.isToday ? 'düne göre' : 'önceki güne göre'}
          </Typography>
        </Stack>
      )}
      {t && (
        <Box sx={{ mt: 1.25 }}>
          <Meter value={t.net} max={t.target} expected={t.expectedNow && t.target > 0 ? t.expectedNow / t.target : undefined} label={`${name} hedefe ilerleme`} height={6} />
          <Typography sx={{ fontSize: 12, color: 'text.secondary', mt: 0.5 }}>
            Hedefin {fmtPct(t.achievement, 0)}'i · hedef {fmtMoneyWhole(t.target)}
          </Typography>
        </Box>
      )}
      <Typography sx={{ fontSize: 12, color: 'text.secondary', mt: 1 }}>
        {s && `${s.day.receipts} fiş`}
        {l && s && ' · '}
        {l && (o.sales ? `personel/ciro ${fmtRatio(l.day.ratio)}` : `personel ${fmtMoneyWhole(l.day.cost)}`)}
      </Typography>
    </Card>
  );
}

/** Çok şubede kartlar kalabalıklaşır; 8'den fazlası sade bir tabloya döner. */
const CARD_LIMIT = 8;

function BranchBoard({ o }: { o: Overview }) {
  const all = [...(o.sales?.branches ?? []), ...(o.labor?.branches ?? [])];
  const multiBusiness = new Set(all.map((b) => b.businessId)).size > 1;
  const ids = [...new Set(all.map((b) => b.id))];
  if (ids.length < 2) return null;
  const ref = (id: string) => all.find((b) => b.id === id)!;
  const nameOf = (id: string) => (multiBusiness ? `${ref(id).businessName} · ${ref(id).name}` : ref(id).name);
  // Ciroya göre büyükten küçüğe; ciro yoksa maliyete göre.
  const value = (id: string) => o.sales?.branches.find((b) => b.id === id)?.day.net ?? o.labor?.branches.find((b) => b.id === id)?.day.cost ?? 0;
  const sorted = [...ids].sort((a, b) => value(b) - value(a));
  return (
    <Box component="section" aria-label="Şubelere göre" sx={{ mt: 3 }}>
      <Typography variant="h6" component="h2" sx={{ mb: 1.5 }}>
        Şubeler
      </Typography>
      {sorted.length <= CARD_LIMIT ? (
        <Grid container spacing={2}>
          {sorted.map((id) => (
            <Grid key={id} size={{ xs: 12, sm: 6, md: 4, lg: 3 }}>
              <BranchCard o={o} id={id} name={nameOf(id)} />
            </Grid>
          ))}
        </Grid>
      ) : (
        <BranchTable o={o} ids={sorted} nameOf={nameOf} />
      )}
    </Box>
  );
}

function BranchTable({ o, ids, nameOf }: { o: Overview; ids: string[]; nameOf: (id: string) => string }) {
  const targets = new Map((o.target?.branches ?? []).map((t) => [t.branchId, t]));
  return (
    <TableContainer component={Card}>
      <Table size="small" aria-label="Şube tablosu">
        <TableHead>
          <TableRow>
            <TableCell>Şube</TableCell>
            {o.sales && <TableCell align="right">Net ciro</TableCell>}
            {o.sales && <TableCell align="right">{o.isToday ? 'Düne göre (bu saate kadar)' : 'Önceki güne göre'}</TableCell>}
            {targets.size > 0 && <TableCell>Hedef</TableCell>}
            {o.labor && <TableCell align="right">{o.sales ? 'Personel/ciro' : 'Personel maliyeti'}</TableCell>}
          </TableRow>
        </TableHead>
        <TableBody>
          {ids.map((id) => {
            const s = o.sales?.branches.find((b) => b.id === id);
            const l = o.labor?.branches.find((b) => b.id === id);
            const t = targets.get(id);
            const prev = s ? (o.isToday && s.previousDaySameTime ? s.previousDaySameTime : s.previousDay) : null;
            const st = t ? targetStatus(t.net, t.target, t.expectedNow) : null;
            return (
              <TableRow key={id}>
                <TableCell>{nameOf(id)}</TableCell>
                {o.sales && <TableCell align="right">{s ? fmtMoneyWhole(s.day.net) : '–'}</TableCell>}
                {o.sales && <TableCell align="right">{s && prev ? fmtChange(pctChange(s.day.net, prev.net)) : '–'}</TableCell>}
                {targets.size > 0 && (
                  <TableCell>{t && st ? <StatusBadge status={st.status} label={`${st.label} · ${fmtPct(t.achievement, 0)}`} /> : '–'}</TableCell>
                )}
                {o.labor && <TableCell align="right">{l ? (o.sales ? fmtRatio(l.day.ratio) : fmtMoneyWhole(l.day.cost)) : '–'}</TableCell>}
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
    notes.push(`${n} kişinin ücreti girilmemiş (${names}${n > 3 ? ' ve diğerleri' : ''}); onların çalıştığı saatler maliyete katılmadı.`);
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
  const o = q.data;

  const dayLabel = o ? (o.isToday ? 'Bugün' : fmtDate(o.day)) : '';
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
      node: <StatTile label="Fiş" value={d.receipts.toLocaleString('tr-TR')} note={`geçen hafta ${week.figures.receipts.toLocaleString('tr-TR')}`} />,
    });
    tiles.push({
      key: 'basket',
      node: (
        <StatTile
          label="Ortalama sepet"
          value={fmtMoneyWhole(d.avgBasket)}
          change={basketPct === null ? undefined : fmtChange(basketPct)}
          trend={basketPct === null ? 'neutral' : basketPct >= 0 ? 'good' : 'bad'}
          note="geçen haftaya göre"
        />
      ),
    });
  }
  if (o?.labor) {
    const ld = o.labor.total.day;
    tiles.push({
      key: 'labor',
      node: o.sales ? (
        <StatTile label="Personel maliyetinin ciroya oranı" value={fmtRatio(ld.ratio)} note={`${fmtMoneyWhole(ld.cost)} · ${fmtDuration(ld.minutes)} çalışıldı`} />
      ) : (
        <StatTile
          label="Personel maliyeti"
          value={fmtMoneyWhole(ld.cost)}
          note={`${fmtDuration(ld.minutes)} çalışıldı · dün ${fmtMoneyWhole(o.labor.total.previousDay.cost)}`}
        />
      ),
    });
  }
  if (presence && o?.isToday) {
    tiles.push({
      key: 'presence',
      node: (
        <StatTile
          label="Şu an içeride"
          value={`${presence.inside} kişi`}
          note={presence.onBreak > 0 ? `${presence.onBreak} kişi molada` : 'molada kimse yok'}
        />
      ),
    });
  }

  return (
    <Box sx={{ mb: 4 }} component="section" aria-label="Günlük özet">
      <Stack direction={{ xs: 'column', sm: 'row' }} flexWrap="wrap" gap={1.5} alignItems={{ sm: 'center' }} sx={{ mb: 2 }}>
        <Box sx={{ flex: { sm: '1 1 230px' } }}>
          <Typography variant="h6" component="h2">
            {o ? (o.isToday ? 'Bugün' : fmtLongDay(o.day + 'T12:00:00')) : 'Günlük özet'}
          </Typography>
          {o && (
            <Typography variant="body2" color="text.secondary">
              {o.isToday ? `Saat ${timeOf(o.asOf)} itibarıyla, 5 dakikada bir yenilenir` : 'Günün kapanmış rakamları'}
            </Typography>
          )}
        </Box>
        {(branches.data?.length ?? 0) > 1 && (
          <Box sx={{ width: { xs: '100%', sm: 220 }, minWidth: 0 }}>
            <BranchSelect fullWidth branches={branches.data!} businesses={businesses.data ?? []} value={branchId} onChange={setBranchId} allLabel="Bütün şubeler" />
          </Box>
        )}
        <TextField
          type="date"
          label="Gün"
          sx={{ width: { xs: '100%', sm: 180 } }}
          size="small"
          value={day || o?.day || ''}
          onChange={(e) => setDay(e.target.value)}
          slotProps={{ inputLabel: { shrink: true }, htmlInput: { max: dayKey(new Date()) } }}
        />
      </Stack>
      <ErrorAlert error={q.error} />
      {q.isPending && <Loading label="Günlük özet yükleniyor" />}
      {o && (
        <>
          {noSalesYet ? (
            <Alert
              severity="info"
              sx={{ mb: 2 }}
              action={
                can(access, 'SALES_MANAGE') && (
                  <Button component={RouterLink} to="/panel/satis-kaynaklari" size="small">
                    Satış kaynağı ekle
                  </Button>
                )
              }
            >
              Henüz satış verisi gelmedi. Kasanızın satış dosyasını yükleyin ya da kasayı şube anahtarıyla bağlayın; günlük ciro burada görünür.
            </Alert>
          ) : null}
          <Grid container spacing={2}>
            {o.sales && (
              <Grid size={{ xs: 12, lg: showAttention ? 8 : 12 }}>
                <SalesHero o={o} dayLabel={dayLabel} />
              </Grid>
            )}
            {showAttention && (
              <Grid size={{ xs: 12, lg: o.sales ? 4 : 12 }}>
                <AttentionList today={today.data} failed={today.isError} showBranch={multiBranch} />
              </Grid>
            )}
            {tiles.map((t) => (
              <Grid key={t.key} size={{ xs: 12, sm: 6, md: 12 / Math.min(4, tiles.length) }}>
                {t.node}
              </Grid>
            ))}
          </Grid>
          {o.labor &&
            laborNotes(o.labor).map((n) => (
              <Alert
                key={n}
                severity="warning"
                sx={{ mt: 2 }}
                action={
                  can(access, 'PAYROLL_MANAGE') && (
                    <Button component={RouterLink} to="/panel/kisiler" size="small">
                      Ücret gir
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
          <BranchBoard o={o} />
          <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1.5 }}>
            Tutarlar KDV dahil, iadeler düşülmüş; günler {o.timeZone} saatine göre.
            {o.sales?.lastSaleAt && ` Son satış kaydı: ${fmtDateTime(o.sales.lastSaleAt)}.`}
            {o.labor && ' Personel maliyeti giriş-çıkış kayıtlarından ve girilen ücretlerden hesaplanır; aylık ücret saate bölünür.'}
            {o.labor && o.labor.total.day.openRecords > 0 && ` Hâlâ içeride olan ${o.labor.total.day.openRecords} kişinin şu ana kadarki süresi sayıldı.`}
          </Typography>
        </>
      )}
    </Box>
  );
}
