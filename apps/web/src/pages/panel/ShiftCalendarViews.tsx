/**
 * Vardiya planının ay ve gün görünümleri. Haftalık ızgara `ShiftPlanPage`'de;
 * görünüm ve gün adres çubuğunda durur (`?gorunum=ay|gun&tarih=YYYY-AA-GG`),
 * böylece bağlantı paylaşılabilir ve geri tuşu önceki görünüme döner.
 *
 * Veri: mevcut vardiya listesi (`/shifts`, tarih aralığıyla), haftalık özet
 * (izinler, tatiller), kadro açıkları (`/planning/staffing-gaps`) ve
 * planlayan için taslaklar (`/shift-drafts`); yeni sunucu ucu yok. Özet ve
 * açıklar hafta başına gelir; ay görünümü ızgaradaki her hafta için ayrı
 * sorar (en çok 6).
 *
 * Gün görünümünde planlayan doğrudan düzenler: vardiya ekler, satırdaki ya
 * da çizelgedeki vardiyayı açıp değiştirir ya da siler (haftalık ızgaranın
 * penceresi), günün taslaklarını görür ve düzenler.
 */
import { shiftSourceLabel } from './ShiftOrigin';
import AddIcon from '@mui/icons-material/Add';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import EditIcon from '@mui/icons-material/EditOutlined';
import WarningIcon from '@mui/icons-material/WarningAmber';
import {
  Alert,
  Box,
  Button,
  ButtonBase,
  Card,
  Chip,
  IconButton,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import { useQueries } from '@tanstack/react-query';
import { type ComponentType, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { filterRowSx } from '../../components/ui';
import type { StaffingGaps } from '../../api/phase41';
import type { Shift, ShiftWeekSummary, StaffPerson } from '../../api/types';
import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { dsOf } from '../../design/ds';
import { availabilityWarning } from '../../lib/availability';
import { addDays, dayKey, fmtLongDay, LEAVE_TYPE_LABEL, startOfWeek, timeOf, fmtNumber } from '../../lib/format';
import { can } from '../../lib/permissions';
import { useAccountQuery, useBranches, useBranchStaff, useBusinesses, useShifts, useShiftWeekSummary } from '../../lib/queries';
import { useSharedBranch } from '../../lib/sharedBranch';
import { useAccess, useSession } from '../../lib/session';
import { BranchSelect } from './BranchFilter';
import { DraftBlock, DraftDialog, type DraftEditing, type ShiftDraft, useShiftDrafts } from './ShiftDrafts';
import type { Editing } from './ShiftPlanPage';
import { srOnly } from './srOnly';
import { LeaveBadge } from './ShiftWeekInsights';
import { columnStripes } from '../../design/tokens';
import { t as translate, tx, dateFormat } from '../../i18n';

// ---------------------------------------------------------------------------
// Görünüm seçimi (adres çubuğunda)
// ---------------------------------------------------------------------------

export type PlanView = 'hafta' | 'ay' | 'gun';

export interface PlanViewState {
  view: PlanView;
  /** Görünümün günü (ay görünümünde ayın herhangi bir günü). */
  date: Date;
  /** Görünümü ve isteğe bağlı olarak günü değiştirir; geçmişe yeni kayıt düşer. */
  go(view: PlanView, date?: Date): void;
}

/** "YYYY-AA-GG" → yerel gece yarısı; okunamazsa null. */
export function parseDay(text: string | null | undefined): Date | null {
  if (!text || !/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const [y, m, d] = text.split('-').map(Number);
  const x = new Date(y, m - 1, d);
  return x.getFullYear() === y && x.getMonth() === m - 1 && x.getDate() === d ? x : null;
}

export function usePlanView(): PlanViewState {
  const [search, setSearch] = useSearchParams();
  const raw = search.get('gorunum');
  const view: PlanView = raw === 'ay' || raw === 'gun' ? raw : 'hafta';
  const dateText = search.get('tarih');
  const date = useMemo(() => {
    const now = new Date();
    return parseDay(dateText) ?? new Date(now.getFullYear(), now.getMonth(), now.getDate());
  }, [dateText]);
  const go = (next: PlanView, d?: Date) => {
    const p = new URLSearchParams(search);
    if (next === 'hafta') p.delete('gorunum');
    else p.set('gorunum', next);
    if (d) p.set('tarih', dayKey(d));
    setSearch(p);
  };
  return { view, date, go };
}

/** Hafta / Ay / Gün seçici. */
export function PlanViewSwitch({ value, onChange }: { value: PlanView; onChange(view: PlanView): void }) {
  return (
    <ToggleButtonGroup
      exclusive
      size="small"
      value={value}
      aria-label={translate('Görünüm|liste')}
      onChange={(_, v: PlanView | null) => v && v !== value && onChange(v)}
      sx={{ '@media print': { display: 'none' } }}
    >
      <ToggleButton value="ay">{translate('Ay')}</ToggleButton>
      <ToggleButton value="hafta">{translate('Hafta')}</ToggleButton>
      <ToggleButton value="gun">{translate('Gün')}</ToggleButton>
    </ToggleButtonGroup>
  );
}

// ---------------------------------------------------------------------------
// Saf hesaplar
// ---------------------------------------------------------------------------

const hoursOf = (s: { startsAt: string; endsAt: string }) => (new Date(s.endsAt).getTime() - new Date(s.startsAt).getTime()) / 3_600_000;

/** "7,5 sa" */
export const fmtHours = (h: number) => translate('{saat} sa', { saat: fmtNumber(Math.round(h * 10) / 10, 1) });

const monthFmt = { format: (d: Date | number) => dateFormat({ month: 'long', year: 'numeric' }).format(d) };
/** "Aralık 2026" */
export const fmtMonth = (d: Date) => monthFmt.format(d);

/** Ayın takvim ızgarası: ayın ilk gününün Pazartesisinden son gününün Pazarına (35 ya da 42 gün). */
export function monthGrid(date: Date): Date[] {
  const first = new Date(date.getFullYear(), date.getMonth(), 1);
  const last = new Date(date.getFullYear(), date.getMonth() + 1, 0);
  const start = startOfWeek(first);
  const end = addDays(startOfWeek(last), 6);
  const out: Date[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) out.push(d);
  return out;
}

export interface DayTotals {
  count: number;
  people: number;
  hours: number;
}

/** Gün başına vardiya sayısı, kişi ve toplam saat (vardiya başladığı güne yazılır, haftalık ızgaradaki gibi). */
export function dayTotalsOf(shifts: Shift[]): Map<string, DayTotals> {
  const acc = new Map<string, { count: number; people: Set<string>; hours: number }>();
  for (const s of shifts) {
    const k = dayKey(new Date(s.startsAt));
    const x = acc.get(k) ?? { count: 0, people: new Set<string>(), hours: 0 };
    x.count++;
    x.people.add(s.membershipId);
    x.hours += hoursOf(s);
    acc.set(k, x);
  }
  return new Map([...acc].map(([k, v]) => [k, { count: v.count, people: v.people.size, hours: v.hours }]));
}

/** Gün başına taslak sayısı, kişi ve atanmamış taslak (taslak başladığı güne yazılır). */
export function draftTotalsOf(drafts: Pick<ShiftDraft, 'startsAt' | 'membershipId'>[]): Map<string, { count: number; people: number; unassigned: number }> {
  const acc = new Map<string, { count: number; people: Set<string>; unassigned: number }>();
  for (const d of drafts) {
    const k = dayKey(new Date(d.startsAt));
    const x = acc.get(k) ?? { count: 0, people: new Set<string>(), unassigned: 0 };
    x.count++;
    if (d.membershipId) x.people.add(d.membershipId);
    else x.unassigned++;
    acc.set(k, x);
  }
  return new Map([...acc].map(([k, v]) => [k, { count: v.count, people: v.people.size, unassigned: v.unassigned }]));
}

type Leave = ShiftWeekSummary['leaves'][number];
type OffDay = NonNullable<ShiftWeekSummary['offDays']>[number];
type Gap = StaffingGaps['items'][number];

/** Bir günün izinleri, tatil adı ve kadro açığı; birkaç haftanın özetinden toplanır. */
export interface DayExtras {
  leaves: Leave[];
  holiday: string | null;
  gaps: Gap[];
}

export function dayExtras(day: string, summaries: (ShiftWeekSummary | undefined)[], gaps: (StaffingGaps | undefined)[]): DayExtras {
  const seen = new Set<string>();
  const leaves: Leave[] = [];
  let holiday: string | null = null;
  for (const s of summaries) {
    if (!s) continue;
    for (const l of s.leaves) {
      if (l.days.includes(day) && !seen.has(l.id)) {
        seen.add(l.id);
        leaves.push(l);
      }
    }
    const h = (s.offDays ?? []).find((o: OffDay) => o.day === day && o.reason === 'HOLIDAY');
    if (h && !holiday) holiday = h.name || translate('Resmî tatil');
  }
  return { leaves, holiday, gaps: gaps.flatMap((g) => (g?.items ?? []).filter((i) => i.day === day && i.kind === 'UNDER')) };
}

/** Ay görünümünde gün hücresinin ekran okuyucu metni. */
export function dayCellLabel(d: Date, t: DayTotals | undefined, x: DayExtras, drafts = 0): string {
  const parts = [t?.count ? translate('{count} vardiya, {people} kişi, {saat}', { count: t.count, people: t.people, saat: fmtHours(t.hours) }) : translate('plan yok')];
  if (drafts) parts.push(translate('{n} taslak', { n: drafts }));
  const approved = x.leaves.filter((l) => l.status === 'APPROVED').length;
  const pending = x.leaves.length - approved;
  if (approved) parts.push(translate('{approved} kişi izinli', { approved }));
  if (pending) parts.push(translate('{n} izin talebi', { n: pending }));
  if (x.holiday) parts.push(x.holiday);
  if (x.gaps.length) parts.push('kadro eksik');
  return translate('{gun}: {ozet}. Günü aç', { gun: fmtLongDay(d), ozet: parts.join(', ') });
}

export interface TimelineBlock {
  shift: Shift;
  /** Gün içindeki dakika (0–1440), güne kırpılmış. */
  from: number;
  to: number;
  /** Önceki günden sarkıyor / ertesi güne sarkıyor. */
  before: boolean;
  after: boolean;
  /** Aynı kişinin başka bir vardiyasıyla çakışıyor. */
  overlap: boolean;
  /** Bildirilen müsaitliğin dışında (sunucunun yazdığı metin). */
  availability: string | null;
}

export interface TimelineRow {
  membershipId: string;
  personName: string;
  blocks: TimelineBlock[];
  minutes: number;
}

export interface DayTimeline {
  rows: TimelineRow[];
  /** Eksenin başladığı ve bittiği saat (0–24). */
  startHour: number;
  endHour: number;
  /** Eksendeki her saat için o saatte çalışan kişi sayısı. */
  coverage: number[];
  totals: DayTotals;
}

/**
 * Günün zaman çizelgesi: güne değen her vardiya, kişi satırlarına dağıtılır.
 * Eksen vardiyaların kapsadığı saatlere göre (en az 8 saat) ayarlanır.
 */
export function dayTimeline(shifts: Shift[], day: Date): DayTimeline {
  const start = new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime();
  const end = addDays(new Date(start), 1).getTime();
  const rows = new Map<string, TimelineRow>();
  for (const s of shifts) {
    const a = new Date(s.startsAt).getTime();
    const b = new Date(s.endsAt).getTime();
    if (b <= start || a >= end) continue;
    const row = rows.get(s.membershipId) ?? { membershipId: s.membershipId, personName: s.personName, blocks: [], minutes: 0 };
    const from = Math.max(0, Math.round((a - start) / 60_000));
    const to = Math.min(1440, Math.round((b - start) / 60_000));
    row.blocks.push({ shift: s, from, to, before: a < start, after: b > end, overlap: false, availability: availabilityWarning(s.availability) });
    row.minutes += to - from;
    rows.set(s.membershipId, row);
  }
  for (const row of rows.values()) {
    row.blocks.sort((x, y) => x.from - y.from);
    for (const x of row.blocks)
      for (const y of row.blocks) if (x !== y && x.from < y.to && y.from < x.to) x.overlap = true;
  }
  const list = [...rows.values()].sort((x, y) => x.blocks[0].from - y.blocks[0].from || x.personName.localeCompare(y.personName, 'tr'));
  const blocks = list.flatMap((r) => r.blocks);
  let startHour = blocks.length ? Math.floor(Math.min(...blocks.map((b) => b.from)) / 60) : 8;
  let endHour = blocks.length ? Math.ceil(Math.max(...blocks.map((b) => b.to)) / 60) : 22;
  while (endHour - startHour < 8) {
    if (endHour < 24) endHour++;
    else startHour--;
  }
  const coverage = Array.from({ length: endHour - startHour }, (_, i) => {
    const h0 = (startHour + i) * 60;
    return list.filter((r) => r.blocks.some((b) => b.from < h0 + 60 && b.to > h0)).length;
  });
  return {
    rows: list,
    startHour,
    endHour,
    coverage,
    totals: { count: blocks.length, people: list.length, hours: list.reduce((sum, r) => sum + r.minutes, 0) / 60 },
  };
}

// ---------------------------------------------------------------------------
// Hafta başına özet ve kadro açığı (ay görünümü için)
// ---------------------------------------------------------------------------

function useWeekExtras(branchId: string, weekStarts: string[], enabled: boolean) {
  const { api, accountId } = useSession();
  const q = (path: string, k: Record<string, string>) => `${path}?${new URLSearchParams(k)}`;
  const summaries = useQueries({
    queries: weekStarts.map((w) => ({
      // Anahtar useShiftWeekSummary ile aynı: haftalık görünümle önbellek ortak.
      queryKey: ['shifts', accountId, 'week-summary', branchId, w],
      queryFn: () => api.get<ShiftWeekSummary>(q('/shifts/week-summary', { branchId, weekStart: w })),
      enabled: !!accountId && !!branchId && enabled,
    })),
  });
  const gaps = useQueries({
    queries: weekStarts.map((w) => ({
      queryKey: ['shifts', accountId, 'staffing-gaps', branchId, w],
      queryFn: () => api.get<StaffingGaps>(q('/planning/staffing-gaps', { branchId, weekStart: w })),
      enabled: !!accountId && !!branchId && enabled,
    })),
  });
  return {
    summaries: summaries.map((r) => r.data),
    gaps: gaps.map((r) => r.data),
    error: summaries.find((r) => r.error)?.error ?? gaps.find((r) => r.error)?.error ?? null,
  };
}

// ---------------------------------------------------------------------------
// Sayfa (ay ve gün görünümü için ortak çerçeve)
// ---------------------------------------------------------------------------

/** Vardiya penceresi (haftalık ızgaranınki); döngüsel içe aktarma olmasın diye dışarıdan verilir. */
export type ShiftDialogComponent = ComponentType<{
  editing: Editing;
  branchId: string;
  businessId?: string;
  people: StaffPerson[];
  weekDays: Date[];
  weekShifts: Shift[];
  onClose(): void;
}>;

/** Ay ya da gün görünümündeki vardiya planı: şube seçimi, görünüm seçici ve görünüm. */
export function ShiftCalendarPage({ plan, ShiftDialog }: { plan: PlanViewState; ShiftDialog?: ShiftDialogComponent }) {
  const { data: access } = useAccess();
  const branches = useBranches();
  const businesses = useBusinesses(can(access, 'BUSINESS_VIEW'));
  const [branchId, setBranchId] = useSharedBranch(branches.data);
  const canManage = can(access, 'SHIFT_MANAGE');

  useEffect(() => {
    if (!branchId && branches.data?.length) setBranchId(branches.data[0].id, { remember: false });
  }, [branchId, branches.data]);

  return (
    <>
      <PageHeader
        title={translate('Vardiya planı')}
        subtitle={plan.view === 'ay' ? translate('Aylık takvim: her günün vardiya, kişi ve saat özeti.') : translate('Günün zaman çizelgesi: kim hangi saatte çalışıyor.')}
      />
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }} sx={{ mb: 2, ...filterRowSx }} useFlexGap flexWrap="wrap">
        {(branches.data?.length ?? 0) > 0 && <BranchSelect branches={branches.data!} businesses={businesses.data ?? []} value={branchId} onChange={setBranchId} />}
        <PlanViewSwitch value={plan.view} onChange={(v) => plan.go(v, plan.date)} />
      </Stack>
      <ErrorAlert error={branches.error} />
      {branches.isPending ? (
        <Loading />
      ) : !branchId ? (
        <EmptyState title={translate('Şube yok')} text={translate('Vardiya planlamak için önce bir şube ekleyin.')} />
      ) : plan.view === 'ay' ? (
        <ShiftMonthView
          branchId={branchId}
          date={plan.date}
          canManage={canManage}
          onDate={(d) => plan.go('ay', d)}
          onOpenDay={(d) => plan.go('gun', d)}
        />
      ) : (
        <ShiftDayView
          branchId={branchId}
          businessId={branches.data?.find((b) => b.id === branchId)?.businessId}
          date={plan.date}
          canManage={canManage}
          ShiftDialog={ShiftDialog}
          onDate={(d) => plan.go('gun', d)}
          onOpenWeek={(d) => plan.go('hafta', d)}
        />
      )}
    </>
  );
}

function NavBar({ label, prev, next, onPrev, onNext, onToday, today }: { label: string; prev: string; next: string; onPrev(): void; onNext(): void; onToday(): void; today: string }) {
  return (
    <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 2, flexWrap: 'wrap' }} useFlexGap>
      <IconButton aria-label={prev} onClick={onPrev}>
        <ChevronLeftIcon />
      </IconButton>
      <Typography component="h2" fontWeight={600} sx={{ minWidth: { xs: 150, sm: 210 }, textAlign: 'center', fontSize: 16, '&::first-letter': { textTransform: 'uppercase' } }} aria-live="polite">
        {label}
      </Typography>
      <IconButton aria-label={next} onClick={onNext}>
        <ChevronRightIcon />
      </IconButton>
      <Button size="small" onClick={onToday}>
        {today}
      </Button>
    </Stack>
  );
}

// ---------------------------------------------------------------------------
// Ay görünümü
// ---------------------------------------------------------------------------

const WEEKDAY_SHORT = [tx('Pzt'), tx('Sal'), tx('Çar'), tx('Per'), tx('Cum'), tx('Cmt'), tx('Paz')];

export function ShiftMonthView({
  branchId,
  date,
  canManage,
  onDate,
  onOpenDay,
}: {
  branchId: string;
  date: Date;
  canManage: boolean;
  onDate(d: Date): void;
  onOpenDay(d: Date): void;
}) {
  const theme = useTheme();
  const compact = useMediaQuery(theme.breakpoints.down('sm'));
  const monthKey = `${date.getFullYear()}-${date.getMonth()}`;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const grid = useMemo(() => monthGrid(date), [monthKey]);
  const params = useMemo(() => ({ from: grid[0].toISOString(), to: addDays(grid[grid.length - 1], 1).toISOString(), branchId }), [grid, branchId]);
  const shifts = useShifts(params, !!branchId);
  const weekStarts = useMemo(() => Array.from({ length: grid.length / 7 }, (_, i) => dayKey(grid[i * 7])), [grid]);
  const extras = useWeekExtras(branchId, weekStarts, canManage);
  const totals = useMemo(() => dayTotalsOf(shifts.data ?? []), [shifts.data]);
  // Taslaklar yalnız planlayana; uyarısız istenir (ızgaranın tamamı, en çok 42 gün).
  const draftQs = new URLSearchParams({ branchId, from: params.from, to: params.to });
  const drafts = useAccountQuery<ShiftDraft[]>('shift-drafts', `/shift-drafts?${draftQs}`, canManage && !!branchId, [branchId, params.from, 'ay']);
  const draftTotals = useMemo(() => draftTotalsOf(drafts.data ?? []), [drafts.data]);
  const todayKey = dayKey(new Date());
  const month = date.getMonth();
  const inMonth = grid.filter((d) => d.getMonth() === month);

  const monthShifts = (shifts.data ?? []).filter((s) => new Date(s.startsAt).getMonth() === month);
  const monthPeople = new Set(monthShifts.map((s) => s.membershipId)).size;
  const monthHours = monthShifts.reduce((sum, s) => sum + hoursOf(s), 0);
  const emptyDays = inMonth.filter((d) => !totals.get(dayKey(d))?.count).length;
  const gapDays = canManage ? inMonth.filter((d) => dayExtras(dayKey(d), extras.summaries, extras.gaps).gaps.length > 0).length : 0;
  const monthDrafts = (drafts.data ?? []).filter((x) => new Date(x.startsAt).getMonth() === month);
  const draftDays = inMonth.filter((d) => draftTotals.get(dayKey(d))?.count).length;
  const draftText = monthDrafts.length ? translate(' {n} taslak vardiya {draftDays} günde onay bekliyor.', { n: monthDrafts.length, draftDays }) : '';

  const go = (n: number) => onDate(new Date(date.getFullYear(), date.getMonth() + n, 1));
  const cells = (compact ? inMonth : grid).map((d) => {
    const k = dayKey(d);
    return { d, k, t: totals.get(k), x: dayExtras(k, extras.summaries, extras.gaps), drafts: draftTotals.get(k)?.count ?? 0, out: d.getMonth() !== month, today: k === todayKey };
  });

  return (
    <Box component="section" aria-label={translate('Aylık vardiya takvimi')}>
      <NavBar label={fmtMonth(date)} prev={translate('Önceki ay')} next={translate('Sonraki ay')} onPrev={() => go(-1)} onNext={() => go(1)} onToday={() => onDate(new Date())} today={translate('Bu ay')} />
      <ErrorAlert error={shifts.error ?? extras.error ?? drafts.error} />
      {shifts.isPending ? (
        <Loading label={translate('Ay yükleniyor')} />
      ) : shifts.error ? null : (
        <>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }} role="status" data-testid="month-totals">
            {monthShifts.length
              ? translate('Bu ay {n} vardiya · {monthPeople} kişi · {saat}.', { n: monthShifts.length, monthPeople, saat: fmtHours(monthHours) }) + ' ' + (emptyDays ? translate('{n} günde plan yok.', { n: emptyDays }) : translate('Her günde plan var.')) + (gapDays ? translate(' {n} günde kadro eksik.', { n: gapDays }) : '') + draftText
              : monthDrafts.length
                ? translate('Bu ay yayınlanmış vardiya yok.{draftText}', { draftText })
                : translate('Bu ay için henüz vardiya yazılmadı. Bir güne tıklayıp gün görünümünden ya da haftalık ızgaradan plan yapabilirsiniz.')}
          </Typography>
          {compact ? (
            <Card component="ul" aria-label={translate('Ayın günleri')} sx={{ listStyle: 'none', p: 0, m: 0 }}>
              {cells.map((c) => (
                <Box component="li" key={c.k} sx={(t) => ({ borderTop: `1px solid ${dsOf(t).line}`, '&:first-of-type': { borderTop: 0 } })}>
                  <ButtonBase
                    onClick={() => onOpenDay(c.d)}
                    aria-label={dayCellLabel(c.d, c.t, c.x, c.drafts)}
                    aria-current={c.today ? 'date' : undefined}
                    sx={(t) => ({
                      width: '100%',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 1.5,
                      px: 1.5,
                      py: 1,
                      textAlign: 'left',
                      bgcolor: c.today ? dsOf(t).surface2 : undefined,
                      '&.Mui-focusVisible': { outline: `2px solid ${dsOf(t).accent}`, outlineOffset: -2 },
                    })}
                  >
                    <Box sx={{ width: 44, flexShrink: 0, textAlign: 'center' }}>
                      <Typography fontWeight={700} sx={{ fontSize: 18, lineHeight: 1.1 }}>
                        {c.d.getDate()}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {translate(WEEKDAY_SHORT[(c.d.getDay() + 6) % 7])}
                      </Typography>
                    </Box>
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <DaySummaryText t={c.t} />
                      <DayBadges x={c.x} drafts={c.drafts} />
                    </Box>
                  </ButtonBase>
                </Box>
              ))}
            </Card>
          ) : (
            <Card variant="outlined" sx={{ overflow: 'hidden' }}>
              <Box role="grid" aria-label={translate('{fmtMonth} takvimi', { fmtMonth: fmtMonth(date) })} aria-readonly="true">
                <Box role="row" sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))' }}>
                  {WEEKDAY_SHORT.map((w) => (
                    <Box key={w} role="columnheader" sx={(t) => ({ px: 1, py: 0.75, fontSize: 12, fontWeight: 600, color: 'text.secondary', borderBottom: `1px solid ${dsOf(t).line}` })}>
                      {w}
                    </Box>
                  ))}
                </Box>
                {Array.from({ length: cells.length / 7 }, (_, w) => (
                  <Box role="row" key={w} sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))' }}>
                    {cells.slice(w * 7, w * 7 + 7).map((c) => (
                      <Box role="gridcell" key={c.k} aria-current={c.today ? 'date' : undefined} sx={(t) => ({ borderRight: `1px solid ${dsOf(t).line}`, borderBottom: `1px solid ${dsOf(t).line}`, '&:last-of-type': { borderRight: 0 } })}>
                        <ButtonBase
                          onClick={() => onOpenDay(c.d)}
                          aria-label={dayCellLabel(c.d, c.t, c.x, c.drafts)}
                          sx={(t) => {
                            const ds = dsOf(t);
                            return {
                              width: '100%',
                              minHeight: 104,
                              display: 'flex',
                              flexDirection: 'column',
                              alignItems: 'stretch',
                              justifyContent: 'flex-start',
                              gap: 0.5,
                              p: 1,
                              textAlign: 'left',
                              opacity: c.out ? 0.5 : 1,
                              bgcolor: c.x.gaps.length ? ds.warnSoft : c.today ? ds.surface2 : undefined,
                              '&:hover': { bgcolor: ds.surface2 },
                              '&.Mui-focusVisible': { outline: `2px solid ${ds.accent}`, outlineOffset: -2 },
                            };
                          }}
                        >
                          <Typography component="span" sx={{ fontWeight: c.today ? 700 : 600, fontSize: 13, fontVariantNumeric: 'tabular-nums' }}>
                            {c.d.getDate()}
                          </Typography>
                          <DaySummaryText t={c.t} />
                          <DayBadges x={c.x} drafts={c.drafts} />
                        </ButtonBase>
                      </Box>
                    ))}
                  </Box>
                ))}
              </Box>
            </Card>
          )}
        </>
      )}
    </Box>
  );
}

function DaySummaryText({ t }: { t: DayTotals | undefined }) {
  if (!t?.count)
    return (
      <Typography component="span" variant="caption" color="text.disabled">
        {translate('Plan yok')}
      </Typography>
    );
  return (
    <Box component="span" sx={{ display: 'block', lineHeight: 1.25 }}>
      <Typography component="span" variant="caption" sx={{ display: 'block', fontWeight: 600 }}>
        {translate('{n} vardiya', { n: t.count })}
      </Typography>
      <Typography component="span" variant="caption" color="text.secondary" sx={{ display: 'block' }}>
        {translate('{n} kişi · {saat}', { n: t.people, saat: fmtHours(t.hours) })}
      </Typography>
    </Box>
  );
}

function DayBadges({ x, drafts = 0 }: { x: DayExtras; drafts?: number }) {
  const approved = x.leaves.filter((l) => l.status === 'APPROVED');
  const pending = x.leaves.filter((l) => l.status !== 'APPROVED');
  if (!approved.length && !pending.length && !x.holiday && !x.gaps.length && !drafts) return null;
  const chip = { height: 18, fontSize: 10.5, fontWeight: 600, maxWidth: '100%' } as const;
  return (
    <Stack direction="row" spacing={0.5} useFlexGap flexWrap="wrap" sx={{ mt: 0.25 }}>
      {x.holiday && <Chip size="small" label={x.holiday} sx={chip} />}
      {drafts > 0 && <Chip size="small" variant="outlined" label={translate('{drafts} taslak', { drafts })} sx={{ ...chip, borderStyle: 'dashed' }} />}
      {approved.length > 0 && (
        <Tooltip title={approved.map((l) => `${l.personName} (${translate(LEAVE_TYPE_LABEL[l.type])})`).join(', ')}>
          <Chip size="small" label={translate('{n} izinli', { n: approved.length })} sx={chip} />
        </Tooltip>
      )}
      {pending.length > 0 && (
        <Tooltip title={pending.map((l) => l.personName).join(', ')}>
          <Chip size="small" variant="outlined" label={translate('{n} izin talebi', { n: pending.length })} sx={chip} />
        </Tooltip>
      )}
      {x.gaps.length > 0 && (
        <Tooltip title={x.gaps.map((g) => g.message).join(' · ')}>
          <Chip size="small" color="warning" icon={<WarningIcon aria-hidden />} label={translate('Kadro eksik')} sx={chip} />
        </Tooltip>
      )}
    </Stack>
  );
}

// ---------------------------------------------------------------------------
// Gün görünümü
// ---------------------------------------------------------------------------

const pad = (n: number) => String(n).padStart(2, '0');

export function ShiftDayView({
  branchId,
  businessId,
  date,
  canManage,
  ShiftDialog,
  onDate,
  onOpenWeek,
}: {
  branchId: string;
  businessId?: string;
  date: Date;
  canManage: boolean;
  /** Verilirse planlayan gün görünümünde vardiya ekler ve düzenler. */
  ShiftDialog?: ShiftDialogComponent;
  onDate(d: Date): void;
  onOpenWeek(d: Date): void;
}) {
  const key = dayKey(date);
  const week = useMemo(() => startOfWeek(parseDay(key)!), [key]);
  const weekKey = dayKey(week);
  // Haftanın vardiyaları istenir: düzenleme penceresindeki "Haftaya kopyala" kişinin haftasını görür.
  // Çizelge yalnız güne değenleri gösterir.
  const params = useMemo(() => ({ from: week.toISOString(), to: addDays(week, 7).toISOString(), branchId }), [weekKey, branchId]); // eslint-disable-line react-hooks/exhaustive-deps
  const shifts = useShifts(params, !!branchId);
  const staff = useBranchStaff(branchId, canManage);
  const editable = canManage && !!ShiftDialog;
  const [editing, setEditing] = useState<Editing | null>(null);
  const [draftEditing, setDraftEditing] = useState<DraftEditing | null>(null);
  const drafts = useShiftDrafts(branchId, week, canManage);
  const dayDrafts = (drafts.data ?? []).filter((d) => dayKey(new Date(d.startsAt)) === key).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const weekDays = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(week, i)), [week]);
  const people: StaffPerson[] = useMemo(() => {
    const list = [...(staff.data ?? [])];
    for (const s of shifts.data ?? []) if (!list.some((p) => p.membershipId === s.membershipId)) list.push({ membershipId: s.membershipId, fullName: s.personName, roleName: '' });
    return list;
  }, [staff.data, shifts.data]);
  const addShift = (membershipId = people[0]?.membershipId ?? '') => setEditing({ day: key, membershipId });
  const editShift = (shift: Shift) => setEditing({ shift, day: dayKey(new Date(shift.startsAt)), membershipId: shift.membershipId });
  const summary = useShiftWeekSummary(branchId, dayKey(startOfWeek(date)), canManage);
  const sum = summary.data?.branchId === branchId ? summary.data : undefined;
  const timeline = useMemo(() => dayTimeline(shifts.data ?? [], date), [shifts.data, key]); // eslint-disable-line react-hooks/exhaustive-deps
  const leaves = dayExtras(key, [sum], []).leaves;
  const leaveOf = (membershipId: string) => leaves.find((l) => l.membershipId === membershipId && l.status === 'APPROVED') ?? leaves.find((l) => l.membershipId === membershipId);
  const offOf = (membershipId: string) => (sum?.offDays ?? []).find((o) => o.membershipId === membershipId && o.day === key);
  const roleOf = (membershipId: string) => staff.data?.find((p) => p.membershipId === membershipId)?.roleName ?? '';
  const holiday = dayExtras(key, [sum], []).holiday;
  const working = new Set(timeline.rows.map((r) => r.membershipId));
  const offList = leaves.filter((l) => !working.has(l.membershipId));
  const span = timeline.endHour - timeline.startHour;
  const pct = (minute: number) => `${((minute - timeline.startHour * 60) / (span * 60)) * 100}%`;
  const conflicts = timeline.rows.filter((r) => r.blocks.some((b) => b.overlap) || (leaveOf(r.membershipId)?.status === 'APPROVED' && !leaveOf(r.membershipId)?.startTime)).length;

  return (
    <Box component="section" aria-label={translate('Günlük vardiya çizelgesi')}>
      <NavBar label={fmtLongDay(date)} prev={translate('Önceki gün')} next={translate('Sonraki gün')} onPrev={() => onDate(addDays(date, -1))} onNext={() => onDate(addDays(date, 1))} onToday={() => onDate(new Date())} today={translate('Bugün')} />
      <Stack direction="row" spacing={1} sx={{ mb: 2, flexWrap: 'wrap', '@media print': { display: 'none' } }} useFlexGap>
        {editable && (
          <Button size="small" variant="contained" startIcon={<AddIcon />} onClick={() => addShift()} disabled={!people.length}>
            {translate('Vardiya ekle')}
          </Button>
        )}
        {canManage && (
          <Button size="small" variant="outlined" onClick={() => setDraftEditing({ day: key, membershipId: people[0]?.membershipId ?? '' })} disabled={!people.length}>
            {translate('Taslak ekle')}
          </Button>
        )}
        <Button size="small" variant="outlined" onClick={() => onOpenWeek(date)}>
          {translate('Haftada düzenle')}
        </Button>
      </Stack>
      <ErrorAlert error={shifts.error ?? drafts.error} />
      {holiday && (
        <Alert severity="info" sx={{ mb: 2 }}>
          {holiday}
        </Alert>
      )}
      {shifts.isPending ? (
        <Loading label={translate('Gün yükleniyor')} />
      ) : shifts.error ? null : timeline.rows.length === 0 ? (
        <>
          <EmptyState
            title={translate('Bu gün plan yok')}
            text={editable ? translate('Bu güne henüz vardiya yazılmadı. Buradan ekleyebilir ya da haftalık ızgarada planlayabilirsiniz.') : translate('Bu güne henüz vardiya yazılmadı. Haftalık ızgaradan ekleyebilirsiniz.')}
            action={
              <Button variant={editable ? 'outlined' : 'contained'} onClick={() => onOpenWeek(date)}>
                {translate('Haftaya git')}
              </Button>
            }
          />
          <DayDrafts drafts={dayDrafts} onEdit={(d) => setDraftEditing({ draft: d, day: key, membershipId: d.membershipId ?? '' })} />
          <OffList leaves={offList} />
        </>
      ) : (
        <>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }} role="status" data-testid="day-totals">
            {translate('{vardiya} vardiya · {kisi} kişi · {saat}', { vardiya: timeline.totals.count, kisi: timeline.totals.people, saat: fmtHours(timeline.totals.hours) })}
            {conflicts ? translate(' · {conflicts} kişide çakışma ya da izin var', { conflicts }) : ''}
          </Typography>
          <Card variant="outlined" sx={{ mb: 2, overflowX: 'auto' }}>
            <Box sx={{ minWidth: 560 }} role="img" aria-label={translate('Zaman çizelgesi, {baslangic}:00 ile {bitis}:00 arası', { baslangic: pad(timeline.startHour), bitis: pad(timeline.endHour % 24) })}>
              <Box sx={{ display: 'flex', alignItems: 'flex-end' }}>
                <Box sx={{ width: 140, flexShrink: 0 }} />
                <Box sx={{ position: 'relative', flex: 1, height: 22 }}>
                  {Array.from({ length: span + 1 }, (_, i) => (
                    <Typography
                      key={i}
                      component="span"
                      variant="caption"
                      color="text.secondary"
                      sx={{ position: 'absolute', left: `${(i / span) * 100}%`, transform: i === 0 ? 'none' : i === span ? 'translateX(-100%)' : 'translateX(-50%)', fontSize: 11, fontVariantNumeric: 'tabular-nums' }}
                    >
                      {pad((timeline.startHour + i) % 24)}
                    </Typography>
                  ))}
                </Box>
              </Box>
              {timeline.rows.map((r) => (
                <Box key={r.membershipId} sx={(t) => ({ display: 'flex', alignItems: 'center', borderTop: `1px solid ${dsOf(t).line}` })}>
                  <Box sx={(t) => ({ width: 140, flexShrink: 0, px: 1, py: 0.75, position: 'sticky', left: 0, bgcolor: dsOf(t).surface, zIndex: 1 })}>
                    <Typography variant="body2" fontWeight={600} noWrap title={r.personName}>
                      {r.personName}
                    </Typography>
                    <Typography variant="caption" color="text.secondary" noWrap component="div">
                      {fmtHours(r.minutes / 60)}
                    </Typography>
                  </Box>
                  <Box
                    sx={(t) => ({
                      position: 'relative',
                      flex: 1,
                      height: 40,
                      backgroundImage: columnStripes(dsOf(t).line, span),
                    })}
                  >
                    {r.blocks.map((b) => {
                      const tone = b.overlap ? 'crit' : b.availability ? 'warn' : 'plain';
                      return (
                        <Tooltip key={b.shift.id} title={editable ? translate('{blockTitle} · Düzenlemek için tıklayın', { blockTitle: blockTitle(b) }) : blockTitle(b)}>
                          <Box
                            // Fareyle kısa yol; klavye ve ekran okuyucu için aynı iş aşağıdaki tablodaki düğmede.
                            onClick={editable ? () => editShift(b.shift) : undefined}
                            data-testid={`timeline-${b.shift.id}`}
                            sx={(t) => {
                              const ds = dsOf(t);
                              return {
                                position: 'absolute',
                                top: 6,
                                bottom: 6,
                                left: pct(b.from),
                                width: `calc(${pct(b.to)} - ${pct(b.from)})`,
                                minWidth: 4,
                                borderRadius: 1,
                                border: `1px solid ${ds.line}`,
                                bgcolor: tone === 'crit' ? ds.critSoft : tone === 'warn' ? ds.warnSoft : ds.accentSoft,
                                px: 0.5,
                                overflow: 'hidden',
                                whiteSpace: 'nowrap',
                                fontSize: 11.5,
                                fontWeight: 600,
                                lineHeight: '26px',
                                fontVariantNumeric: 'tabular-nums',
                                cursor: editable ? 'pointer' : undefined,
                                '&:hover': editable ? { borderColor: ds.accent } : undefined,
                              };
                            }}
                          >
                            {b.before ? '← ' : ''}
                            {timeOf(b.shift.startsAt)}–{timeOf(b.shift.endsAt)}
                            {b.after ? ' →' : ''}
                          </Box>
                        </Tooltip>
                      );
                    })}
                  </Box>
                </Box>
              ))}
              <Box sx={(t) => ({ display: 'flex', alignItems: 'center', borderTop: `1px solid ${dsOf(t).line2}` })}>
                <Box sx={{ width: 140, flexShrink: 0, px: 1, py: 0.5 }}>
                  <Typography variant="caption" color="text.secondary">
                    {translate('Çalışan kişi')}
                  </Typography>
                </Box>
                <Box sx={{ flex: 1, display: 'grid', gridTemplateColumns: `repeat(${span}, minmax(0, 1fr))` }}>
                  {timeline.coverage.map((n, i) => (
                    <Typography key={i} component="span" variant="caption" sx={{ textAlign: 'center', fontVariantNumeric: 'tabular-nums', color: n ? 'text.primary' : 'text.disabled' }}>
                      {n}
                    </Typography>
                  ))}
                </Box>
              </Box>
            </Box>
          </Card>
          <TableContainer component={Card} variant="outlined" sx={{ position: 'relative' /* gizli başlık metni sayfayı genişletmesin */ }}>
            <Table size="small" aria-label={translate('Günün vardiyaları')}>
              <TableHead>
                <TableRow>
                  <TableCell>{translate('Kişi')}</TableCell>
                  <TableCell>{translate('Saat')}</TableCell>
                  <TableCell>{translate('Süre')}</TableCell>
                  <TableCell>{translate('Durum')}</TableCell>
                  {editable && (
                    <TableCell align="right">
                      <Box component="span" sx={srOnly}>
                        {translate('İşlem|eylem')}
                      </Box>
                    </TableCell>
                  )}
                </TableRow>
              </TableHead>
              <TableBody>
                {timeline.rows.flatMap((r) =>
                  r.blocks.map((b) => {
                    const leave = leaveOf(r.membershipId);
                    const source = shiftSourceLabel(b.shift.source);
                    const off = offOf(r.membershipId);
                    return (
                      <TableRow key={b.shift.id}>
                        <TableCell>
                          <Typography variant="body2" fontWeight={600}>
                            {r.personName}
                          </Typography>
                          {roleOf(r.membershipId) && (
                            <Typography variant="caption" color="text.secondary">
                              {roleOf(r.membershipId)}
                            </Typography>
                          )}
                        </TableCell>
                        <TableCell sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                          {timeOf(b.shift.startsAt)}–{timeOf(b.shift.endsAt)}
                          {b.after ? translate(' (ertesi gün)') : b.before ? translate(' (önceki günden)') : ''}
                          {source && (
                            <Typography component="div" variant="caption" color="text.secondary">
                              {source}
                            </Typography>
                          )}
                        </TableCell>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtHours(hoursOf(b.shift))}</TableCell>
                        <TableCell>
                          <Stack direction="row" spacing={0.5} useFlexGap flexWrap="wrap" alignItems="center">
                            {b.overlap && <Chip size="small" color="error" label={translate('Çakışma')} sx={{ height: 20, fontSize: 11, fontWeight: 600 }} />}
                            {leave && <LeaveBadge leave={leave} />}
                            {!leave && off && <Chip size="small" variant="outlined" label={off.reason === 'HOLIDAY' ? off.name || translate('Resmî tatil') : translate('Hafta tatili')} sx={{ height: 20, fontSize: 11, fontWeight: 600 }} />}
                            {b.availability && (
                              <Tooltip title={b.availability}>
                                <Chip size="small" color="warning" label={translate('Müsaitlik dışı')} sx={{ height: 20, fontSize: 11, fontWeight: 600 }} />
                              </Tooltip>
                            )}
                            {b.shift.note && (
                              <Typography variant="caption" color="text.secondary">
                                {b.shift.note}
                              </Typography>
                            )}
                            {!b.overlap && !leave && !off && !b.availability && !b.shift.note && (
                              <Typography variant="caption" color="text.disabled">
                                –
                              </Typography>
                            )}
                          </Stack>
                        </TableCell>
                        {editable && (
                          <TableCell align="right" sx={{ '@media print': { display: 'none' } }}>
                            <Tooltip title={translate('Düzenle')}>
                              <IconButton size="small" aria-label={translate('{personName} {baslangic}–{bitis} vardiyasını düzenle', { personName: r.personName, baslangic: timeOf(b.shift.startsAt), bitis: timeOf(b.shift.endsAt) })} onClick={() => editShift(b.shift)}>
                                <EditIcon fontSize="small" />
                              </IconButton>
                            </Tooltip>
                          </TableCell>
                        )}
                      </TableRow>
                    );
                  }),
                )}
              </TableBody>
            </Table>
          </TableContainer>
          <DayDrafts drafts={dayDrafts} onEdit={(d) => setDraftEditing({ draft: d, day: key, membershipId: d.membershipId ?? '' })} />
          <OffList leaves={offList} />
        </>
      )}
      {editing && ShiftDialog && (
        <ShiftDialog
          key={editing.shift?.id ?? `new-${editing.day}`}
          editing={editing}
          branchId={branchId}
          businessId={businessId}
          people={people}
          weekDays={weekDays}
          weekShifts={shifts.data ?? []}
          onClose={() => setEditing(null)}
        />
      )}
      {draftEditing && <DraftDialog editing={draftEditing} branchId={branchId} people={people} onClose={() => setDraftEditing(null)} />}
    </Box>
  );
}

/** Günün taslakları (yayınlanmamış); tıklanınca taslak penceresi açılır. Yalnız planlayan görür. */
function DayDrafts({ drafts, onEdit }: { drafts: ShiftDraft[]; onEdit(d: ShiftDraft): void }) {
  if (!drafts.length) return null;
  return (
    <Box sx={{ mt: 2 }} component="section" aria-label={translate('Günün taslakları')}>
      <Typography variant="subtitle2" sx={{ mb: 1 }}>
        {translate('Taslaklar ({n}) · onaylanınca yayınlanır', { n: drafts.length })}
      </Typography>
      <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))' }}>
        {drafts.map((d) => (
          <Box key={d.id}>
            <Typography variant="caption" color="text.secondary" component="div" noWrap>
              {d.personName}
            </Typography>
            <DraftBlock draft={d} onClick={() => onEdit(d)} />
          </Box>
        ))}
      </Box>
    </Box>
  );
}

function blockTitle(b: TimelineBlock): string {
  return [
    `${b.shift.personName} ${timeOf(b.shift.startsAt)}–${timeOf(b.shift.endsAt)}`,
    b.overlap ? translate('Aynı saatte başka vardiyası var') : null,
    b.availability,
    b.shift.note,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** O gün vardiyası olmayan izinliler. */
function OffList({ leaves }: { leaves: Leave[] }) {
  if (!leaves.length) return null;
  return (
    <Box sx={{ mt: 2 }} component="section" aria-label={translate('Bu gün izinli olanlar')}>
      <Typography variant="subtitle2" sx={{ mb: 1 }}>
        {translate('İzinli olanlar')}
      </Typography>
      <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
        {leaves.map((l) => (
          <Stack key={l.id} direction="row" spacing={0.5} alignItems="center">
            <Typography variant="body2">{l.personName}</Typography>
            <LeaveBadge leave={l} />
          </Stack>
        ))}
      </Stack>
    </Box>
  );
}
