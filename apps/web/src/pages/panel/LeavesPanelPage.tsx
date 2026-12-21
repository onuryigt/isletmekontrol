import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import SearchIcon from '@mui/icons-material/Search';
import WarningIcon from '@mui/icons-material/WarningAmber';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Grid,
  IconButton,
  InputAdornment,
  Link,
  MenuItem,
  Stack,
  Tab,
  Tabs,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';

import type { Leave, LeaveActual, LeaveOverlap, LeaveStatus, LeaveType } from '../../api/types';
import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { StatTile } from '../../components/ui';
import { useDs } from '../../design/ds';
import { addDays, dayKey, fmtDate, LEAVE_STATUS, LEAVE_TYPE_LABEL, startOfWeek } from '../../lib/format';
import { can } from '../../lib/permissions';
import { fmtDays, LEAVE_KEYS, leaveLength, paidLabel, presetRange, RANGE_PRESET_LABEL, RangePreset, useLeavesRange } from '../../lib/leaveTerms';
import { useAccountMutation, useLeaves } from '../../lib/queries';
import { useAccess } from '../../lib/session';
import { LeaveStatusChip, leaveRange } from '../staff/MyLeavePage';
import { AssignLeaveDialog } from './leave/AssignLeaveDialog';
import { LeaveBalancesTab } from './leave/LeaveBalancesTab';
import { LeaveSettingsTab } from './leave/LeaveSettingsTab';
import { RevokeLeaveDialog } from './leave/RevokeLeaveDialog';
import { Row, SimpleTable } from './SalesInsights';

type Deciding = { leave: Leave; decision: 'APPROVED' | 'REJECTED' };
type TabKey = 'PENDING' | 'CALENDAR' | 'ALL' | 'BALANCES' | 'SETTINGS';
/** Açık sekme adreste tutulur: `?sekme=bakiyeler`. */
const TAB_SLUG: Record<TabKey, string> = { PENDING: 'bekleyen', CALENDAR: 'takvim', ALL: 'tumu', BALANCES: 'bakiyeler', SETTINGS: 'ayarlar' };

const DAY_MS = 86_400_000;
const utc = (d: string) => Date.parse(`${d}T00:00:00Z`);
/** İki gün arasındaki fark (b − a). */
const dayDiff = (a: string, b: string) => Math.round((utc(b) - utc(a)) / DAY_MS);

/** Aralığın [from, to] içinde kalan gün sayısı. */
export function daysWithin(l: Pick<Leave, 'startDate' | 'endDate'>, from: string, to: string): number {
  const s = l.startDate > from ? l.startDate : from;
  const e = l.endDate < to ? l.endDate : to;
  return e < s ? 0 : dayDiff(s, e) + 1;
}

export interface LeaveStats {
  pending: number;
  /** En eski bekleyen talebin yaşı (gün). */
  oldestPendingDays: number | null;
  today: Leave[];
  next7People: number;
  monthApprovedDays: number;
}

export function leaveStats(list: Leave[], now = new Date()): LeaveStats {
  const today = dayKey(now);
  const pending = list.filter((l) => l.status === 'PENDING');
  const ages = pending.map((l) => dayDiff(dayKey(new Date(l.createdAt)), today));
  const approved = list.filter((l) => l.status === 'APPROVED');
  const in7 = dayKey(addDays(now, 7));
  const monthStart = dayKey(new Date(now.getFullYear(), now.getMonth(), 1));
  const monthEnd = dayKey(new Date(now.getFullYear(), now.getMonth() + 1, 0));
  return {
    pending: pending.length,
    oldestPendingDays: ages.length ? Math.max(...ages) : null,
    today: approved.filter((l) => l.startDate <= today && l.endDate >= today),
    next7People: new Set(approved.filter((l) => l.startDate <= in7 && l.startDate > today).map((l) => l.membershipId)).size,
    monthApprovedDays: approved.reduce((s, l) => s + daysWithin(l, monthStart, monthEnd), 0),
  };
}

/** "bugün", "dün", "5 gün önce". */
export function agoText(createdAt: string, now = new Date()): string {
  const n = dayDiff(dayKey(new Date(createdAt)), dayKey(now));
  if (n <= 0) return 'bugün';
  if (n === 1) return 'dün';
  return `${n} gün önce`;
}

export function overlapText(o: LeaveOverlap): string {
  const range = o.startDate === o.endDate ? fmtDate(o.startDate) : `${fmtDate(o.startDate)} – ${fmtDate(o.endDate)}`;
  return `${o.personName} (${range}, ${o.status === 'APPROVED' ? 'onaylı' : 'bekliyor'})`;
}

export interface TimelineSegment {
  leave: Leave;
  /** Pencerenin başından itibaren 0 tabanlı gün. */
  start: number;
  span: number;
}

/** Pencereye düşen onaylı ve bekleyen izinler, kişi kişi. */
export function timelineRows(list: Leave[], from: string, days: number): { membershipId: string; personName: string; segments: TimelineSegment[] }[] {
  const to = new Date(utc(from) + (days - 1) * DAY_MS).toISOString().slice(0, 10);
  const rows = new Map<string, { membershipId: string; personName: string; segments: TimelineSegment[] }>();
  for (const l of list) {
    if (l.status !== 'APPROVED' && l.status !== 'PENDING') continue;
    if (l.endDate < from || l.startDate > to) continue;
    const s = l.startDate < from ? from : l.startDate;
    const e = l.endDate > to ? to : l.endDate;
    const row = rows.get(l.membershipId) ?? { membershipId: l.membershipId, personName: l.personName, segments: [] };
    row.segments.push({ leave: l, start: dayDiff(from, s), span: dayDiff(s, e) + 1 });
    rows.set(l.membershipId, row);
  }
  return [...rows.values()].sort((a, b) => a.personName.localeCompare(b.personName, 'tr'));
}

export interface LeaveFilter {
  q: string;
  status: LeaveStatus | '';
  type: LeaveType | '';
}

export function filterLeaves(list: Leave[], f: LeaveFilter): Leave[] {
  const q = f.q.trim().toLocaleLowerCase('tr');
  return list
    .filter((l) => (!f.status || l.status === f.status) && (!f.type || l.type === f.type) && (!q || l.personName.toLocaleLowerCase('tr').includes(q)))
    .sort((a, b) => b.startDate.localeCompare(a.startDate));
}

/** u-rapor-isletme (52): "Gerçekleşen" hücresi metni ve uyarı. */
export function actualText(a: LeaveActual | null | undefined): { text: string; warn: boolean } | null {
  if (!a) return null;
  if (a.workedDays === 0) return { text: `${fmtDays(a.actualDays)} izinli, fark yok`, warn: false };
  const h = Math.floor(a.workedMinutes / 60);
  const m = a.workedMinutes % 60;
  const time = a.workedMinutes ? ` (${h ? `${h} sa` : ''}${h && m ? ' ' : ''}${m ? `${m} dk` : ''})` : '';
  return { text: `${fmtDays(a.actualDays)} izinli · ${a.workedDays} gün çalıştı${time} · fark ${a.diffDays.toLocaleString('tr-TR')} gün`, warn: true };
}

/** Süzülen onaylı izinlerde planlanan ve gerçekleşen toplam. */
export function actualTotals(list: Leave[]): { planned: number; actual: number; worked: number; people: number } | null {
  const rows = list.filter((l) => l.actual);
  if (!rows.length) return null;
  const sum = (f: (a: LeaveActual) => number) => Math.round(rows.reduce((s, l) => s + f(l.actual!), 0) * 100) / 100;
  return { planned: sum((a) => a.plannedDays), actual: sum((a) => a.actualDays), worked: sum((a) => a.workedDays), people: new Set(rows.filter((l) => l.actual!.workedDays > 0).map((l) => l.membershipId)).size };
}

export function LeavesPanelPage() {
  const [params, setParams] = useSearchParams();
  const tab: TabKey = (Object.keys(TAB_SLUG) as TabKey[]).find((k) => TAB_SLUG[k] === params.get('sekme')) ?? 'PENDING';
  const setTab = (t: TabKey) => {
    const next = new URLSearchParams(params);
    if (t === 'PENDING') next.delete('sekme');
    else next.set('sekme', TAB_SLUG[t]);
    setParams(next, { replace: true });
  };
  const leaves = useLeaves(undefined);
  const { data: access } = useAccess();
  const navigate = useNavigate();
  const [deciding, setDeciding] = useState<Deciding | null>(null);
  const [assigning, setAssigning] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const canManage = can(access, 'LEAVE_MANAGE');
  const canBalances = canManage || can(access, 'LEAVE_APPROVE');
  const list = useMemo(() => leaves.data ?? [], [leaves.data]);
  const stats = useMemo(() => leaveStats(list), [list]);
  const pending = list.filter((l) => l.status === 'PENDING').sort((a, b) => a.startDate.localeCompare(b.startDate));
  const openPerson = can(access, 'MEMBER_VIEW') ? (id: string) => navigate(`/panel/kisiler/${id}`) : undefined;

  return (
    <>
      <PageHeader
        title="İzinler"
        subtitle="Ekibinizin izin talepleri, izin takvimi ve izin bakiyeleri. Onaylanan günlere vardiya yazılamaz."
        action={
          canManage ? (
            <Button variant="contained" onClick={() => setAssigning(true)}>
              İzin ata
            </Button>
          ) : undefined
        }
      />
      <ErrorAlert error={leaves.error} />
      {done && (
        <Alert severity="success" sx={{ mb: 2 }} onClose={() => setDone(null)}>
          {done}
        </Alert>
      )}
      {leaves.isPending ? (
        <Loading />
      ) : (
        <>
          <Grid container spacing={1.5} sx={{ mb: 2 }}>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile
                label="Bekleyen talep"
                value={String(stats.pending)}
                trend={stats.pending ? 'bad' : 'neutral'}
                change={stats.oldestPendingDays !== null && stats.oldestPendingDays >= 3 ? `en eskisi ${stats.oldestPendingDays} gündür bekliyor` : undefined}
                note={stats.pending === 0 ? 'hepsi yanıtlandı' : undefined}
              />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label="Bugün izinde" value={`${stats.today.length} kişi`} note={stats.today.map((l) => l.personName).join(', ') || 'kimse yok'} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label="Önümüzdeki 7 gün" value={`${stats.next7People} kişi`} note="onaylı izne çıkacak" />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label="Bu ay onaylı" value={`${stats.monthApprovedDays} gün`} note="ekip toplamı" />
            </Grid>
          </Grid>
          <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ mb: 2 }}>
            <Tab value="PENDING" label={`Bekleyen (${stats.pending})`} />
            <Tab value="CALENDAR" label="Takvim" />
            <Tab value="ALL" label="Tümü" />
            {canBalances && <Tab value="BALANCES" label="Bakiyeler" />}
            {canBalances && <Tab value="SETTINGS" label="Ayarlar" />}
          </Tabs>
          {tab === 'PENDING' &&
            (pending.length === 0 ? (
              <EmptyState title="Bekleyen talep yok" text="Yeni bir talep geldiğinde burada ve bildirimlerde görünür." />
            ) : (
              <Stack spacing={1.5}>
                {pending.map((l) => (
                  <RequestCard key={l.id} leave={l} onOpen={openPerson} onDecide={(decision) => setDeciding({ leave: l, decision })} />
                ))}
              </Stack>
            ))}
          {tab === 'CALENDAR' && <LeaveTimeline list={list} onOpen={openPerson} />}
          {tab === 'ALL' && <AllLeaves canManage={canManage} onDone={setDone} />}
          {tab === 'BALANCES' && canBalances && <LeaveBalancesTab onOpen={openPerson ? (id) => navigate(`/panel/kisiler/${id}?sekme=izinler`) : undefined} />}
          {tab === 'SETTINGS' && canBalances && <LeaveSettingsTab />}
        </>
      )}
      {deciding && <DecideDialog deciding={deciding} onClose={() => setDeciding(null)} />}
      <AssignLeaveDialog open={assigning} onClose={() => setAssigning(false)} onDone={setDone} />
    </>
  );
}

function RequestCard({ leave: l, onOpen, onDecide }: { leave: Leave; onOpen?: (id: string) => void; onDecide(d: 'APPROVED' | 'REJECTED'): void }) {
  const facts = [
    l.branchNames?.length ? l.branchNames.join(', ') : null,
    `${agoText(l.createdAt)} istendi`,
    l.usedDaysThisYear !== undefined ? `bu yıl ${l.usedDaysThisYear} gün izin kullandı` : null,
    l.balance ? (l.balance.status === 'OK' ? `bakiye ${fmtDays(l.balance.remaining)}, onaylanırsa ${fmtDays(l.balance.afterThis)} kalır` : 'işe giriş tarihi yok, bakiye hesaplanamıyor') : null,
  ].filter(Boolean);
  return (
    <Card component="section" aria-label={`${l.personName} izin talebi`}>
      <CardContent>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} justifyContent="space-between" alignItems={{ sm: 'center' }}>
          <div>
            <Stack direction="row" spacing={1} alignItems="center">
              {onOpen ? (
                <Link component="button" type="button" underline="hover" onClick={() => onOpen(l.membershipId)} sx={{ fontWeight: 700, color: 'text.primary', fontSize: 16 }}>
                  {l.personName}
                </Link>
              ) : (
                <Typography fontWeight={700}>{l.personName}</Typography>
              )}
              <LeaveStatusChip leave={l} />
            </Stack>
            <Typography>
              {LEAVE_TYPE_LABEL[l.type]} · {leaveRange(l)} · {leaveLength(l)}
              {l.paid !== null && l.paid !== undefined && ` · ${paidLabel(l.paid)}`}
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {facts.join(' · ')}
            </Typography>
            {l.note && (
              <Typography variant="body2" color="text.secondary">
                “{l.note}”
              </Typography>
            )}
          </div>
          {l.canDecide && (
            <Stack direction="row" spacing={1}>
              <Button variant="outlined" color="error" onClick={() => onDecide('REJECTED')}>
                Reddet
              </Button>
              <Button variant="contained" color="success" onClick={() => onDecide('APPROVED')}>
                Onayla
              </Button>
            </Stack>
          )}
        </Stack>
        {!!l.shiftConflicts && (
          <Alert severity="warning" icon={<WarningIcon />} sx={{ mt: 1.5 }}>
            Bu tarihlerde {l.shiftConflicts} vardiyası var. Onaylarsanız vardiya planını da düzenleyin.
          </Alert>
        )}
        {!!l.overlaps?.length && (
          <Alert severity="info" sx={{ mt: 1.5 }}>
            Aynı şubeden bu günlerde izinli: {l.overlaps.map(overlapText).join(', ')}.
          </Alert>
        )}
      </CardContent>
    </Card>
  );
}

const WINDOW_DAYS = 35;
const WEEKDAY = ['Pt', 'Sa', 'Ça', 'Pe', 'Cu', 'Ct', 'Pz'];

function LeaveTimeline({ list, onOpen }: { list: Leave[]; onOpen?: (id: string) => void }) {
  const ds = useDs();
  const [offset, setOffset] = useState(0);
  const start = addDays(startOfWeek(new Date()), offset * 7);
  const from = dayKey(start);
  const today = dayKey(new Date());
  const days = Array.from({ length: WINDOW_DAYS }, (_, i) => addDays(start, i));
  const rows = timelineRows(list, from, WINDOW_DAYS);
  const color: Record<LeaveType, string> = { ANNUAL: ds.series1, SICK: ds.crit, EXCUSE: ds.warn, UNPAID: ds.ink3, OTHER: ds.ink2 };
  const cols = `minmax(120px, 160px) repeat(${WINDOW_DAYS}, minmax(18px, 1fr))`;
  const last = days[days.length - 1];
  return (
    <Card component="section" aria-label="İzin takvimi" sx={{ p: 2 }}>
      <Stack direction="row" alignItems="center" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: 1.5 }}>
        <IconButton aria-label="Önceki haftalar" onClick={() => setOffset((o) => o - 4)}>
          <ChevronLeftIcon />
        </IconButton>
        <Typography sx={{ fontWeight: 600, minWidth: 180, textAlign: 'center' }}>
          {fmtDate(from)} – {fmtDate(dayKey(last))}
        </Typography>
        <IconButton aria-label="Sonraki haftalar" onClick={() => setOffset((o) => o + 4)}>
          <ChevronRightIcon />
        </IconButton>
        {offset !== 0 && (
          <Button size="small" onClick={() => setOffset(0)}>
            Bu haftaya dön
          </Button>
        )}
        <Box sx={{ flex: 1 }} />
        <Stack direction="row" spacing={1.5} sx={{ display: { xs: 'none', md: 'flex' }, fontSize: 12, color: 'text.secondary' }}>
          {(Object.keys(LEAVE_TYPE_LABEL) as LeaveType[]).map((t) => (
            <Stack key={t} direction="row" spacing={0.5} alignItems="center">
              <Box sx={{ width: 10, height: 10, borderRadius: 0.5, bgcolor: color[t] }} />
              <span>{LEAVE_TYPE_LABEL[t]}</span>
            </Stack>
          ))}
          <Stack direction="row" spacing={0.5} alignItems="center">
            <Box sx={{ width: 10, height: 10, borderRadius: 0.5, border: `1.5px dashed ${ds.ink2}` }} />
            <span>Bekliyor</span>
          </Stack>
        </Stack>
      </Stack>
      {rows.length === 0 ? (
        <EmptyState title="Bu haftalarda izin yok" text="Onaylı ya da bekleyen izinler burada kişi kişi görünür." />
      ) : (
        <Box sx={{ overflowX: 'auto' }}>
          <Box role="table" aria-label="Kişilere göre izin günleri" sx={{ minWidth: 760 }}>
            <Box role="row" sx={{ display: 'grid', gridTemplateColumns: cols, alignItems: 'end', mb: 0.5 }}>
              <Box role="columnheader" sx={{ fontSize: 12, color: 'text.secondary' }}>
                Kişi
              </Box>
              {days.map((d, i) => {
                const k = dayKey(d);
                const wk = (d.getDay() + 6) % 7;
                return (
                  <Box
                    role="columnheader"
                    key={k}
                    aria-label={fmtDate(k)}
                    sx={{
                      textAlign: 'center',
                      fontSize: 11,
                      lineHeight: 1.2,
                      color: k === today ? ds.accent : wk >= 5 ? ds.ink3 : ds.ink2,
                      fontWeight: k === today ? 700 : 400,
                      borderLeft: wk === 0 && i > 0 ? `1px solid ${ds.line}` : undefined,
                    }}
                  >
                    {WEEKDAY[wk]}
                    <br />
                    {d.getDate()}
                  </Box>
                );
              })}
            </Box>
            {rows.map((r) => (
              <Box role="row" key={r.membershipId} sx={{ display: 'grid', gridTemplateColumns: cols, alignItems: 'center', minHeight: 30, borderTop: `1px solid ${ds.line}` }}>
                <Box role="rowheader" sx={{ gridRow: 1, gridColumn: 1, fontSize: 13.5, pr: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {onOpen ? (
                    <Link component="button" type="button" underline="hover" onClick={() => onOpen(r.membershipId)} sx={{ color: 'text.primary', fontSize: 13.5 }}>
                      {r.personName}
                    </Link>
                  ) : (
                    r.personName
                  )}
                </Box>
                {r.segments.map((s) => {
                  const l = s.leave;
                  const label = `${l.personName} · ${LEAVE_TYPE_LABEL[l.type]} · ${leaveRange(l)} · ${LEAVE_STATUS[l.status].label}`;
                  const pendingLeave = l.status === 'PENDING';
                  return (
                    <Tooltip key={l.id} title={label}>
                      <Box
                        role="cell"
                        aria-label={label}
                        data-status={l.status}
                        sx={{
                          gridRow: 1,
                          gridColumn: `${s.start + 2} / span ${s.span}`,
                          height: 18,
                          mx: '1px',
                          borderRadius: 1,
                          bgcolor: pendingLeave ? 'transparent' : color[l.type],
                          border: pendingLeave ? `1.5px dashed ${color[l.type]}` : 'none',
                        }}
                      />
                    </Tooltip>
                  );
                })}
              </Box>
            ))}
          </Box>
        </Box>
      )}
    </Card>
  );
}

function AllLeaves({ canManage, onDone }: { canManage: boolean; onDone(message: string): void }) {
  const [params, setParams] = useSearchParams();
  const f: LeaveFilter = { q: params.get('q') ?? '', status: (params.get('durum') ?? '') as LeaveFilter['status'], type: (params.get('tur') ?? '') as LeaveFilter['type'] };
  const from = params.get('bas') ?? '';
  const to = params.get('bit') ?? '';
  const set = (patch: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    setParams(next, { replace: true });
  };
  const ranged = !!from && !!to && from <= to;
  const leaves = useLeavesRange(ranged ? { from, to } : {});
  const [revoking, setRevoking] = useState<Leave | null>(null);
  const list = leaves.data ?? [];
  const shown = filterLeaves(list, f);
  const workTotal = shown.filter((l) => l.status === 'APPROVED').reduce((s, l) => s + (l.workDays ?? l.days), 0);
  const totals = actualTotals(shown);
  return (
    <>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mb: 1.5 }} flexWrap="wrap" useFlexGap>
        <TextField
          size="small"
          label="Kişi ara"
          value={f.q}
          onChange={(e) => set({ q: e.target.value })}
          slotProps={{ input: { startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> } }}
        />
        <TextField select size="small" label="Durum" value={f.status} onChange={(e) => set({ durum: e.target.value })} sx={{ minWidth: 160 }}>
          <MenuItem value="">Hepsi</MenuItem>
          {(Object.keys(LEAVE_STATUS) as LeaveStatus[]).map((st) => (
            <MenuItem key={st} value={st}>
              {LEAVE_STATUS[st].label}
            </MenuItem>
          ))}
        </TextField>
        <TextField select size="small" label="Tür" value={f.type} onChange={(e) => set({ tur: e.target.value })} sx={{ minWidth: 180 }}>
          <MenuItem value="">Hepsi</MenuItem>
          {(Object.keys(LEAVE_TYPE_LABEL) as LeaveType[]).map((t) => (
            <MenuItem key={t} value={t}>
              {LEAVE_TYPE_LABEL[t]}
            </MenuItem>
          ))}
        </TextField>
        <TextField type="date" size="small" label="Başlangıç" value={from} onChange={(e) => set({ bas: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} />
        <TextField type="date" size="small" label="Bitiş" value={to} onChange={(e) => set({ bit: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} />
      </Stack>
      <Stack direction="row" spacing={1} sx={{ mb: 1.5 }} flexWrap="wrap" useFlexGap>
        {(Object.keys(RANGE_PRESET_LABEL) as RangePreset[]).map((p) => {
          const r = presetRange(p);
          const active = r.from === from && r.to === to;
          return <Chip key={p} size="small" label={RANGE_PRESET_LABEL[p]} color={active ? 'primary' : 'default'} onClick={() => set({ bas: r.from, bit: r.to })} />;
        })}
        {(from || to) && <Chip size="small" variant="outlined" label="Tarihi temizle" onClick={() => set({ bas: '', bit: '' })} />}
      </Stack>
      <ErrorAlert error={leaves.error} />
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        {ranged
          ? `${fmtDate(from)} – ${fmtDate(to)} arasına düşen izinler. Onaylı toplam ${fmtDays(workTotal)}.`
          : 'Bekleyen talepler ile son 60 günde biten ya da ileri tarihli izinler. Geçmiş için tarih seçin.'}
      </Typography>
      {totals && (
        <Typography variant="body2" sx={{ mb: 1 }}>
          Başlamış onaylı izinlerde planlanan {fmtDays(totals.planned)}, gerçekleşen {fmtDays(totals.actual)}
          {totals.worked > 0 ? ` (${totals.people} kişi izin günlerinde toplam ${totals.worked} gün giriş yaptı)` : ''}.
        </Typography>
      )}
      {leaves.isPending ? (
        <Loading />
      ) : (
        <SimpleTable
          label="İzin talepleri"
          head={['Kişi', 'Tür', 'Tarih', 'Süre', 'Gerçekleşen', 'Ücret', 'Durum', 'Not', '']}
          empty={shown.length === 0}
          emptyText={list.length ? 'Bu süzgece uyan talep yok.' : 'Henüz izin talebi yok.'}
        >
          {shown.map((l) => (
            <Row
              key={l.id}
              cells={[
                l.personName,
                LEAVE_TYPE_LABEL[l.type],
                l.startDate === l.endDate ? fmtDate(l.startDate) : `${fmtDate(l.startDate)} – ${fmtDate(l.endDate)}`,
                leaveLength(l),
                <ActualCell key="a" actual={l.actual} />,
                paidLabel(l.paid),
                <Stack key="s" direction="row" spacing={0.5} justifyContent="flex-end" alignItems="center">
                  <LeaveStatusChip leave={l} />
                  {l.assigned && <Chip size="small" variant="outlined" label="Yönetici atadı" />}
                </Stack>,
                l.cancelNote ?? l.decisionNote ?? '',
                canManage && l.status === 'APPROVED' ? (
                  <Button key="r" size="small" color="error" onClick={() => setRevoking(l)}>
                    İptal et
                  </Button>
                ) : (
                  ''
                ),
              ]}
            />
          ))}
        </SimpleTable>
      )}
      {revoking && <RevokeLeaveDialog leave={revoking} onClose={() => setRevoking(null)} onDone={onDone} />}
    </>
  );
}

function ActualCell({ actual }: { actual: LeaveActual | null | undefined }) {
  const t = actualText(actual);
  if (!t) return <>–</>;
  return t.warn ? (
    <Tooltip title="İzin günlerinde giriş kaydı var: izin gününü düzeltmek ya da kaydı kontrol etmek gerekebilir.">
      <Chip size="small" color="warning" variant="outlined" icon={<WarningIcon />} label={t.text} />
    </Tooltip>
  ) : (
    <Typography variant="body2" color="text.secondary">
      {t.text}
    </Typography>
  );
}

function DecideDialog({ deciding, onClose }: { deciding: Deciding; onClose(): void }) {
  const [note, setNote] = useState('');
  const decide = useAccountMutation(
    (api, body: object) => api.post(`/leaves/${deciding.leave.id}/decide`, body),
    LEAVE_KEYS,
  );
  const approve = deciding.decision === 'APPROVED';
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{approve ? 'İzni onayla' : 'İzni reddet'}</DialogTitle>
      <DialogContent>
        <ErrorAlert error={decide.error} />
        <Typography sx={{ mb: 2 }}>
          {deciding.leave.personName} · {LEAVE_TYPE_LABEL[deciding.leave.type]} · {leaveRange(deciding.leave)}
        </Typography>
        <TextField fullWidth label="Not (isteğe bağlı)" value={note} onChange={(e) => setNote(e.target.value)} multiline minRows={2} />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Vazgeç</Button>
        <Button
          variant="contained"
          color={approve ? 'success' : 'error'}
          disabled={decide.isPending}
          onClick={() => decide.mutate({ decision: deciding.decision, note: note.trim() || undefined }, { onSuccess: onClose })}
        >
          {approve ? 'Onayla' : 'Reddet'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
