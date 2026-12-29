/**
 * Personel kartının çalışma sekmeleri (39. aşama): genel görünüm, vardiyalar,
 * giriş-çıkış, izinler, görevler, prim ve hedef. Hepsi var olan uçları
 * kişiye göre süzerek kullanır; yeni veri üretmez.
 */
import AddIcon from '@mui/icons-material/Add';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import {
  Alert,
  Box,
  Button,
  ButtonBase,
  Card,
  IconButton,
  MenuItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from '@mui/material';
import { useQueries } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import { TaskWeek } from '../TaskCalendarPage';
import type { Leave, Shift, Task } from '../../../api/types';
import { EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { SectionCard, StatusBadge, type Status } from '../../../components/ui';
import { useDs } from '../../../design/ds';
import { addDays, dayKey, fmtDate, fmtDateTime, fmtDay, fmtDuration, LEAVE_STATUS, LEAVE_TYPE_LABEL, minutesBetween, startOfWeek, timeOf } from '../../../lib/format';
import { can } from '../../../lib/permissions';
import { DEPARTURE_REASON_LABEL, usePersonOverview } from '../../../lib/personnel';
import { useAttendance, useBranches, useShifts } from '../../../lib/queries';
import { useAccess, useSession } from '../../../lib/session';
import { leaveLength, paidLabel } from '../../../lib/leaveTerms';
import { AssignLeaveDialog } from '../leave/AssignLeaveDialog';
import { RevokeLeaveDialog } from '../leave/RevokeLeaveDialog';
import { PersonMonthPanel } from '../PersonProfilePage';
import { PersonPlanningLimitsCard } from '../PlanningLimits';
import { type Editing, ShiftDialog } from '../ShiftPlanPage';
import { FixedShiftsCard } from './FixedShifts';
import { LeaveBalanceSection } from './LeaveTermsTab';
import { BonusSummary } from './ActiveTargets';
import { type PersonTabProps, type RangeKey, rangeOf, RangeSelect, TabToolbar } from './parts';
import { dateFormat, t as translate, tx } from '../../../i18n';

const WEEKDAY = { format: (d: Date) => dateFormat({ weekday: 'short' }).format(d) };
const DAY_MONTH = { format: (d: Date) => dateFormat({ day: 'numeric', month: 'short' }).format(d) };
/** "YYYY-AA-GG" → yerel gün (saat dilimi kaymasın diye öğlen). */
const dayOf = (key: string) => new Date(`${key}T12:00:00`);

const LEAVE_BADGE: Record<Leave['status'], Status> = { PENDING: 'behind', APPROVED: 'ontrack', REJECTED: 'critical', CANCELLED: 'locked' };

function tabHas(card: PersonTabProps['card'], key: string) {
  return card.tabs.some((t) => t.key === key && t.state === 'open');
}

// ---------------------------------------------------------------------------
// Genel görünüm
// ---------------------------------------------------------------------------

export function OverviewTab({ id, card, goTo }: PersonTabProps) {
  const ds = useDs();
  const overview = usePersonOverview(id);
  const p = card.person;
  const docs = p.documents;
  const o = overview.data;

  return (
    <Stack spacing={2}>
      {p.state === 'DEPARTED' && (
        <Alert severity="info">
          {p.leftOn ? translate('{tarih} tarihinde işten ayrıldı', { tarih: fmtDate(p.leftOn) }) : translate('İşten ayrıldı')}
          {p.leaveReason ? ` (${translate(DEPARTURE_REASON_LABEL[p.leaveReason])})` : ''}. {translate('Geçmiş kayıtları arşivde durur; hesaba giremez.')}
        </Alert>
      )}
      {p.state === 'PASSIVE' && <Alert severity="info">{translate('Bu kişi pasif: hesaba giremez. Hesap sekmesinden yeniden etkinleştirebilirsiniz.')}</Alert>}
      {p.state === 'ACTIVE' && !p.shiftEnabled && (
        <Alert severity="info">{translate('Mesaisi kapalı: yeni vardiya yazılamaz ve puantajda beklenen kişiler arasında sayılmaz.')}</Alert>
      )}
      {p.pendingChange && (
        <Alert severity="warning" action={<Button color="inherit" size="small" onClick={() => goTo('ozluk')}>{translate('İncele')}</Button>}>
          {translate('Kişinin gönderdiği özlük bilgisi düzeltmesi onayınızı bekliyor.')}
        </Alert>
      )}
      {docs && docs.expired + docs.missing + docs.expiring > 0 && (
        <Alert severity={docs.expired + docs.missing > 0 ? 'error' : 'warning'} action={<Button color="inherit" size="small" onClick={() => goTo('belgeler')}>{translate('Belgeler')}</Button>}>
          {[
            docs.expired > 0 ? translate('{n} belgenin süresi dolmuş', { n: docs.expired }) : '',
            docs.missing > 0 ? translate('{n} zorunlu belge eksik', { n: docs.missing }) : '',
            docs.expiring > 0 ? translate('{n} belgenin süresi yaklaşıyor', { n: docs.expiring }) : '',
          ]
            .filter(Boolean)
            .join(', ')}
          .
        </Alert>
      )}

      <ErrorAlert error={overview.error} onRetry={() => void overview.refetch()} />
      {o && (o.week.plannedMinutes !== null || o.week.workedMinutes !== null) && (
        <SectionCard
          title={translate('Bu hafta')}
          subtitle={[
            `${fmtDate(o.week.from)} - ${fmtDate(o.week.to)}`,
            o.week.plannedMinutes !== null ? translate('planlanan {sure}', { sure: fmtDuration(o.week.plannedMinutes) }) : '',
            o.week.workedMinutes !== null ? translate('çalışılan {sure}', { sure: fmtDuration(o.week.workedMinutes) }) : '',
            o.week.breakMinutes ? translate('mola {sure}', { sure: fmtDuration(o.week.breakMinutes) }) : '',
          ]
            .filter(Boolean)
            .join(' · ')}
          action={
            tabHas(card, 'shifts') && (
              <Button size="small" onClick={() => goTo('vardiyalar')}>
                {translate('Tüm vardiyalar')}
              </Button>
            )
          }
        >
          <Box role="list" aria-label={translate('Haftanın günleri')} sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2, 1fr)', sm: 'repeat(4, 1fr)', lg: 'repeat(7, 1fr)' }, gap: 1 }}>
            {o.week.days.map((d) => {
              const isToday = d.date === o.today;
              return (
                <Box
                  key={d.date}
                  role="listitem"
                  sx={{ border: '1px solid', borderColor: isToday ? ds.accent : ds.line, borderRadius: 1.5, p: 1.25, bgcolor: d.shifts.length ? ds.surface : ds.surface2, minHeight: 92 }}
                >
                  <Typography sx={{ fontSize: 12, fontWeight: 600, color: isToday ? ds.accent : ds.ink2 }}>
                    {WEEKDAY.format(dayOf(d.date))} {DAY_MONTH.format(dayOf(d.date))}
                    {isToday ? ' · ' + translate('bugün') : ''}
                  </Typography>
                  {d.shifts.length === 0 ? (
                    <Typography variant="body2" sx={{ color: ds.ink3, mt: 0.5 }}>
                      {translate('Vardiya yok')}
                    </Typography>
                  ) : (
                    d.shifts.map((s) => (
                      <Box key={s.id} sx={{ mt: 0.5 }}>
                        <Typography variant="body2" sx={{ fontWeight: 600 }}>
                          {timeOf(s.startsAt)}–{timeOf(s.endsAt)}
                        </Typography>
                        <Typography sx={{ fontSize: 12, color: ds.ink3 }}>{s.branchName}</Typography>
                      </Box>
                    ))
                  )}
                  {d.open ? (
                    <Typography sx={{ fontSize: 12, color: ds.good, fontWeight: 600, mt: 0.5 }}>{translate('Şu an içeride')}</Typography>
                  ) : (
                    !!d.workedMinutes && <Typography sx={{ fontSize: 12, color: ds.ink2, mt: 0.5 }}>{translate('Çalıştı: {sure}', { sure: fmtDuration(d.workedMinutes) })}</Typography>
                  )}
                </Box>
              );
            })}
          </Box>
        </SectionCard>
      )}

      {/* Ay görünümü: saatler, dakiklik, takvim, izinler, ücret, satış ve görevler. */}
      <PersonMonthPanel id={id} />

      {tabHas(card, 'bonus') && <BonusSummary id={id} compact onMore={() => goTo('prim')} />}
    </Stack>
  );
}

// ---------------------------------------------------------------------------
// Vardiyalar
// ---------------------------------------------------------------------------

const MONTH_TITLE = { format: (d: Date) => dateFormat({ month: 'long', year: 'numeric' }).format(d) };
const WEEKDAY_HEAD = [tx('Pzt'), tx('Sal'), tx('Çar'), tx('Per'), tx('Cum'), tx('Cmt'), tx('Paz')];
/** "YYYY-AA" → ayın ilk günü (yerel); geçersizse bu ay. */
function monthStart(key: string | null, now = new Date()): Date {
  const m = key && /^(\d{4})-(\d{2})$/.exec(key);
  if (m) {
    const month = Number(m[2]);
    if (month >= 1 && month <= 12) return new Date(Number(m[1]), month - 1, 1);
  }
  return new Date(now.getFullYear(), now.getMonth(), 1);
}
const monthKeyOf = (d: Date) => dayKey(d).slice(0, 7);

/** Takvimin görünen haftaları: ayın ilk gününün pazartesisinden son gününü içeren pazara. */
export function monthGrid(first: Date): Date[] {
  const gridStart = startOfWeek(first);
  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0);
  const gridEnd = addDays(startOfWeek(last), 7);
  const days: Date[] = [];
  for (let d = gridStart; d < gridEnd; d = addDays(d, 1)) days.push(d);
  return days;
}

/**
 * Kişinin vardiyaları (39. aşama), 57. aşamada takvim görünümü ve "Yeni mesai"
 * eklendi. Görünüm ve ay adreste durur: `?sekme=vardiyalar&gorunum=takvim&ay=2026-12`.
 * Yazma, Vardiya planı sayfasının penceresiyle aynıdır: çakışma, müsaitlik ve
 * uyarı denetimleri orada nasılsa burada da öyle çalışır.
 */
export function ShiftsTab({ id, card }: PersonTabProps) {
  const p = card.person;
  const { data: access } = useAccess();
  const showLimits = can(access, 'SHIFT_MANAGE') || p.self;
  const [params, setParams] = useSearchParams();
  const view = params.get('gorunum') === 'takvim' ? 'calendar' : 'list';
  const month = useMemo(() => monthStart(params.get('ay')), [params]);
  const [range, setRange] = useState<RangeKey>('next4');
  const grid = useMemo(() => monthGrid(month), [month]);
  const span = useMemo(
    () => (view === 'calendar' ? { from: grid[0].toISOString(), to: addDays(grid[grid.length - 1], 1).toISOString() } : rangeOf(range)),
    [view, grid, range],
  );
  const query = useMemo(() => ({ membershipId: id, from: span.from, to: span.to }), [id, span]);
  const shifts = useShifts(query);
  const list = shifts.data ?? [];

  // Yazma hakkı: vardiya yönetimi izni, kişinin mesaisi açık ve hesabı etkin.
  const canManage = can(access, 'SHIFT_MANAGE');
  const canWrite = canManage && p.shiftEnabled && p.state === 'ACTIVE';
  const allBranches = useBranches(canManage);
  const branchOptions = useMemo(() => {
    const live = (allBranches.data ?? []).filter((b) => !b.archivedAt);
    if (p.allBranches) return live.map((b) => ({ id: b.id, name: b.name, businessId: b.businessId }));
    return p.branches.map((b) => ({ id: b.id, name: b.name, businessId: live.find((x) => x.id === b.id)?.businessId }));
  }, [allBranches.data, p.allBranches, p.branches]);
  const [branchId, setBranchId] = useState('');
  const pickedBranch = branchOptions.find((b) => b.id === branchId) ?? (branchOptions.length === 1 ? branchOptions[0] : undefined);
  const [editing, setEditing] = useState<(Editing & { branchId: string }) | null>(null);
  const people = useMemo(() => [{ membershipId: id, fullName: p.user.fullName, roleName: p.role.name, shiftEnabled: p.shiftEnabled }], [id, p]);

  const setParam = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) {
      if (v === null) next.delete(k);
      else next.set(k, v);
    }
    setParams(next, { replace: true });
  };
  const openNew = (day: string) => {
    if (!canWrite || !pickedBranch) return;
    setEditing({ day, membershipId: id, branchId: pickedBranch.id });
  };
  const openEdit = (s: Shift) => {
    if (!canWrite) return;
    setEditing({ shift: s, day: dayKey(new Date(s.startsAt)), membershipId: id, branchId: s.branchId });
  };

  const inMonth = view === 'calendar' ? list.filter((s) => monthKeyOf(new Date(s.startsAt)) === monthKeyOf(month)) : list;
  const total = inMonth.reduce((sum, s) => sum + minutesBetween(s.startsAt, s.endsAt), 0);
  const branchHours = new Map<string, { name: string; minutes: number; count: number }>();
  for (const s of inMonth) {
    const row = branchHours.get(s.branchId) ?? { name: s.branchName, minutes: 0, count: 0 };
    row.minutes += minutesBetween(s.startsAt, s.endsAt);
    row.count += 1;
    branchHours.set(s.branchId, row);
  }
  const byBranch = [...branchHours.values()].sort((a, b) => b.minutes - a.minutes);

  const today = dayKey(new Date());
  const newDay = view === 'calendar' && monthKeyOf(month) !== monthKeyOf(new Date()) ? dayKey(month) : today;
  const editingWeek = editing ? startOfWeek(dayOf(editing.day)) : null;
  const weekDays = editingWeek ? Array.from({ length: 7 }, (_, i) => addDays(editingWeek, i)) : [];
  const weekShifts = editingWeek ? list.filter((s) => new Date(s.startsAt) >= editingWeek && new Date(s.startsAt) < addDays(editingWeek, 7)) : [];
  const editingBusiness = editing ? branchOptions.find((b) => b.id === editing.branchId)?.businessId : undefined;

  return (
    <>
      {showLimits && (
        <Box sx={{ mb: 2 }}>
          <PersonPlanningLimitsCard membershipId={id} />
        </Box>
      )}
      <Box sx={{ mb: 2, '&:empty': { display: 'none' } }}>
        <FixedShiftsCard membershipId={id} branches={branchOptions} canWrite={canWrite} />
      </Box>
      <TabToolbar
        summary={
          shifts.data
            ? `${view === 'calendar' ? `${MONTH_TITLE.format(month)}: ` : ''}${translate('{n} vardiya · toplam {sure}', { n: inMonth.length, sure: fmtDuration(total) })}`
            : undefined
        }
      >
        <ToggleButtonGroup
          exclusive
          size="small"
          value={view}
          aria-label={translate('Vardiya görünümü')}
          onChange={(_, v: 'list' | 'calendar' | null) => v && setParam({ gorunum: v === 'calendar' ? 'takvim' : null, ay: null })}
        >
          <ToggleButton value="list">{translate('Liste')}</ToggleButton>
          <ToggleButton value="calendar">{translate('Takvim')}</ToggleButton>
        </ToggleButtonGroup>
        {view === 'list' ? (
          <RangeSelect value={range} onChange={setRange} options={['week', 'next4', 'last4', 'last12']} />
        ) : (
          <Stack direction="row" alignItems="center" spacing={0.5}>
            <IconButton aria-label={translate('Önceki ay')} onClick={() => setParam({ ay: monthKeyOf(new Date(month.getFullYear(), month.getMonth() - 1, 1)) })}>
              <ChevronLeftIcon />
            </IconButton>
            <Typography sx={{ minWidth: 130, textAlign: 'center', fontWeight: 600 }}>{MONTH_TITLE.format(month)}</Typography>
            <IconButton aria-label={translate('Sonraki ay')} onClick={() => setParam({ ay: monthKeyOf(new Date(month.getFullYear(), month.getMonth() + 1, 1)) })}>
              <ChevronRightIcon />
            </IconButton>
            {monthKeyOf(month) !== monthKeyOf(new Date()) && (
              <Button size="small" onClick={() => setParam({ ay: null })}>
                {translate('Bu ay')}
              </Button>
            )}
          </Stack>
        )}
        {canWrite && branchOptions.length > 1 && (
          <TextField select size="small" label={translate('Yeni mesainin şubesi')} helperText={!pickedBranch ? translate('Mesai eklemek için şube seçin.') : undefined} value={pickedBranch?.id ?? ''} onChange={(e) => setBranchId(e.target.value)} sx={{ minWidth: 200 }}>
            {branchOptions.map((b) => (
              <MenuItem key={b.id} value={b.id}>
                {b.name}
              </MenuItem>
            ))}
          </TextField>
        )}
        {canWrite && (
          <Button variant="contained" startIcon={<AddIcon />} disabled={!pickedBranch} onClick={() => openNew(newDay)}>
            {translate('Yeni mesai')}
          </Button>
        )}
      </TabToolbar>
      {canManage && !canWrite && (
        <Alert severity="info" sx={{ mb: 2 }}>
          {p.state !== 'ACTIVE' ? translate('Kişi etkin olmadığı için yeni vardiya yazılamaz.') : translate('Mesaisi kapalı: yeni vardiya yazılamaz. Hesap sekmesinden açabilirsiniz.')}
        </Alert>
      )}
      <ErrorAlert error={shifts.error} onRetry={() => void shifts.refetch()} />
      {shifts.isPending ? (
        <Loading />
      ) : view === 'calendar' ? (
        <Stack spacing={2}>
          <ShiftMonthCalendar month={month} grid={grid} shifts={list} today={today} canWrite={canWrite} canAdd={canWrite && !!pickedBranch} onAdd={openNew} onOpen={openEdit} />
          {byBranch.length > 0 && (
            <Card sx={{ p: 2 }} component="section" aria-label={translate('Şubelere göre saatler')}>
              <Typography variant="subtitle2" sx={{ mb: 1 }}>
                {translate('Şubelere göre')}
              </Typography>
              <Stack spacing={0.5}>
                {byBranch.map((b) => (
                  <Stack key={b.name} direction="row" justifyContent="space-between">
                    <Typography variant="body2">{b.name}</Typography>
                    <Typography variant="body2" color="text.secondary">
                      {translate('{n} vardiya · {sure}', { n: b.count, sure: fmtDuration(b.minutes) })}
                    </Typography>
                  </Stack>
                ))}
              </Stack>
            </Card>
          )}
        </Stack>
      ) : list.length === 0 ? (
        <Card>
          <EmptyState
            title={translate('Bu dönemde vardiya yok')}
            text={canWrite ? translate('"Yeni mesai" ile buradan ya da Vardiya planı sayfasından yazabilirsiniz.') : translate('Vardiyalar Vardiya planı sayfasından yazılır.')}
          />
        </Card>
      ) : (
        <Card>
          <TableContainer>
            <Table size="small" aria-label={translate('Vardiyalar')}>
              <TableHead>
                <TableRow>
                  <TableCell>{translate('Gün')}</TableCell>
                  <TableCell>{translate('Saat')}</TableCell>
                  <TableCell>{translate('Şube')}</TableCell>
                  <TableCell align="right">{translate('Süre')}</TableCell>
                  <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{translate('Not')}</TableCell>
                  {canWrite && <TableCell />}
                </TableRow>
              </TableHead>
              <TableBody>
                {list.map((s) => (
                  <TableRow key={s.id}>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDay(s.startsAt)}</TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>
                      {timeOf(s.startsAt)}–{timeOf(s.endsAt)}
                    </TableCell>
                    <TableCell>{s.branchName}</TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                      {fmtDuration(minutesBetween(s.startsAt, s.endsAt))}
                    </TableCell>
                    <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{s.note}</TableCell>
                    {canWrite && (
                      <TableCell align="right">
                        <Button size="small" onClick={() => openEdit(s)} aria-label={translate('{fmtDay} vardiyasını düzenle', { fmtDay: fmtDay(s.startsAt) })}>
                          {translate('Düzenle')}
                        </Button>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
                <TableRow>
                  <TableCell colSpan={3} sx={{ fontWeight: 600 }}>
                    {translate('Toplam')}
                  </TableCell>
                  <TableCell align="right" sx={{ fontWeight: 600, whiteSpace: 'nowrap' }}>
                    {fmtDuration(total)}
                  </TableCell>
                  <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }} />
                  {canWrite && <TableCell />}
                </TableRow>
              </TableBody>
            </Table>
          </TableContainer>
        </Card>
      )}
      {editing && (
        <ShiftDialog
          key={editing.shift?.id ?? `new-${editing.day}`}
          editing={editing}
          branchId={editing.branchId}
          businessId={editingBusiness}
          people={people}
          weekDays={weekDays}
          weekShifts={weekShifts}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}

/** Ay takvimi: her gün hücresinde o günün vardiyaları; yazma hakkı varsa güne mesai eklenir, vardiyaya tıklanınca düzenlenir. */
function ShiftMonthCalendar({
  month,
  grid,
  shifts,
  today,
  canWrite,
  canAdd,
  onAdd,
  onOpen,
}: {
  month: Date;
  grid: Date[];
  shifts: Shift[];
  today: string;
  canWrite: boolean;
  canAdd: boolean;
  onAdd(day: string): void;
  onOpen(s: Shift): void;
}) {
  const byDay = useMemo(() => {
    const map = new Map<string, Shift[]>();
    for (const s of shifts) {
      const k = dayKey(new Date(s.startsAt));
      map.set(k, [...(map.get(k) ?? []), s]);
    }
    return map;
  }, [shifts]);
  return (
    <Card sx={{ p: { xs: 1, sm: 2 } }}>
      <Box role="grid" aria-label={translate('{ay} vardiya takvimi', { ay: MONTH_TITLE.format(month) })}>
        <Box role="row" sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 0.5, mb: 0.5 }}>
          {WEEKDAY_HEAD.map((d) => (
            <Typography key={d} role="columnheader" variant="caption" color="text.secondary" sx={{ textAlign: 'center', fontWeight: 600 }}>
              {translate(d)}
            </Typography>
          ))}
        </Box>
        {Array.from({ length: grid.length / 7 }, (_, w) => (
          <Box key={w} role="row" sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 0.5, mb: 0.5 }}>
            {grid.slice(w * 7, w * 7 + 7).map((d) => {
              const key = dayKey(d);
              const own = d.getMonth() === month.getMonth();
              const items = byDay.get(key) ?? [];
              const minutes = items.reduce((sum, s) => sum + minutesBetween(s.startsAt, s.endsAt), 0);
              return (
                <Box
                  key={key}
                  role="gridcell"
                  aria-label={`${DAY_MONTH.format(d)}${items.length ? ', ' + translate('{n} vardiya', { n: items.length }) : ''}`}
                  sx={{
                    minHeight: 92,
                    p: 0.5,
                    border: 1,
                    borderColor: key === today ? 'primary.main' : 'divider',
                    borderRadius: 1,
                    opacity: own ? 1 : 0.5,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 0.5,
                  }}
                >
                  <Stack direction="row" alignItems="center" justifyContent="space-between">
                    <Typography variant="caption" sx={{ fontWeight: key === today ? 700 : 500 }}>
                      {d.getDate()}
                    </Typography>
                    {canAdd && (
                      <Tooltip title={translate('Bu güne mesai ekle')}>
                        <IconButton size="small" aria-label={translate('{gun} için mesai ekle', { gun: DAY_MONTH.format(d) })} onClick={() => onAdd(key)} sx={{ p: 0.25 }}>
                          <AddIcon sx={{ fontSize: 16 }} />
                        </IconButton>
                      </Tooltip>
                    )}
                  </Stack>
                  {items.map((s) => (
                    <ButtonBase
                      key={s.id}
                      disabled={!canWrite}
                      onClick={() => onOpen(s)}
                      aria-label={`${timeOf(s.startsAt)}–${timeOf(s.endsAt)} ${s.branchName}${canWrite ? translate(', düzenle') : ''}`}
                      sx={{ display: 'block', textAlign: 'left', borderRadius: 0.5, px: 0.5, py: 0.25, bgcolor: 'action.hover', width: '100%' }}
                    >
                      <Typography variant="caption" component="span" sx={{ display: 'block', fontWeight: 600 }}>
                        {timeOf(s.startsAt)}–{timeOf(s.endsAt)}
                      </Typography>
                      <Typography variant="caption" component="span" color="text.secondary" noWrap sx={{ display: 'block' }}>
                        {s.branchName}
                      </Typography>
                    </ButtonBase>
                  ))}
                  {items.length > 1 && (
                    <Typography variant="caption" color="text.secondary">
                      {fmtDuration(minutes)}
                    </Typography>
                  )}
                </Box>
              );
            })}
          </Box>
        ))}
      </Box>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Giriş-çıkış
// ---------------------------------------------------------------------------

export function AttendanceTab({ id }: PersonTabProps) {
  const [range, setRange] = useState<RangeKey>('last4');
  const span = useMemo(() => rangeOf(range), [range]);
  const params = useMemo(() => ({ membershipId: id, from: span.from, to: span.to }), [id, span]);
  const records = useAttendance(params);
  const list = records.data ?? [];
  const net = list.reduce((sum, r) => sum + (r.clockOutAt && !r.missingClockOut ? r.netMinutes : 0), 0);
  const breaks = list.reduce((sum, r) => sum + r.breakMinutes, 0);
  const missing = list.filter((r) => r.missingClockOut).length;
  return (
    <>
      <TabToolbar
        summary={
          records.data
            ? [translate('{n} kayıt · net {sure}', { n: list.length, sure: fmtDuration(net) }), breaks ? translate('{sure} mola', { sure: fmtDuration(breaks) }) : '', missing ? translate('{n} kayıtta çıkış yok', { n: missing }) : ''].filter(Boolean).join(' · ')
            : undefined
        }
      >
        <RangeSelect value={range} onChange={setRange} options={['week', 'last4', 'last12']} />
      </TabToolbar>
      <ErrorAlert error={records.error} onRetry={() => void records.refetch()} />
      {records.isPending ? (
        <Loading />
      ) : list.length === 0 ? (
        <Card>
          <EmptyState title={translate('Bu dönemde giriş-çıkış kaydı yok')} />
        </Card>
      ) : (
        <Card>
          <TableContainer>
            <Table size="small" aria-label={translate('Giriş-çıkış kayıtları')}>
              <TableHead>
                <TableRow>
                  <TableCell>{translate('Gün')}</TableCell>
                  <TableCell>{translate('Giriş|mesai')}</TableCell>
                  <TableCell>{translate('Çıkış|mesai')}</TableCell>
                  <TableCell>{translate('Şube')}</TableCell>
                  <TableCell align="right">{translate('Mola')}</TableCell>
                  <TableCell align="right">{translate('Net süre')}</TableCell>
                  <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{translate('Not')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {list.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDay(r.clockInAt)}</TableCell>
                    <TableCell>{timeOf(r.clockInAt)}</TableCell>
                    <TableCell>
                      {r.missingClockOut ? <StatusBadge status="critical" label={translate('Çıkış yok')} /> : r.clockOutAt ? timeOf(r.clockOutAt) : <StatusBadge status="ontrack" label={translate('İçeride')} />}
                    </TableCell>
                    <TableCell>{r.branchName}</TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                      {r.breakMinutes ? fmtDuration(r.breakMinutes) : ''}
                    </TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                      {r.clockOutAt && !r.missingClockOut ? fmtDuration(r.netMinutes) : ''}
                    </TableCell>
                    <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>
                      {[r.source === 'MANAGER' ? translate('Yönetici girdi') : '', r.edited ? translate('Düzeltildi') : '', r.note ?? ''].filter(Boolean).join(' · ')}
                    </TableCell>
                  </TableRow>
                ))}
                <TableRow>
                  <TableCell colSpan={4} sx={{ fontWeight: 600 }}>
                    {translate('Toplam')}
                  </TableCell>
                  <TableCell align="right" sx={{ fontWeight: 600, whiteSpace: 'nowrap' }}>
                    {breaks ? fmtDuration(breaks) : ''}
                  </TableCell>
                  <TableCell align="right" sx={{ fontWeight: 600, whiteSpace: 'nowrap' }}>
                    {fmtDuration(net)}
                  </TableCell>
                  <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }} />
                </TableRow>
              </TableBody>
            </Table>
          </TableContainer>
        </Card>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// İzinler
// ---------------------------------------------------------------------------

function usePersonList<T>(name: string, path: string) {
  const { api, accountId } = useSession();
  return useQueries({
    queries: [{ queryKey: [name, accountId, path], queryFn: () => api.get<T[]>(path), enabled: !!accountId }],
  })[0];
}

export function LeavesTab({ id, card }: PersonTabProps) {
  const leaves = usePersonList<Leave>('leaves', `/leaves?membershipId=${id}`);
  const [status, setStatus] = useState('');
  const { data: access } = useAccess();
  const canManage = can(access, 'LEAVE_MANAGE') && (!card.person.self || !!access?.role.isOwner);
  const showBalance = card.person.self || can(access, 'LEAVE_APPROVE') || can(access, 'LEAVE_MANAGE');
  const [assigning, setAssigning] = useState(false);
  const [revoking, setRevoking] = useState<Leave | null>(null);
  const all = leaves.data ?? [];
  const list = status ? all.filter((l) => l.status === status) : all;
  const year = new Date().getFullYear();
  const approvedDays = all.filter((l) => l.status === 'APPROVED' && l.startDate.startsWith(String(year))).reduce((sum, l) => sum + l.days, 0);
  const pending = all.filter((l) => l.status === 'PENDING').length;
  return (
    <>
      {showBalance && <LeaveBalanceSection id={id} />}
      <TabToolbar summary={leaves.data ? translate('{yil} yılında onaylanan {n} gün', { yil: year, n: approvedDays }) + (pending ? ' · ' + translate('{n} talep bekliyor', { n: pending }) : '') : undefined}>
        <TextField select label={translate('Durum')} value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 180 }}>
          <MenuItem value="">{translate('Tümü')}</MenuItem>
          {(Object.keys(LEAVE_STATUS) as Leave['status'][]).map((s) => (
            <MenuItem key={s} value={s}>
              {translate(LEAVE_STATUS[s].label)}
            </MenuItem>
          ))}
        </TextField>
        {pending > 0 && (
          <Button component={RouterLink} to="/panel/izinler">
            {translate('Talepleri karara bağla')}
          </Button>
        )}
        {canManage && card.person.state !== 'DEPARTED' && (
          <Button variant="contained" onClick={() => setAssigning(true)}>
            {translate('İzin ata')}
          </Button>
        )}
      </TabToolbar>
      <AssignLeaveDialog open={assigning} onClose={() => setAssigning(false)} membershipId={id} personName={card.person.user.fullName} />
      <RevokeLeaveDialog leave={revoking} onClose={() => setRevoking(null)} />
      <ErrorAlert error={leaves.error} onRetry={() => void leaves.refetch()} />
      {leaves.isPending ? (
        <Loading />
      ) : list.length === 0 ? (
        <Card>
          <EmptyState title={status ? translate('Bu durumda izin talebi yok') : translate('İzin talebi yok')} />
        </Card>
      ) : (
        <Card>
          <TableContainer>
            <Table size="small" aria-label={translate('İzinler')}>
              <TableHead>
                <TableRow>
                  <TableCell>{translate('Tür')}</TableCell>
                  <TableCell>{translate('Tarihler')}</TableCell>
                  <TableCell align="right">{translate('Süre')}</TableCell>
                  <TableCell>{translate('Durum')}</TableCell>
                  <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{translate('Not')}</TableCell>
                  {canManage && <TableCell />}
                </TableRow>
              </TableHead>
              <TableBody>
                {list.map((l) => (
                  <TableRow key={l.id}>
                    <TableCell>{translate(LEAVE_TYPE_LABEL[l.type])}</TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>
                      {fmtDate(l.startDate)}
                      {l.endDate !== l.startDate ? ` - ${fmtDate(l.endDate)}` : ''}
                    </TableCell>
                    <TableCell align="right">
                      {leaveLength(l)}
                      {l.paid !== null && l.paid !== undefined ? ` · ${paidLabel(l.paid)}` : ''}
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={LEAVE_BADGE[l.status]} label={translate(LEAVE_STATUS[l.status].label)} />
                    </TableCell>
                    <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>
                      {[l.assigned ? translate('Yönetici atadı') : '', l.note, l.decisionNote ? translate('Karar notu: {not}', { not: l.decisionNote }) : '', l.cancelNote ? translate('İptal nedeni: {neden}', { neden: l.cancelNote }) : ''].filter(Boolean).join(' · ')}
                    </TableCell>
                    {canManage && (
                      <TableCell align="right">
                        {l.status === 'APPROVED' && (
                          <Button size="small" color="error" onClick={() => setRevoking(l)}>
                            {translate('İptal et')}
                          </Button>
                        )}
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </Card>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Görevler
// ---------------------------------------------------------------------------

export function TasksTab({ id }: PersonTabProps) {
  const [params, setParams] = useSearchParams();
  const calendar = params.get('gorevGorunumu') === 'takvim';
  const change = (view: string | null) => {
    if (!view) return;
    const next = new URLSearchParams(params);
    if (view === 'calendar') next.set('gorevGorunumu', 'takvim');
    else next.delete('gorevGorunumu');
    setParams(next, { replace: true });
  };
  return (
    <>
      <ToggleButtonGroup exclusive size="small" value={calendar ? 'calendar' : 'list'} aria-label={translate('Görevler')}
        onChange={(_, view) => change(view)} sx={{ mb: 2 }}>
        <ToggleButton value="list">{translate('Liste')}</ToggleButton>
        <ToggleButton value="calendar">{translate('Takvim')}</ToggleButton>
      </ToggleButtonGroup>
      {calendar ? <TaskWeek key={id} membershipId={id} /> : <PersonTaskList id={id} />}
    </>
  );
}

function PersonTaskList({ id }: { id: string }) {
  const tasks = usePersonList<Task>('tasks', `/tasks?assigneeId=${id}`);
  const [status, setStatus] = useState<'OPEN' | 'DONE'>('OPEN');
  const all = tasks.data ?? [];
  const open = all.filter((t) => t.status === 'OPEN');
  const done = all.filter((t) => t.status === 'DONE');
  const list = status === 'OPEN' ? open : done;
  const now = Date.now();
  const overdue = open.filter((t) => t.dueAt && new Date(t.dueAt).getTime() < now).length;
  return (
    <>
      <TabToolbar summary={tasks.data ? (overdue ? translate('{n} açık ({gecikmis} gecikmiş) · son 90 günde {m} tamamlanan', { n: open.length, gecikmis: overdue, m: done.length }) : translate('{n} açık · son 90 günde {m} tamamlanan', { n: open.length, m: done.length })) : undefined}>
        <TextField select label={translate('Durum')} value={status} onChange={(e) => setStatus(e.target.value as 'OPEN' | 'DONE')} sx={{ minWidth: 180 }}>
          <MenuItem value="OPEN">{translate('Açık')}</MenuItem>
          <MenuItem value="DONE">{translate('Tamamlanan')}</MenuItem>
        </TextField>
      </TabToolbar>
      <ErrorAlert error={tasks.error} onRetry={() => void tasks.refetch()} />
      {tasks.isPending ? (
        <Loading />
      ) : list.length === 0 ? (
        <Card>
          <EmptyState title={status === 'OPEN' ? translate('Açık görev yok') : translate('Son 90 günde tamamlanan görev yok')} />
        </Card>
      ) : (
        <Card>
          <TableContainer>
            <Table size="small" aria-label={translate('Görevler')}>
              <TableHead>
                <TableRow>
                  <TableCell>{translate('Görev')}</TableCell>
                  <TableCell>{translate('Şube')}</TableCell>
                  <TableCell>{status === 'OPEN' ? translate('Son tarih') : translate('Tamamlanma')}</TableCell>
                  <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{translate('Kontrol listesi')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {list.map((t) => {
                  const late = t.status === 'OPEN' && !!t.dueAt && new Date(t.dueAt).getTime() < now;
                  return (
                    <TableRow key={t.id}>
                      <TableCell>
                        <Typography variant="body2" sx={{ fontWeight: 600 }}>
                          {t.title}
                        </Typography>
                        {t.recurrenceLabel && (
                          <Typography variant="body2" color="text.secondary">
                            {t.recurrenceLabel}
                          </Typography>
                        )}
                      </TableCell>
                      <TableCell>{t.branchName}</TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>
                        {t.status === 'DONE' ? (t.completedAt ? fmtDateTime(t.completedAt) : '') : t.dueAt ? fmtDateTime(t.dueAt) : translate('Tarihsiz')}
                        {late && (
                          <Box component="span" sx={{ ml: 1 }}>
                            <StatusBadge status="critical" label={translate('Gecikti')} />
                          </Box>
                        )}
                      </TableCell>
                      <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>
                        {t.checklist.length ? `${t.checklist.filter((c) => c.done).length} / ${t.checklist.length}` : ''}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableContainer>
        </Card>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Prim ve hedef: "Etkin hedefler" kartı ayrı dosyada (ActiveTargets.tsx).
// ---------------------------------------------------------------------------

export { BonusSummary, BonusTab } from './ActiveTargets';
