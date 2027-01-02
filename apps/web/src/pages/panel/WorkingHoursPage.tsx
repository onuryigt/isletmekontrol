/**
 * Çalışma saatleri raporu (41. aşama): kişi başına altı sütun. Tanımlı vardiya,
 * vardiyada geçen, mola, aktif çalışma, vardiyayla sınırlı ve fark. Satır
 * açılınca gün gün döküm görünür; süzgeçler adres çubuğunda durur.
 */
import DownloadIcon from '@mui/icons-material/DownloadOutlined';
import ExpandLessIcon from '@mui/icons-material/ExpandLess';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import {
  Box,
  Button,
  Card,
  Chip,
  Collapse,
  Grid,
  IconButton,
  Link,
  MenuItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableRow,
  TableSortLabel,
  TextField,
  Typography,
} from '@mui/material';
import { StackedTable } from '../../components/table/StackedTable';
import { Fragment, useMemo, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import type { DepartmentHours, WorkingHoursFigures, WorkingHoursRow } from '../../api/phase41';
import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { ResponsiveTable } from '../../components/ResponsiveTable';
import { SectionCard, StatTile } from '../../components/ui';
import { dsOf } from '../../design/ds';
import { sumDepartments } from '../../lib/departments';
import { saveBlob } from '../../lib/download';
import { addDays, dayKey, fmtDate, startOfWeek } from '../../lib/format';
import { can } from '../../lib/permissions';
import { hoursLabel, useWorkingHours, workingHoursPath } from '../../lib/phase41';
import { useBranches, useBusinesses } from '../../lib/queries';
import { useAccess, useSession } from '../../lib/session';
import { BranchSelect } from './BranchFilter';
import { t as translate, tx } from '../../i18n';

export type HoursPreset = 'this-week' | 'last-week' | 'this-month' | 'last-month';
export const HOURS_PRESETS: { value: HoursPreset; label: string }[] = [
  { value: 'this-week', label: tx('Bu hafta') },
  { value: 'last-week', label: tx('Geçen hafta') },
  { value: 'this-month', label: tx('Bu ay') },
  { value: 'last-month', label: tx('Geçen ay') },
];
export function hoursPreset(p: HoursPreset, now = new Date()): { from: string; to: string } {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const week = startOfWeek(today);
  if (p === 'this-week') return { from: dayKey(week), to: dayKey(today) };
  if (p === 'last-week') return { from: dayKey(addDays(week, -7)), to: dayKey(addDays(week, -1)) };
  if (p === 'this-month') return { from: dayKey(new Date(today.getFullYear(), today.getMonth(), 1)), to: dayKey(today) };
  return { from: dayKey(new Date(today.getFullYear(), today.getMonth() - 1, 1)), to: dayKey(new Date(today.getFullYear(), today.getMonth(), 0)) };
}

const COLUMNS: { key: keyof WorkingHoursFigures; label: string; help: string }[] = [
  { key: 'plannedMinutes', label: tx('Tanımlı vardiya'), help: tx('Planlanan vardiyaların toplam süresi.') },
  { key: 'presenceMinutes', label: tx('Vardiyada geçen'), help: tx('Girişten çıkışa geçen brüt süre.') },
  { key: 'breakMinutes', label: tx('Mola'), help: tx('Kullanılan molaların toplamı.') },
  { key: 'activeMinutes', label: tx('Aktif çalışma'), help: tx('Brüt süreden molalar düşülür.') },
  { key: 'limitedMinutes', label: tx('Vardiyayla sınırlı'), help: tx('Çalışılan sürenin planlı vardiya saatlerine düşen kısmı. Erken giriş ve geç çıkış sayılmaz.') },
  { key: 'differenceMinutes', label: tx('Fark'), help: tx('Vardiyayla sınırlı eksi tanımlı vardiya. Eksi değer eksik çalışmadır.') },
];
type SortKey = 'personName' | keyof WorkingHoursFigures;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

function Figure({ value, signed }: { value: number; signed?: boolean }) {
  return (
    <Box component="span" sx={(t) => ({ fontVariantNumeric: 'tabular-nums', color: signed && value < 0 ? dsOf(t).crit : undefined, fontWeight: signed && value < 0 ? 600 : undefined })}>
      {hoursLabel(value)}
    </Box>
  );
}

export function WorkingHoursPage() {
  const { data: access } = useAccess();
  const { api } = useSession();
  const branches = useBranches();
  const businesses = useBusinesses(can(access, 'BUSINESS_VIEW'));
  const [search, setSearch] = useSearchParams();
  const fallback = useMemo(() => hoursPreset('this-month'), []);
  const from = DAY.test(search.get('bas') ?? '') ? search.get('bas')! : fallback.from;
  const to = DAY.test(search.get('bit') ?? '') ? search.get('bit')! : fallback.to;
  const branchId = search.get('sube') ?? '';
  const roleId = search.get('rol') ?? '';
  const text = search.get('ara') ?? '';
  const sortKey = (search.get('sirala') as SortKey | null) ?? 'personName';
  const desc = search.get('yon') === 'azalan';
  const [open, setOpen] = useState<string | null>(null);
  const [showHelp, setShowHelp] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<unknown>(null);

  const set = (patch: Record<string, string>) => {
    const next = new URLSearchParams(search);
    for (const [k, v] of Object.entries(patch)) (v ? next.set(k, v) : next.delete(k));
    setSearch(next, { replace: true });
  };
  const valid = from <= to;
  const params = useMemo(() => ({ from, to, branchId: branchId || undefined, roleId: roleId || undefined }), [from, to, branchId, roleId]);
  const report = useWorkingHours(params, valid);
  const preset = HOURS_PRESETS.find((p) => {
    const r = hoursPreset(p.value);
    return r.from === from && r.to === to;
  })?.value;

  const rows = useMemo(() => {
    const needle = text.trim().toLocaleLowerCase('tr');
    const list = (report.data?.rows ?? []).filter((r) => !needle || r.personName.toLocaleLowerCase('tr').includes(needle));
    const dir = desc ? -1 : 1;
    return [...list].sort((a, b) => (sortKey === 'personName' ? a.personName.localeCompare(b.personName, 'tr') : a[sortKey] - b[sortKey]) * dir);
  }, [report.data, text, sortKey, desc]);
  const shown = useMemo(() => {
    const sum = (k: keyof WorkingHoursFigures) => rows.reduce((s, r) => s + r[k], 0);
    return {
      plannedMinutes: sum('plannedMinutes'),
      presenceMinutes: sum('presenceMinutes'),
      breakMinutes: sum('breakMinutes'),
      activeMinutes: sum('activeMinutes'),
      limitedMinutes: sum('limitedMinutes'),
      differenceMinutes: sum('differenceMinutes'),
      missedShifts: rows.reduce((s, r) => s + r.missedShifts, 0),
    };
  }, [rows]);
  const departments = sumDepartments(rows, report.data?.departments ?? []);
  // Seçili rol listede yoksa da (o dönemde kaydı olmayabilir) seçenek olarak durur.
  const roles = report.data?.roles ?? [];
  const sortBy = (key: SortKey) => set({ sirala: key === 'personName' ? '' : key, yon: sortKey === key && !desc ? 'azalan' : '' });

  async function download(format: 'csv' | 'xlsx') {
    setDownloadError(null);
    setDownloading(true);
    try {
      const out = await api.download(workingHoursPath(params, format), `calisma-saatleri_${from}_${to}.${format}`);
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
        title={translate('Çalışma saatleri')}
        subtitle={translate('Planlanan vardiya ile gerçekleşen çalışmanın kişi bazında karşılaştırması.')}
        action={
          <Stack direction="row" spacing={1} data-tour="c-calisma-indir">
            <Button variant="outlined" startIcon={<DownloadIcon />} disabled={downloading || !rows.length} onClick={() => download('xlsx')}>
              {translate('Excel indir')}
            </Button>
            <Button startIcon={<DownloadIcon />} disabled={downloading || !rows.length} onClick={() => download('csv')}>
              {translate('CSV indir')}
            </Button>
          </Stack>
        }
      />
      <Stack direction="row" spacing={1} sx={{ mb: 2, flexWrap: 'wrap' }} useFlexGap data-tour="c-calisma-donem">
        {HOURS_PRESETS.map((p) => (
          <Chip
            key={p.value}
            label={translate(p.label)}
            clickable
            aria-pressed={preset === p.value}
            color={preset === p.value ? 'primary' : 'default'}
            variant={preset === p.value ? 'filled' : 'outlined'}
            onClick={() => {
              const r = hoursPreset(p.value);
              set({ bas: r.from, bit: r.to });
            }}
          />
        ))}
      </Stack>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ mb: 2, flexWrap: 'wrap' }} useFlexGap data-tour="c-calisma-suzgec">
        <TextField type="date" label={translate('Başlangıç')} value={from} onChange={(e) => set({ bas: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} />
        <TextField
          type="date"
          label={translate('Bitiş')}
          value={to}
          onChange={(e) => set({ bit: e.target.value })}
          error={!valid}
          helperText={valid ? undefined : translate('Bitiş, başlangıçtan önce olamaz.')}
          slotProps={{ inputLabel: { shrink: true } }}
        />
        {(branches.data?.length ?? 0) > 1 && (
          <BranchSelect branches={branches.data!} businesses={businesses.data ?? []} value={branchId} onChange={(id) => set({ sube: id })} allLabel={translate('Tüm şubeler')} />
        )}
        <TextField select label={translate('Rol')} value={roles.some((r) => r.id === roleId) ? roleId : ''} onChange={(e) => set({ rol: e.target.value })} sx={{ minWidth: 180 }}>
          <MenuItem value="">{translate('Tüm roller')}</MenuItem>
          {roles.map((r) => (
            <MenuItem key={r.id} value={r.id}>
              {r.name}
            </MenuItem>
          ))}
        </TextField>
        <TextField label={translate('Kişi ara')} value={text} onChange={(e) => set({ ara: e.target.value })} placeholder={translate('Ad soyad')} sx={{ minWidth: 200 }} />
      </Stack>
      <ErrorAlert error={report.error ?? downloadError} />
      {!valid ? null : report.isPending ? (
        <Loading />
      ) : !report.data ? null : rows.length === 0 ? (
        <EmptyState
          title={translate('Bu dönemde kayıt yok')}
          text={
            report.data.rows.length
              ? translate('Aramanıza uyan kişi bulunamadı. Aramayı temizleyip yeniden deneyin.')
              : translate('Seçtiğiniz dönem ve süzgeçlerde planlanmış vardiya ya da giriş-çıkış kaydı bulunmuyor. Dönemi genişletmeyi deneyin.')
          }
        />
      ) : (
        <>
          <Grid container spacing={2} sx={{ mb: 2 }}>
            <Grid size={{ xs: 6, md: 2.4 }}>
              <StatTile label={translate('Tanımlı vardiya')} value={hoursLabel(shown.plannedMinutes)} note={translate('{n} kişi', { n: rows.length })} />
            </Grid>
            <Grid size={{ xs: 6, md: 2.4 }}>
              <StatTile label={translate('Aktif çalışma')} value={hoursLabel(shown.activeMinutes)} note={translate('Mola {sure}', { sure: hoursLabel(shown.breakMinutes) })} />
            </Grid>
            <Grid size={{ xs: 6, md: 2.4 }}>
              <StatTile label={translate('Vardiyayla sınırlı')} value={hoursLabel(shown.limitedMinutes)} note={translate('Plan saatleri içinde')} />
            </Grid>
            <Grid size={{ xs: 6, md: 2.4 }}>
              <StatTile label={translate('Fark')} value={hoursLabel(shown.differenceMinutes)} note={shown.differenceMinutes < 0 ? translate('Plana göre eksik') : translate('Plan karşılandı')} />
            </Grid>
            <Grid size={{ xs: 12, md: 2.4 }}>
              <StatTile label={translate('Gelinmeyen vardiya günü')} value={String(shown.missedShifts)} note={`${fmtDate(report.data.from)} – ${fmtDate(report.data.to)}`} />
            </Grid>
          </Grid>
          <Box sx={{ mb: 1 }}>
            <Link component="button" type="button" variant="body2" onClick={() => setShowHelp((v) => !v)} aria-expanded={showHelp}>
              {translate('Sütunlar nasıl hesaplanır?')}
            </Link>
            <Collapse in={showHelp} unmountOnExit>
              <Box component="dl" sx={{ m: 0, mt: 1, display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '180px 1fr' }, rowGap: 0.5, columnGap: 2 }}>
                {COLUMNS.map((c) => (
                  <Fragment key={c.key}>
                    <Typography component="dt" variant="body2" fontWeight={600}>
                      {translate(c.label)}
                    </Typography>
                    <Typography component="dd" variant="body2" color="text.secondary" sx={{ m: 0 }}>
                      {translate(c.help)}
                    </Typography>
                  </Fragment>
                ))}
              </Box>
            </Collapse>
          </Box>
          <StackedTable component={Card}>
            <Table size="small" aria-label={translate('Çalışma saatleri')}>
              <TableHead>
                <TableRow>
                  <TableCell padding="checkbox" />
                  <TableCell sortDirection={sortKey === 'personName' ? (desc ? 'desc' : 'asc') : false}>
                    <TableSortLabel active={sortKey === 'personName'} direction={desc ? 'desc' : 'asc'} onClick={() => sortBy('personName')}>
                      {translate('Kişi')}
                    </TableSortLabel>
                  </TableCell>
                  {COLUMNS.map((c) => (
                    <TableCell key={c.key} align="right" sortDirection={sortKey === c.key ? (desc ? 'desc' : 'asc') : false}>
                      <TableSortLabel active={sortKey === c.key} direction={sortKey === c.key && desc ? 'desc' : 'asc'} onClick={() => sortBy(c.key)}>
                        {translate(c.label)}
                      </TableSortLabel>
                    </TableCell>
                  ))}
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((r) => (
                  <PersonRows key={r.membershipId} row={r} open={open === r.membershipId} onToggle={() => setOpen(open === r.membershipId ? null : r.membershipId)} canOpenPerson={can(access, 'MEMBER_VIEW')} />
                ))}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell />
                  <TableCell>{translate('Toplam ({n} kişi)', { n: rows.length })}</TableCell>
                  {COLUMNS.map((c) => (
                    <TableCell key={c.key} align="right">
                      <Figure value={shown[c.key]} signed={c.key === 'differenceMinutes'} />
                    </TableCell>
                  ))}
                </TableRow>
              </TableFooter>
            </Table>
          </StackedTable>
          {departments.length > 0 && (
            <Box sx={{ mt: 3 }}>
              <SectionCard title={translate('Bölüm bazında')} subtitle={translate('Kayıt, girişte seçilen bölüme yazılır. Listedeki kişilerin toplamıdır.')}>
                <DepartmentTable label={translate('Bölüm bazında')} rows={departments} />
              </SectionCard>
            </Box>
          )}
        </>
      )}
    </>
  );
}

/** Bölümlerin süreleri; `people` verilen satırda kişi sayısı da yazılır. */
function DepartmentTable({ label, rows }: { label: string; rows: (DepartmentHours & { people?: number })[] }) {
  const people = rows.some((d) => d.people !== undefined);
  const name = (d: DepartmentHours) => (d.departmentId ? d.departmentName || translate('Silinmiş bölüm') : translate('Bölümsüz|çalışma'));
  const columns = [
    ...(people ? [{ label: translate('Kişi sayısı'), value: (d: { people?: number }) => String(d.people ?? 0) }] : []),
    { label: translate('Vardiyada geçen'), value: (d: DepartmentHours) => hoursLabel(d.presenceMinutes) },
    { label: translate('Mola'), value: (d: DepartmentHours) => hoursLabel(d.breakMinutes) },
    { label: translate('Aktif çalışma'), value: (d: DepartmentHours) => hoursLabel(d.activeMinutes) },
  ];
  return (
    <ResponsiveTable label={label} rows={rows} rowKey={(d) => d.departmentId ?? ''} card={(d) => ({ title: name(d), fields: columns.map((c) => ({ label: c.label, value: c.value(d) })) })}>
      <StackedTable>
        <Table size="small" aria-label={label}>
          <TableHead>
            <TableRow>
              <TableCell>{translate('Bölüm|çalışma')}</TableCell>
              {columns.map((c) => (
                <TableCell key={c.label} align="right">
                  {c.label}
                </TableCell>
              ))}
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((d) => (
              <TableRow key={d.departmentId ?? ''}>
                <TableCell sx={{ overflowWrap: 'anywhere' }}>{name(d)}</TableCell>
                {columns.map((c) => (
                  <TableCell key={c.label} align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                    {c.value(d)}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </StackedTable>
    </ResponsiveTable>
  );
}

function PersonRows({ row, open, onToggle, canOpenPerson }: { row: WorkingHoursRow; open: boolean; onToggle(): void; canOpenPerson: boolean }) {
  return (
    <>
      <TableRow hover>
        <TableCell padding="checkbox">
          <IconButton size="small" onClick={onToggle} aria-expanded={open} aria-label={(open ? translate('{personName} gün gün dökümü kapat', { personName: row.personName }) : translate('{personName} gün gün dökümü aç', { personName: row.personName }))}>
            {open ? <ExpandLessIcon fontSize="small" /> : <ExpandMoreIcon fontSize="small" />}
          </IconButton>
        </TableCell>
        <TableCell sx={{ minWidth: 170 }}>
          {canOpenPerson ? (
            <Link component={RouterLink} to={`/panel/kisiler/${row.membershipId}`} underline="hover" color="inherit" fontWeight={600} variant="body2">
              {row.personName}
            </Link>
          ) : (
            <Typography fontWeight={600} variant="body2">
              {row.personName}
            </Typography>
          )}
          <Typography variant="caption" color="text.secondary" component="div">
            {[row.roleName, row.branchNames.join(', '), translate('{n} vardiya', { n: row.shiftCount }), row.missedShifts ? translate('{n} gün gelinmedi', { n: row.missedShifts }) : null].filter(Boolean).join(' · ')}
          </Typography>
        </TableCell>
        {COLUMNS.map((c) => (
          <TableCell key={c.key} align="right">
            <Figure value={row[c.key]} signed={c.key === 'differenceMinutes'} />
          </TableCell>
        ))}
      </TableRow>
      {open && (
        <TableRow data-satir="ayrinti">
          <TableCell />
          <TableCell colSpan={COLUMNS.length + 1} sx={{ py: 1 }}>
            <Table size="small" aria-label={translate('{personName} gün gün döküm', { personName: row.personName })}>
              <TableHead>
                <TableRow>
                  <TableCell>{translate('Gün')}</TableCell>
                  {COLUMNS.map((c) => (
                    <TableCell key={c.key} align="right">
                      {translate(c.label)}
                    </TableCell>
                  ))}
                </TableRow>
              </TableHead>
              <TableBody>
                {row.days.map((d) => (
                  <TableRow key={d.day}>
                    <TableCell>
                      {fmtDate(d.day)}
                      {d.shiftCount > 0 && d.recordCount === 0 && (
                        <Typography component="span" variant="caption" color="error" sx={{ ml: 1 }}>
                          {translate('Gelinmedi')}
                        </Typography>
                      )}
                      {d.shiftCount === 0 && (
                        <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 1 }}>
                          {translate('Vardiyasız')}
                        </Typography>
                      )}
                    </TableCell>
                    {COLUMNS.map((c) => (
                      <TableCell key={c.key} align="right">
                        <Figure value={d[c.key]} signed={c.key === 'differenceMinutes'} />
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {(row.departments?.length ?? 0) > 0 && (
              <Box sx={{ mt: 1.5 }}>
                <DepartmentTable label={translate('{personName} bölüm dökümü', { personName: row.personName })} rows={row.departments!} />
              </Box>
            )}
          </TableCell>
        </TableRow>
      )}
    </>
  );
}
