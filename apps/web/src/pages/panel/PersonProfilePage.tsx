/**
 * Personel kartı: bir kişinin seçilen aydaki mesaisi, dakikliği, izinleri,
 * ücreti ve maliyeti, satışı ve görevleri tek sayfada. Her bölüm yetkiye
 * göre gelir; görülemeyen bölüm hiç çizilmez.
 */
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import EditIcon from '@mui/icons-material/EditOutlined';
import PaymentsIcon from '@mui/icons-material/PaymentsOutlined';
import { Avatar, Box, Button, Card, Chip, Grid, IconButton, Stack, Tooltip, Typography } from '@mui/material';
import { type ReactNode, useState } from 'react';
import { Link as RouterLink, useParams } from 'react-router-dom';

import type { LeaveType, MemberProfile, ProfileDay, ProfileDayStatus, ProfileRate } from '../../api/types';
import { EmptyState, ErrorAlert, Loading } from '../../components/common';
import { SectionCard, StatTile, StatusBadge, type Status } from '../../components/ui';
import { useDs } from '../../design/ds';
import { fmtDate, fmtDuration, fmtMoney, fmtMoneyWhole, fmtPct, LEAVE_STATUS, LEAVE_TYPE_LABEL, timeOf } from '../../lib/format';
import { can } from '../../lib/permissions';
import { useMemberProfile, useMembers, useRoles } from '../../lib/queries';
import { useAccess } from '../../lib/session';
import { MemberDialog } from './PeoplePage';
import { hoursText, NowBadge } from './personShared';
import { Row, SimpleTable } from './SalesInsights';
import { WageDialog } from './WageDialog';

const monthFmt = new Intl.DateTimeFormat('tr-TR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const shortMonthFmt = new Intl.DateTimeFormat('tr-TR', { month: 'short', timeZone: 'UTC' });
const dayFmt = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long', weekday: 'long', timeZone: 'UTC' });
const shiftDayFmt = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'short', weekday: 'short' });

export const monthLabel = (month: string) => monthFmt.format(new Date(`${month}-01T00:00:00Z`));

export function shiftMonth(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
}

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toLocaleUpperCase('tr'))
    .join('');
}

/** Ekipte geçen süre: "3 aydır", "1 yıl 2 aydır", "bu ay katıldı". */
export function tenureText(since: string, today: string): string {
  const s = new Date(since);
  const t = new Date(`${today}T12:00:00Z`);
  const months = (t.getUTCFullYear() - s.getUTCFullYear()) * 12 + (t.getUTCMonth() - s.getUTCMonth()) - (t.getUTCDate() < s.getUTCDate() ? 1 : 0);
  if (months <= 0) return 'Bu ay katıldı';
  const y = Math.floor(months / 12);
  const m = months % 12;
  if (y && m) return `${y} yıl ${m} aydır ekipte`;
  if (y) return `${y} yıldır ekipte`;
  return `${m} aydır ekipte`;
}

export const DAY_STATUS: Record<ProfileDayStatus, { label: string; tone: Status | null }> = {
  ON_TIME: { label: 'Zamanında', tone: 'ahead' },
  LATE: { label: 'Geç geldi', tone: 'behind' },
  ABSENT: { label: 'Gelmedi', tone: 'critical' },
  LEAVE: { label: 'İzinli', tone: 'info' },
  PLANNED: { label: 'Vardiyası var', tone: 'ontrack' },
  EXTRA: { label: 'Vardiyasız çalıştı', tone: 'ontrack' },
  NONE: { label: 'Kayıt yok', tone: null },
};

function rateLine(r: ProfileRate): string {
  if (r.payType === 'HOURLY') return `Saatlik ${fmtMoney(r.amount)}`;
  return `Aylık ${fmtMoney(r.amount)} · ayda ${r.monthlyHours} saat`;
}

// ---------------------------------------------------------------------------
// Ay takvimi
// ---------------------------------------------------------------------------

function dayAria(d: ProfileDay): string {
  const parts = [fmtLong(d.date), DAY_STATUS[d.status].label];
  if (d.leaveType) parts.push(LEAVE_TYPE_LABEL[d.leaveType]);
  if (d.lateMinutes) parts.push(`${d.lateMinutes} dk geç`);
  if (d.earlyLeaveMinutes) parts.push(`${d.earlyLeaveMinutes} dk erken çıktı`);
  if (d.workedMinutes) parts.push(`${fmtDuration(d.workedMinutes)} çalıştı`);
  if (d.plannedMinutes) parts.push(`${fmtDuration(d.plannedMinutes)} planlı`);
  if (d.missingClockOut) parts.push('çıkış eksik');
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
      <Box role="grid" aria-label="Ay takvimi" sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 0.75 }}>
        {['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'].map((w) => (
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
                  {d.missingClockOut && <Box component="span" title="Çıkış eksik" sx={{ width: 6, height: 6, borderRadius: 999, bgcolor: ds.crit }} />}
                </Stack>
                <Typography sx={{ fontSize: 11, color: c.fg, fontWeight: 500, lineHeight: 1.2 }}>
                  {d.status === 'LEAVE'
                    ? 'İzin'
                    : d.status === 'ABSENT'
                      ? 'Gelmedi'
                      : d.workedMinutes
                        ? hoursText(d.workedMinutes)
                        : d.plannedMinutes
                          ? hoursText(d.plannedMinutes)
                          : ''}
                  {d.lateMinutes ? ` · +${d.lateMinutes} dk` : ''}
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
              {DAY_STATUS[s].label}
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
    <Box role="list" aria-label="Son 6 ayın saatleri" sx={{ display: 'grid', gridTemplateColumns: `repeat(${trend.length}, minmax(0, 1fr))`, gap: 1.5, alignItems: 'end' }}>
      {trend.map((t) => {
        const label = `${monthLabel(t.month)}: ${hoursText(t.workedMinutes)} çalıştı, ${hoursText(t.plannedMinutes)} planlı`;
        return (
          <Box key={t.month} role="listitem" aria-label={label} sx={{ textAlign: 'center' }}>
            <Typography sx={{ fontSize: 12, fontWeight: 600, mb: 0.5 }}>{hoursText(t.workedMinutes)}</Typography>
            <Box sx={{ position: 'relative', height: 96, display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}>
              {t.plannedMinutes > 0 && (
                <Box
                  title="Planlı"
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

export function PersonProfilePage() {
  const { id } = useParams<{ id: string }>();
  const { data: access } = useAccess();
  const [month, setMonth] = useState<string | undefined>(undefined);
  const profile = useMemberProfile(id, month);
  const members = useMembers();
  const roles = useRoles(can(access, 'ROLE_VIEW'));
  const [editing, setEditing] = useState(false);
  const [wage, setWage] = useState(false);

  if (profile.isPending) return <Loading />;
  if (profile.error || !profile.data) {
    return (
      <>
        <BackLink />
        <ErrorAlert error={profile.error} />
        {!profile.error && <EmptyState title="Kişi bulunamadı" text="Kişi hesaptan çıkarılmış ya da bu kişiyi görme yetkiniz yok." />}
      </>
    );
  }
  const p = profile.data;
  const member = members.data?.find((m) => m.id === p.person.id);
  const canManage = can(access, 'MEMBER_MANAGE');
  const editable = !!member && canManage && (!p.person.self || !!access?.role.isOwner) && (!p.person.role.isOwner || !!access?.role.isOwner);
  const currentMonth = p.today.slice(0, 7);

  return (
    <>
      <BackLink />
      <Header p={p} editable={editable} onEdit={() => setEditing(true)} onWage={() => setWage(true)} />

      <Stack direction="row" alignItems="center" spacing={1} sx={{ my: 2.5 }}>
        <IconButton aria-label="Önceki ay" onClick={() => setMonth(shiftMonth(p.month, -1))}>
          <ChevronLeftIcon />
        </IconButton>
        <Typography variant="h6" component="h2" sx={{ minWidth: 150, textAlign: 'center', textTransform: 'capitalize' }}>
          {monthLabel(p.month)}
        </Typography>
        <IconButton aria-label="Sonraki ay" disabled={p.month >= currentMonth} onClick={() => setMonth(shiftMonth(p.month, 1))}>
          <ChevronRightIcon />
        </IconButton>
        {p.month !== currentMonth && (
          <Button size="small" onClick={() => setMonth(undefined)}>
            Bu aya dön
          </Button>
        )}
      </Stack>

      <Tiles p={p} />

      <Grid container spacing={2} sx={{ mt: 0.5 }}>
        <Grid size={{ xs: 12, md: 8 }}>
          <Stack spacing={2}>
            {p.attendance && (
              <SectionCard
                title="Ay takvimi"
                subtitle={`${p.attendance.workedDays} gün çalıştı${p.attendance.missingClockOut ? ` · ${p.attendance.missingClockOut} kayıtta çıkış eksik` : ''}`}
              >
                <MonthCalendar days={p.attendance.days} today={p.today} />
              </SectionCard>
            )}
            {p.attendance && (
              <SectionCard title="Son 6 ay" subtitle="Çalışılan saat; kesikli çerçeve planlanan saat">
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

      {editing && member && <MemberDialog member={member} roles={roles.data ?? []} onClose={() => setEditing(false)} />}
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
    </>
  );
}

function BackLink() {
  return (
    <Button component={RouterLink} to="/panel/kisiler" startIcon={<ArrowBackIcon />} size="small" sx={{ mb: 1.5 }}>
      Kişiler
    </Button>
  );
}

function Header({ p, editable, onEdit, onWage }: { p: MemberProfile; editable: boolean; onEdit(): void; onWage(): void }) {
  const ds = useDs();
  const { data: access } = useAccess();
  const person = p.person;
  return (
    <Card sx={{ p: { xs: 2, sm: 3 } }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2.5} alignItems={{ xs: 'flex-start', sm: 'center' }}>
        <Avatar sx={{ width: 64, height: 64, fontSize: 22, fontWeight: 600, bgcolor: person.status === 'ACTIVE' ? ds.accentSoft : ds.surface2, color: person.status === 'ACTIVE' ? ds.accent : ds.ink3 }}>
          {initials(person.fullName)}
        </Avatar>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Stack direction="row" spacing={1} alignItems="center" useFlexGap sx={{ flexWrap: 'wrap' }}>
            <Typography variant="h5" component="h1" sx={{ fontWeight: 600 }}>
              {person.fullName}
            </Typography>
            {person.self && <Chip size="small" label="Siz" />}
            {person.status === 'DISABLED' && <StatusBadge status="locked" label="Pasif" />}
            <NowBadge now={p.now} />
          </Stack>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            <strong>{person.role.name}</strong>
            {' · '}
            {person.allBranches ? 'Bütün şubeler' : person.units.map((u) => u.label).join(', ') || 'Şube atanmamış'}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {[person.email, person.phone, tenureText(person.memberSince, p.today)].filter(Boolean).join(' · ')}
          </Typography>
        </Box>
        <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
          {can(access, 'REPORT_VIEW') && (
            <Button component={RouterLink} to="/panel/puantaj" variant="outlined" size="small">
              Puantaj
            </Button>
          )}
          {p.visible.pay && (
            <Button variant="outlined" size="small" startIcon={<PaymentsIcon />} onClick={onWage}>
              Ücret
            </Button>
          )}
          {editable && (
            <Button variant="contained" size="small" startIcon={<EditIcon />} onClick={onEdit}>
              Düzenle
            </Button>
          )}
        </Stack>
      </Stack>
    </Card>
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
        label="Çalışılan saat"
        value={hoursText(a.workedMinutes)}
        note={a.plannedMinutes ? `planlı ${hoursText(a.plannedMinutes)}${diff ? ` · ${diff > 0 ? '+' : '−'}${hoursText(Math.abs(diff))}` : ''}` : 'bu ay vardiya yok'}
      />,
      <StatTile
        key="punct"
        label="Dakiklik"
        value={a.punctualityPct === null ? '–' : fmtPct(a.punctualityPct)}
        trend={a.punctualityPct === null ? 'neutral' : a.punctualityPct >= 90 ? 'good' : 'bad'}
        change={a.shifts.onTime ? `${a.shifts.onTime} zamanında` : undefined}
        note={`${a.shifts.late} geç · ${a.shifts.absent} gelmedi`}
      />,
      <StatTile
        key="late"
        label="Geç kalma"
        value={a.shifts.lateMinutes ? fmtDuration(a.shifts.lateMinutes) : 'Yok'}
        note={a.shifts.late ? `${a.shifts.late} vardiya · ort. ${a.averageLateMinutes} dk${a.shifts.earlyLeave ? ` · ${a.shifts.earlyLeave} erken çıkış` : ''}` : a.shifts.earlyLeave ? `${a.shifts.earlyLeave} erken çıkış` : 'bu ay geç kalmadı'}
      />,
    );
  }
  if (p.pay) {
    tiles.push(
      <StatTile
        key="cost"
        label="Personel maliyeti"
        value={fmtMoneyWhole(p.pay.monthCost)}
        note={p.pay.missingRate ? 'ücret girilmemiş günler var' : `planlı ${fmtMoneyWhole(p.pay.plannedCost)}`}
        trend={p.pay.missingRate ? 'bad' : 'neutral'}
      />,
    );
  }
  if (p.sales) {
    tiles.push(
      <StatTile
        key="sales"
        label="Satış"
        value={fmtMoneyWhole(p.sales.net)}
        note={
          p.sales.receipts
            ? `${p.sales.receipts} fiş${p.sales.rank ? ` · ekipte ${p.sales.rank}./${p.sales.teamSize}` : ''}`
            : 'bu kişiye eşlenmiş satış yok'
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
    <SectionCard title="Son giriş-çıkışlar" padding={0}>
      <Box sx={{ px: 2.5, pb: 2.5 }}>
        <SimpleTable
          label="Son giriş-çıkışlar"
          head={['Gün', 'Şube', 'Giriş', 'Çıkış', 'Mola', 'Net']}
          empty={rows.length === 0}
          emptyText="Bu kişinin henüz giriş-çıkış kaydı yok."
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
                      (elle)
                    </Typography>
                  )}
                </>,
                r.missingClockOut ? <StatusBadge status="critical" label="Çıkış eksik" /> : r.clockOutAt ? timeOf(r.clockOutAt) : <StatusBadge status="ahead" label="İçeride" />,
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
    <SectionCard title="Yaklaşan vardiyalar" subtitle="Önümüzdeki 14 gün">
      {rows.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          Planlanmış vardiya yok.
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
    x.startDate === x.endDate ? `${fmtDate(x.startDate)} · 1 gün` : `${fmtDate(x.startDate)} – ${fmtDate(x.endDate)} · ${x.days} gün`;
  return (
    <SectionCard
      title="İzinler"
      subtitle={`${l.year} yılında ${l.usedDays} gün onaylı izin`}
      action={
        <Button component={RouterLink} to="/panel/izinler" size="small">
          Tümü
        </Button>
      }
    >
      <Stack spacing={1.5}>
        {l.usedByType.length > 0 && (
          <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
            {l.usedByType.map((u) => (
              <Chip key={u.type} size="small" variant="outlined" label={`${LEAVE_TYPE_LABEL[u.type as LeaveType]}: ${u.days} gün`} />
            ))}
          </Stack>
        )}
        {l.pending.length > 0 && (
          <Box>
            <Typography variant="overline" color="text.secondary">
              Onay bekleyen
            </Typography>
            {l.pending.map((x) => (
              <Stack key={x.id} direction="row" justifyContent="space-between" spacing={1} sx={{ py: 0.5 }}>
                <Typography variant="body2">{LEAVE_TYPE_LABEL[x.type]}</Typography>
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
              Yaklaşan
            </Typography>
            {l.upcoming.map((x) => (
              <Stack key={x.id} direction="row" justifyContent="space-between" spacing={1} sx={{ py: 0.5 }}>
                <Typography variant="body2">{LEAVE_TYPE_LABEL[x.type]}</Typography>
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
              Son talepler
            </Typography>
            {l.history.slice(0, 5).map((x) => (
              <Stack key={x.id} direction="row" justifyContent="space-between" alignItems="center" spacing={1} sx={{ py: 0.5 }}>
                <Box>
                  <Typography variant="body2">{LEAVE_TYPE_LABEL[x.type]}</Typography>
                  <Typography variant="caption" color="text.secondary">
                    {leaveRange(x)}
                  </Typography>
                </Box>
                <Chip size="small" color={LEAVE_STATUS[x.status].color} label={LEAVE_STATUS[x.status].label} />
              </Stack>
            ))}
          </Box>
        )}
        {l.history.length === 0 && (
          <Typography variant="body2" color="text.secondary">
            Henüz izin talebi yok.
          </Typography>
        )}
      </Stack>
    </SectionCard>
  );
}

function PaySection({ p }: { p: MemberProfile }) {
  const pay = p.pay!;
  return (
    <SectionCard title="Ücret">
      <Stack spacing={1}>
        <Typography variant="body2">{pay.current ? rateLine(pay.current) : 'Ücret girilmemiş'}</Typography>
        {pay.current && (
          <Typography variant="caption" color="text.secondary">
            {fmtDate(pay.current.effectiveFrom)} gününden beri
          </Typography>
        )}
        {pay.upcoming && (
          <Typography variant="body2" color="text.secondary">
            {fmtDate(pay.upcoming.effectiveFrom)} gününden: {rateLine(pay.upcoming)}
          </Typography>
        )}
        {pay.missingRate && <StatusBadge status="behind" label="Bazı günlerin ücreti yok, maliyet eksik" />}
      </Stack>
    </SectionCard>
  );
}

function TasksSection({ p }: { p: MemberProfile }) {
  const t = p.tasks!;
  return (
    <SectionCard
      title="Görevler"
      action={
        <Button component={RouterLink} to="/panel/gorevler" size="small">
          Görevler
        </Button>
      }
    >
      <Stack direction="row" spacing={3}>
        <Stat label="Bu ay tamamlanan" value={t.doneThisMonth} />
        <Stat label="Açık" value={t.open} />
        <Stat label="Süresi geçen" value={t.overdue} tone={t.overdue ? 'crit' : undefined} />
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
      title="Satış performansı"
      subtitle={
        s.receipts
          ? `Ortalama fiş ${s.averageReceipt !== null ? fmtMoney(s.averageReceipt) : '–'}${vsTeam !== null ? ` · ekip ortalamasının ${fmtPct(Math.abs(vsTeam))} ${vsTeam >= 0 ? 'üstünde' : 'altında'}` : ''}`
          : 'Bu ay kişiye eşlenmiş satış yok. Kasa garsonları Kasa merkezinden eşlenir.'
      }
    >
      <Box role="img" aria-label="Gün gün satış" sx={{ display: 'flex', alignItems: 'flex-end', gap: '2px', height: 64, mb: 2 }}>
        {s.days.map((d) => (
          <Box key={d.date} title={`${fmtDate(d.date)}: ${fmtMoney(d.net)}`} sx={{ flex: 1, height: `${(Math.max(0, d.net) / max) * 100}%`, minHeight: d.net > 0 ? 2 : 0, bgcolor: ds.series1, borderRadius: '2px 2px 0 0' }} />
        ))}
      </Box>
      {s.topProducts.length > 0 && (
        <SimpleTable label="En çok sattığı ürünler" head={['Ürün', 'Adet', 'Tutar']}>
          {s.topProducts.map((t) => (
            <Row key={t.name} cells={[t.name, t.quantity.toLocaleString('tr-TR'), fmtMoney(t.revenue)]} />
          ))}
        </SimpleTable>
      )}
    </SectionCard>
  );
}
