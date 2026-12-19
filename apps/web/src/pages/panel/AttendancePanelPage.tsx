import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import EditIcon from '@mui/icons-material/EditOutlined';
import BreakIcon from '@mui/icons-material/FreeBreakfastOutlined';
import QrCodeIcon from '@mui/icons-material/QrCode2';
import SearchIcon from '@mui/icons-material/Search';
import {
  Alert,
  Box,
  Button,
  Card,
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
import { FormEvent, Fragment, useMemo, useState } from 'react';
import { Link as RouterLink, useNavigate, useSearchParams } from 'react-router-dom';

import type { AttendanceRecord, MissedShift } from '../../api/types';
import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { CorrectionHistory } from './CorrectionHistory';
import { SectionCard, StatTile, StatusBadge } from '../../components/ui';
import { addDays, combine, dayKey, fmtDay, fmtDuration, shiftTimes, timeOf } from '../../lib/format';
import { can } from '../../lib/permissions';
import { useAccountMutation, useAttendance, useBranches, useBranchStaff, useBusinesses, useMissedShifts } from '../../lib/queries';
import { useSharedBranch } from '../../lib/sharedBranch';
import { useAccess } from '../../lib/session';
import { BranchSelect, initialRecordBranch } from './BranchFilter';
import {
  activeAttendancePreset,
  ATTENDANCE_PRESETS,
  attendancePreset,
  filterRecords,
  groupByDay,
  minutesText,
  personTotals,
  planStats,
  RECORD_KINDS,
  type RecordKind,
  rolesIn,
} from './attendanceInsights';
import { BreaksSection, RecordBreaksDialog } from './BreaksPanel';
import { Row, SimpleTable } from './SalesInsights';

export function AttendancePanelPage() {
  const { data: access } = useAccess();
  const navigate = useNavigate();
  const branches = useBranches();
  const businesses = useBusinesses(can(access, 'BUSINESS_VIEW'));
  const today = dayKey(new Date());
  const [branchId, setBranchId] = useSharedBranch(branches.data);
  const [from, setFrom] = useState(dayKey(addDays(new Date(), -6)));
  const [to, setTo] = useState(today);
  const [editing, setEditing] = useState<AttendanceRecord | 'new' | null>(null);
  const [deleting, setDeleting] = useState<AttendanceRecord | null>(null);
  const [breaksOf, setBreaksOf] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<RecordKind>('ALL');
  const canManage = can(access, 'ATTENDANCE_MANAGE');
  const params = useMemo(
    () => ({ from: combine(from, '00:00').toISOString(), to: addDays(combine(to, '00:00'), 1).toISOString(), branchId: branchId || undefined }),
    [from, to, branchId],
  );
  const validRange = !!from && !!to && to >= from;
  const records = useAttendance(params, validRange);
  const missedQuery = useMissedShifts(params, validRange);
  const [deleteReason, setDeleteReason] = useState('');
  const remove = useAccountMutation((api, v: { id: string; reason: string }) => api.delete(`/attendance/${v.id}`, { reason: v.reason }), ['attendance', 'attendance-corrections']);
  // Rol süzgeci (41. aşama): adres çubuğunda durur; özet kutuları ve liste aynı süzgeçle hesaplanır.
  const [search, setSearch] = useSearchParams();
  const roles = useMemo(() => rolesIn(records.data ?? []), [records.data]);
  const roleId = roles.some((r) => r.id === search.get('rol')) ? search.get('rol')! : '';
  const setRole = (id: string) => {
    const next = new URLSearchParams(search);
    if (id) next.set('rol', id);
    else next.delete('rol');
    setSearch(next, { replace: true });
  };
  const list = useMemo(() => (records.data ?? []).filter((r) => !roleId || r.roleId === roleId), [records.data, roleId]);
  // Gelmeyenler ek bilgidir: alınamazsa ekran onsuz çalışır.
  const missed = (missedQuery.data ?? []).filter((m) => !roleId || m.roleId === roleId);
  const now = new Date();
  const inside = list.filter((r) => !r.clockOutAt && !isForgotten(r, now));
  const onBreak = inside.filter((r) => r.openBreak);
  const breakRecord = breaksOf ? list.find((r) => r.id === breaksOf) : undefined;
  const businessOf = (branchId: string) => branches.data?.find((b) => b.id === branchId)?.businessId;
  const editable = (r: AttendanceRecord) => canManage && (r.membershipId !== access?.membershipId || access?.role.isOwner);
  const openPerson = can(access, 'MEMBER_VIEW') ? (id: string) => navigate(`/panel/kisiler/${id}`) : undefined;

  const forgotten = list.filter((r) => isForgotten(r, now));
  const plan = useMemo(() => planStats(list), [list]);
  const hasPlanInfo = list.some((r) => r.plan !== undefined);
  const totals = useMemo(() => personTotals(list, missed), [list, missed]);
  const totalMinutes = totals.reduce((a, t) => a + t.minutes, 0);
  const shown = filterRecords(list, { q, kind }, (r) => isForgotten(r, now));
  const days = groupByDay(shown);
  const absent = missed.filter((m) => m.state === 'ABSENT');
  const waiting = missed.filter((m) => m.state === 'NOT_ARRIVED');
  const preset = activeAttendancePreset({ from, to });

  return (
    <>
      <PageHeader
        title="Giriş-çıkış"
        subtitle="Personelin giriş-çıkışları vardiyasıyla karşılaştırılır: geç giriş, erken çıkış, gelmeyen. Unutulan kayıtları buradan ekleyip düzeltebilirsiniz."
        action={
          canManage && (
            <Stack direction="row" spacing={1}>
              <Button variant="outlined" component={RouterLink} to="/panel/mesai-kurallari">
                Mola ve mesai kuralları
              </Button>
              <Button variant="outlined" startIcon={<QrCodeIcon />} component={RouterLink} to="/panel/giris-cikis/kiosk">
                Kiosk ve QR
              </Button>
              <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEditing('new')}>
                Kayıt ekle
              </Button>
            </Stack>
          )
        }
      />
      <Stack direction="row" spacing={1} sx={{ mb: 1.5 }} useFlexGap flexWrap="wrap" role="group" aria-label="Hazır aralıklar">
        {ATTENDANCE_PRESETS.map((p) => (
          <Chip
            key={p.value}
            label={p.label}
            clickable
            aria-pressed={preset === p.value}
            color={preset === p.value ? 'primary' : 'default'}
            variant={preset === p.value ? 'filled' : 'outlined'}
            onClick={() => {
              const r = attendancePreset(p.value);
              setFrom(r.from);
              setTo(r.to);
            }}
          />
        ))}
      </Stack>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ mb: 2 }}>
        {(branches.data?.length ?? 0) > 1 && (
          <BranchSelect branches={branches.data!} businesses={businesses.data ?? []} value={branchId} onChange={setBranchId} allLabel="Bütün şubeler" />
        )}
        <TextField type="date" label="Başlangıç" value={from} onChange={(e) => setFrom(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
        <TextField type="date" label="Bitiş" value={to} onChange={(e) => setTo(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
        {roles.length > 1 && (
          <TextField select label="Rol" value={roleId} onChange={(e) => setRole(e.target.value)} sx={{ minWidth: 180 }}>
            <MenuItem value="">Bütün roller</MenuItem>
            {roles.map((r) => (
              <MenuItem key={r.id} value={r.id}>
                {r.name}
              </MenuItem>
            ))}
          </TextField>
        )}
      </Stack>
      {waiting.length > 0 && (
        <Alert severity="warning" sx={{ mb: 2 }} role="status" aria-label="Vardiyası başladı, giriş yok">
          <strong>Vardiyası başladı, giriş yapmadı:</strong>{' '}
          {waiting.map((w) => `${w.personName} (${timeOf(w.startsAt)}, ${w.branchName})`).join(', ')}
        </Alert>
      )}
      {(list.length > 0 || missed.length > 0) && (
        <Grid container spacing={1.5} sx={{ mb: 2.5 }}>
          <Grid size={{ xs: 6, md: 4, lg: 2 }}>
            <StatTile label="Şu an içeride" value={`${inside.length} kişi`} note={names(inside) || 'kimse yok'} />
          </Grid>
          <Grid size={{ xs: 6, md: 4, lg: 2 }}>
            <StatTile label="Şu an molada" value={`${onBreak.length} kişi`} note={names(onBreak) || 'kimse yok'} />
          </Grid>
          <Grid size={{ xs: 6, md: 4, lg: 2 }}>
            <StatTile
              label="Çıkış yapmamış"
              value={`${forgotten.length} kayıt`}
              trend={forgotten.length ? 'bad' : 'neutral'}
              note={forgotten.length ? `Çıkış saati girilmeli: ${names(forgotten)}` : `${MISSING_OUT_HOURS} saatten uzun açık kayıt yok`}
            />
          </Grid>
          <Grid size={{ xs: 6, md: 4, lg: 2 }}>
            <StatTile label="Bu aralıkta net çalışma" value={fmtDuration(totalMinutes)} note={`${totals.filter((t) => t.minutes > 0).length} kişi, kapanmış kayıtlar`} />
          </Grid>
          {hasPlanInfo && (
            <>
              <Grid size={{ xs: 6, md: 4, lg: 2 }}>
                <StatTile
                  label="Geç giriş"
                  value={`${plan.late} kez`}
                  trend={plan.late ? 'bad' : 'neutral'}
                  change={plan.onTimeRate !== null ? `vardiyaların %${plan.onTimeRate}'i zamanında` : undefined}
                  note={[
                    plan.late ? `toplam ${minutesText(plan.lateMinutes)} gecikme` : plan.planned ? 'herkes zamanında' : 'vardiyalı kayıt yok',
                    plan.early ? `${plan.early} erken çıkış` : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                />
              </Grid>
              <Grid size={{ xs: 6, md: 4, lg: 2 }}>
                <StatTile
                  label="Gelmedi"
                  value={`${absent.length} vardiya`}
                  trend={absent.length ? 'bad' : 'neutral'}
                  note={absent.length ? names2(absent) : 'gelmeyen yok'}
                />
              </Grid>
            </>
          )}
        </Grid>
      )}
      <ErrorAlert error={records.error ?? remove.error} />
      {records.isPending ? (
        <Loading />
      ) : list.length === 0 && missed.length === 0 ? (
        <EmptyState title="Bu aralıkta kayıt yok" />
      ) : (
        <>
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} sx={{ mb: 1.5 }} alignItems={{ md: 'center' }}>
            <TextField
              size="small"
              placeholder="Kişi ya da şube ara"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              slotProps={{
                htmlInput: { 'aria-label': 'Kişi ya da şube ara' },
                input: {
                  startAdornment: (
                    <InputAdornment position="start">
                      <SearchIcon fontSize="small" />
                    </InputAdornment>
                  ),
                },
              }}
            />
            <ToggleButtonGroup exclusive size="small" value={kind} onChange={(_, v) => v && setKind(v)} aria-label="Kayıt türü" sx={{ flexWrap: 'wrap' }}>
              {RECORD_KINDS.filter((k) => hasPlanInfo || !['LATE', 'EARLY', 'UNPLANNED'].includes(k.value)).map((k) => (
                <ToggleButton key={k.value} value={k.value}>
                  {k.label}
                </ToggleButton>
              ))}
            </ToggleButtonGroup>
          </Stack>
          <TableContainer component={Card}>
            <Table size="small" aria-label="Giriş-çıkış kayıtları">
              <TableHead>
                <TableRow>
                  <TableCell>Kişi</TableCell>
                  <TableCell>Şube</TableCell>
                  {hasPlanInfo && <TableCell>Vardiya</TableCell>}
                  <TableCell>Giriş</TableCell>
                  <TableCell>Çıkış</TableCell>
                  <TableCell>Mola</TableCell>
                  <TableCell align="right">Net süre</TableCell>
                  <TableCell />
                </TableRow>
              </TableHead>
              <TableBody>
                {days.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={8}>
                      <Typography color="text.secondary">Bu süzgece uyan kayıt yok.</Typography>
                    </TableCell>
                  </TableRow>
                )}
                {days.map((d) => (
                  <Fragment key={d.day}>
                    <TableRow sx={{ bgcolor: 'action.hover' }}>
                      <TableCell colSpan={hasPlanInfo ? 8 : 7} sx={{ py: 0.75 }}>
                        <Typography variant="body2" fontWeight={700} component="span">
                          {d.label}
                        </Typography>
                        <Typography variant="body2" color="text.secondary" component="span">
                          {' '}
                          · {d.people} kişi · {fmtDuration(d.netMinutes)} net
                        </Typography>
                      </TableCell>
                    </TableRow>
                    {d.records.map((r) => (
                      <TableRow key={r.id} hover>
                        <TableCell>
                          {openPerson ? (
                            <Link component="button" type="button" underline="hover" onClick={() => openPerson(r.membershipId)} sx={{ color: 'text.primary', fontWeight: 600 }}>
                              {r.personName}
                            </Link>
                          ) : (
                            r.personName
                          )}
                        </TableCell>
                        <TableCell>{r.branchName}</TableCell>
                        {hasPlanInfo && (
                          <TableCell sx={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                            {r.plan ? (
                              `${timeOf(r.plan.startsAt)}–${timeOf(r.plan.endsAt)}`
                            ) : (
                              <Typography component="span" variant="body2" color="text.secondary">
                                Vardiyasız
                              </Typography>
                            )}
                          </TableCell>
                        )}
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>
                          <Stack direction="row" spacing={0.75} alignItems="center">
                            <span>{timeOf(r.clockInAt)}</span>
                            {r.clockInDistanceM != null && (
                              <Typography component="span" variant="caption" color="text.secondary">
                                ({r.clockInDistanceM} m)
                              </Typography>
                            )}
                            {(r.plan?.lateMinutes ?? 0) > 0 && <StatusBadge status="behind" label={`${minutesText(r.plan!.lateMinutes)} geç`} />}
                          </Stack>
                        </TableCell>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>
                          {isForgotten(r, now) ? (
                            <StatusBadge status="behind" label="Çıkış yok" />
                          ) : r.clockOutAt ? (
                            <Stack direction="row" spacing={0.75} alignItems="center">
                              <span>{timeOf(r.clockOutAt)}</span>
                              {(r.plan?.earlyLeaveMinutes ?? 0) > 0 && <StatusBadge status="behind" label={`${minutesText(r.plan!.earlyLeaveMinutes)} erken`} />}
                            </Stack>
                          ) : (
                            <StatusBadge status="ontrack" label="İçeride" />
                          )}
                        </TableCell>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>
                          <Stack direction="row" spacing={0.75} alignItems="center">
                            {r.breakMinutes > 0 && <span>{fmtDuration(r.breakMinutes)}</span>}
                            {r.openBreak && <StatusBadge status="info" label="Molada" />}
                            {r.longBreaks > 0 && <StatusBadge status="behind" label="Uzun mola" />}
                          </Stack>
                        </TableCell>
                        <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                          {r.clockOutAt && !r.missingClockOut ? fmtDuration(r.netMinutes) : ''}
                        </TableCell>
                        <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                          {(r.clockInMethod === 'QR' || r.clockOutMethod === 'QR') && (
                            <Tooltip title={qrTitle(r)}>
                              <Chip size="small" variant="outlined" label="QR" sx={{ mr: 1 }} />
                            </Tooltip>
                          )}
                          {(r.source === 'MANAGER' || r.edited) && (
                            <Tooltip title={r.note ?? ''}>
                              <Chip size="small" variant="outlined" label={r.source === 'MANAGER' ? 'Elle girildi' : 'Düzeltildi'} sx={{ mr: 1 }} />
                            </Tooltip>
                          )}
                          {editable(r) && (
                            <>
                              <IconButton size="small" aria-label={`${r.personName} molaları`} onClick={() => setBreaksOf(r.id)}>
                                <BreakIcon fontSize="small" />
                              </IconButton>
                              <IconButton size="small" aria-label={`${r.personName} kaydını düzenle`} onClick={() => setEditing(r)}>
                                <EditIcon fontSize="small" />
                              </IconButton>
                              <IconButton size="small" aria-label={`${r.personName} kaydını sil`} onClick={() => setDeleting(r)}>
                                <DeleteIcon fontSize="small" />
                              </IconButton>
                            </>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </Fragment>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
          {absent.length > 0 && (
            <Box sx={{ mt: 3 }}>
              <SectionCard title="Gelmeyen vardiyalar" subtitle="Vardiyası vardı, hiç giriş yapmadı. Onaylı izindekiler sayılmaz.">
                <SimpleTable label="Gelmeyen vardiyalar" head={['Kişi', 'Şube', 'Gün', 'Vardiya']} empty={false} emptyText="">
                  {absent.map((m) => (
                    <Row
                      key={m.shiftId}
                      onClick={openPerson ? () => openPerson(m.membershipId) : undefined}
                      cells={[m.personName, m.branchName, fmtDay(m.startsAt), `${timeOf(m.startsAt)}–${timeOf(m.endsAt)}`]}
                    />
                  ))}
                </SimpleTable>
              </SectionCard>
            </Box>
          )}
          {totals.length > 0 && (
            <Box sx={{ mt: 3 }}>
              <Typography variant="h6" component="h2" sx={{ mb: 1 }}>
                Toplam net çalışma
              </Typography>
              <TableContainer component={Card}>
                <Table size="small" aria-label="Kişi bazında toplam">
                  <TableHead>
                    <TableRow>
                      <TableCell>Kişi</TableCell>
                      <TableCell>Gün</TableCell>
                      {hasPlanInfo && <TableCell>Geç giriş</TableCell>}
                      {hasPlanInfo && <TableCell>Erken çıkış</TableCell>}
                      {hasPlanInfo && <TableCell>Gelmedi</TableCell>}
                      <TableCell align="right">Net süre</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {totals.map((t) => (
                      <TableRow key={t.membershipId} hover>
                        <TableCell>
                          {openPerson ? (
                            <Link component="button" type="button" underline="hover" onClick={() => openPerson(t.membershipId)} sx={{ color: 'text.primary' }}>
                              {t.name}
                            </Link>
                          ) : (
                            t.name
                          )}
                        </TableCell>
                        <TableCell>{t.days} gün</TableCell>
                        {hasPlanInfo && <TableCell>{t.late ? `${t.late} kez · ${minutesText(t.lateMinutes)}` : '—'}</TableCell>}
                        {hasPlanInfo && <TableCell>{t.early ? `${t.early} kez` : '—'}</TableCell>}
                        {hasPlanInfo && <TableCell>{t.absent ? <StatusBadge status="critical" label={`${t.absent} vardiya`} /> : '—'}</TableCell>}
                        <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                          {fmtDuration(t.minutes)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            </Box>
          )}
          <BreaksSection params={params} enabled={validRange} />
        </>
      )}
      {breakRecord && <RecordBreaksDialog record={breakRecord} businessId={businessOf(breakRecord.branchId)} onClose={() => setBreaksOf(null)} />}
      {editing && (
        <RecordDialog
          record={editing === 'new' ? null : editing}
          defaultDay={validRange && from === to && from <= today ? from : today}
          defaultBranchId={initialRecordBranch(branches.data, branchId)}
          branches={branches.data ?? []}
          businesses={businesses.data ?? []}
          onClose={() => setEditing(null)}
        />
      )}
      <Dialog open={!!deleting} onClose={() => setDeleting(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Kaydı sil</DialogTitle>
        <DialogContent>
          <ErrorAlert error={remove.error} />
          <Typography sx={{ mb: 2 }}>{deleting ? `${deleting.personName} için ${fmtDay(deleting.clockInAt)} ${timeOf(deleting.clockInAt)} kaydı silinsin mi? Eski değerler düzeltme geçmişinde kalır.` : ''}</Typography>
          <TextField
            fullWidth
            required
            label="Silme nedeni"
            value={deleteReason}
            onChange={(e) => setDeleteReason(e.target.value)}
            placeholder="Örn. çift kayıt"
            helperText="Düzeltme geçmişine yazılır."
            slotProps={{ htmlInput: { maxLength: 300 } }}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleting(null)}>Vazgeç</Button>
          <Button
            variant="contained"
            color="error"
            disabled={remove.isPending || deleteReason.trim().length < 3}
            onClick={() => deleting && remove.mutate({ id: deleting.id, reason: deleteReason.trim() }, { onSuccess: () => { setDeleting(null); setDeleteReason(''); } })}
          >
            Sil
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}

/** Gelmeyenlerin ilk üç adı. */
function names2(ms: MissedShift[]): string {
  const list = [...new Set(ms.map((m) => m.personName))];
  return list.length > 3 ? `${list.slice(0, 3).join(', ')} ve ${list.length - 3} kişi` : list.join(', ');
}

/** Bu kadar saattir açık kayıt büyük ihtimalle unutulmuş çıkıştır (Genel bakıştaki uyarıyla aynı sınır). */
export const MISSING_OUT_HOURS = 14;

export function isForgotten(r: AttendanceRecord, now: Date): boolean {
  if (r.missingClockOut !== undefined) return r.missingClockOut;
  return !r.clockOutAt && now.getTime() - new Date(r.clockInAt).getTime() > MISSING_OUT_HOURS * 3_600_000;
}

/** İlk üç ad, fazlası sayıyla: "Ali, Bora ve 2 kişi". */
function names(rs: AttendanceRecord[]): string {
  const list = rs.map((r) => r.personName);
  return list.length > 3 ? `${list.slice(0, 3).join(', ')} ve ${list.length - 3} kişi` : list.join(', ');
}

function qrTitle(r: AttendanceRecord) {
  if (r.clockInMethod === 'QR' && r.clockOutMethod === 'QR') return 'Giriş ve çıkış kiosk QR ile';
  return r.clockInMethod === 'QR' ? 'Giriş kiosk QR ile' : 'Çıkış kiosk QR ile';
}

function RecordDialog(props: {
  record: AttendanceRecord | null;
  defaultDay: string;
  defaultBranchId: string;
  branches: Parameters<typeof BranchSelect>[0]['branches'];
  businesses: Parameters<typeof BranchSelect>[0]['businesses'];
  onClose(): void;
}) {
  const r = props.record;
  const [branchId, setBranchId] = useState(r?.branchId ?? props.defaultBranchId);
  const [membershipId, setMember] = useState(r?.membershipId ?? '');
  const [day, setDay] = useState(r ? dayKey(new Date(r.clockInAt)) : props.defaultDay);
  const [inTime, setIn] = useState(r ? timeOf(r.clockInAt) : '09:00');
  // Çıkışı eksik kayıtta çıkış anı giriş anına eşittir; o saat önerilmez, yönetici girer.
  const missing = !!r?.missingClockOut;
  const [outTime, setOut] = useState(r?.clockOutAt && !missing ? timeOf(r.clockOutAt) : r ? '' : '17:00');
  const [note, setNote] = useState(r?.note ?? '');
  const [reason, setReason] = useState('');
  const staff = useBranchStaff(r ? undefined : branchId || undefined);
  const save = useAccountMutation(
    (api, body: object) => (r ? api.patch(`/attendance/${r.id}`, body) : api.post('/attendance', body)),
    ['attendance', 'attendance-me', 'attendance-corrections'],
  );

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!r && (!membershipId || !props.branches.some(b => b.id === branchId))) return;
    const { startsAt, endsAt } = shiftTimes(day, inTime, outTime || inTime);
    const body = {
      clockInAt: startsAt.toISOString(),
      clockOutAt: outTime ? endsAt.toISOString() : r ? null : undefined,
      note: note.trim() || (r ? null : undefined),
      // 41. aşama: düzeltme nedeni geçmişe yazılır (saat değişiyorsa zorunlu).
      reason: reason.trim() || undefined,
    };
    save.mutate(r ? body : { ...body, branchId, membershipId }, { onSuccess: props.onClose });
  }

  return (
    <Dialog open onClose={props.onClose} maxWidth="xs" fullWidth>
      <form onSubmit={submit} noValidate>
        <DialogTitle>{r ? `${r.personName} · kaydı düzelt` : 'Giriş-çıkış kaydı ekle'}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={save.error ?? staff.error} />
          {missing && (
            <Alert severity="warning" sx={{ mb: 1 }}>
              Bu kaydın çıkışı yapılmamış; süresi puantaja girmiyor. Çıkış saatini girip kaydedin.
            </Alert>
          )}
          <Stack spacing={2} sx={{ mt: 1 }}>
            {!r && (
              <>
                <BranchSelect branches={props.branches} businesses={props.businesses} value={branchId} onChange={(v) => { setBranchId(v); setMember(''); }} fullWidth required />
                <TextField select label="Kişi" disabled={!branchId || staff.isPending} value={membershipId} onChange={(e) => setMember(e.target.value)} required>
                  {(staff.data ?? []).map((p) => (
                    <MenuItem key={p.membershipId} value={p.membershipId}>
                      {p.fullName}
                    </MenuItem>
                  ))}
                </TextField>
              </>
            )}
            <TextField type="date" label="Gün" value={day} onChange={(e) => setDay(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
            <Stack direction="row" spacing={2}>
              <TextField fullWidth type="time" label="Giriş" value={inTime} onChange={(e) => setIn(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
              <TextField
                fullWidth
                type="time"
                label="Çıkış"
                value={outTime}
                onChange={(e) => setOut(e.target.value)}
                required={missing}
                helperText={!outTime ? (missing ? 'Çıkış saatini girin.' : 'Boşsa içeride sayılır.') : outTime <= inTime ? 'Ertesi gün biter.' : ' '}
                slotProps={{ inputLabel: { shrink: true } }}
              />
            </Stack>
            <TextField label="Not" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Örn. giriş yapmayı unutmuş" />
            {r && (
              <TextField
                label="Düzeltme nedeni"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                required
                placeholder="Örn. çıkışı unutmuş, kamera kaydına göre düzeltildi"
                helperText="Eski ve yeni saatlerle birlikte düzeltme geçmişine yazılır."
                slotProps={{ htmlInput: { maxLength: 300 } }}
              />
            )}
            {r && <CorrectionHistory recordId={r.id} />}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={props.onClose}>Vazgeç</Button>
          <Button type="submit" variant="contained" disabled={save.isPending || (!r && (!branchId || !membershipId)) || !day || !inTime || (missing && !outTime) || (!!r && reason.trim().length < 3)}>
            Kaydet
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
