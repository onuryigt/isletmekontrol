import { ShiftOrigin } from './ShiftOrigin';
import AddIcon from '@mui/icons-material/Add';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import DownloadIcon from '@mui/icons-material/Download';
import PrintIcon from '@mui/icons-material/Print';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import ViewWeekIcon from '@mui/icons-material/ViewWeek';
import WarningIcon from '@mui/icons-material/WarningAmber';
import {
  ButtonBase,
  TableFooter,
  Alert,
  Box,
  Button,
  Card,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  IconButton,
  MenuItem,
  Stack,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { FormEvent, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';

import type { BranchAvailability, Shift, StaffPerson } from '../../api/types';
import { AvailabilityConfirmDialog } from '../../components/AvailabilityConfirm';
import { ShiftAlternatives, ShiftIssueBox, ShiftWarningDialog } from '../../components/ShiftIssues';
import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { useNarrowScreen } from '../../components/ResponsiveTable';
import { dsOf } from '../../design/ds';
import { availabilityConflict, availabilityWarning, isWholeDay, slotText } from '../../lib/availability';
import { addDays, dayKey, fmtDay, fmtMoney, fmtPct, shiftTimes, startOfWeek, timeOf, fmtNumber } from '../../lib/format';
import { can } from '../../lib/permissions';
import {
  type ShiftCheckInput,
  useAccountMutation,
  useBranchAvailability,
  useBranches,
  useBranchStaff,
  useBusinesses,
  useShiftCheck,
  useShiftRequestsToDecide,
  useShifts,
  useShiftWeekSummary,
} from '../../lib/queries';
import { blockingIssues, hoursText, shiftBlockConflict, shiftWarningConflict, type ShownIssue, warningIssues } from '../../lib/shiftIssues';
import { useDebounced } from '../../lib/useDebounced';
import { useSharedBranch } from '../../lib/sharedBranch';
import { waitingCount } from '../../lib/shiftRequests';
import { useAccess } from '../../lib/session';
import { BranchSelect } from './BranchFilter';
import { ApplyTemplateDialog, SaveWeekAsTemplateDialog } from './ShiftTemplatesPage';
import { NoPlanNotice, QuickShiftStrip, SuggestPlanButton, useQuickAssign } from './ShiftSuggest';
import type { QuickShift } from '../../api/phase41';
import { targetText } from '../../lib/shiftSuggest';
import { CopyShiftToWeekDialog, QuickHoursInput, QuickShiftChips, ShiftListMenu, StaffingGapsAlert, StationField } from './ShiftPlanExtras';
import { OffDayBadge, ShiftCellLeaveMenu } from './leave/ShiftCellLeaveMenu';
import { DraftBar, DraftBlock, DraftDialog, type DraftEditing, useShiftDrafts } from './ShiftDrafts';
import { FixedShiftDrift } from './person/FixedShiftDrift';
import { PlanViewSwitch, type PlanViewState, ShiftCalendarPage, usePlanView } from './ShiftCalendarViews';
import { PhoneDayPlan } from './PhoneDayPlan';
import { LaborTarget } from './LaborTarget';
import { ShiftDocumentGaps } from './ShiftDocumentGaps';
import { SolePeople } from './SolePeople';
import { CoveragePanel, downloadShiftsCsv, LeaveBadge, leaveOn, offDayOn, PersonHours, WeekAlerts, WeekTiles } from './ShiftWeekInsights';
import { t as translate } from '../../i18n';

export type Editing = { shift?: Shift; day: string; membershipId: string; start?: string; end?: string };
type AvailabilityDay = BranchAvailability['people'][number]['days'][number];
type AvailabilityLookup = (membershipId: string, day: string) => AvailabilityDay | undefined;

/** Kişinin o günkü müsaitliği; ayrıntı ipucunda. Yeşil uygun saatler, kırmızı uygun olmadığı, gri bilgi yok. */
function AvailabilityCell({ day }: { day: AvailabilityDay | undefined }) {
  if (!day || day.slots.length === 0) {
    return (
      <Typography variant="caption" color="text.disabled" aria-label={translate('Müsaitlik bilgisi yok')}>
        –
      </Typography>
    );
  }
  const detail = `${day.source === 'DATE' ? translate('Tek seferlik') : translate('Haftalık')}: ${day.slots.map((x) => slotText(x) + (x.note ? ` (${x.note})` : '')).join(', ')}`;
  return (
    <Tooltip title={detail}>
      <Box sx={{ lineHeight: 1.2 }}>
        {day.slots.map((x) => (
          <Typography key={x.id} variant="caption" component="div" sx={(t) => ({ color: x.kind === 'AVAILABLE' ? dsOf(t).good : dsOf(t).crit })} fontWeight={600}>
            {x.kind === 'AVAILABLE' ? `${x.start}–${x.end}` : isWholeDay(x) ? translate('Uygun değil') : `✕ ${x.start}–${x.end}`}
          </Typography>
        ))}
      </Box>
    </Tooltip>
  );
}

/** "7,5 sa" */
const fmtHours = (h: number) => translate('{saat} sa', { saat: fmtNumber(Math.round(h * 10) / 10, 1) });

/**
 * Plandaki vardiya bloğu: saat aralığı ve süre.
 * Müsaitlik uyarısı kritik, açık talep dikkat tonunda; renk tek başına
 * anlam taşımaz (uyarıda ikon, ipucunda açıklama).
 */
function ShiftBlock({ shift, tone, onClick }: { shift: Shift; tone: 'plain' | 'warn' | 'crit'; onClick?: () => void }) {
  const hours = (new Date(shift.endsAt).getTime() - new Date(shift.startsAt).getTime()) / 3_600_000;
  const label = `${timeOf(shift.startsAt)}–${timeOf(shift.endsAt)}`;
  return (
    <ButtonBase
      onClick={onClick}
      disabled={!onClick}
      aria-label={onClick ? translate('{personName} {label} vardiyasını düzenle', { personName: shift.personName, label }) : undefined}
      sx={(t) => {
        const ds = dsOf(t);
        return {
          display: 'flex',
          alignItems: 'center',
          gap: 0.5,
          width: '100%',
          minWidth: 96,
          px: 1,
          py: 0.5,
          borderRadius: 1.5,
          border: `1px solid ${ds.line}`,
          bgcolor: tone === 'crit' ? ds.critSoft : tone === 'warn' ? ds.warnSoft : ds.surface,
          color: ds.ink,
          textAlign: 'left',
          '&:hover': { borderColor: ds.line2 },
          '&.Mui-disabled': { color: ds.ink },
          '&.Mui-focusVisible': { outline: `2px solid ${ds.accent}`, outlineOffset: 1 },
        };
      }}
    >
      {tone === 'crit' && <WarningIcon aria-label={translate('Müsaitlik uyarısı')} sx={{ fontSize: 14 }} />}
      <Box component="span" sx={{ lineHeight: 1.2 }}>
        <Box component="span" sx={{ display: 'block', fontSize: 12.5, fontWeight: 600, whiteSpace: 'nowrap', letterSpacing: '-0.02em' }}>
          {label}
        </Box>
        <Box component="span" sx={{ display: 'block', fontSize: 11, color: 'text.secondary' }}>
          {fmtHours(hours)}
        </Box>
      </Box>
    </ButtonBase>
  );
}

/** Görünüm adres çubuğunda (`?gorunum=ay|gun&tarih=`); ay ve gün görünümü ShiftCalendarViews'da. */
export function ShiftPlanPage() {
  const plan = usePlanView();
  return plan.view === 'hafta' ? <ShiftWeekPlan plan={plan} /> : <ShiftCalendarPage plan={plan} ShiftDialog={ShiftDialog} />;
}

function ShiftWeekPlan({ plan }: { plan: PlanViewState }) {
  const { data: access } = useAccess();
  const branches = useBranches();
  const businesses = useBusinesses(can(access, 'BUSINESS_VIEW'));
  const [branchId, setBranchId] = useSharedBranch(branches.data);
  const [week, setWeek] = useState(() => startOfWeek(plan.date));
  const [editing, setEditing] = useState<Editing | null>(null);
  const navigate = useNavigate();
  const canManage = can(access, 'SHIFT_MANAGE');
  const canAssignLeave = can(access, 'LEAVE_MANAGE');
  const [leaveNotice, setLeaveNotice] = useState<string | null>(null);
  const [showAvailability, setShowAvailability] = useState(true);
  // Hücreye klavyeyle saat yazma (41. aşama): açıkken her hücrede küçük bir saat kutusu durur.
  const [quickEntry, setQuickEntry] = useState(false);
  // Şablonlar sayfasındaki "Bir haftaya uygula" buraya ?sablon=<id> ile gelir.
  const [search, setSearch] = useSearchParams();
  const [applying, setApplying] = useState<{ templateId?: string; copyFrom?: string } | null>(() => (search.get('sablon') ? { templateId: search.get('sablon')! } : null));
  const [savingWeek, setSavingWeek] = useState(false);
  // Hazır vardiya şeridi (56. aşama): seçiliyken hücredeki + doğrudan ekler.
  const [armed, setArmed] = useState<QuickShift | null>(null);
  const phone = useNarrowScreen();
  const [tools, setTools] = useState(false);
  // Taslaklar onaylanınca çubuk kapanmaz: "6 vardiya yayınlandı" yazısı onun içindedir.
  const [drafted, setDrafted] = useState(false);
  // Taslak plan: açıkken hücredeki + taslak ekler; "Tümünü onayla" yayınlar.
  const [draftMode, setDraftMode] = useState(false);
  const [draftEditing, setDraftEditing] = useState<DraftEditing | null>(null);
  const closeApply = () => {
    setApplying(null);
    if (search.has('sablon')) {
      search.delete('sablon');
      setSearch(search, { replace: true });
    }
  };

  useEffect(() => {
    if (!branchId && branches.data?.length) setBranchId(branches.data[0].id, { remember: false });
  }, [branchId, branches.data]);

  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(week, i)), [week]);
  const params = useMemo(() => ({ from: week.toISOString(), to: addDays(week, 7).toISOString(), branchId }), [week, branchId]);
  const shifts = useShifts(params, !!branchId);
  const drafts = useShiftDrafts(branchId || undefined, week, canManage);
  const draftList = drafts.data ?? [];
  if (draftList.length > 0 && !drafted) setDrafted(true);
  const unassignedDrafts = draftList.filter((x) => !x.membershipId);
  const staff = useBranchStaff(branchId || undefined, canManage);
  const requests = useShiftRequestsToDecide('OPEN', canManage && !!branchId, branchId || undefined);
  const waiting = waitingCount(requests.data);
  const availability = useBranchAvailability(branchId || undefined, dayKey(days[0]), dayKey(days[6]), canManage);
  const availabilityOf: AvailabilityLookup = useMemo(() => {
    const byPerson = new Map((availability.data?.people ?? []).map((p) => [p.membershipId, new Map(p.days.map((d) => [d.date, d]))]));
    return (membershipId, day) => byPerson.get(membershipId)?.get(day);
  }, [availability.data]);
  const weekStart = dayKey(days[0]);
  const summary = useShiftWeekSummary(branchId || undefined, weekStart, canManage);
  const sum = summary.data?.weekStart === weekStart && summary.data.branchId === branchId ? summary.data : undefined;
  const personSummary = (membershipId: string) => sum?.people.find((p) => p.membershipId === membershipId);
  const daySummary = (d: Date) => sum?.days.find((x) => x.date === dayKey(d));
  const branchName = branches.data?.find((b) => b.id === branchId)?.name ?? '';
  const businessId = branches.data?.find((b) => b.id === branchId)?.businessId;
  const quick = useQuickAssign(branchId ?? '', (day, membershipId, start, end) => setEditing({ day, membershipId, start, end }));
  useEffect(() => setArmed(null), [branchId]);
  const openShiftIds = useMemo(() => new Set((requests.data ?? []).flatMap((r) => [r.shift.id, ...(r.targetShift ? [r.targetShift.id] : [])])), [requests.data]);

  const people: StaffPerson[] = useMemo(() => {
    const list = [...(staff.data ?? [])];
    for (const s of shifts.data ?? []) {
      if (!list.some((p) => p.membershipId === s.membershipId)) list.push({ membershipId: s.membershipId, fullName: s.personName, roleName: '' });
    }
    return list;
  }, [staff.data, shifts.data]);

  const cell = (membershipId: string, day: Date) =>
    (shifts.data ?? []).filter((s) => s.membershipId === membershipId && dayKey(new Date(s.startsAt)) === dayKey(day));
  const todayKey = dayKey(new Date());
  const dayTotals = (day: Date) => {
    const list = (shifts.data ?? []).filter((s) => dayKey(new Date(s.startsAt)) === dayKey(day));
    return {
      count: list.length,
      people: new Set(list.map((s) => s.membershipId)).size,
      hours: list.reduce((sum, s) => sum + (new Date(s.endsAt).getTime() - new Date(s.startsAt).getTime()) / 3_600_000, 0),
    };
  };
  const totalHours = (membershipId: string) =>
    (shifts.data ?? [])
      .filter((s) => s.membershipId === membershipId)
      .reduce((sum, s) => sum + (new Date(s.endsAt).getTime() - new Date(s.startsAt).getTime()) / 3_600_000, 0);

  // Geniş ekranda plan üstünde, telefonda plan altında duran parçalar; telefonda araçlar tek düğmenin arkasındadır.
  const planTools = (
    <>
      {canManage && (
        <FormControlLabel control={<Switch checked={showAvailability} onChange={(e) => setShowAvailability(e.target.checked)} />} label={translate('Müsaitliği göster')} />
      )}
      {canManage && branchId && (
        <FormControlLabel
          sx={{ '@media print': { display: 'none' } }}
          control={<Switch checked={quickEntry} onChange={(e) => setQuickEntry(e.target.checked)} />}
          label={translate('Klavyeyle saat yaz')}
        />
      )}
      {canManage && branchId && (
        <Stack direction="row" spacing={1} sx={{ ml: { sm: 'auto' }, flexWrap: 'wrap', '@media print': { display: 'none' } }} useFlexGap>
          <SuggestPlanButton branchId={branchId} weekStart={weekStart} onApplied={setLeaveNotice} />
          <Button variant="outlined" startIcon={<ViewWeekIcon />} onClick={() => setApplying({})}>
            {translate('Şablondan oluştur')}
          </Button>
          <Button variant="outlined" startIcon={<ContentCopyIcon />} onClick={() => setApplying({ copyFrom: dayKey(addDays(week, -7)) })}>
            {translate('Geçen haftayı kopyala')}
          </Button>
          <Button onClick={() => setSavingWeek(true)} disabled={!shifts.data?.length}>
            {translate('Haftayı şablon yap')}
          </Button>
        </Stack>
      )}
    </>
  );
  const fileTools = (
    <>
      {branchId && (
        <Stack direction="row" spacing={1} sx={{ mb: 2, flexWrap: 'wrap', '@media print': { display: 'none' } }} useFlexGap>
          {(shifts.data?.length ?? 0) > 0 && (
            <>
              <Button size="small" startIcon={<DownloadIcon />} onClick={() => downloadShiftsCsv(shifts.data!, people, weekStart, branchName, sum)}>
                {translate('Listeyi indir')}
              </Button>
              <Button size="small" startIcon={<PrintIcon />} onClick={() => window.print()}>
                {translate('Yazdır')}
              </Button>
            </>
          )}
          <ShiftListMenu week={week} branchId={branchId} />
        </Stack>
      )}
    </>
  );
  const draftTools = (
    <>
      {canManage && branchId && (
        <DraftBar branchId={branchId} week={week} drafts={draftList} error={drafts.error} draftMode={draftMode} onDraftMode={setDraftMode} />
      )}
      {canManage && branchId && <QuickShiftStrip businessId={businessId} armed={armed} onArm={setArmed} />}
    </>
  );
  const notes = (
    <>
      {canManage && staff.data && shifts.data && (
        <NoPlanNotice names={(staff.data ?? []).filter((p) => !shifts.data!.some((s) => s.membershipId === p.membershipId)).map((p) => p.fullName)} />
      )}
      {sum && <WeekTiles summary={sum} />}
      {sum && canManage && <LaborTarget summary={sum} />}
      {sum && <WeekAlerts summary={sum} />}
      {branchId && <StaffingGapsAlert branchId={branchId} weekStart={weekStart} enabled={canManage} />}
      {branchId && can(access, 'PERSONNEL_VIEW') && <ShiftDocumentGaps key={`${branchId}-${weekStart}`} branchId={branchId} weekStart={weekStart} />}
      {canManage && branchId && <SolePeople key={`yedek-${branchId}`} branchId={branchId} />}
      {canManage && branchId && can(access, 'ATTENDANCE_VIEW') && <FixedShiftDrift key={branchId} branchId={branchId} />}
    </>
  );
  const availabilityNote = (
    <>
      {canManage && (availability.data?.people.length ?? 0) > 0 && !availability.data!.people.some((p) => p.hasWeekly) && (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {translate('Bu şubede henüz kimse haftalık müsaitliğini girmedi. Personel telefonundaki "Müsaitliğim" ekranından girebilir.')}
        </Typography>
      )}
    </>
  );

  const dayCell = (p: (typeof people)[number], d: Date, rowIndex: number, colIndex: number, inRow = false) => (
    <Stack spacing={0.5} alignItems="center" {...(inRow && { direction: 'row', flexWrap: 'wrap', useFlexGap: true })}>
      {(() => {
        const leave = leaveOn(sum, p.membershipId, dayKey(d));
        const off = offDayOn(sum, p.membershipId, dayKey(d));
        return (
          <>
            {leave ? <LeaveBadge leave={leave} /> : off ? <OffDayBadge off={off} /> : null}
            {canManage && sum && (
              <ShiftCellLeaveMenu
                membershipId={p.membershipId}
                personName={p.fullName}
                day={dayKey(d)}
                leave={leave}
                off={off}
                canAssign={canAssignLeave}
                canMark
                onDone={setLeaveNotice}
              />
            )}
          </>
        );
      })()}
      {canManage && showAvailability && availability.data && (!inRow || !!availabilityOf(p.membershipId, dayKey(d))?.slots.length) && <AvailabilityCell day={availabilityOf(p.membershipId, dayKey(d))} />}
      {cell(p.membershipId, d).map((s) => {
        const warn = availabilityWarning(s.availability);
        return (
          <Tooltip key={s.id} title={[warn, s.note, openShiftIds.has(s.id) ? translate('Bu vardiya için açık talep var') : null].filter(Boolean).join(' · ')}>
            <span>
              <ShiftBlock
                tone={warn ? 'crit' : openShiftIds.has(s.id) ? 'warn' : 'plain'}
                shift={s}
                onClick={canManage ? () => setEditing({ shift: s, day: dayKey(new Date(s.startsAt)), membershipId: s.membershipId }) : undefined}
              />
            </span>
          </Tooltip>
        );
      })}
      {canManage &&
        draftList
          .filter((x) => x.membershipId === p.membershipId && dayKey(new Date(x.startsAt)) === dayKey(d))
          .map((x) => <DraftBlock key={x.id} draft={x} onClick={() => setDraftEditing({ draft: x, day: dayKey(new Date(x.startsAt)), membershipId: x.membershipId ?? '' })} />)}
      {canManage && quickEntry && (
        <QuickHoursInput
          label={translate('{fullName} {fmtDay} saat yaz', { fullName: p.fullName, fmtDay: fmtDay(d) })}
          branchId={branchId}
          membershipId={p.membershipId}
          day={dayKey(d)}
          row={rowIndex}
          col={colIndex}
          onNeedsDialog={(start, end) => setEditing({ day: dayKey(d), membershipId: p.membershipId, start, end })}
        />
      )}
      {canManage && (
        <IconButton
          size="small"
          aria-label={
            draftMode ? translate('{fullName} {fmtDay} taslak ekle', { fullName: p.fullName, fmtDay: fmtDay(d) }) : armed ? translate('{fullName} {fmtDay} {name} ekle', { fullName: p.fullName, fmtDay: fmtDay(d), name: armed.name }) : translate('{fullName} {fmtDay} vardiya ekle', { fullName: p.fullName, fmtDay: fmtDay(d) })
          }
          disabled={quick.busy}
          onClick={() =>
            draftMode
              ? setDraftEditing({ day: dayKey(d), membershipId: p.membershipId })
              : armed
                ? quick.assign(armed, dayKey(d), p.membershipId)
                : setEditing({ day: dayKey(d), membershipId: p.membershipId })
          }
          sx={{ opacity: 0.5, '&:hover': { opacity: 1 } }}
        >
          <AddIcon fontSize="small" />
        </IconButton>
      )}
    </Stack>
  );

  return (
    <>
      <PageHeader title={translate('Vardiya planı')} subtitle={translate('Haftalık çalışma saatleri. Personel kendi vardiyasını telefonundan görür.')} />
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} useFlexGap alignItems={{ sm: 'center' }} sx={{ mb: 2, flexWrap: 'wrap' }}>
        {(branches.data?.length ?? 0) > 0 && (
          <Box sx={{ width: { xs: '100%', sm: 280 }, maxWidth: '100%' }}>
            <BranchSelect fullWidth branches={branches.data!} businesses={businesses.data ?? []} value={branchId} onChange={setBranchId} />
          </Box>
        )}
        <Stack direction="row" alignItems="center" spacing={1} useFlexGap sx={{ maxWidth: '100%' }}>
          <IconButton aria-label={translate('Önceki hafta')} onClick={() => setWeek(addDays(week, -7))}>
            <ChevronLeftIcon />
          </IconButton>
          <Typography fontWeight={600} sx={{ minWidth: { xs: 0, sm: 190 }, flex: '1 1 auto', textAlign: 'center' }}>
            {fmtDay(days[0])} – {fmtDay(days[6])}
          </Typography>
          <IconButton aria-label={translate('Sonraki hafta')} onClick={() => setWeek(addDays(week, 7))}>
            <ChevronRightIcon />
          </IconButton>
          <Button size="small" sx={{ whiteSpace: 'nowrap', flexShrink: 0 }} onClick={() => setWeek(startOfWeek(new Date()))}>
            {translate('Bu hafta')}
          </Button>
        </Stack>
        <PlanViewSwitch value="hafta" onChange={(v) => plan.go(v, days.some((d) => dayKey(d) === todayKey) ? new Date() : week)} />
        {phone && branchId && (
          <Button variant="outlined" aria-expanded={tools} onClick={() => setTools((v) => !v)} sx={{ minHeight: 44 }}>
            {tools ? translate('Plan araçlarını kapat') : translate('Plan araçları')}
          </Button>
        )}
        {(!phone || tools) && planTools}
      </Stack>
      {(!phone || tools) && fileTools}
      {quickEntry && (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2, '@media print': { display: 'none' } }}>
          {translate('Hücredeki kutuya saat aralığını yazıp Enter\'a basın (örnek: 09-17 ya da 09:30-18:00). Yukarı ve aşağı oklar satır değiştirir, Esc kutuyu temizler.')}
        </Typography>
      )}
      {(!phone || tools || draftMode || armed || drafted || draftList.length > 0) && draftTools}
      {quick.problem && (
        <Alert severity="error" sx={{ mb: 2 }} onClose={quick.clear}>
          {quick.problem}
        </Alert>
      )}
      {!phone && notes}
      {leaveNotice && (
        <Alert severity="info" sx={{ mb: 2 }} onClose={() => setLeaveNotice(null)}>
          {leaveNotice}
        </Alert>
      )}
      {waiting > 0 && (
        <Alert
          severity="warning"
          sx={{ mb: 2 }}
          action={
            <Button color="inherit" size="small" onClick={() => navigate('/panel/vardiya-talepleri')}>
              {translate('Talepleri aç')}
            </Button>
          }
        >
          {translate('Bu şubede onayınızı bekleyen {n} vardiya talebi var.', { n: waiting })}
        </Alert>
      )}
      <ErrorAlert error={branches.error ?? shifts.error ?? staff.error} />
      {!phone && availabilityNote}
      {branches.isPending || (branchId && shifts.isPending) ? (
        <Loading />
      ) : !branchId ? (
        <EmptyState title={translate('Şube yok')} text={translate('Vardiya planlamak için önce bir şube ekleyin.')} />
      ) : people.length === 0 ? (
        <EmptyState title={translate('Bu şubede kimse yok')} text={translate('Kişiler sayfasından şubeye personel davet edin.')} />
      ) : phone ? (
        <PhoneDayPlan
          days={days}
          people={people}
          shiftsOn={(p, d) => cell(p.membershipId, d)}
          sub={(p) => (
            <>
              {p.roleName ? <><bdi>{p.roleName}</bdi> · </> : ''}
              <PersonHours hours={totalHours(p.membershipId)} person={personSummary(p.membershipId)} limitMinutes={personSummary(p.membershipId)?.limitMinutes ?? sum?.weeklyLimitMinutes ?? null} />
              {canManage && sum && <Box component="span" sx={{ display: 'block' }}>{targetText(personSummary(p.membershipId))}</Box>}
            </>
          )}
          actions={(p, d, row) => dayCell(p, d, row, 0, true)}
          total={(d) => {
            const t = dayTotals(d);
            const x = daySummary(d);
            return [
              t.count ? translate('{people} kişi · {fmtHours}', { people: t.people, fmtHours: fmtHours(t.hours) }) : translate('Bu gün vardiya yok'),
              sum?.costVisible && x?.plannedCost ? translate('maliyet {tutar}', { tutar: fmtMoney(x.plannedCost) }) : null,
              sum?.salesVisible && x?.expectedNet != null ? translate('beklenen ciro {tutar}', { tutar: fmtMoney(x.expectedNet) }) : null,
              sum?.salesVisible && x?.ratio != null ? translate('maliyet {oran}', { oran: fmtPct(x.ratio) }) : null,
            ].filter(Boolean).join(' · ');
          }}
          unassigned={(d) => canManage ? unassignedDrafts.filter((x) => dayKey(new Date(x.startsAt)) === dayKey(d)).map((x) => (
            <DraftBlock key={x.id} draft={x} onClick={() => setDraftEditing({ draft: x, day: dayKey(new Date(x.startsAt)), membershipId: '' })} />
          )) : []}
        />
      ) : (
        <TableContainer component={Card}>
          <Table size="small" aria-label={translate('Haftalık vardiya planı')}>
            <TableHead>
              <TableRow>
                <TableCell sx={{ minWidth: 160 }}>{translate('Kişi')}</TableCell>
                {days.map((d) => (
                  <TableCell
                    key={d.toISOString()}
                    align="center"
                    aria-current={dayKey(d) === todayKey ? 'date' : undefined}
                    sx={(t) => ({ minWidth: 110, ...(dayKey(d) === todayKey ? { color: dsOf(t).ink, fontWeight: 600, boxShadow: `inset 0 -2px 0 ${dsOf(t).ink}` } : {}) })}
                  >
                    {fmtDay(d)}
                  </TableCell>
                ))}
              </TableRow>
            </TableHead>
            <TableBody>
              {people.map((p, rowIndex) => (
                <TableRow key={p.membershipId}>
                  <TableCell>
                    <Typography fontWeight={600} variant="body2">
                      {p.fullName}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {p.roleName ? <><bdi>{p.roleName}</bdi> · </> : ''}
                      <PersonHours hours={totalHours(p.membershipId)} person={personSummary(p.membershipId)} limitMinutes={personSummary(p.membershipId)?.limitMinutes ?? sum?.weeklyLimitMinutes ?? null} />
                    </Typography>
                    {canManage && sum && (
                      <Typography variant="caption" color="text.secondary" component="div" data-testid="person-target">
                        {targetText(personSummary(p.membershipId))}
                      </Typography>
                    )}
                  </TableCell>
                  {days.map((d, colIndex) => (
                    <TableCell key={d.toISOString()} align="center" sx={(t) => ({ verticalAlign: 'top', bgcolor: dayKey(d) === todayKey ? dsOf(t).surface2 : undefined })}>
                      {dayCell(p, d, rowIndex, colIndex)}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
              {canManage && unassignedDrafts.length > 0 && (
                <TableRow data-testid="unassigned-drafts">
                  <TableCell sx={{ verticalAlign: 'top' }}>
                    <Typography variant="body2" fontWeight={600}>
                      {translate('Atanmamış')}
                    </Typography>
                    <Typography variant="caption" color="text.secondary" component="div">
                      {translate('Kişi atayın ya da onayda açık vardiya olarak yayınlansın')}
                    </Typography>
                  </TableCell>
                  {days.map((d) => (
                    <TableCell key={d.toISOString()} align="center" sx={{ verticalAlign: 'top' }}>
                      <Stack spacing={0.5} alignItems="center">
                        {unassignedDrafts
                          .filter((x) => dayKey(new Date(x.startsAt)) === dayKey(d))
                          .map((x) => (
                            <DraftBlock key={x.id} draft={x} onClick={() => setDraftEditing({ draft: x, day: dayKey(new Date(x.startsAt)), membershipId: '' })} />
                          ))}
                      </Stack>
                    </TableCell>
                  ))}
                </TableRow>
              )}
            </TableBody>
            <TableFooter>
              <TableRow>
                <TableCell>{translate('Günlük toplam')}</TableCell>
                {days.map((d) => {
                  const t = dayTotals(d);
                  return (
                    <TableCell key={d.toISOString()} align="center">
                      {t.count ? translate('{people} kişi · {fmtHours}', { people: t.people, fmtHours: fmtHours(t.hours) }) : '–'}
                    </TableCell>
                  );
                })}
              </TableRow>
              {sum?.costVisible && (
                <TableRow>
                  <TableCell>{translate('Planlanan maliyet')}</TableCell>
                  {days.map((d) => {
                    const x = daySummary(d);
                    return (
                      <TableCell key={d.toISOString()} align="center">
                        {x && x.plannedCost ? fmtMoney(x.plannedCost) : '–'}
                      </TableCell>
                    );
                  })}
                </TableRow>
              )}
              {sum?.salesVisible && (
                <TableRow>
                  <TableCell>{translate('Beklenen ciro')}</TableCell>
                  {days.map((d) => {
                    const x = daySummary(d);
                    return (
                      <TableCell key={d.toISOString()} align="center">
                        {x?.expectedNet != null ? fmtMoney(x.expectedNet) : '–'}
                        {x?.ratio != null && (
                          <Typography component="div" variant="caption" color="text.secondary">
                            {translate('maliyet {oran}', { oran: fmtPct(x.ratio) })}
                          </Typography>
                        )}
                      </TableCell>
                    );
                  })}
                </TableRow>
              )}
            </TableFooter>
          </Table>
        </TableContainer>
      )}
      {phone && <Box sx={{ mt: 2 }}>{notes}{availabilityNote}</Box>}
      {sum && people.length > 0 && (
        <Box sx={{ mt: 3, '@media print': { display: 'none' } }}>
          <CoveragePanel summary={sum} initialDay={todayKey} today={todayKey} />
        </Box>
      )}
      {applying && branchId && (
        <ApplyTemplateDialog
          branchId={branchId}
          weekStart={dayKey(week)}
          initialTemplateId={applying.templateId}
          copyFrom={applying.copyFrom}
          onClose={closeApply}
        />
      )}
      {savingWeek && branchId && <SaveWeekAsTemplateDialog branchId={branchId} weekStart={dayKey(week)} onClose={() => setSavingWeek(false)} />}
      {draftEditing && branchId && <DraftDialog editing={draftEditing} branchId={branchId} people={people} onClose={() => setDraftEditing(null)} />}
      {editing && (
        <ShiftDialog
          editing={editing}
          branchId={branchId}
          businessId={businessId}
          people={people}
          availabilityOf={availability.data ? availabilityOf : undefined}
          weekDays={days}
          weekShifts={shifts.data ?? []}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}

/** Vardiya yazma ve düzenleme penceresi; personel kartının vardiya sekmesi de kullanır (57. aşama). */
export function ShiftDialog({
  editing,
  branchId,
  businessId,
  people,
  availabilityOf,
  weekDays,
  weekShifts,
  onClose,
}: {
  editing: Editing;
  branchId: string;
  /** Şubenin işletmesi: hazır vardiyalar ve istasyonlar işletme genelinde tanımlıdır (41. aşama). */
  businessId?: string;
  people: StaffPerson[];
  /** Plan haftasının müsaitlik bilgisi (yalnız o hafta içindeki günler için). */
  availabilityOf?: AvailabilityLookup;
  /** Plandaki hafta ve o haftanın vardiyaları: "Haftaya kopyala" için. */
  weekDays: Date[];
  weekShifts: Shift[];
  onClose(): void;
}) {
  const s = editing.shift;
  const [membershipId, setMember] = useState(editing.membershipId);
  const [day, setDay] = useState(editing.day);
  const [start, setStart] = useState(s ? timeOf(s.startsAt) : (editing.start ?? '09:00'));
  const [end, setEnd] = useState(s ? timeOf(s.endsAt) : (editing.end ?? '17:00'));
  const [copying, setCopying] = useState(false);
  const [note, setNote] = useState(s?.note ?? '');
  const [stationId, setStationId] = useState(s?.stationId ?? '');
  const save = useAccountMutation(
    (api, body: object) => (s ? api.patch<Shift>(`/shifts/${s.id}`, body) : api.post<Shift>('/shifts', body)),
    ['shifts', 'attendance-me'],
  );
  const remove = useAccountMutation((api, id: string) => api.delete(`/shifts/${id}`), ['shifts', 'attendance-me']);
  // Kişi bu saatlerde uygun olmadığını bildirmişse sunucu onay ister; "Yine de ata" aynı isteği onayla yineler.
  const [confirm, setConfirm] = useState<{ body: object; message: string } | null>(null);
  // Sunucu başka bir uyarıyla (kısa dinlenme, haftalık süre) geri çevirirse: "Yine de kaydet".
  const [warnConfirm, setWarnConfirm] = useState<{ body: object; issues: ShownIssue[] } | null>(null);

  // Yazarken önizleme (36. aşama): çakışma ve uyarılar kaydetmeden önce görünür.
  const times = useMemo(() => {
    if (!day || !start || !end) return null;
    const t = shiftTimes(day, start, end);
    return Number.isNaN(t.startsAt.getTime()) || Number.isNaN(t.endsAt.getTime()) ? null : t;
  }, [day, start, end]);
  const checkInput = useMemo<ShiftCheckInput | null>(
    () =>
      membershipId && times
        ? { branchId, membershipId, startsAt: times.startsAt.toISOString(), endsAt: times.endsAt.toISOString(), ...(s ? { exceptShiftId: s.id } : {}), ...(stationId ? { stationId } : {}) }
        : null,
    [branchId, membershipId, times, s, stationId],
  );
  const settledInput = useDebounced(checkInput);
  const check = useShiftCheck(settledInput);
  // Yanıt yalnız formdaki güncel değerlere aitse gösterilir.
  const result = settledInput === checkInput && check.data ? check.data : null;
  const blocks = result ? blockingIssues(result.issues) : [];
  const warns = result ? warningIssues(result.issues) : [];
  const blocked = blocks.length > 0;
  // Yalnız not değişiyorsa sunucu uyarıları yeniden sormaz.
  const planChanged =
    !s || membershipId !== s.membershipId || !times || times.startsAt.getTime() !== new Date(s.startsAt).getTime() || times.endsAt.getTime() !== new Date(s.endsAt).getTime();
  const confirmInline = warns.length > 0 && planChanged && !blocked;
  const alternatives = (result?.alternatives ?? []).filter((a) => people.some((p) => p.membershipId === a.membershipId));

  function submit(e: FormEvent) {
    e.preventDefault();
    const { startsAt, endsAt } = shiftTimes(day, start, end);
    const base = {
      membershipId,
      startsAt: startsAt.toISOString(),
      endsAt: endsAt.toISOString(),
      note: note.trim() || (s ? null : undefined),
      // İstasyon yalnız seçildiyse ya da değiştiyse gönderilir.
      ...(stationId !== (s?.stationId ?? '') ? { stationId: stationId || null } : {}),
    };
    // Uyarılar formda göründüyse "Yine de kaydet" onay sayılır.
    const body = { ...(s ? base : { ...base, branchId }), ...(confirmInline ? { allowWarnings: true } : {}) };
    save.mutate(body, {
      onSuccess: onClose,
      onError: (err) => {
        const message = availabilityConflict(err);
        const issues = shiftWarningConflict(err);
        if (message) setConfirm({ body, message });
        else if (issues) setWarnConfirm({ body, issues });
      },
    });
  }

  const handled = (err: unknown) => !!availabilityConflict(err) || !!shiftWarningConflict(err);
  const raceBlocks = !blocked ? shiftBlockConflict(save.error) : null;

  const dayAvailability = availabilityOf?.(membershipId, day);

  const overnight = start && end && end <= start;
  return (
    <Dialog open onClose={save.isPending || remove.isPending ? undefined : onClose} maxWidth="xs" fullWidth>
      <form onSubmit={submit} noValidate>
        <DialogTitle>{s ? translate('Vardiyayı düzenle') : translate('Vardiya ekle')}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={(handled(save.error) || raceBlocks ? null : save.error) ?? remove.error} />
          <Stack spacing={2} sx={{ mt: 1 }}>
            {s && <ShiftOrigin shift={s} />}
            <TextField select label={translate('Kişi')} value={membershipId} onChange={(e) => setMember(e.target.value)}>
              {people.map((p) => (
                <MenuItem key={p.membershipId} value={p.membershipId}>
                  {p.fullName}
                </MenuItem>
              ))}
            </TextField>
            <TextField type="date" label={translate('Gün')} value={day} onChange={(e) => setDay(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
            <QuickShiftChips
              businessId={businessId}
              onPick={(qs, qe, station) => {
                setStart(qs);
                setEnd(qe);
                if (station) setStationId(station);
              }}
            />
            <Stack direction="row" spacing={2}>
              <TextField fullWidth type="time" label={translate('Başlangıç')} value={start} onChange={(e) => setStart(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
              <TextField
                fullWidth
                type="time"
                label={translate('Bitiş')}
                value={end}
                onChange={(e) => setEnd(e.target.value)}
                helperText={overnight ? translate('Ertesi gün biter.') : ' '}
                slotProps={{ inputLabel: { shrink: true } }}
              />
            </Stack>
            <StationField businessId={businessId} value={stationId} onChange={setStationId} />
            <TextField label={translate('Not')} value={note} onChange={(e) => setNote(e.target.value)} placeholder={translate('Örn. açılış, kasa')} />
            <ShiftIssueBox tone="block" title={translate('Bu vardiya yazılamaz')} issues={blocked ? blocks : (raceBlocks ?? [])} />
            {!blocked && <ShiftIssueBox tone="warn" title={planChanged ? translate('Kaydetmeden önce bakın') : translate('Bu vardiyadaki uyarılar')} issues={warns} />}
            {(blocked || confirmInline) && (
              <ShiftAlternatives
                title={blocked ? translate('Bu saatte uygun olanlar') : translate('Bunun yerine verebileceğiniz kişiler')}
                people={alternatives}
                onPick={setMember}
              />
            )}
            {blocked && !alternatives.length && (
              <Typography variant="body2" color="text.secondary">
                {translate('Bu saatte uygun başka kişi görünmüyor. Saati değiştirebilir ya da açık vardiya olarak yayınlayabilirsiniz.')}
              </Typography>
            )}
            {result && !blocked && times && (
              <Typography variant="body2" color="text.secondary">
                {translate('Bu vardiyayla haftalık plan:')} {hoursText(result.weekMinutes + Math.round((times.endsAt.getTime() - times.startsAt.getTime()) / 60_000))}
              </Typography>
            )}
            {availabilityOf && (
              <Typography variant="body2" color="text.secondary">
                {dayAvailability?.slots.length
                  ? (dayAvailability.source === 'DATE' ? translate('Müsaitlik (tek seferlik): {saatler}', { saatler: dayAvailability.slots.map(slotText).join(', ') }) : translate('Müsaitlik (haftalık): {saatler}', { saatler: dayAvailability.slots.map(slotText).join(', ') }))
                  : dayAvailability
                    ? translate('Bu kişi bu gün için müsaitlik bildirmedi.')
                    : ''}
              </Typography>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          {s && (
            <Box sx={{ flex: 1 }}>
              <Button color="error" onClick={() => remove.mutate(s.id, { onSuccess: onClose })} disabled={remove.isPending}>
                {translate('Sil')}
              </Button>
              <Button onClick={() => setCopying(true)}>{translate('Haftaya kopyala')}</Button>
            </Box>
          )}
          <Button onClick={onClose} disabled={save.isPending || remove.isPending}>{translate('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={save.isPending || blocked || !membershipId || !day || !start || !end}>
            {confirmInline ? translate('Yine de kaydet') : translate('Kaydet')}
          </Button>
        </DialogActions>
      </form>
      {copying && s && (
        <CopyShiftToWeekDialog
          shift={s}
          branchId={branchId}
          weekDays={weekDays}
          personShifts={weekShifts.filter((x) => x.membershipId === s.membershipId)}
          onClose={() => {
            setCopying(false);
            onClose();
          }}
        />
      )}
      <AvailabilityConfirmDialog
        message={confirm?.message ?? null}
        busy={save.isPending}
        error={confirm && save.error && !handled(save.error) ? save.error : undefined}
        onClose={() => setConfirm(null)}
        onConfirm={() =>
          confirm &&
          save.mutate(
            { ...confirm.body, allowUnavailable: true },
            {
              onSuccess: () => {
                setConfirm(null);
                onClose();
              },
            },
          )
        }
      />
      <ShiftWarningDialog
        issues={warnConfirm?.issues ?? null}
        busy={save.isPending}
        error={warnConfirm && save.error && !handled(save.error) ? save.error : undefined}
        onClose={() => setWarnConfirm(null)}
        onConfirm={() =>
          warnConfirm &&
          save.mutate(
            { ...warnConfirm.body, allowWarnings: true },
            {
              onSuccess: () => {
                setWarnConfirm(null);
                onClose();
              },
            },
          )
        }
      />
    </Dialog>
  );
}
