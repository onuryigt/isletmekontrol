import DownloadIcon from '@mui/icons-material/Download';
import {
  Alert,
  Button,
  Card,
  MenuItem,
  Stack,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';

import type { AttendanceReport, LeaveReport, PunctualityReport, TaskReport, TaskReportRow } from '../../api/types';
import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { saveBlob } from '../../lib/download';
import { addDays, dayKey, fmtDate, fmtDuration, LEAVE_TYPE_LABEL } from '../../lib/format';
import { useBranches, useBusinesses } from '../../lib/queries';
import { useSyncSharedBranch } from '../../lib/sharedBranch';
import { useSession } from '../../lib/session';
import { BranchSelect } from './BranchFilter';

export type ReportKind = 'attendance' | 'punctuality' | 'leaves' | 'tasks';

export interface ReportFilters {
  from: string;
  to: string;
  businessId: string;
  branchId: string;
  graceMinutes: string;
  groupBy: 'assignee' | 'branch';
}

const TABS: { value: ReportKind; label: string }[] = [
  { value: 'attendance', label: 'Mesai' },
  { value: 'punctuality', label: 'Geç kalma ve devamsızlık' },
  { value: 'leaves', label: 'İzin' },
  { value: 'tasks', label: 'Görev' },
];

/** Son 30 gün, bugün dahil. */
export function defaultFilters(now = new Date()): ReportFilters {
  return { from: dayKey(addDays(now, -29)), to: dayKey(now), businessId: '', branchId: '', graceMinutes: '5', groupBy: 'assignee' };
}

/** Raporun sorgu dizesi. Boş filtreler gönderilmez. */
export function reportQuery(kind: ReportKind, f: ReportFilters, format?: 'csv'): string {
  const p = new URLSearchParams();
  p.set('from', f.from);
  p.set('to', f.to);
  if (f.branchId) p.set('branchId', f.branchId);
  else if (f.businessId) p.set('businessId', f.businessId);
  if (kind === 'punctuality' && f.graceMinutes !== '') p.set('graceMinutes', f.graceMinutes);
  if (kind === 'tasks') p.set('groupBy', f.groupBy);
  if (format) p.set('format', format);
  return `/reports/${kind}?${p.toString()}`;
}

/** Tarih aralığı kontrolü; sunucu da aynı sınırı uygular. */
export function rangeError(f: ReportFilters): string | null {
  if (!f.from || !f.to) return 'Başlangıç ve bitiş gününü seçin.';
  if (f.from > f.to) return 'Başlangıç günü bitişten sonra olamaz.';
  const days = (new Date(`${f.to}T00:00:00Z`).getTime() - new Date(`${f.from}T00:00:00Z`).getTime()) / 86_400_000 + 1;
  if (days > 366) return 'Bir rapor en fazla 366 günü kapsayabilir.';
  return null;
}

/** Artı/eksi işaretli süre: "+1 sa 30 dk", "-45 dk". */
export function signedDuration(minutes: number): string {
  if (minutes === 0) return '0 dk';
  return `${minutes > 0 ? '+' : '-'}${fmtDuration(Math.abs(minutes))}`;
}

export function ReportsPage() {
  const { api, accountId } = useSession();
  const businesses = useBusinesses();
  const branches = useBranches();
  const [kind, setKind] = useState<ReportKind>('attendance');
  const [filters, setFilters] = useState<ReportFilters>(() => defaultFilters());
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<unknown>(null);

  const invalid = rangeError(filters);
  const path = reportQuery(kind, filters);
  const report = useQuery({
    queryKey: ['report', accountId, path],
    queryFn: () => api.get<unknown>(path),
    enabled: !!accountId && !invalid,
  });

  const branchList = (branches.data ?? []).filter((b) => !filters.businessId || b.businessId === filters.businessId);
  const set = (patch: Partial<ReportFilters>) => setFilters((f) => ({ ...f, ...patch }));
  // Seçilen şube öbür ekranlarda da açık kalsın (lib/sharedBranch).
  useSyncSharedBranch(filters.branchId, (id) => set({ branchId: id }), branches.data ? branchList : undefined);

  async function downloadCsv() {
    setDownloadError(null);
    setDownloading(true);
    try {
      const out = await api.download(reportQuery(kind, filters, 'csv'), `${kind}_${filters.from}_${filters.to}.csv`);
      saveBlob(out.blob, out.filename);
    } catch (e) {
      setDownloadError(e);
    } finally {
      setDownloading(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Raporlar"
        subtitle="Yetkinizin kapsadığı şubeler için mesai, devam, izin ve görev özetleri."
        action={
          <Button variant="outlined" startIcon={<DownloadIcon />} onClick={() => void downloadCsv()} disabled={!!invalid || downloading}>
            CSV indir
          </Button>
        }
      />
      <Card sx={{ p: 2, mb: 2 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} flexWrap="wrap" useFlexGap>
          <TextField type="date" label="Başlangıç" value={filters.from} onChange={(e) => set({ from: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} />
          <TextField type="date" label="Bitiş" value={filters.to} onChange={(e) => set({ to: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} />
          {(businesses.data?.length ?? 0) > 1 && (
            <TextField select label="İşletme" value={filters.businessId} onChange={(e) => set({ businessId: e.target.value, branchId: '' })} sx={{ minWidth: 200 }}>
              <MenuItem value="">Bütün işletmeler</MenuItem>
              {businesses.data!.map((b) => (
                <MenuItem key={b.id} value={b.id}>
                  {b.name}
                </MenuItem>
              ))}
            </TextField>
          )}
          <BranchSelect branches={branchList} businesses={businesses.data ?? []} value={filters.branchId} onChange={(id) => set({ branchId: id })} allLabel="Bütün şubeler" />
          {kind === 'punctuality' && (
            <TextField
              type="number"
              label="Tolerans (dk)"
              value={filters.graceMinutes}
              onChange={(e) => set({ graceMinutes: e.target.value })}
              slotProps={{ htmlInput: { min: 0, max: 120 } }}
              sx={{ width: 140 }}
            />
          )}
          {kind === 'tasks' && (
            <TextField select label="Gruplama" value={filters.groupBy} onChange={(e) => set({ groupBy: e.target.value as ReportFilters['groupBy'] })} sx={{ minWidth: 180 }}>
              <MenuItem value="assignee">Kişiye göre</MenuItem>
              <MenuItem value="branch">Şubeye göre</MenuItem>
            </TextField>
          )}
        </Stack>
      </Card>
      <Tabs value={kind} onChange={(_, v) => setKind(v)} variant="scrollable" allowScrollButtonsMobile sx={{ mb: 2 }}>
        {TABS.map((t) => (
          <Tab key={t.value} value={t.value} label={t.label} />
        ))}
      </Tabs>
      {invalid && <Alert severity="warning" sx={{ mb: 2 }}>{invalid}</Alert>}
      <ErrorAlert error={downloadError} />
      <ErrorAlert error={report.error} />
      {!invalid && report.isPending && <Loading />}
      {report.data !== undefined && (
        <>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            {fmtDate(filters.from)} – {fmtDate(filters.to)}
          </Typography>
          {kind === 'attendance' && <AttendanceTable data={report.data as AttendanceReport} />}
          {kind === 'punctuality' && <PunctualityTable data={report.data as PunctualityReport} />}
          {kind === 'leaves' && <LeaveTable data={report.data as LeaveReport} />}
          {kind === 'tasks' && <TaskTable rows={filters.groupBy === 'branch' ? (report.data as TaskReport).byBranch : (report.data as TaskReport).byAssignee} groupBy={filters.groupBy} />}
        </>
      )}
    </>
  );
}

function ReportTable({ head, children, empty }: { head: ReactNode[]; children: ReactNode; empty: boolean }) {
  if (empty) return <EmptyState title="Bu aralıkta kayıt yok" text="Tarihleri ya da şube seçimini değiştirerek tekrar bakabilirsiniz." />;
  return (
    <TableContainer component={Card}>
      <Table size="small">
        <TableHead>
          <TableRow>
            {head.map((h, i) => (
              <TableCell key={i} align={i === 0 ? 'left' : 'right'}>
                {h}
              </TableCell>
            ))}
          </TableRow>
        </TableHead>
        <TableBody>{children}</TableBody>
      </Table>
    </TableContainer>
  );
}

function Row({ cells }: { cells: ReactNode[] }) {
  return (
    <TableRow>
      {cells.map((c, i) => (
        <TableCell key={i} align={i === 0 ? 'left' : 'right'}>
          {c}
        </TableCell>
      ))}
    </TableRow>
  );
}

function AttendanceTable({ data }: { data: AttendanceReport }) {
  return (
    <>
      <ReportTable empty={data.rows.length === 0} head={['Kişi', 'Gün', 'Ücretsiz mola', 'Net çalışılan', 'Planlanan', 'Fark', 'Açık kayıt', 'Düzeltilen']}>
        {data.rows.map((r) => (
          <Row
            key={r.membershipId}
            cells={[r.personName, r.daysWorked, fmtDuration(r.unpaidBreakMinutes), fmtDuration(r.workedMinutes), fmtDuration(r.plannedMinutes), signedDuration(r.differenceMinutes), r.openRecords, r.editedRecords]}
          />
        ))}
        <Row cells={[<b key="t">Toplam</b>, '', fmtDuration(data.totals.unpaidBreakMinutes), fmtDuration(data.totals.workedMinutes), fmtDuration(data.totals.plannedMinutes), signedDuration(data.totals.workedMinutes - data.totals.plannedMinutes), '', '']} />
      </ReportTable>
    </>
  );
}

function PunctualityTable({ data }: { data: PunctualityReport }) {
  return (
    <>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        Vardiya başlangıcından {data.graceMinutes} dakika sonrasına kadar giriş zamanında sayılır. Toplam {data.incidentsTotal} geç kalma, devamsızlık ya da erken çıkış var.
      </Typography>
      <ReportTable empty={data.rows.length === 0} head={['Kişi', 'Vardiya', 'Zamanında', 'Geç', 'Geç (toplam)', 'Gelmedi', 'İzinli', 'Erken çıkış']}>
        {data.rows.map((r) => (
          <Row
            key={r.membershipId}
            cells={[r.personName, r.shifts, r.onTime, r.late, fmtDuration(r.lateMinutes), r.absent, r.onLeave, r.earlyLeave]}
          />
        ))}
      </ReportTable>
    </>
  );
}

function LeaveTable({ data }: { data: LeaveReport }) {
  const types = data.types.filter((t) => data.rows.some((r) => r.approvedDays[t] > 0));
  return (
    <ReportTable
      empty={data.rows.length === 0}
      head={['Kişi', ...types.map((t) => LEAVE_TYPE_LABEL[t as keyof typeof LEAVE_TYPE_LABEL] ?? t), 'Onaylı gün', 'Bekleyen', 'Reddedilen']}
    >
      {data.rows.map((r) => (
        <Row key={r.membershipId} cells={[r.personName, ...types.map((t) => r.approvedDays[t] ?? 0), r.approvedTotal, r.pending, r.rejected]} />
      ))}
    </ReportTable>
  );
}

function TaskTable({ rows, groupBy }: { rows: TaskReportRow[]; groupBy: 'assignee' | 'branch' }) {
  return (
    <ReportTable empty={rows.length === 0} head={[groupBy === 'branch' ? 'Şube' : 'Kişi', 'Verilen', 'Tamamlanan', 'Geç tamamlanan', 'Açık', 'Süresi geçen', 'Tamamlanma']}>
      {rows.map((r) => (
        <Row key={r.key ?? '-'} cells={[r.name, r.created, r.done, r.doneLate, r.open, r.overdue, `%${r.completionRate}`]} />
      ))}
    </ReportTable>
  );
}
