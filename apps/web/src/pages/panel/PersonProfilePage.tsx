/**
 * Personel kartının ay görünümü: bir kişinin seçilen aydaki mesaisi,
 * dakikliği, izinleri, ücreti ve maliyeti, satışı ve görevleri. Her bölüm
 * yetkiye göre gelir; görülemeyen bölüm hiç çizilmez.
 *
 * Kartın kabuğu (künye ve sekmeler) `person/PersonDetailPage.tsx` içindedir;
 * bu görünüm kartın "Genel görünüm" sekmesinde çizilir.
 */
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import PaymentsIcon from '@mui/icons-material/PaymentsOutlined';
import { Box, Button, Chip, Grid, IconButton, Stack, Tooltip, Typography } from '@mui/material';
import { type ReactNode, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import type { LeaveType, MemberProfile, ProfileDay, ProfileDayStatus, ProfileRate } from '../../api/types';
import { ErrorAlert, Loading } from '../../components/common';
import { SectionCard, StatTile, StatusBadge, type Status } from '../../components/ui';
import { useDs } from '../../design/ds';
import { fmtDate, fmtDuration, fmtMoney, fmtMoneyWhole, fmtNumber, fmtPct, LEAVE_STATUS, LEAVE_TYPE_LABEL, timeOf } from '../../lib/format';
import { can } from '../../lib/permissions';
import { useMemberProfile } from '../../lib/queries';
import { useAccess } from '../../lib/session';
import { hoursText } from './personShared';
import { Row, SimpleTable } from './SalesInsights';
import { WageDialog } from './WageDialog';
import { dateFormat, t as translate, tx, signMark } from '../../i18n';

// Biçimleyiciler etkin dile göre her çağrıda kurulur (dil değişimini görsün).
const monthFmt = { format: (d: Date) => dateFormat({ month: 'long', year: 'numeric', timeZone: 'UTC' }).format(d) };
const shortMonthFmt = { format: (d: Date) => dateFormat({ month: 'short', timeZone: 'UTC' }).format(d) };
const dayFmt = { format: (d: Date) => dateFormat({ day: 'numeric', month: 'long', weekday: 'long', timeZone: 'UTC' }).format(d) };
const shiftDayFmt = { format: (d: Date) => dateFormat({ day: 'numeric', month: 'short', weekday: 'short' }).format(d) };

export const monthLabel = (month: string) => monthFmt.format(new Date(`${month}-01T00:00:00Z`));

export function shiftMonth(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
}

/** Ekipte geçen süre: "3 aydır", "1 yıl 2 aydır", "bu ay katıldı". */
export function tenureText(since: string, today: string): string {
  const s = new Date(since);
  const t = new Date(`${today}T12:00:00Z`);
  const months = (t.getUTCFullYear() - s.getUTCFullYear()) * 12 + (t.getUTCMonth() - s.getUTCMonth()) - (t.getUTCDate() < s.getUTCDate() ? 1 : 0);
  if (months <= 0) return translate('Bu ay katıldı');
  const y = Math.floor(months / 12);
  const m = months % 12;
  if (y && m) return translate('{y} yıl {m} aydır ekipte', { y, m });
  if (y) return translate('{y} yıldır ekipte', { y });
  return translate('{m} aydır ekipte', { m });
}

export const DAY_STATUS: Record<ProfileDayStatus, { label: string; tone: Status | null }> = {
  ON_TIME: { label: tx('Zamanında'), tone: 'ahead' },
  LATE: { label: tx('Geç geldi'), tone: 'behind' },
  ABSENT: { label: tx('Gelmedi'), tone: 'critical' },
  LEAVE: { label: tx('İzinli'), tone: 'info' },
  PLANNED: { label: tx('Vardiyası var'), tone: 'ontrack' },
  EXTRA: { label: tx('Vardiyasız çalıştı'), tone: 'ontrack' },
  NONE: { label: tx('Kayıt yok'), tone: null },
};

function rateLine(r: ProfileRate): string {
  if (r.payType === 'HOURLY') return translate('Saatlik {tutar}', { tutar: fmtMoney(r.amount) });
  return translate('Aylık {tutar} · ayda {saat} saat', { tutar: fmtMoney(r.amount), saat: r.monthlyHours });
}

// ---------------------------------------------------------------------------
// Ay takvimi
// ---------------------------------------------------------------------------

function dayAria(d: ProfileDay): string {
  const parts = [fmtLong(d.date), translate(DAY_STATUS[d.status].label)];
  if (d.leaveType) parts.push(translate(LEAVE_TYPE_LABEL[d.leaveType]));
  if (d.lateMinutes) parts.push(translate('{n} dk geç', { n: d.lateMinutes }));
  if (d.earlyLeaveMinutes) parts.push(translate('{n} dk erken çıktı', { n: d.earlyLeaveMinutes }));
  if (d.workedMinutes) parts.push(translate('{sure} çalıştı', { sure: fmtDuration(d.workedMinutes) }));
  if (d.plannedMinutes) parts.push(translate('{sure} planlı', { sure: fmtDuration(d.plannedMinutes) }));
  if (d.missingClockOut) parts.push(translate('çıkış eksik'));
  return parts.join(', ');
}

const fmtLong = (day: string) => dayFmt.format(new Date(`${day}T00:00:00Z`));

export function MonthCalendar({ days, today }: { days: ProfileDay[]; today: string }) {
  const ds = useDs();
  const tone: Record<ProfileDayStatus, { bg: string; fg: string; border: string }> = {
    ON_TIME: { bg: ds.goodSoft, fg: ds.good, border: 'transparent' },
    LATE: { bg: ds.warnSoft, fg: ds.warn, border: 'transparent' },
    ABSENT: { bg: ds.critSoft, fg: ds.crit, border: 'transparent' },
    LEAVE: { bg: ds.accentSoft, fg: ds.accent, border: 'transparent' },
    PLANNED: { bg: 'transparent', fg: ds.ink2, border: ds.line2 },
    EXTRA: { bg: ds.surface2, fg: ds.ink2, border: ds.line },
    NONE: { bg: 'transparent', fg: ds.ink3, border: ds.line },
  };
  const first = new Date(`${days[0].date}T00:00:00Z`).getUTCDay();
  const lead = (first + 6) % 7;
  const legend: ProfileDayStatus[] = ['ON_TIME', 'LATE', 'ABSENT', 'LEAVE', 'EXTRA', 'PLANNED'];
  return (
    <Box>
      <Box role="grid" aria-label={translate('Ay takvimi')} sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 0.75 }}>
        {[translate('Pzt'), translate('Sal'), translate('Çar'), translate('Per'), translate('Cum'), translate('Cmt'), translate('Paz')].map((w) => (
          <Typography key={w} variant="caption" color="text.secondary" sx={{ textAlign: 'center', fontWeight: 500 }}>
            {w}
          </Typography>
        ))}
        {Array.from({ length: lead }, (_, i) => (
          <Box key={`b${i}`} />
        ))}
        {days.map((d) => {
          const c = tone[d.status];
          const isToday = d.date === today;
          return (
            <Tooltip key={d.date} title={dayAria(d)}>
              <Box
                role="gridcell"
                aria-label={dayAria(d)}
                data-status={d.status}
                sx={{
                  minHeight: 58,
                  p: 0.75,
                  borderRadius: 1.5,
                  bgcolor: c.bg,
                  border: '1px solid',
                  borderColor: isToday ? ds.ink : c.border,
                  borderStyle: d.status === 'PLANNED' ? 'dashed' : 'solid',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                }}
              >
                <Stack direction="row" justifyContent="space-between" alignItems="center">
                  <Typography sx={{ fontSize: 12, fontWeight: 600, color: d.status === 'NONE' ? ds.ink3 : ds.ink }}>{Number(d.date.slice(8))}</Typography>
                  {d.missingClockOut && <Box component="span" title={translate('Çıkış eksik')} sx={{ width: 6, height: 6, borderRadius: '50%', bgcolor: ds.crit }} />}
                </Stack>
                <Typography sx={{ fontSize: 11, color: c.fg, fontWeight: 500, lineHeight: 1.2 }}>
                  {d.status === 'LEAVE'
                    ? translate('İzin')
                    : d.status === 'ABSENT'
                      ? translate('Gelmedi')
                      : d.workedMinutes
                        ? hoursText(d.workedMinutes)
                        : d.plannedMinutes
                          ? hoursText(d.plannedMinutes)
                          : ''}
                  {d.lateMinutes ? ' · +' + translate('{n} dk', { n: d.lateMinutes }) : ''}
                </Typography>
              </Box>
            </Tooltip>
          );
        })}
      </Box>
      <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap', mt: 1.5 }}>
        {legend.map((s) => (
          <Stack key={s} direction="row" spacing={0.75} alignItems="center">
            <Box sx={{ width: 10, height: 10, borderRadius: 0.75, bgcolor: tone[s].bg === 'transparent' ? 'transparent' : tone[s].bg, border: '1px solid', borderColor: tone[s].border === 'transparent' ? tone[s].fg : tone[s].border, borderStyle: s === 'PLANNED' ? 'dashed' : 'solid' }} />
            <Typography variant="caption" color="text.secondary">
              {translate(DAY_STATUS[s].label)}
            </Typography>
          </Stack>
        ))}
      </Stack>
    </Box>
  );
}

// ---------------------------------------------------------------------------
// Son 6 ay
// ---------------------------------------------------------------------------

export function TrendBars({ trend, current }: { trend: { month: string; workedMinutes: number; plannedMinutes: number }[]; current: string }) {
  const ds = useDs();
  const max = Math.max(60, ...trend.map((t) => Math.max(t.workedMinutes, t.plannedMinutes)));
  return (
    <Box role="list" aria-label={translate('Son 6 ayın saatleri')} sx={{ display: 'grid', gridTemplateColumns: `repeat(${trend.length}, minmax(0, 1fr))`, gap: 1.5, alignItems: 'end' }}>
      {trend.map((t) => {
        const label = translate('{ay}: {calisilan} çalıştı, {planli} planlı', { ay: monthLabel(t.month), calisilan: hoursText(t.workedMinutes), planli: hoursText(t.plannedMinutes) });
        return (
          <Box key={t.month} role="listitem" aria-label={label} sx={{ textAlign: 'center' }}>
            <Typography sx={{ fontSize: 12, fontWeight: 600, mb: 0.5 }}>{hoursText(t.workedMinutes)}</Typography>
            <Box sx={{ position: 'relative', height: 96, display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}>
              {t.plannedMinutes > 0 && (
                <Box
                  title={translate('Planlı')}
                  sx={{ position: 'absolute', bottom: 0, left: '50%', transform: 'translateX(-50%)', width: 28, height: `${(t.plannedMinutes / max) * 100}%`, border: '1px dashed', borderColor: ds.line2, borderRadius: '4px 4px 0 0' }}
                />
              )}
              <Box sx={{ width: 20, height: `${(t.workedMinutes / max) * 100}%`, minHeight: t.workedMinutes ? 2 : 0, bgcolor: t.month === current ? ds.series1 : ds.series0, borderRadius: '4px 4px 0 0', position: 'relative' }} />
            </Box>
            <Typography variant="caption" color={t.month === current ? 'text.primary' : 'text.secondary'} sx={{ fontWeight: t.month === current ? 600 : 400 }}>
              {shortMonthFmt.format(new Date(`${t.month}-01T00:00:00Z`))}
            </Typography>
          </Box>
        );
      })}
    </Box>
  );
}

// ---------------------------------------------------------------------------
// Sayfa
// ---------------------------------------------------------------------------

/** Ay seçimi, ay rakamları ve bölümler. `id`: üyelik kimliği. */
export function PersonMonthPanel({ id }: { id: string }) {
  const { data: access } = useAccess();
  const [month, setMonth] = useState<string | undefined>(undefined);
  const profile = useMemberProfile(id, month);
  const [wage, setWage] = useState(false);

  if (profile.isPending) return <Loading />;
  if (profile.error || !profile.data) return <ErrorAlert error={profile.error} onRetry={() => void profile.refetch()} />;
  const p = profile.data;
  const currentMonth = p.today.slice(0, 7);

  return (
    <Box>
      <Stack direction="row" alignItems="center" spacing={1} useFlexGap sx={{ mb: 2, flexWrap: 'wrap' }}>
        <IconButton aria-label={translate('Önceki ay')} onClick={() => setMonth(shiftMonth(p.month, -1))}>
          <ChevronLeftIcon />
        </IconButton>
        <Typography variant="h6" component="h2" sx={{ minWidth: 150, textAlign: 'center', textTransform: 'capitalize' }}>
          {monthLabel(p.month)}
        </Typography>
        <IconButton aria-label={translate('Sonraki ay')} disabled={p.month >= currentMonth} onClick={() => setMonth(shiftMonth(p.month, 1))}>
          <ChevronRightIcon />
        </IconButton>
        {p.month !== currentMonth && (
          <Button size="small" onClick={() => setMonth(undefined)}>
            {translate('Bu aya dön')}
          </Button>
        )}
        <Box sx={{ flex: 1 }} />
        {can(access, 'REPORT_VIEW') && (
          <Button component={RouterLink} to="/panel/puantaj" variant="outlined" size="small">
            {translate('Puantaj')}
          </Button>
        )}
        {p.visible.pay && (
          <Button variant="outlined" size="small" startIcon={<PaymentsIcon />} onClick={() => setWage(true)}>
            {translate('Ücret')}
          </Button>
        )}
      </Stack>

      <Tiles p={p} />

      <Grid container spacing={2} sx={{ mt: 0.5 }}>
        <Grid size={{ xs: 12, md: 8 }}>
          <Stack spacing={2}>
            {p.attendance && (
              <SectionCard
                title={translate('Ay takvimi')}
                subtitle={translate('{n} gün çalıştı', { n: p.attendance.workedDays }) + (p.attendance.missingClockOut ? ' · ' + translate('{n} kayıtta çıkış eksik', { n: p.attendance.missingClockOut }) : '')}
              >
                <MonthCalendar days={p.attendance.days} today={p.today} />
              </SectionCard>
            )}
            {p.attendance && (
              <SectionCard title={translate('Son 6 ay')} subtitle={translate('Çalışılan saat; kesikli çerçeve planlanan saat')}>
                <TrendBars trend={p.attendance.trend} current={p.month} />
              </SectionCard>
            )}
            {p.recent && <RecentRecords p={p} />}
            {p.sales && <SalesSection p={p} />}
          </Stack>
        </Grid>
        <Grid size={{ xs: 12, md: 4 }}>
          <Stack spacing={2}>
            {p.upcoming && <UpcomingShifts p={p} />}
            {p.leaves && <LeavesSection p={p} />}
            {p.pay && <PaySection p={p} />}
            {p.tasks && <TasksSection p={p} />}
          </Stack>
        </Grid>
      </Grid>

      {wage && (
        <WageDialog
          membershipId={p.person.id}
          personName={p.person.fullName}
          onClose={() => {
            setWage(false);
            void profile.refetch();
          }}
        />
      )}
    </Box>
  );
}

function Tiles({ p }: { p: MemberProfile }) {
  const a = p.attendance;
  const tiles: ReactNode[] = [];
  if (a) {
    const diff = a.workedMinutes - a.plannedMinutes;
    tiles.push(
      <StatTile
        key="hours"
        label={translate('Çalışılan saat')}
        value={hoursText(a.workedMinutes)}
        note={a.plannedMinutes ? translate('planlı {sure}', { sure: hoursText(a.plannedMinutes) }) + (diff ? ` · ${diff > 0 ? signMark('+') : signMark('−')}${hoursText(Math.abs(diff))}` : '') : translate('bu ay vardiya yok')}
      />,
      <StatTile
        key="punct"
        label={translate('Dakiklik')}
        value={a.punctualityPct === null ? '–' : fmtPct(a.punctualityPct)}
        trend={a.punctualityPct === null ? 'neutral' : a.punctualityPct >= 90 ? 'good' : 'bad'}
        change={a.shifts.onTime ? translate('{n} zamanında', { n: a.shifts.onTime }) : undefined}
        note={translate('{gec} geç · {gelmeyen} gelmedi', { gec: a.shifts.late, gelmeyen: a.shifts.absent })}
      />,
      <StatTile
        key="late"
        label={translate('Geç kalma')}
        value={a.shifts.lateMinutes ? fmtDuration(a.shifts.lateMinutes) : translate('Yok')}
        note={a.shifts.late ? translate('{n} vardiya · ort. {dk} dk', { n: a.shifts.late, dk: a.averageLateMinutes }) + (a.shifts.earlyLeave ? ' · ' + translate('{n} erken çıkış', { n: a.shifts.earlyLeave }) : '') : a.shifts.earlyLeave ? translate('{n} erken çıkış', { n: a.shifts.earlyLeave }) : translate('bu ay geç kalmadı')}
      />,
    );
  }
  if (p.pay) {
    tiles.push(
      <StatTile
        key="cost"
        label={translate('Personel maliyeti')}
        value={fmtMoneyWhole(p.pay.monthCost)}
        note={p.pay.missingRate ? translate('ücret girilmemiş günler var') : translate('planlı {tutar}', { tutar: fmtMoneyWhole(p.pay.plannedCost) })}
        trend={p.pay.missingRate ? 'bad' : 'neutral'}
      />,
    );
  }
  if (p.sales) {
    tiles.push(
      <StatTile
        key="sales"
        label={translate('Satış')}
        value={fmtMoneyWhole(p.sales.net)}
        note={
          p.sales.receipts
            ? translate('{n} fiş', { n: p.sales.receipts }) + (p.sales.rank ? ' · ' + translate('ekipte {sira}./{ekip}', { sira: p.sales.rank, ekip: p.sales.teamSize }) : '')
            : translate('bu kişiye eşlenmiş satış yok')
        }
      />,
    );
  }
  if (tiles.length === 0) return null;
  return (
    <Grid container spacing={2}>
      {tiles.map((t, i) => (
        <Grid key={i} size={{ xs: 12, sm: 6, md: 'grow' }}>
          {t}
        </Grid>
      ))}
    </Grid>
  );
}

function RecentRecords({ p }: { p: MemberProfile }) {
  const rows = p.recent ?? [];
  return (
    <SectionCard title={translate('Son giriş-çıkışlar')} padding={0}>
      <Box sx={{ px: 2.5, pb: 2.5 }}>
        <SimpleTable
          label={translate('Son giriş-çıkışlar')}
          head={[translate('Gün'), translate('Şube'), translate('Giriş|mesai'), translate('Çıkış|mesai'), translate('Mola'), translate('Net')]}
          empty={rows.length === 0}
          emptyText={translate('Bu kişinin henüz giriş-çıkış kaydı yok.')}
        >
          {rows.map((r) => (
            <Row
              key={r.id}
              cells={[
                shiftDayFmt.format(new Date(r.clockInAt)),
                r.branchName,
                <>
                  {timeOf(r.clockInAt)}
                  {r.manual && (
                    <Typography component="span" variant="caption" color="text.secondary">
                      {' '}
                      {translate('(elle)')}
                    </Typography>
                  )}
                </>,
                r.missingClockOut ? <StatusBadge status="critical" label={translate('Çıkış eksik')} /> : r.clockOutAt ? timeOf(r.clockOutAt) : <StatusBadge status="ahead" label={translate('İçeride')} />,
                r.breakMinutes ? fmtDuration(r.breakMinutes) : '–',
                fmtDuration(r.netMinutes),
              ]}
            />
          ))}
        </SimpleTable>
      </Box>
    </SectionCard>
  );
}

function UpcomingShifts({ p }: { p: MemberProfile }) {
  const rows = p.upcoming ?? [];
  return (
    <SectionCard title={translate('Yaklaşan vardiyalar')} subtitle={translate('Önümüzdeki 14 gün')}>
      {rows.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          {translate('Planlanmış vardiya yok.')}
        </Typography>
      ) : (
        <Stack spacing={1.25}>
          {rows.map((s) => (
            <Stack key={s.id} direction="row" justifyContent="space-between" spacing={1}>
              <Box>
                <Typography variant="body2" sx={{ fontWeight: 500, textTransform: 'capitalize' }}>
                  {shiftDayFmt.format(new Date(s.startsAt))}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  {s.branchName}
                  {s.note ? ` · ${s.note}` : ''}
                </Typography>
              </Box>
              <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                {timeOf(s.startsAt)}–{timeOf(s.endsAt)}
              </Typography>
            </Stack>
          ))}
        </Stack>
      )}
    </SectionCard>
  );
}

function LeavesSection({ p }: { p: MemberProfile }) {
  const l = p.leaves!;
  const leaveRange = (x: { startDate: string; endDate: string; days: number }) =>
    x.startDate === x.endDate ? translate('{tarih} · 1 gün', { tarih: fmtDate(x.startDate) }) : translate('{bas} – {bit} · {n} gün', { bas: fmtDate(x.startDate), bit: fmtDate(x.endDate), n: x.days });
  return (
    <SectionCard
      title={translate('İzinler')}
      subtitle={translate('{yil} yılında {n} gün onaylı izin', { yil: l.year, n: l.usedDays })}
      action={
        <Button component={RouterLink} to="/panel/izinler" size="small">
          {translate('Tümü')}
        </Button>
      }
    >
      <Stack spacing={1.5}>
        {l.usedByType.length > 0 && (
          <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
            {l.usedByType.map((u) => (
              <Chip key={u.type} size="small" variant="outlined" label={translate('{LEAVE_TYPE_LABEL}: {days} gün', { LEAVE_TYPE_LABEL: LEAVE_TYPE_LABEL[u.type as LeaveType], days: u.days })} />
            ))}
          </Stack>
        )}
        {l.pending.length > 0 && (
          <Box>
            <Typography variant="overline" color="text.secondary">
              {translate('Onay bekleyen')}
            </Typography>
            {l.pending.map((x) => (
              <Stack key={x.id} direction="row" justifyContent="space-between" spacing={1} sx={{ py: 0.5 }}>
                <Typography variant="body2">{translate(LEAVE_TYPE_LABEL[x.type])}</Typography>
                <Typography variant="body2" color="text.secondary">
                  {leaveRange(x)}
                </Typography>
              </Stack>
            ))}
          </Box>
        )}
        {l.upcoming.length > 0 && (
          <Box>
            <Typography variant="overline" color="text.secondary">
              {translate('Yaklaşan')}
            </Typography>
            {l.upcoming.map((x) => (
              <Stack key={x.id} direction="row" justifyContent="space-between" spacing={1} sx={{ py: 0.5 }}>
                <Typography variant="body2">{translate(LEAVE_TYPE_LABEL[x.type])}</Typography>
                <Typography variant="body2" color="text.secondary">
                  {leaveRange(x)}
                </Typography>
              </Stack>
            ))}
          </Box>
        )}
        {l.history.length > 0 && (
          <Box>
            <Typography variant="overline" color="text.secondary">
              {translate('Son talepler')}
            </Typography>
            {l.history.slice(0, 5).map((x) => (
              <Stack key={x.id} direction="row" justifyContent="space-between" alignItems="center" spacing={1} sx={{ py: 0.5 }}>
                <Box>
                  <Typography variant="body2">{translate(LEAVE_TYPE_LABEL[x.type])}</Typography>
                  <Typography variant="caption" color="text.secondary">
                    {leaveRange(x)}
                  </Typography>
                </Box>
                <Chip size="small" color={LEAVE_STATUS[x.status].color} label={translate(LEAVE_STATUS[x.status].label)} />
              </Stack>
            ))}
          </Box>
        )}
        {l.history.length === 0 && (
          <Typography variant="body2" color="text.secondary">
            {translate('Henüz izin talebi yok.')}
          </Typography>
        )}
      </Stack>
    </SectionCard>
  );
}

function PaySection({ p }: { p: MemberProfile }) {
  const pay = p.pay!;
  return (
    <SectionCard title={translate('Ücret')}>
      <Stack spacing={1}>
        <Typography variant="body2">{pay.current ? rateLine(pay.current) : translate('Ücret girilmemiş')}</Typography>
        {pay.current && (
          <Typography variant="caption" color="text.secondary">
            {translate('{tarih} gününden beri', { tarih: fmtDate(pay.current.effectiveFrom) })}
          </Typography>
        )}
        {pay.upcoming && (
          <Typography variant="body2" color="text.secondary">
            {translate('{tarih} gününden: {ucret}', { tarih: fmtDate(pay.upcoming.effectiveFrom), ucret: rateLine(pay.upcoming) })}
          </Typography>
        )}
        {pay.missingRate && <StatusBadge status="behind" label={translate('Bazı günlerin ücreti yok, maliyet eksik')} />}
      </Stack>
    </SectionCard>
  );
}

function TasksSection({ p }: { p: MemberProfile }) {
  const t = p.tasks!;
  return (
    <SectionCard
      title={translate('Görevler')}
      action={
        <Button component={RouterLink} to="/panel/gorevler" size="small">
          {translate('Görevler')}
        </Button>
      }
    >
      <Stack direction="row" spacing={3}>
        <Stat label={translate('Bu ay tamamlanan')} value={t.doneThisMonth} />
        <Stat label={translate('Açık')} value={t.open} />
        <Stat label={translate('Süresi geçen|gecikme')} value={t.overdue} tone={t.overdue ? 'crit' : undefined} />
      </Stack>
    </SectionCard>
  );
}

function Stat({ label, value, tone }: { label: string; value: number; tone?: 'crit' }) {
  const ds = useDs();
  return (
    <Box aria-label={`${label}: ${value}`}>
      <Typography sx={{ fontSize: 22, fontWeight: 600, color: tone === 'crit' ? ds.crit : undefined }}>{value}</Typography>
      <Typography variant="caption" color="text.secondary">
        {label}
      </Typography>
    </Box>
  );
}

function SalesSection({ p }: { p: MemberProfile }) {
  const ds = useDs();
  const s = p.sales!;
  const max = Math.max(1, ...s.days.map((d) => d.net));
  const vsTeam = s.teamAverageNet ? Math.round(((s.net - s.teamAverageNet) / s.teamAverageNet) * 1000) / 10 : null;
  return (
    <SectionCard
      title={translate('Satış performansı')}
      subtitle={
        s.receipts
          ? translate('Ortalama fiş {tutar}', { tutar: s.averageReceipt !== null ? fmtMoney(s.averageReceipt) : '–' }) + (vsTeam !== null ? ' · ' + (vsTeam >= 0 ? translate('ekip ortalamasının {oran} üstünde', { oran: fmtPct(Math.abs(vsTeam)) }) : translate('ekip ortalamasının {oran} altında', { oran: fmtPct(Math.abs(vsTeam)) })) : '')
          : translate('Bu ay kişiye eşlenmiş satış yok. Kasa garsonları Kasa merkezinden eşlenir.')
      }
    >
      <Box role="img" aria-label={translate('Gün gün satış')} sx={{ display: 'flex', alignItems: 'flex-end', gap: '2px', height: 64, mb: 2 }}>
        {s.days.map((d) => (
          <Box key={d.date} title={`${fmtDate(d.date)}: ${fmtMoney(d.net)}`} sx={{ flex: 1, height: `${(Math.max(0, d.net) / max) * 100}%`, minHeight: d.net > 0 ? 2 : 0, bgcolor: ds.series1, borderRadius: '2px 2px 0 0' }} />
        ))}
      </Box>
      {s.topProducts.length > 0 && (
        <SimpleTable label={translate('En çok sattığı ürünler')} head={[translate('Ürün'), translate('Adet'), translate('Tutar')]}>
          {s.topProducts.map((t) => (
            <Row key={t.name} cells={[t.name, fmtNumber(t.quantity, 3), fmtMoney(t.revenue)]} />
          ))}
        </SimpleTable>
      )}
    </SectionCard>
  );
}
