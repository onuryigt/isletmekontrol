/**
 * Genel bakıştaki günlük kartlar: bugünün (ya da seçilen günün) satışı, dün
 * ve geçen haftanın aynı günüyle karşılaştırma, şube kırılımı ve personel
 * maliyetinin ciroya oranı. Ne görüneceğini sunucu yetkiye göre süzer:
 * satış izni olmayan ciroyu, ücret izni olmayan maliyeti hiç almaz.
 */
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Grid,
  LinearProgress,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import type { DailyOverview as Overview, DayFigures } from '../../api/types';
import { ErrorAlert, Loading } from '../../components/common';
import { dayKey, fmtChange, fmtDate, fmtDateTime, fmtDuration, fmtMoney, timeOf } from '../../lib/format';
import { can } from '../../lib/permissions';
import { useBranches, useBusinesses } from '../../lib/queries';
import { useAccess, useSession } from '../../lib/session';
import { BranchSelect } from './BranchFilter';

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

function Delta({ current, previous }: { current: number; previous: number }) {
  const pct = pctChange(current, previous);
  if (pct === null) return <Chip size="small" label="–" variant="outlined" />;
  return <Chip size="small" color={pct >= 0 ? 'success' : 'error'} variant="outlined" label={fmtChange(pct)} />;
}

function SalesCard({ title, subtitle, figures, compareTo }: { title: string; subtitle: string; figures: DayFigures; compareTo?: number }) {
  return (
    <Card sx={{ height: '100%' }}>
      <CardContent>
        <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
          <Box>
            <Typography variant="body2" color="text.secondary">
              {title}
            </Typography>
            <Typography variant="h5" component="div" sx={{ my: 0.5 }}>
              {fmtMoney(figures.net)}
            </Typography>
          </Box>
          {compareTo !== undefined && <Delta current={compareTo} previous={figures.net} />}
        </Stack>
        <Typography variant="body2" color="text.secondary">
          {figures.receipts} fiş · ortalama sepet {fmtMoney(figures.avgBasket)}
        </Typography>
        <Typography variant="caption" color="text.secondary">
          {subtitle}
          {figures.returns > 0 && ` · iade ${fmtMoney(figures.returns)}`}
          {figures.cancelledCount > 0 && ` · ${figures.cancelledCount} iptal`}
        </Typography>
      </CardContent>
    </Card>
  );
}

function LaborCard({ o }: { o: Overview }) {
  const labor = o.labor!;
  const d = labor.total.day;
  const showRatio = !!o.sales;
  return (
    <Card sx={{ height: '100%' }}>
      <CardContent>
        <Typography variant="body2" color="text.secondary">
          {showRatio ? 'Personel maliyetinin ciroya oranı' : 'Personel maliyeti'}
        </Typography>
        <Typography variant="h5" component="div" sx={{ my: 0.5 }}>
          {showRatio ? fmtRatio(d.ratio) : fmtMoney(d.cost)}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {showRatio && `${fmtMoney(d.cost)} · `}
          {fmtDuration(d.minutes)} çalışıldı
          {d.plannedMinutes > 0 && ` · planlanan ${fmtMoney(d.plannedCost)} (${fmtDuration(d.plannedMinutes)})`}
        </Typography>
        <Typography variant="caption" color="text.secondary" component="div">
          Dün {showRatio ? fmtRatio(labor.total.previousDay.ratio) : fmtMoney(labor.total.previousDay.cost)} · geçen hafta aynı gün{' '}
          {showRatio ? fmtRatio(labor.total.lastWeek.ratio) : fmtMoney(labor.total.lastWeek.cost)}
          {d.openRecords > 0 && ` · ${d.openRecords} kişi hâlâ içeride, şu ana kadar sayıldı`}
        </Typography>
      </CardContent>
    </Card>
  );
}

function BranchTable({ o }: { o: Overview }) {
  const multiBusiness = new Set([...(o.sales?.branches ?? []), ...(o.labor?.branches ?? [])].map((b) => b.businessId)).size > 1;
  const ids = [...new Set([...(o.sales?.branches ?? []).map((b) => b.id), ...(o.labor?.branches ?? []).map((b) => b.id)])];
  if (ids.length < 2) return null;
  const sales = new Map((o.sales?.branches ?? []).map((b) => [b.id, b]));
  const labor = new Map((o.labor?.branches ?? []).map((b) => [b.id, b]));
  const ref = (id: string) => sales.get(id) ?? labor.get(id)!;
  const prevKey = o.isToday && o.sales?.total.previousDaySameTime ? 'previousDaySameTime' : 'previousDay';
  const targets = new Map((o.target?.branches ?? []).map((t) => [t.branchId, t]));
  return (
    <TableContainer component={Card} sx={{ mt: 2 }}>
      <Table size="small" aria-label="Şubelere göre">
        <TableHead>
          <TableRow>
            <TableCell>Şube</TableCell>
            {o.sales && <TableCell align="right">Net ciro</TableCell>}
            {o.sales && <TableCell align="right">Fiş</TableCell>}
            {o.sales && <TableCell align="right">{o.isToday ? 'Düne göre (bu saate kadar)' : 'Önceki güne göre'}</TableCell>}
            {targets.size > 0 && <TableCell align="right">Hedefe göre</TableCell>}
            {o.labor && <TableCell align="right">Personel maliyeti</TableCell>}
            {o.labor && o.sales && <TableCell align="right">Oran</TableCell>}
          </TableRow>
        </TableHead>
        <TableBody>
          {ids.map((id) => {
            const s = sales.get(id);
            const l = labor.get(id);
            const r = ref(id);
            const prev = s ? (s[prevKey as 'previousDay'] ?? s.previousDay) : null;
            return (
              <TableRow key={id}>
                <TableCell>{multiBusiness ? `${r.businessName} · ${r.name}` : r.name}</TableCell>
                {o.sales && <TableCell align="right">{s ? fmtMoney(s.day.net) : '–'}</TableCell>}
                {o.sales && <TableCell align="right">{s ? s.day.receipts : '–'}</TableCell>}
                {o.sales && <TableCell align="right">{s && prev ? fmtChange(pctChange(s.day.net, prev.net)) : '–'}</TableCell>}
                {targets.size > 0 && <TableCell align="right">{targets.has(id) ? `%${targets.get(id)!.achievement.toLocaleString('tr-TR')}` : '–'}</TableCell>}
                {o.labor && <TableCell align="right">{l ? fmtMoney(l.day.cost) : '–'}</TableCell>}
                {o.labor && o.sales && <TableCell align="right">{l ? fmtRatio(l.day.ratio) : '–'}</TableCell>}
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </TableContainer>
  );
}

/** Seçilen günün ciro hedefi ve ne kadarının tutturulduğu. */
function TargetBar({ target, label, branchCount }: { target: NonNullable<Overview['target']>; label: string; branchCount: number }) {
  const met = target.achievement >= 100;
  return (
    <Card sx={{ mt: 2 }} aria-label="Ciro hedefi">
      <CardContent>
        <Stack direction="row" justifyContent="space-between" alignItems="baseline" spacing={1}>
          <Typography variant="body2" color="text.secondary">
            {label}
          </Typography>
          <Typography variant="body2">
            {fmtMoney(target.net)} / {fmtMoney(target.target)} · <b>%{target.achievement.toLocaleString('tr-TR')}</b>
          </Typography>
        </Stack>
        <LinearProgress
          variant="determinate"
          value={Math.max(0, Math.min(100, target.achievement))}
          color={met ? 'success' : 'primary'}
          sx={{ mt: 1, height: 8, borderRadius: 4 }}
          aria-label={`Hedefin yüzde ${target.achievement}'i`}
        />
        {target.branches.length < branchCount && (
          <Typography variant="caption" color="text.secondary">
            Yalnızca hedefi olan {target.branches.length} şubenin cirosu sayıldı.
          </Typography>
        )}
      </CardContent>
    </Card>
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
  const [branchId, setBranchId] = useState(() => (/^[0-9a-f-]{36}$/i.test(params.get('sube') ?? '') ? params.get('sube')! : ''));
  const q = useOverview(day, branchId);
  const o = q.data;

  const dayLabel = o ? (o.isToday ? 'Bugün' : fmtDate(o.day)) : '';
  const prev = o ? comparisonOf(o, 'previousDay') : null;
  const week = o ? comparisonOf(o, 'lastWeek') : null;
  const noSalesYet = o?.sales && !o.sales.lastSaleAt;

  return (
    <Box sx={{ mb: 3 }} component="section" aria-label="Günlük özet">
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }} sx={{ mb: 2 }}>
        <Typography variant="h6" sx={{ flex: 1 }}>
          Günlük özet
        </Typography>
        {(branches.data?.length ?? 0) > 1 && (
          <BranchSelect branches={branches.data!} businesses={businesses.data ?? []} value={branchId} onChange={setBranchId} allLabel="Bütün şubeler" />
        )}
        <TextField
          type="date"
          label="Gün"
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
            <Alert severity="info" sx={{ mb: 2 }} action={can(access, 'SALES_MANAGE') && (
              <Button component={RouterLink} to="/panel/satis-kaynaklari" size="small">
                Satış kaynağı ekle
              </Button>
            )}>
              Henüz satış verisi gelmedi. Kasanızın satış dosyasını yükleyin ya da kasayı şube anahtarıyla bağlayın; günlük ciro burada görünür.
            </Alert>
          ) : null}
          <Grid container spacing={2}>
            {o.sales && prev && week && (
              <>
                <Grid size={{ xs: 12, sm: 6, md: o.labor ? 3 : 4 }}>
                  <SalesCard title={`${dayLabel} net ciro`} subtitle={o.isToday ? `Saat ${timeOf(o.asOf)} itibarıyla` : fmtDate(o.day)} figures={o.sales.total.day} />
                </Grid>
                <Grid size={{ xs: 12, sm: 6, md: o.labor ? 3 : 4 }}>
                  <SalesCard title={prev.label} subtitle={o.isToday ? `Bütün gün ${fmtMoney(prev.full.net)}` : fmtDate(o.previousDay)} figures={prev.figures} compareTo={o.sales.total.day.net} />
                </Grid>
                <Grid size={{ xs: 12, sm: 6, md: o.labor ? 3 : 4 }}>
                  <SalesCard title={week.label} subtitle={o.isToday ? `Bütün gün ${fmtMoney(week.full.net)}` : fmtDate(o.lastWeekDay)} figures={week.figures} compareTo={o.sales.total.day.net} />
                </Grid>
              </>
            )}
            {o.labor && (
              <Grid size={{ xs: 12, sm: 6, md: o.sales ? 3 : 12 }}>
                <LaborCard o={o} />
              </Grid>
            )}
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
          {o.target && <TargetBar target={o.target} label={o.isToday ? 'Bugünün hedefi' : `${fmtDate(o.day)} hedefi`} branchCount={o.sales?.branches.length ?? 0} />}
          <BranchTable o={o} />
          <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1 }}>
            Tutarlar KDV dahil, iadeler düşülmüş; günler {o.timeZone} saatine göre.
            {o.sales?.lastSaleAt && ` Son satış kaydı: ${fmtDateTime(o.sales.lastSaleAt)}.`}
            {o.labor && ' Personel maliyeti giriş-çıkış kayıtlarından ve girilen ücretlerden hesaplanır; aylık ücret saate bölünür.'}
          </Typography>
        </>
      )}
    </Box>
  );
}
