import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import DownloadIcon from '@mui/icons-material/Download';
import {
  Alert,
  Box,
  Button,
  Card,
  Chip,
  Grid,
  InputAdornment,
  MenuItem,
  Stack,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableRow,
  TableSortLabel,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { StackedTable } from '../../components/table/StackedTable';
import SearchIcon from '@mui/icons-material/Search';
import { useQuery } from '@tanstack/react-query';
import { type ReactNode, useMemo, useState } from 'react';
import { Link as RouterLink, useNavigate } from 'react-router-dom';

import type { AttendanceReport, LeaveReport, PunctualityReport, TaskReport, TaskReportRow } from '../../api/types';
import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { FilterRow, SectionCard, StatTile, StatusBadge, type Status } from '../../components/ui';
import { useDs } from '../../design/ds';
import { saveBlob } from '../../lib/download';
import { addDays, dayKey, fmtDate, fmtDuration, fmtPct, LEAVE_TYPE_LABEL } from '../../lib/format';
import { can, type PermissionKey } from '../../lib/permissions';
import { useBranches, useBusinesses } from '../../lib/queries';
import { useSyncSharedBranch } from '../../lib/sharedBranch';
import { useAccess, useSession } from '../../lib/session';
import { RegionBranchSelect } from './BranchFilter';
import { Bar } from './SalesInsights';
import {
  attendanceHighlights,
  attendanceTiles,
  fulfilment,
  type Highlight,
  leaveHighlights,
  leaveTiles,
  presetRange,
  type RangePreset,
  shownPreset,
  previousRange,
  punctuality,
  punctualityHighlights,
  punctualityTiles,
  RANGE_PRESETS,
  rangeDays,
  sortBy,
  taskHighlights,
  taskTiles,
  type TileSpec,
} from './reportInsights';
import { t as translate, tx, signMark } from '../../i18n';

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
  { value: 'attendance', label: tx('Mesai') },
  { value: 'punctuality', label: tx('Geç kalma ve devamsızlık') },
  { value: 'leaves', label: tx('İzin') },
  { value: 'tasks', label: tx('Görev') },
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
  if (!f.from || !f.to) return translate('Başlangıç ve bitiş gününü seçin.');
  if (f.from > f.to) return translate('Başlangıç günü bitişten sonra olamaz.');
  const days = (new Date(`${f.to}T00:00:00Z`).getTime() - new Date(`${f.from}T00:00:00Z`).getTime()) / 86_400_000 + 1;
  if (days > 366) return translate('Bir rapor en fazla 366 günü kapsayabilir.');
  return null;
}

/** İK raporu (PDF) en fazla puantaj aralığı kadar gün kapsar. */
export const HR_REPORT_MAX_DAYS = 62;

/** İK raporunun (PDF) adresi: puantaj, devam, işe giriş ve ayrılış; ücret izni varsa maliyet ve ödemeler. */
export function hrReportQuery(f: ReportFilters): string {
  const p = new URLSearchParams({ from: f.from, to: f.to, format: 'pdf' });
  if (f.branchId) p.set('branchId', f.branchId);
  else if (f.businessId) p.set('businessId', f.businessId);
  return `/reports/hr?${p.toString()}`;
}

/** Artı/eksi işaretli süre: "+1 sa 30 dk", "-45 dk". */
export function signedDuration(minutes: number): string {
  if (minutes === 0) return translate('{n} dk', { n: 0 });
  return `${minutes > 0 ? signMark('+') : signMark('-')}${fmtDuration(Math.abs(minutes))}`;
}

export function ReportsPage() {
  const { api, accountId } = useSession();
  const { data: access } = useAccess();
  const navigate = useNavigate();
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
  // Aynı uzunluktaki önceki dönem: özet kartlarındaki karşılaştırma için.
  const prevPath = reportQuery(kind, { ...filters, ...previousRange(filters) });
  const previous = useQuery({
    queryKey: ['report', accountId, prevPath],
    queryFn: () => api.get<unknown>(prevPath),
    enabled: !!accountId && !invalid && report.data !== undefined,
  });

  const branchList = (branches.data ?? []).filter((b) => !filters.businessId || b.businessId === filters.businessId);
  const set = (patch: Partial<ReportFilters>) => setFilters((f) => ({ ...f, ...patch }));
  // Seçilen şube öbür ekranlarda da açık kalsın (lib/sharedBranch).
  useSyncSharedBranch(filters.branchId, (id) => set({ branchId: id }), branches.data ? branchList : undefined);
  const [tapped, setTapped] = useState<RangePreset | null>('last-30');
  const preset = shownPreset(filters, tapped);
  const openPerson = can(access, 'MEMBER_VIEW') ? (id: string) => navigate(`/panel/kisiler/${id}`) : undefined;

  const hrDays = invalid ? 0 : (new Date(`${filters.to}T00:00:00Z`).getTime() - new Date(`${filters.from}T00:00:00Z`).getTime()) / 86_400_000 + 1;
  const hrTooLong = hrDays > HR_REPORT_MAX_DAYS;

  async function downloadHr() {
    setDownloadError(null);
    setDownloading(true);
    try {
      const out = await api.download(hrReportQuery(filters), `ik-raporu_${filters.from}_${filters.to}.pdf`);
      saveBlob(out.blob, out.filename);
    } catch (e) {
      setDownloadError(e);
    } finally {
      setDownloading(false);
    }
  }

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
        title={translate('Raporlar')}
        subtitle={translate('Yetkinizin kapsadığı şubeler için mesai, devam, izin ve görev özetleri.')}
        action={
          <Stack direction="row" spacing={1} data-tour="c-rapor-merkezi-indir">
            <Button
              variant="outlined"
              startIcon={<DownloadIcon />}
              onClick={() => void downloadHr()}
              disabled={!!invalid || downloading || hrTooLong}
              title={hrTooLong ? translate('İK raporu en fazla {HR_REPORT_MAX_DAYS} günü kapsar.', { HR_REPORT_MAX_DAYS }) : translate('Puantaj özeti, devam, işe giriş ve ayrılış; ücret izniniz varsa maliyet ve ödemeler.')}
            >
              {translate('İK raporu (PDF)')}
            </Button>
            <Button variant="outlined" startIcon={<DownloadIcon />} onClick={() => void downloadCsv()} disabled={!!invalid || downloading}>
              {translate('CSV indir')}
            </Button>
          </Stack>
        }
      />
      <Card sx={{ p: 2, mb: 2 }} data-tour="c-rapor-merkezi-suzgec">
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: 2 }} role="group" aria-label={translate('Hazır aralıklar')}>
          {RANGE_PRESETS.map((p) => (
            <Chip
              key={p.value}
              label={translate(p.label)}
              clickable
              aria-pressed={preset === p.value}
              color={preset === p.value ? 'primary' : 'default'}
              variant={preset === p.value ? 'filled' : 'outlined'}
              onClick={() => { setTapped(p.value); set(presetRange(p.value)); }}
            />
          ))}
        </Stack>
        <FilterRow direction={{ xs: 'column', md: 'row' }} spacing={2} flexWrap="wrap" useFlexGap>
          <TextField type="date" label={translate('Başlangıç')} value={filters.from} onChange={(e) => set({ from: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} />
          <TextField type="date" label={translate('Bitiş')} value={filters.to} onChange={(e) => set({ to: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} />
          {(businesses.data?.length ?? 0) > 1 && (
            <TextField select label={translate('İşletme')} value={filters.businessId} onChange={(e) => set({ businessId: e.target.value, branchId: '' })} sx={{ minWidth: 200 }}>
              <MenuItem value="">{translate('Bütün işletmeler')}</MenuItem>
              {businesses.data!.map((b) => (
                <MenuItem key={b.id} value={b.id}>
                  {b.name}
                </MenuItem>
              ))}
            </TextField>
          )}
          <RegionBranchSelect branches={branchList} businesses={businesses.data ?? []} value={filters.branchId} onChange={(id) => set({ branchId: id })} allLabel={translate('Bütün şubeler')} />
          {kind === 'punctuality' && (
            <TextField
              type="number"
              label={translate('Tolerans (dk)')}
              value={filters.graceMinutes}
              onChange={(e) => set({ graceMinutes: e.target.value })}
              slotProps={{ htmlInput: { min: 0, max: 120 } }}
              sx={{ width: 140 }}
            />
          )}
          {kind === 'tasks' && (
            <TextField select label={translate('Gruplama')} value={filters.groupBy} onChange={(e) => set({ groupBy: e.target.value as ReportFilters['groupBy'] })} sx={{ minWidth: 180 }}>
              <MenuItem value="assignee">{translate('Kişiye göre')}</MenuItem>
              <MenuItem value="branch">{translate('Şubeye göre')}</MenuItem>
            </TextField>
          )}
        </FilterRow>
      </Card>
      <Tabs data-tour="c-rapor-merkezi-tur" value={kind} onChange={(_, v) => setKind(v)} variant="scrollable" allowScrollButtonsMobile sx={{ mb: 2 }}>
        {TABS.map((t) => (
          <Tab key={t.value} value={t.value} label={translate(t.label)} />
        ))}
      </Tabs>
      {invalid && <Alert severity="warning" sx={{ mb: 2 }}>{invalid}</Alert>}
      <ErrorAlert error={downloadError} />
      <ErrorAlert error={report.error} />
      {!invalid && report.isPending && <Loading />}
      {report.data !== undefined && (
        <>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            {fmtDate(filters.from)} – {fmtDate(filters.to)} · {translate('{n} gün', { n: rangeDays(filters) })}
            {previous.data !== undefined && ', ' + translate('önceki {n} günle karşılaştırılıyor', { n: rangeDays(filters) })}
          </Typography>
          {kind === 'attendance' && <AttendanceView data={report.data as AttendanceReport} prev={previous.data as AttendanceReport | undefined} onOpen={openPerson} />}
          {kind === 'punctuality' && <PunctualityView data={report.data as PunctualityReport} prev={previous.data as PunctualityReport | undefined} onOpen={openPerson} />}
          {kind === 'leaves' && <LeaveView data={report.data as LeaveReport} prev={previous.data as LeaveReport | undefined} onOpen={openPerson} />}
          {kind === 'tasks' && <TaskView data={report.data as TaskReport} prev={previous.data as TaskReport | undefined} groupBy={filters.groupBy} onOpen={openPerson} />}
        </>
      )}
      <OtherReports />
    </>
  );
}

type OpenPerson = ((id: string) => void) | undefined;

function Tiles({ tiles }: { tiles: TileSpec[] }) {
  return (
    <Grid container spacing={1.5} sx={{ mb: 2 }}>
      {tiles.map((t) => (
        <Grid key={t.label} size={{ xs: 6, sm: 4, md: 'grow' }}>
          <StatTile label={t.label} value={t.value} change={t.change} trend={t.trend} note={t.note} />
        </Grid>
      ))}
    </Grid>
  );
}

function Highlights({ items, onOpen }: { items: Highlight[]; onOpen: OpenPerson }) {
  const ds = useDs();
  if (items.length === 0) return null;
  const dot = { good: ds.good, warn: ds.warn, crit: ds.crit, info: ds.line2 };
  return (
    <SectionCard title={translate('Öne çıkanlar')} padding={2}>
      <Stack component="ul" spacing={1} sx={{ listStyle: 'none', m: 0, p: 0 }}>
        {items.map((h) => {
          const link = h.membershipId && onOpen;
          return (
            <Box
              component="li"
              key={h.text}
              sx={{ display: 'flex', alignItems: 'center', gap: 1.25, fontSize: 14 }}
            >
              <Box aria-hidden sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: dot[h.tone], flexShrink: 0 }} />
              <Box sx={{ flex: 1 }}>{h.text}</Box>
              {link && (
                <Button size="small" endIcon={<ChevronRightIcon />} onClick={() => onOpen(h.membershipId!)} aria-label={translate('{text} Kişi kartını aç', { text: h.text })}>
                  {translate('Kart')}
                </Button>
              )}
            </Box>
          );
        })}
      </Stack>
    </SectionCard>
  );
}

export interface Column<T> {
  label: string;
  value: (r: T) => number | string | null;
  render?: (r: T) => ReactNode;
}

/** Sıralanabilir, aranabilir rapor tablosu. İlk sütun addır. */
function ReportTable<T>({
  label,
  rows,
  columns,
  rowKey,
  rowPerson,
  onOpen,
  footer,
  initialSort = 0,
  searchLabel = translate('Kişi ara'),
}: {
  label: string;
  rows: T[];
  columns: Column<T>[];
  rowKey: (r: T) => string;
  rowPerson?: (r: T) => string | null;
  onOpen?: OpenPerson;
  footer?: ReactNode[];
  initialSort?: number;
  searchLabel?: string;
}) {
  const [sort, setSort] = useState<{ col: number; dir: 'asc' | 'desc' }>({ col: initialSort, dir: initialSort === 0 ? 'asc' : 'desc' });
  const [q, setQ] = useState('');
  const shown = useMemo(() => {
    const needle = q.trim().toLocaleLowerCase('tr');
    const filtered = needle ? rows.filter((r) => String(columns[0].value(r)).toLocaleLowerCase('tr').includes(needle)) : rows;
    return sortBy(filtered, columns[sort.col].value, sort.dir);
  }, [rows, columns, sort, q]);

  if (rows.length === 0) return <EmptyState title={translate('Bu aralıkta kayıt yok')} text={translate('Tarihleri ya da şube seçimini değiştirerek tekrar bakabilirsiniz.')} />;
  const toggle = (i: number) => setSort((s) => (s.col === i ? { col: i, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { col: i, dir: i === 0 ? 'asc' : 'desc' }));
  return (
    <>
      {rows.length > 5 && (
        <TextField
          size="small"
          label={searchLabel}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          sx={{ mb: 1.5, width: { xs: '100%', sm: 280 } }}
          slotProps={{ input: { startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> } }}
        />
      )}
      <StackedTable component={Card}>
        <Table size="small" aria-label={label}>
          <TableHead>
            <TableRow>
              {columns.map((c, i) => (
                <TableCell key={c.label} align={i === 0 ? 'left' : 'right'} sortDirection={sort.col === i ? sort.dir : false}>
                  <TableSortLabel active={sort.col === i} direction={sort.col === i ? sort.dir : i === 0 ? 'asc' : 'desc'} onClick={() => toggle(i)}>
                    {c.label}
                  </TableSortLabel>
                </TableCell>
              ))}
            </TableRow>
          </TableHead>
          <TableBody>
            {shown.map((r) => {
              const person = rowPerson?.(r) ?? null;
              const open = person && onOpen ? () => onOpen(person) : undefined;
              return (
                <TableRow key={rowKey(r)} hover={!!open} onClick={open} sx={open ? { cursor: 'pointer' } : undefined}>
                  {columns.map((c, i) => (
                    <TableCell key={c.label} align={i === 0 ? 'left' : 'right'}>
                      {i === 0 && open ? (
                        <Box
                          component="button"
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            open();
                          }}
                          aria-label={translate('{String} kartını aç', { String: String(c.value(r)) })}
                          sx={{ all: 'unset', cursor: 'pointer', fontWeight: 500, '&:hover': { textDecoration: 'underline' }, '&:focus-visible': { outline: '2px solid', outlineOffset: 2 } }}
                        >
                          {c.render ? c.render(r) : c.value(r)}
                        </Box>
                      ) : c.render ? (
                        c.render(r)
                      ) : (
                        c.value(r)
                      )}
                    </TableCell>
                  ))}
                </TableRow>
              );
            })}
            {shown.length === 0 && (
              <TableRow>
                <TableCell colSpan={columns.length} sx={{ color: 'text.secondary' }}>
                  {translate('Aramaya uyan kayıt yok.')}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
          {footer && (
            <TableFooter>
              <TableRow>
                {footer.map((f, i) => (
                  <TableCell key={i} align={i === 0 ? 'left' : 'right'} sx={{ fontWeight: 700, color: 'text.primary', fontSize: 14 }}>
                    {f}
                  </TableCell>
                ))}
              </TableRow>
            </TableFooter>
          )}
        </Table>
      </StackedTable>
    </>
  );
}

/** Oran hücresi: küçük çubuk ve yüzde. */
function RateCell({ pct, status }: { pct: number | null; status?: Status }) {
  if (pct === null) return <>–</>;
  return (
    <Stack direction="row" spacing={1} alignItems="center" justifyContent="flex-end">
      <Bar value={Math.min(pct, 100)} max={100} width={64} />
      {status ? <StatusBadge status={status} label={fmtPct(pct)} /> : <span>{fmtPct(pct)}</span>}
    </Stack>
  );
}

/** Yüzdeye göre durum rengi: 95 ve üstü iyi, 80 altı kritik. */
export function rateStatus(pct: number | null): Status | undefined {
  if (pct === null) return undefined;
  if (pct >= 95) return 'ahead';
  if (pct >= 80) return 'behind';
  return 'critical';
}

function Body({ tiles, highlights, onOpen, children }: { tiles: TileSpec[]; highlights: Highlight[]; onOpen: OpenPerson; children: ReactNode }) {
  return (
    <>
      <Tiles tiles={tiles} />
      <Grid container spacing={2}>
        <Grid size={{ xs: 12, lg: highlights.length ? 8 : 12 }}>{children}</Grid>
        {highlights.length > 0 && (
          <Grid size={{ xs: 12, lg: 4 }}>
            <Highlights items={highlights} onOpen={onOpen} />
          </Grid>
        )}
      </Grid>
    </>
  );
}

type AttRow = AttendanceReport['rows'][number];

function AttendanceView({ data, prev, onOpen }: { data: AttendanceReport; prev?: AttendanceReport; onOpen: OpenPerson }) {
  const cols: Column<AttRow>[] = [
    { label: translate('Kişi'), value: (r) => r.personName },
    { label: translate('Gün'), value: (r) => r.daysWorked },
    { label: translate('Net çalışılan'), value: (r) => r.workedMinutes, render: (r) => fmtDuration(r.workedMinutes) },
    { label: translate('Planlanan'), value: (r) => r.plannedMinutes, render: (r) => fmtDuration(r.plannedMinutes) },
    { label: translate('Fark'), value: (r) => r.differenceMinutes, render: (r) => signedDuration(r.differenceMinutes) },
    { label: translate('Gerçekleşme'), value: (r) => fulfilment(r.workedMinutes, r.plannedMinutes), render: (r) => <RateCell pct={fulfilment(r.workedMinutes, r.plannedMinutes)} /> },
    { label: translate('Ücretsiz mola'), value: (r) => r.unpaidBreakMinutes, render: (r) => fmtDuration(r.unpaidBreakMinutes) },
    { label: translate('Açık kayıt'), value: (r) => r.openRecords, render: (r) => (r.openRecords ? <StatusBadge status="behind" label={String(r.openRecords)} /> : 0) },
    { label: translate('Düzeltilen'), value: (r) => r.editedRecords },
  ];
  if (data.rows.length === 0) return <ReportTable label={translate('Mesai raporu')} rows={data.rows} columns={cols} rowKey={(r) => r.membershipId} />;
  const t = data.totals;
  return (
    <Body tiles={attendanceTiles(data, prev)} highlights={attendanceHighlights(data)} onOpen={onOpen}>
      <ReportTable
        label={translate('Mesai raporu')}
        rows={data.rows}
        columns={cols}
        rowKey={(r) => r.membershipId}
        rowPerson={(r) => r.membershipId}
        onOpen={onOpen}
        footer={[translate('Toplam'), '', fmtDuration(t.workedMinutes), fmtDuration(t.plannedMinutes), signedDuration(t.workedMinutes - t.plannedMinutes), <RateCell key="r" pct={fulfilment(t.workedMinutes, t.plannedMinutes)} />, fmtDuration(t.unpaidBreakMinutes), '', '']}
      />
    </Body>
  );
}

type PunRow = PunctualityReport['rows'][number];

function PunctualityView({ data, prev, onOpen }: { data: PunctualityReport; prev?: PunctualityReport; onOpen: OpenPerson }) {
  const cols: Column<PunRow>[] = [
    { label: translate('Kişi'), value: (r) => r.personName },
    { label: translate('Vardiya'), value: (r) => r.shifts },
    { label: translate('Dakiklik'), value: (r) => punctuality(r), render: (r) => <RateCell pct={punctuality(r)} status={rateStatus(punctuality(r))} /> },
    { label: translate('Zamanında'), value: (r) => r.onTime },
    { label: translate('Geç'), value: (r) => r.late },
    { label: translate('Geç (toplam)'), value: (r) => r.lateMinutes, render: (r) => fmtDuration(r.lateMinutes) },
    { label: translate('Gelmedi'), value: (r) => r.absent },
    { label: translate('İzinli'), value: (r) => r.onLeave },
    { label: translate('Erken çıkış'), value: (r) => r.earlyLeave },
  ];
  return (
    <>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
        {translate('Vardiya başlangıcından {dk} dakika sonrasına kadar giriş zamanında sayılır. Toplam {n} geç kalma, devamsızlık ya da erken çıkış var.', { dk: data.graceMinutes, n: data.incidentsTotal })}
      </Typography>
      {data.rows.length === 0 ? (
        <ReportTable label={translate('Geç kalma raporu')} rows={data.rows} columns={cols} rowKey={(r) => r.membershipId} />
      ) : (
        <Body tiles={punctualityTiles(data, prev)} highlights={punctualityHighlights(data)} onOpen={onOpen}>
          <ReportTable label={translate('Geç kalma raporu')} rows={data.rows} columns={cols} rowKey={(r) => r.membershipId} rowPerson={(r) => r.membershipId} onOpen={onOpen} />
        </Body>
      )}
    </>
  );
}

type LeaveRow = LeaveReport['rows'][number];

function LeaveView({ data, prev, onOpen }: { data: LeaveReport; prev?: LeaveReport; onOpen: OpenPerson }) {
  const types = data.types.filter((t) => data.rows.some((r) => r.approvedDays[t] > 0));
  const cols: Column<LeaveRow>[] = [
    { label: translate('Kişi'), value: (r) => r.personName },
    ...types.map((t) => ({ label: LEAVE_TYPE_LABEL[t as keyof typeof LEAVE_TYPE_LABEL] ? translate(LEAVE_TYPE_LABEL[t as keyof typeof LEAVE_TYPE_LABEL]) : t, value: (r: LeaveRow) => r.approvedDays[t] ?? 0 })),
    { label: translate('Onaylı gün'), value: (r) => r.approvedTotal },
    { label: translate('Bekleyen'), value: (r) => r.pending, render: (r) => (r.pending ? <StatusBadge status="behind" label={String(r.pending)} /> : 0) },
    { label: translate('Reddedilen'), value: (r) => r.rejected },
  ];
  if (data.rows.length === 0) return <ReportTable label={translate('İzin raporu')} rows={data.rows} columns={cols} rowKey={(r) => r.membershipId} />;
  return (
    <Body tiles={leaveTiles(data, prev)} highlights={leaveHighlights(data)} onOpen={onOpen}>
      <ReportTable label={translate('İzin raporu')} rows={data.rows} columns={cols} rowKey={(r) => r.membershipId} rowPerson={(r) => r.membershipId} onOpen={onOpen} />
    </Body>
  );
}

function TaskView({ data, prev, groupBy, onOpen }: { data: TaskReport; prev?: TaskReport; groupBy: 'assignee' | 'branch'; onOpen: OpenPerson }) {
  const rows = groupBy === 'branch' ? data.byBranch : data.byAssignee;
  const cols: Column<TaskReportRow>[] = [
    { label: groupBy === 'branch' ? translate('Şube') : translate('Kişi'), value: (r) => r.name },
    { label: translate('Verilen|atama'), value: (r) => r.created },
    { label: translate('Tamamlanan'), value: (r) => r.done },
    { label: translate('Geç tamamlanan'), value: (r) => r.doneLate },
    { label: translate('Açık'), value: (r) => r.open },
    { label: translate('Süresi geçen|gecikme'), value: (r) => r.overdue, render: (r) => (r.overdue ? <StatusBadge status="critical" label={String(r.overdue)} /> : 0) },
    { label: translate('Tamamlanma'), value: (r) => r.completionRate, render: (r) => <RateCell pct={r.completionRate} status={rateStatus(r.completionRate)} /> },
  ];
  if (rows.length === 0) return <ReportTable label={translate('Görev raporu')} rows={rows} columns={cols} rowKey={(r) => r.key ?? '-'} />;
  return (
    <Body tiles={taskTiles(data, prev)} highlights={taskHighlights(rows, groupBy)} onOpen={onOpen}>
      <ReportTable
        label={translate('Görev raporu')}
        rows={rows}
        columns={cols}
        rowKey={(r) => r.key ?? '-'}
        rowPerson={groupBy === 'assignee' ? (r) => r.key : undefined}
        onOpen={onOpen}
        searchLabel={groupBy === 'branch' ? translate('Şube ara') : translate('Kişi ara')}
      />
    </Body>
  );
}

const OTHER: { to: string; title: string; text: string; permission: PermissionKey }[] = [
  { to: '/panel/puantaj', title: tx('Puantaj'), text: tx('Kişi kişi, gün gün çalışma çizelgesi.'), permission: 'REPORT_VIEW' },
  { to: '/panel/personel-maliyeti', title: tx('Personel maliyeti'), text: tx('Ücret, maliyet ve ciroya oranı.'), permission: 'PAYROLL_VIEW' },
  { to: '/panel/satislar', title: tx('Satışlar'), text: tx('Ciro, saat yoğunluğu, ürün ve KDV dökümü.'), permission: 'SALES_VIEW' },
  { to: '/panel/prim', title: tx('Prim ve hedef'), text: tx('Hedefler, puanlar ve hakedişler.'), permission: 'BONUS_MANAGE' },
  { to: '/panel/sayim', title: tx('Gün sonu sayım'), text: tx('Kasa ve stok sayım farkları.'), permission: 'COUNT_MANAGE' },
];

function OtherReports() {
  const { data: access } = useAccess();
  const items = OTHER.filter((o) => can(access, o.permission));
  if (items.length === 0) return null;
  return (
    <Box component="section" aria-label={translate('Diğer raporlar')} sx={{ mt: 3 }} data-tour="c-rapor-merkezi-diger">
      <Typography variant="h6" component="h2" sx={{ mb: 1.5 }}>
        {translate('Diğer raporlar')}
      </Typography>
      <Grid container spacing={1.5}>
        {items.map((o) => (
          <Grid key={o.to} size={{ xs: 12, sm: 6, md: 'grow' }}>
            <Card
              component={RouterLink}
              to={o.to}
              sx={{ p: 2, display: 'block', height: '100%', textDecoration: 'none', color: 'inherit', '&:hover': { borderColor: 'primary.main' } }}
            >
              <Typography sx={{ fontWeight: 600 }}>{translate(o.title)}</Typography>
              <Typography variant="body2" color="text.secondary">
                {translate(o.text)}
              </Typography>
            </Card>
          </Grid>
        ))}
      </Grid>
    </Box>
  );
}
