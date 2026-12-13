/**
 * Puantaj (30. aşama): seçilen ay ya da aralıkta kişi × gün net çalışma,
 * izin, devamsızlık, hafta tatili ve resmi tatil; fazla mesai ve bordro özeti.
 * Hesabın tamamı sunucuda yapılır; bu sayfa gösterir ve dışa aktarır.
 */
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import DownloadIcon from '@mui/icons-material/Download';
import SettingsIcon from '@mui/icons-material/Settings';
import {
  Alert,
  Box,
  Button,
  Card,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  IconButton,
  Link,
  List,
  ListItem,
  ListItemText,
  MenuItem,
  Stack,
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
import { Grid as MuiGrid } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { FormEvent, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import type { Timesheet, TimesheetCell, TimesheetRow, TimesheetSettings, TimesheetSettingsView } from '../../api/types';
import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { SectionCard, StatTile, StatusBadge } from '../../components/ui';
import { useDs } from '../../design/ds';
import type { DesignTokens } from '../../design/tokens';
import { saveBlob } from '../../lib/download';
import { dayKey, fmtDate, LEAVE_TYPE_LABEL } from '../../lib/format';
import { can } from '../../lib/permissions';
import { useAccountMutation, useBranches } from '../../lib/queries';
import { useSyncSharedBranch } from '../../lib/sharedBranch';
import { useAccess, useSession } from '../../lib/session';
import { BranchSelect } from './BranchFilter';

export const WEEKDAY_SHORT: Record<number, string> = { 1: 'Pzt', 2: 'Sal', 3: 'Çar', 4: 'Per', 5: 'Cum', 6: 'Cmt', 7: 'Paz' };
export const WEEKDAY_LONG: Record<number, string> = { 1: 'Pazartesi', 2: 'Salı', 3: 'Çarşamba', 4: 'Perşembe', 5: 'Cuma', 6: 'Cumartesi', 7: 'Pazar' };

export type TimesheetFormat = 'csv' | 'csv-grid' | 'xlsx' | 'pdf';

export interface TimesheetFilters {
  month: string;
  businessId: string;
  branchId: string;
}

/** Bu ay, "YYYY-MM". */
export function currentMonth(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

export function timesheetQuery(f: TimesheetFilters, format?: TimesheetFormat): string {
  const p = new URLSearchParams();
  if (f.month) p.set('month', f.month);
  if (f.branchId) p.set('branchId', f.branchId);
  else if (f.businessId) p.set('businessId', f.businessId);
  if (format) p.set('format', format);
  return `/timesheet?${p.toString()}`;
}

/** 450 → "7:30". */
export function hm(minutes: number): string {
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;
}

/** Saat olarak toplam: 450 → "7,5". */
export function hoursText(minutes: number): string {
  return (Math.round((minutes / 60) * 100) / 100).toLocaleString('tr-TR');
}

/** "9", "7,5", "7.5" → dakika; boş → null; geçersiz → NaN. */
export function parseHours(input: string): number | null {
  const s = input.trim().replace(',', '.');
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 60) : Number.NaN;
}

/** Hücre metni: çalıştıysa net süre, değilse kısaltma. */
export function cellText(c: TimesheetCell): string {
  if (c.netMinutes > 0) return hm(c.netMinutes);
  switch (c.status) {
    case 'LEAVE':
      return 'İ';
    case 'ABSENT':
      return 'D';
    case 'HOLIDAY':
      return 'RT';
    case 'REST':
      return 'HT';
    default:
      return '';
  }
}

/** Hücre zemini tasarım tokenlarından: yumuşak tonlar, metin her zaman okunur kalır. */
function cellColor(c: TimesheetCell, ds: DesignTokens): string | undefined {
  if (c.status === 'ABSENT') return ds.critSoft;
  if (c.status === 'LEAVE') return ds.accentSoft;
  if (c.overtimeMinutes > 0 || c.restDayWorkMinutes > 0 || c.holidayWorkMinutes > 0) return ds.warnSoft;
  if (c.status === 'HOLIDAY' || c.status === 'REST') return ds.surface2;
  return undefined;
}

function cellTitle(c: TimesheetCell): string {
  const parts: string[] = [fmtDate(c.day)];
  if (c.holiday) parts.push(`Resmi tatil: ${c.holiday}`);
  else if (c.restDay) parts.push('Hafta tatili');
  if (c.netMinutes > 0) parts.push(`Net ${hm(c.netMinutes)}`);
  if (c.overtimeMinutes > 0) parts.push(`Fazla mesai ${hm(c.overtimeMinutes)}`);
  if (c.restDayWorkMinutes > 0) parts.push(`Hafta tatilinde çalışma ${hm(c.restDayWorkMinutes)}`);
  if (c.holidayWorkMinutes > 0) parts.push(`Resmi tatilde çalışma ${hm(c.holidayWorkMinutes)}`);
  if (c.status === 'LEAVE') parts.push(`İzin: ${LEAVE_TYPE_LABEL[c.leaveType as keyof typeof LEAVE_TYPE_LABEL] ?? 'İzin'}`);
  if (c.status === 'ABSENT') parts.push('Planlı vardiyasına gelmedi');
  if (c.open) parts.push('Çıkışı yapılmamış kayıt var');
  return parts.join(' · ');
}

export function settingsSummary(s: TimesheetSettings): string {
  const parts: string[] = [];
  if (s.dailyLimitMinutes !== null) parts.push(`günlük ${hoursText(s.dailyLimitMinutes)} saat`);
  if (s.weeklyLimitMinutes !== null) parts.push(`haftalık ${hoursText(s.weeklyLimitMinutes)} saat`);
  const limit = parts.length ? `${parts.join(' ve ')} üstü fazla mesai sayılır` : 'Fazla mesai sınırı tanımlı değil';
  const rest = s.weeklyRestDay ? `hafta tatili ${WEEKDAY_LONG[s.weeklyRestDay].toLocaleLowerCase('tr')}` : 'hafta tatili yok';
  return `${limit}; ${rest}.`;
}

/** "2026-12" + (-1) → "2026-11". */
export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** Ay adı: "2026-11" → "Kasım 2026". */
export function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' });
}

export interface PersonDays {
  membershipId: string;
  name: string;
  days: string[];
}

export interface PersonExtra {
  membershipId: string;
  name: string;
  minutes: number;
}

export interface PayrollChecks {
  open: PersonDays[];
  absent: PersonDays[];
  extra: PersonExtra[];
}

/**
 * Bordrodan önce bakılacaklar: çıkışı yapılmamış günler, devamsız günler ve
 * en çok fazla mesai / tatil çalışması olan kişiler (ilk beş).
 */
export function payrollChecks(rows: TimesheetRow[]): PayrollChecks {
  const pick = (pred: (c: TimesheetCell) => boolean) =>
    rows
      .map((r) => ({ membershipId: r.membershipId, name: r.personName, days: r.cells.filter(pred).map((c) => c.day) }))
      .filter((x) => x.days.length > 0)
      .sort((a, b) => b.days.length - a.days.length || a.name.localeCompare(b.name, 'tr'));
  const extra = rows
    .map((r) => ({ membershipId: r.membershipId, name: r.personName, minutes: extraMinutes(r.totals) }))
    .filter((x) => x.minutes > 0)
    .sort((a, b) => b.minutes - a.minutes || a.name.localeCompare(b.name, 'tr'))
    .slice(0, 5);
  return { open: pick((c) => c.open), absent: pick((c) => c.status === 'ABSENT'), extra };
}

/** Fazla mesai + hafta tatili + resmi tatil çalışması. */
export function extraMinutes(t: { overtimeMinutes: number; restDayWorkMinutes: number; holidayWorkMinutes: number }): number {
  return t.overtimeMinutes + t.restDayWorkMinutes + t.holidayWorkMinutes;
}

/** Gün sütunlarının alt toplamı: o gün toplam net çalışma ve çalışan kişi sayısı. */
export function dayTotals(data: Pick<Timesheet, 'days' | 'rows'>): { day: string; netMinutes: number; people: number }[] {
  return data.days.map((d, i) => {
    let net = 0;
    let people = 0;
    for (const r of data.rows) {
      const c = r.cells[i]?.day === d.day ? r.cells[i] : r.cells.find((x) => x.day === d.day);
      if (c && c.netMinutes > 0) {
        net += c.netMinutes;
        people += 1;
      }
    }
    return { day: d.day, netMinutes: net, people };
  });
}

export type TimesheetSort = 'name' | 'net' | 'extra' | 'absent';
export const TIMESHEET_SORTS: { value: TimesheetSort; label: string }[] = [
  { value: 'name', label: 'Ada göre' },
  { value: 'net', label: 'En çok çalışan' },
  { value: 'extra', label: 'En çok fazla mesai' },
  { value: 'absent', label: 'En çok devamsızlık' },
];

/** Kişi aramasıyla süzer, seçilen sıraya dizer; sunucunun sırası "ada göre" kabul edilir. */
export function arrangeRows(rows: TimesheetRow[], q: string, sort: TimesheetSort): TimesheetRow[] {
  const needle = q.trim().toLocaleLowerCase('tr');
  const list = needle ? rows.filter((r) => r.personName.toLocaleLowerCase('tr').includes(needle)) : [...rows];
  const by: Record<TimesheetSort, (r: TimesheetRow) => number> = {
    name: () => 0,
    net: (r) => r.totals.netMinutes,
    extra: (r) => extraMinutes(r.totals),
    absent: (r) => r.totals.absentDays,
  };
  if (sort === 'name') return list.sort((a, b) => a.personName.localeCompare(b.personName, 'tr'));
  return list.sort((a, b) => by[sort](b) - by[sort](a) || a.personName.localeCompare(b.personName, 'tr'));
}

/** Gün listesini kısaltır: 3 güne kadar "1, 4, 9 Ara", fazlası "1, 4, 9 Ara ve 2 gün daha". */
export function daysText(days: string[]): string {
  const shown = days.slice(0, 3).map((d) => Number(d.slice(8)));
  const month = days[0] ? new Date(`${days[0]}T12:00:00`).toLocaleDateString('tr-TR', { month: 'short' }) : '';
  const head = `${shown.join(', ')} ${month}`;
  return days.length > 3 ? `${head} ve ${days.length - 3} gün daha` : head;
}

/**
 * Bir önceki aya göre fark notu: "geçen ay 120 saat · +%8". Ay sürüyorsa
 * yüzde verilmez; yarım ayı tam ayla kıyaslamak yanıltır.
 */
export function compareNote(now: number, prev: number | undefined, partial: boolean): string | undefined {
  if (prev === undefined) return undefined;
  if (partial) return `geçen ayın tamamı ${hoursText(prev)} saat`;
  const base = `geçen ay ${hoursText(prev)} saat`;
  if (prev === 0) return base;
  const pct = Math.round(((now - prev) / prev) * 100);
  return `${base} · ${pct > 0 ? '+' : ''}%${pct}`;
}

export function TimesheetPage() {
  const { api, accountId } = useSession();
  const access = useAccess();
  const branches = useBranches();
  const [filters, setFilters] = useState<TimesheetFilters>(() => ({ month: currentMonth(), businessId: '', branchId: '' }));
  const [downloading, setDownloading] = useState<TimesheetFormat | null>(null);
  const [downloadError, setDownloadError] = useState<unknown>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const path = timesheetQuery(filters);
  const sheet = useQuery({
    queryKey: ['timesheet', accountId, path],
    queryFn: () => api.get<Timesheet>(path),
    enabled: !!accountId && !!filters.month,
  });
  const data = sheet.data;
  // Geçen ayla kıyas için aynı süzgeçle bir önceki ay; hata verirse kıyas sessizce düşer.
  const prevPath = filters.month ? timesheetQuery({ ...filters, month: shiftMonth(filters.month, -1) }) : '';
  const prevSheet = useQuery({
    queryKey: ['timesheet', accountId, prevPath],
    queryFn: () => api.get<Timesheet>(prevPath),
    enabled: !!accountId && !!prevPath && !!data,
  });
  const navigate = useNavigate();
  const openPerson = can(access.data, 'MEMBER_VIEW') ? (id: string) => navigate(`/panel/kisiler/${id}`) : undefined;
  const thisMonth = currentMonth();
  const businessId = data?.business.id ?? filters.businessId;
  const branchList = (branches.data ?? []).filter((b) => !businessId || b.businessId === businessId);
  const set = (patch: Partial<TimesheetFilters>) => setFilters((f) => ({ ...f, ...patch }));
  // Seçilen şube öbür ekranlarda da açık kalsın (lib/sharedBranch).
  useSyncSharedBranch(filters.branchId, (id) => set({ branchId: id }), branches.data ? branchList : undefined);

  async function download(format: TimesheetFormat) {
    setDownloadError(null);
    setDownloading(format);
    try {
      const ext = format === 'xlsx' || format === 'pdf' ? format : 'csv';
      const out = await api.download(timesheetQuery({ ...filters, businessId }, format), `puantaj_${filters.month}.${ext}`);
      saveBlob(out.blob, out.filename);
    } catch (e) {
      setDownloadError(e);
    } finally {
      setDownloading(null);
    }
  }

  return (
    <>
      <PageHeader
        title="Puantaj"
        subtitle="Kişi kişi, gün gün net çalışma; izin, devamsızlık, hafta tatili ve fazla mesai."
        action={
          <Button variant="outlined" startIcon={<SettingsIcon />} onClick={() => setSettingsOpen(true)} disabled={!data}>
            Puantaj ayarları
          </Button>
        }
      />
      <Card sx={{ p: 2, mb: 2 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} flexWrap="wrap" useFlexGap alignItems={{ md: 'center' }}>
          <Stack direction="row" alignItems="center" spacing={0.5}>
            <IconButton aria-label="Önceki ay" onClick={() => set({ month: shiftMonth(filters.month || thisMonth, -1) })}>
              <ChevronLeftIcon />
            </IconButton>
            <TextField type="month" label="Ay" value={filters.month} onChange={(e) => set({ month: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} />
            <IconButton aria-label="Sonraki ay" disabled={!filters.month || filters.month >= thisMonth} onClick={() => set({ month: shiftMonth(filters.month, 1) })}>
              <ChevronRightIcon />
            </IconButton>
          </Stack>
          {(data?.businesses.length ?? 0) > 1 && (
            <TextField select label="İşletme" value={businessId} onChange={(e) => set({ businessId: e.target.value, branchId: '' })} sx={{ minWidth: 200 }}>
              {data!.businesses.map((b) => (
                <MenuItem key={b.id} value={b.id}>
                  {b.name}
                </MenuItem>
              ))}
            </TextField>
          )}
          <BranchSelect branches={branchList} businesses={[]} value={filters.branchId} onChange={(id) => set({ branchId: id })} allLabel="Bütün şubeler" />
          <Box sx={{ flex: 1 }} />
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            <Button startIcon={<DownloadIcon />} onClick={() => void download('pdf')} disabled={!data || !!downloading}>
              Puantaj cetveli PDF
            </Button>
            <Button startIcon={<DownloadIcon />} onClick={() => void download('xlsx')} disabled={!data || !!downloading}>
              Excel
            </Button>
            <Button startIcon={<DownloadIcon />} onClick={() => void download('csv')} disabled={!data || !!downloading}>
              Bordro özeti CSV
            </Button>
            <Button startIcon={<DownloadIcon />} onClick={() => void download('csv-grid')} disabled={!data || !!downloading}>
              Gün gün CSV
            </Button>
          </Stack>
        </Stack>
      </Card>
      <ErrorAlert error={downloadError} />
      <ErrorAlert error={sheet.error} />
      {sheet.isPending && !!filters.month && <Loading />}
      {data && (
        <>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            {data.business.name} · {fmtDate(data.from)} – {fmtDate(data.to)} · {settingsSummary(data.settings)}
          </Typography>
          {data.rows.length === 0 ? (
            <EmptyState title="Bu dönemde kimse yok" text="Seçili şubelerde çalışan ya da vardiyası olan kişi bulunamadı." />
          ) : (
            <>
              <MonthTiles data={data} prev={prevSheet.data} partial={filters.month === thisMonth} />
              <ChecksCard data={data} openPerson={openPerson} />
              <Grid data={data} openPerson={openPerson} />
              <Legend />
              <Typography variant="h6" sx={{ mt: 3, mb: 1 }}>
                Bordro özeti
              </Typography>
              <Summary data={data} />
            </>
          )}
          {settingsOpen && <SettingsDialog businessId={data.business.id} rows={data.rows} onClose={() => setSettingsOpen(false)} canSetRestDay={can(access.data, 'ATTENDANCE_MANAGE')} />}
        </>
      )}
    </>
  );
}

const sticky = { position: 'sticky' as const, left: 0, zIndex: 2, bgcolor: 'background.paper', minWidth: 160 };

function PersonName({ id, name, openPerson }: { id: string; name: string; openPerson?: (id: string) => void }) {
  if (!openPerson) return <>{name}</>;
  return (
    <Link component="button" type="button" underline="hover" onClick={() => openPerson(id)} sx={{ color: 'text.primary', fontWeight: 600, textAlign: 'left' }}>
      {name}
    </Link>
  );
}

function Grid({ data, openPerson }: { data: Timesheet; openPerson?: (id: string) => void }) {
  const ds = useDs();
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<TimesheetSort>('name');
  const rows = useMemo(() => arrangeRows(data.rows, q, sort), [data.rows, q, sort]);
  const totals = useMemo(() => dayTotals(data), [data]);
  const today = dayKey(new Date());
  const todayBg = (day: string) => (day === today ? { boxShadow: `inset 2px 0 0 ${ds.accent}, inset -2px 0 0 ${ds.accent}` } : {});
  return (
    <>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ mb: 1.5 }} alignItems={{ sm: 'center' }}>
        <TextField size="small" label="Kişi ara" value={q} onChange={(e) => setQ(e.target.value)} sx={{ minWidth: 220 }} />
        <TextField size="small" select label="Sırala" value={sort} onChange={(e) => setSort(e.target.value as TimesheetSort)} sx={{ minWidth: 200 }}>
          {TIMESHEET_SORTS.map((o) => (
            <MenuItem key={o.value} value={o.value}>
              {o.label}
            </MenuItem>
          ))}
        </TextField>
        <Typography variant="body2" color="text.secondary">
          {rows.length === data.rows.length ? `${rows.length} kişi` : `${data.rows.length} kişiden ${rows.length} tanesi`}
        </Typography>
      </Stack>
      <TableContainer component={Card} sx={{ maxHeight: '70vh' }}>
        <Table size="small" stickyHeader aria-label="Puantaj tablosu">
          <TableHead>
            <TableRow>
              <TableCell sx={{ ...sticky, zIndex: 3 }}>Kişi</TableCell>
              {data.days.map((d) => (
                <TableCell
                  key={d.day}
                  align="center"
                  aria-current={d.day === today ? 'date' : undefined}
                  sx={{
                    px: 0.5,
                    minWidth: 44,
                    color: d.day === today ? ds.accent : d.holiday || d.weekday === data.settings.weeklyRestDay ? 'text.secondary' : undefined,
                    fontWeight: d.day === today ? 700 : undefined,
                    ...todayBg(d.day),
                  }}
                >
                  <Tooltip title={d.day === today ? `Bugün${d.holiday ? ` · ${d.holiday}` : ''}` : (d.holiday ?? '')}>
                    <span>
                      {d.day.slice(8)}
                      <br />
                      {WEEKDAY_SHORT[d.weekday]}
                    </span>
                  </Tooltip>
                </TableCell>
              ))}
              <TableCell align="right">Net</TableCell>
              <TableCell align="right">Fazla mesai</TableCell>
              <TableCell align="right">
                <Tooltip title="Çalışanın bildirdiği ve yöneticinin onayladığı fazla mesai. Onay bekleyen süre altında gösterilir.">
                  <span>Onaylı fazla mesai</span>
                </Tooltip>
              </TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={data.days.length + 3}>
                  <Typography variant="body2" color="text.secondary">
                    Aramaya uyan kişi yok.
                  </Typography>
                </TableCell>
              </TableRow>
            )}
            {rows.map((r) => (
              <TableRow key={r.membershipId} hover>
                <TableCell sx={sticky}>
                  <PersonName id={r.membershipId} name={r.personName} openPerson={openPerson} />
                </TableCell>
                {r.cells.map((c) => (
                  <Tooltip key={c.day} title={cellTitle(c)}>
                    <TableCell
                      align="center"
                      sx={{ px: 0.5, bgcolor: cellColor(c, ds), fontWeight: c.overtimeMinutes > 0 ? 600 : undefined, fontVariantNumeric: 'tabular-nums', ...todayBg(c.day) }}
                    >
                      {cellText(c)}
                      {c.open ? '*' : ''}
                    </TableCell>
                  </Tooltip>
                ))}
                <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                  {hm(r.totals.netMinutes)}
                </TableCell>
                <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                  {r.totals.overtimeMinutes ? hm(r.totals.overtimeMinutes) : '–'}
                </TableCell>
                <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                  {r.approvedOvertimeMinutes ? hm(r.approvedOvertimeMinutes) : '–'}
                  {r.pendingOvertimeMinutes ? (
                    <Typography variant="caption" color="warning.main" display="block">
                      {hm(r.pendingOvertimeMinutes)} onay bekliyor
                    </Typography>
                  ) : null}
                </TableCell>
              </TableRow>
            ))}
            <TableRow aria-label="Gün toplamı" sx={{ '& td': { borderTop: `2px solid ${ds.line}`, color: 'text.secondary' } }}>
              <TableCell sx={{ ...sticky, fontWeight: 600 }}>Gün toplamı</TableCell>
              {totals.map((t) => (
                <Tooltip key={t.day} title={t.people ? `${fmtDate(t.day)} · ${t.people} kişi çalıştı · net ${hm(t.netMinutes)}` : `${fmtDate(t.day)} · kimse çalışmadı`}>
                  <TableCell align="center" sx={{ px: 0.5, fontVariantNumeric: 'tabular-nums', fontSize: 12, ...todayBg(t.day) }}>
                    {t.people ? (
                      <>
                        {hm(t.netMinutes)}
                        <br />
                        {t.people} kişi
                      </>
                    ) : (
                      '–'
                    )}
                  </TableCell>
                </Tooltip>
              ))}
              <TableCell align="right" sx={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
                {hm(data.totals.netMinutes)}
              </TableCell>
              <TableCell align="right" sx={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
                {data.totals.overtimeMinutes ? hm(data.totals.overtimeMinutes) : '–'}
              </TableCell>
              <TableCell align="right" sx={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
                {data.totals.approvedOvertimeMinutes ? hm(data.totals.approvedOvertimeMinutes) : '–'}
                {data.totals.pendingOvertimeMinutes ? (
                  <Typography variant="caption" color="warning.main" display="block">
                    {hm(data.totals.pendingOvertimeMinutes)} onay bekliyor
                  </Typography>
                ) : null}
              </TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </TableContainer>
    </>
  );
}

/** Ayın özeti: puantajı açan kişinin ilk sorduğu dört rakam; geçen ayla kıyaslı. */
function MonthTiles({ data, prev, partial }: { data: Timesheet; prev?: Timesheet; partial: boolean }) {
  const t = data.totals;
  const open = data.rows.reduce((a, r) => a + r.cells.filter((c) => c.open).length, 0);
  const extra = extraMinutes(t);
  const prevExtra = prev ? extraMinutes(prev.totals) : undefined;
  const avg = t.people ? Math.round(t.netMinutes / t.people) : 0;
  return (
    <MuiGrid container spacing={2} sx={{ mb: 2 }}>
      <MuiGrid size={{ xs: 6, md: 3 }}>
        <StatTile
          label="Net çalışma"
          value={`${hoursText(t.netMinutes)} saat`}
          note={[`${t.people} kişi, ${t.workedDays} gün`, t.people ? `kişi başı ${hoursText(avg)} saat` : null, compareNote(t.netMinutes, prev?.totals.netMinutes, partial)].filter(Boolean).join(' · ')}
        />
      </MuiGrid>
      <MuiGrid size={{ xs: 6, md: 3 }}>
        <StatTile
          label="Fazla mesai ve tatil çalışması"
          value={`${hoursText(extra)} saat`}
          note={[
            extra ? `fazla mesai ${hm(t.overtimeMinutes)} · hafta tatili ${hm(t.restDayWorkMinutes)} · resmi tatil ${hm(t.holidayWorkMinutes)}` : 'yok',
            compareNote(extra, prevExtra, partial),
          ]
            .filter(Boolean)
            .join(' · ')}
        />
      </MuiGrid>
      <MuiGrid size={{ xs: 6, md: 3 }}>
        <StatTile
          label="İzin ve devamsızlık"
          value={`${t.leaveDays + t.absentDays} gün`}
          note={[`${t.leaveDays} gün izin · ${t.absentDays} gün devamsız`, prev ? `geçen ay ${prev.totals.absentDays} gün devamsız` : null].filter(Boolean).join(' · ')}
        />
      </MuiGrid>
      <MuiGrid size={{ xs: 6, md: 3 }}>
        <StatTile label="Çıkışı yapılmamış" value={`${open} kayıt`} note={open ? 'bordrodan önce Giriş-çıkış ekranında düzeltin' : 'bütün kayıtlar kapanmış'} />
      </MuiGrid>
    </MuiGrid>
  );
}

/** Bordroyu kapatmadan önce gözden geçirilecekler; her satır kişi kartına götürür. */
function ChecksCard({ data, openPerson }: { data: Timesheet; openPerson?: (id: string) => void }) {
  const navigate = useNavigate();
  const checks = useMemo(() => payrollChecks(data.rows), [data.rows]);
  const clean = !checks.open.length && !checks.absent.length;
  const block = (title: string, status: 'critical' | 'behind' | 'info', items: { id: string; name: string; text: string }[], empty: string) => (
    <Box sx={{ flex: 1, minWidth: 220 }}>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.75 }}>
        <Typography variant="subtitle2">{title}</Typography>
        {items.length > 0 && <StatusBadge status={status} label={`${items.length} kişi`} />}
      </Stack>
      {items.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          {empty}
        </Typography>
      ) : (
        <List dense disablePadding aria-label={title}>
          {items.map((i) => (
            <ListItem key={i.id} disableGutters sx={{ py: 0.25 }}>
              <ListItemText primary={<PersonName id={i.id} name={i.name} openPerson={openPerson} />} secondary={i.text} />
            </ListItem>
          ))}
        </List>
      )}
    </Box>
  );
  return (
    <Box sx={{ mb: 2 }}>
      <SectionCard
        title="Bordrodan önce bakın"
        subtitle={clean ? 'Açık kayıt ya da devamsızlık yok; puantaj bordroya hazır görünüyor.' : 'Bu kişilerin günlerini kapatmadan bordroya geçmeyin.'}
        action={
          checks.open.length > 0 ? (
            <Button size="small" onClick={() => navigate('/panel/giris-cikis')}>
              Giriş-çıkış ekranı
            </Button>
          ) : undefined
        }
      >
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={3}>
          {block(
            'Çıkışı yapılmamış günler',
            'critical',
            checks.open.map((x) => ({ id: x.membershipId, name: x.name, text: `${x.days.length} gün · ${daysText(x.days)}` })),
            'Bütün kayıtlar kapanmış.',
          )}
          {block(
            'Devamsız günler',
            'behind',
            checks.absent.map((x) => ({ id: x.membershipId, name: x.name, text: `${x.days.length} gün · ${daysText(x.days)}` })),
            'Planlı vardiyasına gelmeyen yok.',
          )}
          {block(
            'En çok fazla mesai',
            'info',
            checks.extra.map((x) => ({ id: x.membershipId, name: x.name, text: `${hoursText(x.minutes)} saat fazla mesai ve tatil çalışması` })),
            'Fazla mesai yok.',
          )}
        </Stack>
      </SectionCard>
    </Box>
  );
}

function Legend() {
  return (
    <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1 }}>
      7:30 net çalışma (ücretsiz molalar düşülmüş) · İ izinli · D devamsız (planlı vardiyasına gelmedi) · HT hafta tatili · RT resmi tatil · * çıkışı yapılmamış kayıt.
      Sarı tonlu hücrelerde fazla mesai, hafta tatilinde ya da resmi tatilde çalışma var.
    </Typography>
  );
}

function Summary({ data }: { data: Timesheet }) {
  const types = data.leaveTypes.filter((t) => data.rows.some((r) => (r.totals.leaveDaysByType[t] ?? 0) > 0));
  const head = [
    'Kişi',
    'Çalışılan gün',
    'Net (saat)',
    'Normal',
    'Fazla mesai',
    'Hafta tatili çalışması',
    'Resmi tatil çalışması',
    'Katsayılı toplam',
    ...types.map((t) => `${LEAVE_TYPE_LABEL[t as keyof typeof LEAVE_TYPE_LABEL] ?? t} (gün)`),
    'Devamsız (gün)',
  ];
  const row = (name: string, t: Omit<Timesheet['totals'], 'people'> & { leaveDaysByType?: Record<string, number> }, bold = false) => (
    <TableRow key={name}>
      {[
        name,
        t.workedDays,
        hoursText(t.netMinutes),
        hoursText(t.regularMinutes),
        hoursText(t.overtimeMinutes),
        hoursText(t.restDayWorkMinutes),
        hoursText(t.holidayWorkMinutes),
        hoursText(t.weightedMinutes),
        ...types.map((ty) => (t.leaveDaysByType ? (t.leaveDaysByType[ty] ?? 0) : '')),
        t.absentDays,
      ].map((v, i) => (
        <TableCell key={i} align={i === 0 ? 'left' : 'right'} sx={bold ? { fontWeight: 600 } : undefined}>
          {v}
        </TableCell>
      ))}
    </TableRow>
  );
  return (
    <TableContainer component={Card}>
      <Table size="small" aria-label="Bordro özeti">
        <TableHead>
          <TableRow>
            {head.map((h, i) => (
              <TableCell key={h} align={i === 0 ? 'left' : 'right'}>
                {h}
              </TableCell>
            ))}
          </TableRow>
        </TableHead>
        <TableBody>
          {data.rows.map((r) => row(r.personName, r.totals))}
          {row('Toplam', data.totals, true)}
        </TableBody>
      </Table>
    </TableContainer>
  );
}

// ---------------------------------------------------------------------------
// Ayarlar
// ---------------------------------------------------------------------------

function SettingsDialog({ businessId, rows, onClose, canSetRestDay }: { businessId: string; rows: TimesheetRow[]; onClose: () => void; canSetRestDay: boolean }) {
  const { api, accountId } = useSession();
  const path = `/timesheet/settings?businessId=${businessId}`;
  const view = useQuery({ queryKey: ['timesheet-settings', accountId, path], queryFn: () => api.get<TimesheetSettingsView>(path) });
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>Puantaj ayarları</DialogTitle>
      <DialogContent>
        <ErrorAlert error={view.error} />
        {view.isPending && <Loading />}
        {view.data && (
          <Stack spacing={3} sx={{ pt: 1 }}>
            <LimitsForm view={view.data} />
            <Divider />
            <HolidaysSection view={view.data} />
            {canSetRestDay && (
              <>
                <Divider />
                <RestDaysSection businessId={businessId} rows={rows} businessRestDay={view.data.settings.weeklyRestDay} />
              </>
            )}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Kapat</Button>
      </DialogActions>
    </Dialog>
  );
}

const hoursField = (m: number | null) => (m === null ? '' : hoursText(m));
const rateField = (pct: number) => (pct / 100).toLocaleString('tr-TR');

/** "1,5" → 150; geçersizse NaN. */
export function parseRate(input: string): number {
  const n = Number(input.trim().replace(',', '.'));
  return Number.isFinite(n) ? Math.round(n * 100) : Number.NaN;
}

function LimitsForm({ view }: { view: TimesheetSettingsView }) {
  const s = view.settings;
  const [daily, setDaily] = useState(hoursField(s.dailyLimitMinutes));
  const [weekly, setWeekly] = useState(hoursField(s.weeklyLimitMinutes));
  const [restDay, setRestDay] = useState(String(s.weeklyRestDay ?? 0));
  const [ot, setOt] = useState(rateField(s.overtimeRatePct));
  const [rest, setRest] = useState(rateField(s.restDayRatePct));
  const [holiday, setHoliday] = useState(rateField(s.holidayRatePct));
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const save = useAccountMutation((a, body: object) => a.put('/timesheet/settings', body), ['timesheet', 'timesheet-settings']);
  const disabled = !view.canEdit;

  function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSaved(false);
    const d = parseHours(daily);
    const w = parseHours(weekly);
    if (Number.isNaN(d) || (d !== null && (d < 60 || d > 1440))) return setError('Günlük süre 1 ile 24 saat arasında olmalı (boş: sınır yok).');
    if (Number.isNaN(w) || (w !== null && (w < 60 || w > 10080))) return setError('Haftalık süre 1 ile 168 saat arasında olmalı (boş: sınır yok).');
    const rates = [parseRate(ot), parseRate(rest), parseRate(holiday)];
    if (rates.some((r) => Number.isNaN(r) || r < 100 || r > 500)) return setError('Katsayılar 1 ile 5 arasında olmalı (ör. 1,5).');
    save.mutate(
      {
        businessId: view.businessId,
        dailyLimitMinutes: d,
        weeklyLimitMinutes: w,
        weeklyRestDay: restDay === '0' ? null : Number(restDay),
        overtimeRatePct: rates[0],
        restDayRatePct: rates[1],
        holidayRatePct: rates[2],
      },
      { onSuccess: () => setSaved(true) },
    );
  }

  return (
    <Box component="form" onSubmit={submit}>
      <Typography variant="subtitle2" gutterBottom>
        Fazla mesai sınırı
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Olağan günlerde günlük ya da haftalık süreyi aşan çalışma fazla mesai sayılır. İkisi birden girilirse önce günlük aşım, sonra haftanın kalanı sayılır; aynı saat iki kez sayılmaz.
        Hafta tatilinde ve resmi tatilde çalışma ayrı gösterilir.
      </Typography>
      {disabled && <Alert severity="info" sx={{ mb: 2 }}>Bu ayarları yalnızca işletmeyi düzenleme yetkisi olanlar değiştirebilir.</Alert>}
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ mb: 2 }}>
        <TextField label="Günlük (saat)" value={daily} onChange={(e) => setDaily(e.target.value)} placeholder="Sınır yok" disabled={disabled} fullWidth />
        <TextField label="Haftalık (saat)" value={weekly} onChange={(e) => setWeekly(e.target.value)} placeholder="Sınır yok" disabled={disabled} fullWidth />
        <TextField select label="Hafta tatili" value={restDay} onChange={(e) => setRestDay(e.target.value)} disabled={disabled} fullWidth>
          <MenuItem value="0">Yok</MenuItem>
          {[1, 2, 3, 4, 5, 6, 7].map((d) => (
            <MenuItem key={d} value={String(d)}>
              {WEEKDAY_LONG[d]}
            </MenuItem>
          ))}
        </TextField>
      </Stack>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ mb: 2 }}>
        <TextField label="Fazla mesai katsayısı" value={ot} onChange={(e) => setOt(e.target.value)} disabled={disabled} fullWidth />
        <TextField label="Hafta tatili katsayısı" value={rest} onChange={(e) => setRest(e.target.value)} disabled={disabled} fullWidth />
        <TextField label="Resmi tatil katsayısı" value={holiday} onChange={(e) => setHoliday(e.target.value)} disabled={disabled} fullWidth />
      </Stack>
      {error && <Alert severity="warning" sx={{ mb: 2 }}>{error}</Alert>}
      <ErrorAlert error={save.error} />
      {saved && <Alert severity="success" sx={{ mb: 2 }}>Kaydedildi.</Alert>}
      {!disabled && (
        <Button type="submit" variant="contained" disabled={save.isPending}>
          Kaydet
        </Button>
      )}
    </Box>
  );
}

function HolidaysSection({ view }: { view: TimesheetSettingsView }) {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [name, setName] = useState('');
  const [year, setYear] = useState(String(new Date().getFullYear()));
  const [info, setInfo] = useState<string | null>(null);
  const keys = ['timesheet', 'timesheet-settings'];
  const add = useAccountMutation((a, body: object) => a.post<{ added: number; skipped: number }>('/timesheet/holidays', body), keys);
  const turkey = useAccountMutation((a, body: object) => a.post<{ added: number; skipped: number }>('/timesheet/holidays/turkey', body), keys);
  const remove = useAccountMutation((a, id: string) => a.delete(`/timesheet/holidays/${id}`), keys);
  const upcoming = view.holidays;

  function submit(e: FormEvent) {
    e.preventDefault();
    setInfo(null);
    add.mutate({ businessId: view.businessId, from, ...(to ? { to } : {}), name: name.trim() }, { onSuccess: (r) => { setInfo(`${r.added} gün eklendi.`); setFrom(''); setTo(''); setName(''); } });
  }

  return (
    <Box>
      <Typography variant="subtitle2" gutterBottom>
        Resmi tatiller
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        Bu günlerde çalışma ayrı sayılır. Dini bayramların tarihi her yıl değiştiği için onları kendiniz ekleyin.
      </Typography>
      {upcoming.length === 0 ? (
        <Typography variant="body2" sx={{ mb: 1 }}>Tanımlı tatil yok.</Typography>
      ) : (
        <List dense sx={{ maxHeight: 220, overflow: 'auto', mb: 1 }}>
          {upcoming.map((h) => (
            <ListItem
              key={h.id}
              secondaryAction={
                view.canEdit && (
                  <IconButton edge="end" aria-label={`${h.name} sil`} onClick={() => remove.mutate(h.id)} disabled={remove.isPending}>
                    <DeleteIcon />
                  </IconButton>
                )
              }
            >
              <ListItemText primary={h.name} secondary={fmtDate(h.date)} />
            </ListItem>
          ))}
        </List>
      )}
      <ErrorAlert error={add.error ?? turkey.error ?? remove.error} />
      {info && <Alert severity="success" sx={{ mb: 1 }}>{info}</Alert>}
      {view.canEdit && (
        <Stack spacing={2}>
          <Stack component="form" onSubmit={submit} direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
            <TextField type="date" label="Gün" value={from} onChange={(e) => setFrom(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} required size="small" />
            <TextField type="date" label="Bitiş (isteğe bağlı)" value={to} onChange={(e) => setTo(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} size="small" />
            <TextField label="Adı" value={name} onChange={(e) => setName(e.target.value)} required size="small" slotProps={{ htmlInput: { maxLength: 80 } }} />
            <Button type="submit" disabled={add.isPending || !from || !name.trim()}>
              Ekle
            </Button>
          </Stack>
          <Stack direction="row" spacing={1} alignItems="center">
            <TextField label="Yıl" value={year} onChange={(e) => setYear(e.target.value)} size="small" sx={{ width: 100 }} />
            <Button
              disabled={turkey.isPending || !/^\d{4}$/.test(year)}
              onClick={() => {
                setInfo(null);
                turkey.mutate({ businessId: view.businessId, year: Number(year) }, { onSuccess: (r) => setInfo(`${r.added} gün eklendi${r.skipped ? `, ${r.skipped} gün zaten vardı` : ''}.`) });
              }}
            >
              Türkiye'nin sabit resmi tatillerini ekle
            </Button>
          </Stack>
        </Stack>
      )}
    </Box>
  );
}

function RestDaysSection({ businessId, rows, businessRestDay }: { businessId: string; rows: TimesheetRow[]; businessRestDay: number | null }) {
  const set = useAccountMutation((a, body: object) => a.put('/timesheet/rest-days', body), ['timesheet', 'timesheet-settings']);
  const businessLabel = `İşletme ayarı (${businessRestDay ? WEEKDAY_LONG[businessRestDay] : 'yok'})`;
  return (
    <Box>
      <Typography variant="subtitle2" gutterBottom>
        Kişiye özel hafta tatili
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        Hafta tatili işletmeninkinden farklı olan kişiler için seçin.
      </Typography>
      <ErrorAlert error={set.error} />
      <Stack spacing={1}>
        {rows.map((r) => (
          <TextField
            key={r.membershipId}
            select
            size="small"
            label={r.personName}
            value={r.restDaySource === 'business' ? 'business' : String(r.restDay ?? 0)}
            disabled={set.isPending}
            onChange={(e) => set.mutate({ businessId, membershipId: r.membershipId, restDay: e.target.value === 'business' ? null : Number(e.target.value) })}
          >
            <MenuItem value="business">{businessLabel}</MenuItem>
            <MenuItem value="0">Yok</MenuItem>
            {[1, 2, 3, 4, 5, 6, 7].map((d) => (
              <MenuItem key={d} value={String(d)}>
                {WEEKDAY_LONG[d]}
              </MenuItem>
            ))}
          </TextField>
        ))}
      </Stack>
    </Box>
  );
}
