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
import { StackedTable } from '../../components/table/StackedTable';
import { FormEvent, Fragment, useMemo, useRef, useState } from 'react';
import { Link as RouterLink, useNavigate, useSearchParams } from 'react-router-dom';

import type { AttendanceRecord, MissedShift } from '../../api/types';
import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { CorrectionHistory } from './CorrectionHistory';
import { CardList, type CardSpec, Gradual, useNarrowScreen } from '../../components/ResponsiveTable';
import { FilterRow, SectionCard, StatTile, StatusBadge } from '../../components/ui';
import { addDays, combine, dayKey, fmtDay, fmtDuration, timeOf } from '../../lib/format';
import { useDepartments } from '../../lib/departments';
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
import { AttendanceGaps, type AttendanceGap } from './AttendanceGaps';
import { OpeningTimes } from './OpeningTimes';
import { BreaksSection, RecordBreaksDialog } from './BreaksPanel';
import { Row, SimpleTable } from './SalesInsights';
import { CoverNote, WaitingShifts } from './ShiftCover';
import { t as translate } from '../../i18n';

export function AttendancePanelPage() {
  const { data: access } = useAccess();
  const navigate = useNavigate();
  const branches = useBranches();
  const businesses = useBusinesses(can(access, 'BUSINESS_VIEW'));
  const today = dayKey(new Date());
  const [branchId, setBranchId] = useSharedBranch(branches.data);
  // Onaylar'daki düzeltme isteği kaydın gününü açar (`an`: kaydın başladığı an).
  const [search, setSearch] = useSearchParams();
  const asked = new Date(search.get('an') ?? '');
  const [from, setFrom] = useState(dayKey(isNaN(+asked) ? addDays(new Date(), -6) : asked));
  const [to, setTo] = useState(isNaN(+asked) ? today : dayKey(asked));
  const [editing, setEditing] = useState<AttendanceRecord | 'new' | null>(null);
  const [prefill, setPrefill] = useState<Prefill | null>(null);
  const [deleting, setDeleting] = useState<AttendanceRecord | null>(null);
  const [breaksOf, setBreaksOf] = useState<string | null>(null);
  const [covered, setCovered] = useState<string | null>(null);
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
  const phone = useNarrowScreen();
  const now = new Date();
  const inside = list.filter((r) => !r.clockOutAt && !isForgotten(r, now));
  const onBreak = inside.filter((r) => r.openBreak);
  const breakRecord = breaksOf ? list.find((r) => r.id === breaksOf) : undefined;
  const businessOf = (branchId: string) => branches.data?.find((b) => b.id === branchId)?.businessId;
  // Kimse kendi giriş-çıkışını elle yazamaz (sunucu da reddeder); hesap sahibi hariç.
  const mayWrite = (membershipId: string) => canManage && (membershipId !== access?.membershipId || !!access?.role.isOwner);
  const editable = (r: AttendanceRecord) => mayWrite(r.membershipId);
  const openPerson = can(access, 'MEMBER_VIEW') ? (id: string) => navigate(`/panel/kisiler/${id}`) : undefined;

  const forgotten = list.filter((r) => isForgotten(r, now));
  const plan = useMemo(() => planStats(list), [list]);
  const hasPlanInfo = list.some((r) => r.plan !== undefined);
  const totals = useMemo(() => personTotals(list, missed), [list, missed]);
  const totalMinutes = totals.reduce((a, t) => a + t.minutes, 0);
  const shown = filterRecords(list, { q, kind }, (r) => isForgotten(r, now));
  const days = groupByDay(shown);
  const sourceChips = (r: AttendanceRecord) => (
    <>
      {(r.clockInMethod === 'QR' || r.clockOutMethod === 'QR') && (
        <Tooltip title={qrTitle(r)}>
          <Chip size="small" variant="outlined" label="QR" sx={{ mr: 1 }} />
        </Tooltip>
      )}
      {(r.source === 'MANAGER' || r.edited) && (
        <Tooltip title={r.note ?? ''}>
          <Chip size="small" variant="outlined" label={r.source === 'MANAGER' ? translate('Elle girildi') : translate('Düzeltildi')} sx={{ mr: 1 }} />
        </Tooltip>
      )}
    </>
  );
  const recordActions = (r: AttendanceRecord) =>
    editable(r) && (
      <>
        <IconButton size="small" aria-label={translate('{personName} molaları', { personName: r.personName })} onClick={() => setBreaksOf(r.id)}>
          <BreakIcon fontSize="small" />
        </IconButton>
        <IconButton size="small" aria-label={translate('{personName} kaydını düzenle', { personName: r.personName })} onClick={() => setEditing(r)}>
          <EditIcon fontSize="small" />
        </IconButton>
        <IconButton size="small" aria-label={translate('{personName} kaydını sil', { personName: r.personName })} onClick={() => setDeleting(r)}>
          <DeleteIcon fontSize="small" />
        </IconButton>
      </>
    );
  /** Telefonda bir giriş-çıkış kaydı: saatler ve uyarılar yana kaydırmadan görünür. */
  const recordCard = (r: AttendanceRecord): CardSpec => ({
    title: r.personName,
    label: r.personName,
    subtitle: [r.branchName, r.departmentName].filter(Boolean).join(' · '),
    amount: r.clockOutAt && !r.missingClockOut ? fmtDuration(r.netMinutes) : undefined,
    badge: (
      <Stack direction="row" useFlexGap flexWrap="wrap" alignItems="center" columnGap={1} rowGap={0.5} sx={{ '&:empty': { display: 'none' } }}>
        {isForgotten(r, now) ? <StatusBadge status="behind" label={translate('Çıkış yok')} /> : !r.clockOutAt && <StatusBadge status="ontrack" label={translate('İçeride')} />}
        {(r.plan?.lateMinutes ?? 0) > 0 && <StatusBadge status="behind" label={translate('{minutesText} geç', { minutesText: minutesText(r.plan!.lateMinutes) })} />}
        {(r.plan?.earlyLeaveMinutes ?? 0) > 0 && <StatusBadge status="behind" label={translate('{minutesText} erken', { minutesText: minutesText(r.plan!.earlyLeaveMinutes) })} />}
        {r.openBreak && <StatusBadge status="info" label={translate('Molada')} />}
        {r.longBreaks > 0 && <StatusBadge status="behind" label={translate('Uzun mola')} />}
        {sourceChips(r)}
      </Stack>
    ),
    fields: [
      hasPlanInfo && { label: translate('Vardiya'), value: r.plan ? `${timeOf(r.plan.startsAt)}–${timeOf(r.plan.endsAt)}` : translate('Vardiyasız') },
      {
        label: r.clockOutAt ? translate('Giriş – çıkış') : translate('Giriş|mesai'),
        value: `${timeOf(r.clockInAt)}${r.clockOutAt ? `–${timeOf(r.clockOutAt)}` : ''}${r.clockInDistanceM != null ? ` ${translate('({metre} m)', { metre: r.clockInDistanceM })}` : ''}`,
      },
      r.breakMinutes > 0 && { label: translate('Mola'), value: fmtDuration(r.breakMinutes) },
      !!r.note && { label: translate('Not'), value: r.note },
    ],
    actions: recordActions(r) || undefined,
    onOpen: openPerson ? () => openPerson(r.membershipId) : undefined,
  });
  const dayHead = (d: (typeof days)[number]) => (
    <>
      <Typography variant="body2" fontWeight={700} component="span">
        {d.label}
      </Typography>
      <Typography variant="body2" color="text.secondary" component="span">
        {' '}
        · {translate('{n} kişi · {sure} net', { n: d.people, sure: fmtDuration(d.netMinutes) })}
      </Typography>
    </>
  );
  /** Öneriyi beğenmeyen yönetici aynı pencereyi önerilen saatlerle dolu açar. */
  const openGap = (g: AttendanceGap) => {
    const record = g.recordId ? list.find((r) => r.id === g.recordId) ?? (records.data ?? []).find((r) => r.id === g.recordId) : undefined;
    if (g.recordId && !record) return;
    setPrefill(g);
    setEditing(record ?? 'new');
  };
  const absent = missed.filter((m) => m.state === 'ABSENT');
  const waiting = missed.filter((m) => m.state === 'NOT_ARRIVED');
  const preset = activeAttendancePreset({ from, to });

  return (
    <>
      <PageHeader
        title={translate('Giriş-çıkış')}
        subtitle={canManage ? translate('Personelin giriş-çıkışları vardiyasıyla karşılaştırılır: geç giriş, erken çıkış, gelmeyen. Unutulan kayıtları buradan ekleyip düzeltebilirsiniz.') : translate('Personelin giriş-çıkışları vardiyasıyla karşılaştırılır: geç giriş, erken çıkış, gelmeyen.')}
        action={
          canManage && (
            <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
              <Button variant="outlined" component={RouterLink} to="/panel/mesai-kurallari">
                {translate('Mola ve mesai kuralları')}
              </Button>
              <Button variant="outlined" startIcon={<QrCodeIcon />} component={RouterLink} to="/panel/giris-cikis/kiosk">
                {translate('Kiosk ve QR')}
              </Button>
              <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEditing('new')}>
                {translate('Kayıt ekle')}
              </Button>
            </Stack>
          )
        }
      />
      <Stack direction="row" spacing={1} sx={{ mb: 1.5 }} useFlexGap flexWrap="wrap" role="group" aria-label={translate('Hazır aralıklar')}>
        {ATTENDANCE_PRESETS.map((p) => (
          <Chip
            key={p.value}
            label={translate(p.label)}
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
      <FilterRow direction={{ xs: 'column', sm: 'row' }} spacing={2} useFlexGap flexWrap="wrap" sx={{ mb: 2 }} role="group" aria-label={translate('Süzgeçler')}>
        {(branches.data?.length ?? 0) > 1 && (
          <BranchSelect branches={branches.data!} businesses={businesses.data ?? []} value={branchId} onChange={setBranchId} allLabel={translate('Bütün şubeler')} />
        )}
        <TextField type="date" label={translate('Başlangıç')} value={from} onChange={(e) => setFrom(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
        <TextField type="date" label={translate('Bitiş')} value={to} onChange={(e) => setTo(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
        {roles.length > 1 && (
          <TextField select label={translate('Rol')} value={roleId} onChange={(e) => setRole(e.target.value)} sx={{ minWidth: 180 }}>
            <MenuItem value="">{translate('Bütün roller')}</MenuItem>
            {roles.map((r) => (
              <MenuItem key={r.id} value={r.id}>
                {r.name}
              </MenuItem>
            ))}
          </TextField>
        )}
      </FilterRow>
      {covered && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setCovered(null)}>{covered}</Alert>}
      <WaitingShifts rows={waiting} canPlan={can(access, 'SHIFT_MANAGE')} onDone={setCovered} />
      {(list.length > 0 || missed.length > 0) && (
        <Grid container spacing={1.5} sx={{ mb: 2.5 }}>
          <Grid size={{ xs: 6, md: 4, lg: 2 }}>
            <StatTile label={translate('Şu an içeride')} value={translate('{n} kişi', { n: inside.length })} note={names(inside) || translate('kimse yok')} />
          </Grid>
          <Grid size={{ xs: 6, md: 4, lg: 2 }}>
            <StatTile label={translate('Şu an molada')} value={translate('{n} kişi', { n: onBreak.length })} note={names(onBreak) || translate('kimse yok')} />
          </Grid>
          <Grid size={{ xs: 6, md: 4, lg: 2 }}>
            <StatTile
              label={translate('Çıkış yapmamış')}
              value={translate('{length} kayıt', { length: forgotten.length })}
              trend={forgotten.length ? 'bad' : 'neutral'}
              note={forgotten.length ? translate('Çıkış saati girilmeli: {names}', { names: names(forgotten) }) : translate('{MISSING_OUT_HOURS} saatten uzun açık kayıt yok', { MISSING_OUT_HOURS })}
            />
          </Grid>
          <Grid size={{ xs: 6, md: 4, lg: 2 }}>
            <StatTile label={translate('Bu aralıkta net çalışma')} value={fmtDuration(totalMinutes)} note={translate('{length} kişi, kapanmış kayıtlar', { length: totals.filter((t) => t.minutes > 0).length })} />
          </Grid>
          {hasPlanInfo && (
            <>
              <Grid size={{ xs: 6, md: 4, lg: 2 }}>
                <StatTile
                  label={translate('Geç giriş')}
                  value={translate('{n} kez', { n: plan.late })}
                  trend={plan.late ? 'bad' : 'neutral'}
                  change={plan.onTimeRate !== null ? translate('vardiyaların %{oran}\'i zamanında', { oran: plan.onTimeRate }) : undefined}
                  note={[
                    plan.late ? translate('toplam {sure} gecikme', { sure: minutesText(plan.lateMinutes) }) : plan.planned ? translate('herkes zamanında') : translate('vardiyalı kayıt yok'),
                    plan.early ? translate('{n} erken çıkış', { n: plan.early }) : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                />
              </Grid>
              <Grid size={{ xs: 6, md: 4, lg: 2 }}>
                <StatTile
                  label={translate('Gelmedi')}
                  value={translate('{n} vardiya', { n: absent.length })}
                  trend={absent.length ? 'bad' : 'neutral'}
                  note={absent.length ? names2(absent) : translate('gelmeyen yok')}
                />
              </Grid>
            </>
          )}
        </Grid>
      )}
      {canManage && <AttendanceGaps key={`${from}|${to}|${branchId}`} params={params} enabled={validRange} onManual={openGap} />}
      <OpeningTimes key={branchId} branchId={branchId} canPlan={can(access, 'SHIFT_MANAGE')} />
      <ErrorAlert error={records.error ?? remove.error} />
      {records.isPending ? (
        <Loading />
      ) : list.length === 0 && missed.length === 0 ? (
        <EmptyState title={translate('Bu aralıkta kayıt yok')} />
      ) : (
        <>
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} sx={{ mb: 1.5 }} alignItems={{ md: 'center' }}>
            <TextField
              size="small"
              placeholder={translate('Kişi ya da şube ara')}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              slotProps={{
                htmlInput: { 'aria-label': translate('Kişi ya da şube ara') },
                input: {
                  startAdornment: (
                    <InputAdornment position="start">
                      <SearchIcon fontSize="small" />
                    </InputAdornment>
                  ),
                },
              }}
            />
            <ToggleButtonGroup exclusive size="small" value={kind} onChange={(_, v) => v && setKind(v)} aria-label={translate('Kayıt türü')} sx={{ flexWrap: 'wrap' }}>
              {RECORD_KINDS.filter((k) => hasPlanInfo || !['LATE', 'EARLY', 'UNPLANNED'].includes(k.value)).map((k) => (
                <ToggleButton key={k.value} value={k.value}>
                  {translate(k.label)}
                </ToggleButton>
              ))}
            </ToggleButtonGroup>
          </Stack>
          {phone && days.length > 0 ? (
            <Gradual rows={days} step={2}>
              {(shownDays) => (
                <Stack spacing={2}>
                  {shownDays.map((d) => (
                    <Box component="section" aria-label={d.label} key={d.day}>
                      <Box sx={{ mb: 0.75 }}>{dayHead(d)}</Box>
                      <CardList label={translate('Giriş-çıkış kayıtları')} cards={d.records.map((r) => ({ key: r.id, spec: recordCard(r) }))} />
                    </Box>
                  ))}
                </Stack>
              )}
            </Gradual>
          ) : (
            <TableContainer component={Card}>
              <Table size="small" aria-label={translate('Giriş-çıkış kayıtları')}>
                <TableHead>
                  <TableRow>
                    <TableCell>{translate('Kişi')}</TableCell>
                    <TableCell>{translate('Şube')}</TableCell>
                    {hasPlanInfo && <TableCell>{translate('Vardiya')}</TableCell>}
                    <TableCell>{translate('Giriş|mesai')}</TableCell>
                    <TableCell>{translate('Çıkış|mesai')}</TableCell>
                    <TableCell>{translate('Mola')}</TableCell>
                    <TableCell align="right">{translate('Net süre')}</TableCell>
                    <TableCell />
                  </TableRow>
                </TableHead>
                <TableBody>
                  {days.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={8}>
                        <Typography color="text.secondary">{translate('Bu süzgece uyan kayıt yok.')}</Typography>
                      </TableCell>
                    </TableRow>
                  )}
                  {days.map((d) => (
                    <Fragment key={d.day}>
                      <TableRow sx={{ bgcolor: 'action.hover' }}>
                        <TableCell colSpan={hasPlanInfo ? 8 : 7} sx={{ py: 0.75 }}>
                          {dayHead(d)}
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
                            {/* Son sütunda dururken 1366 pikselde sil düğmesini tablonun dışına itiyordu. */}
                            <Box sx={{ mt: 0.25, '&:empty': { display: 'none' } }}>{sourceChips(r)}</Box>
                          </TableCell>
                          <TableCell>
                            {r.branchName}
                            {r.departmentName && (
                              <Typography variant="body2" color="text.secondary">
                                {r.departmentName}
                              </Typography>
                            )}
                          </TableCell>
                          {hasPlanInfo && (
                            <TableCell sx={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                              {r.plan ? (
                                `${timeOf(r.plan.startsAt)}–${timeOf(r.plan.endsAt)}`
                              ) : (
                                <Typography component="span" variant="body2" color="text.secondary">
                                  {translate('Vardiyasız')}
                                </Typography>
                              )}
                            </TableCell>
                          )}
                          <TableCell sx={{ whiteSpace: 'nowrap' }}>
                            <Stack direction="row" spacing={0.75} alignItems="center">
                              <span>{timeOf(r.clockInAt)}</span>
                              {r.clockInDistanceM != null && (
                                <Typography component="span" variant="caption" color="text.secondary">
                                  {translate('({metre} m)', { metre: r.clockInDistanceM })}
                                </Typography>
                              )}
                              {(r.plan?.lateMinutes ?? 0) > 0 && <StatusBadge status="behind" label={translate('{minutesText} geç', { minutesText: minutesText(r.plan!.lateMinutes) })} />}
                            </Stack>
                          </TableCell>
                          <TableCell sx={{ whiteSpace: 'nowrap' }}>
                            {isForgotten(r, now) ? (
                              <StatusBadge status="behind" label={translate('Çıkış yok')} />
                            ) : r.clockOutAt ? (
                              <Stack direction="row" spacing={0.75} alignItems="center">
                                <span>{timeOf(r.clockOutAt)}</span>
                                {(r.plan?.earlyLeaveMinutes ?? 0) > 0 && <StatusBadge status="behind" label={translate('{minutesText} erken', { minutesText: minutesText(r.plan!.earlyLeaveMinutes) })} />}
                              </Stack>
                            ) : (
                              <StatusBadge status="ontrack" label={translate('İçeride')} />
                            )}
                          </TableCell>
                          <TableCell sx={{ whiteSpace: 'nowrap' }}>
                            <Stack direction="row" spacing={0.75} alignItems="center">
                              {r.breakMinutes > 0 && <span>{fmtDuration(r.breakMinutes)}</span>}
                              {r.openBreak && <StatusBadge status="info" label={translate('Molada')} />}
                              {r.longBreaks > 0 && <StatusBadge status="behind" label={translate('Uzun mola')} />}
                            </Stack>
                          </TableCell>
                          <TableCell align="right" sx={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                            {r.clockOutAt && !r.missingClockOut ? fmtDuration(r.netMinutes) : ''}
                          </TableCell>
                          <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                            {recordActions(r)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </Fragment>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
          {absent.length > 0 && (
            <Box sx={{ mt: 3 }}>
              <SectionCard title={translate('Gelmeyen vardiyalar')} subtitle={translate('Vardiyası vardı, hiç giriş yapmadı. Onaylı izindekiler sayılmaz.')}>
                <SimpleTable label={translate('Gelmeyen vardiyalar')} head={[translate('Kişi'), translate('Şube'), translate('Gün'), translate('Vardiya'), ...(canManage ? [''] : [])]} empty={false} emptyText="">
                  {absent.map((m) => (
                    <Row
                      key={m.shiftId}
                      onClick={openPerson ? () => openPerson(m.membershipId) : undefined}
                      cells={[m.cover ? <>{m.personName}<Typography variant="body2" color="text.secondary"><CoverNote cover={m.cover} /></Typography></> : m.personName, m.branchName, fmtDay(m.startsAt), `${timeOf(m.startsAt)}–${timeOf(m.endsAt)}`, ...(canManage ? [
                        mayWrite(m.membershipId) && <Button key="ekle" size="small" variant="outlined" sx={{ minHeight: { xs: 44, md: 32 } }} aria-label={translate('{kisi}, {gun}: kayıt ekle', { kisi: m.personName, gun: fmtDay(m.startsAt) })} onClick={(e) => {
                          e.stopPropagation();
                          setPrefill({ branchId: m.branchId, membershipId: m.membershipId, at: m.startsAt, suggest: null, missed: m });
                          setEditing('new');
                        }}>{translate('Kayıt ekle')}</Button>,
                      ] : [])]}
                    />
                  ))}
                </SimpleTable>
              </SectionCard>
            </Box>
          )}
          {totals.length > 0 && (
            <Box sx={{ mt: 3 }}>
              <Typography variant="h6" component="h2" sx={{ mb: 1 }}>
                {translate('Toplam net çalışma')}
              </Typography>
              <StackedTable component={Card}>
                <Table size="small" aria-label={translate('Kişi bazında toplam')}>
                  <TableHead>
                    <TableRow>
                      <TableCell>{translate('Kişi')}</TableCell>
                      <TableCell>{translate('Gün')}</TableCell>
                      {hasPlanInfo && <TableCell>{translate('Geç giriş')}</TableCell>}
                      {hasPlanInfo && <TableCell>{translate('Erken çıkış')}</TableCell>}
                      {hasPlanInfo && <TableCell>{translate('Gelmedi')}</TableCell>}
                      <TableCell align="right">{translate('Net süre')}</TableCell>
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
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>{translate('{n} gün', { n: t.days })}</TableCell>
                        {hasPlanInfo && <TableCell sx={{ whiteSpace: 'nowrap' }}>{t.late ? translate('{n} kez · {sure}', { n: t.late, sure: minutesText(t.lateMinutes) }) : '—'}</TableCell>}
                        {hasPlanInfo && <TableCell sx={{ whiteSpace: 'nowrap' }}>{t.early ? translate('{n} kez', { n: t.early }) : '—'}</TableCell>}
                        {hasPlanInfo && <TableCell sx={{ whiteSpace: 'nowrap' }}>{t.absent ? <StatusBadge status="critical" label={translate('{absent} vardiya', { absent: t.absent })} /> : '—'}</TableCell>}
                        <TableCell align="right" sx={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                          {fmtDuration(t.minutes)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </StackedTable>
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
          prefill={prefill}
          mayWrite={mayWrite}
          onClose={() => { setEditing(null); setPrefill(null); }}
        />
      )}
      <Dialog open={!!deleting} onClose={remove.isPending ? undefined : () => setDeleting(null)} maxWidth="xs" fullWidth>
        <DialogTitle>{translate('Kaydı sil')}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={remove.error} />
          <Typography sx={{ mb: 2 }}>{deleting ? translate('{personName} için {fmtDay} {timeOf} kaydı silinsin mi? Eski değerler düzeltme geçmişinde kalır.', { personName: deleting.personName, fmtDay: fmtDay(deleting.clockInAt), timeOf: timeOf(deleting.clockInAt) }) : ''}</Typography>
          <TextField
            fullWidth
            required
            label={translate('Silme nedeni')}
            value={deleteReason}
            onChange={(e) => setDeleteReason(e.target.value)}
            placeholder={translate('Örn. çift kayıt')}
            helperText={translate('Düzeltme geçmişine yazılır.')}
            slotProps={{ htmlInput: { maxLength: 300 } }}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleting(null)} disabled={remove.isPending}>{translate('Vazgeç')}</Button>
          <Button
            variant="contained"
            color="error"
            disabled={remove.isPending || deleteReason.trim().length < 3}
            onClick={() => deleting && remove.mutate({ id: deleting.id, reason: deleteReason.trim() }, { onSuccess: () => { setDeleting(null); setDeleteReason(''); } })}
          >
            {translate('Sil')}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}

/** Gelmeyenlerin ilk üç adı. */
function names2(ms: MissedShift[]): string {
  const list = [...new Set(ms.map((m) => m.personName))];
  return list.length > 3 ? translate('{kisiler} ve {n} kişi', { kisiler: list.slice(0, 3).join(', '), n: list.length - 3 }) : list.join(', ');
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
  return list.length > 3 ? translate('{kisiler} ve {n} kişi', { kisiler: list.slice(0, 3).join(', '), n: list.length - 3 }) : list.join(', ');
}

function qrTitle(r: AttendanceRecord) {
  if (r.clockInMethod === 'QR' && r.clockOutMethod === 'QR') return translate('Giriş ve çıkış kiosk QR ile');
  return r.clockInMethod === 'QR' ? translate('Giriş kiosk QR ile') : translate('Çıkış kiosk QR ile');
}

interface TimeForm { day: string; inTime: string; outTime: string }

/**
 * Formdaki saatlerin gönderilecek anları. Dokunulmayan saat kayıttaki anıyla (saniyesi ve günüyle) kalır, gün
 * değiştiyse o kadar gün kayar. Yazılan çıkış girişten küçükse ertesi gündür. Girişi çıkışın sonrasına almak çıkışa
 * kendiliğinden gün eklemez: aralık ters kalır ve sunucu reddeder.
 */
export function editedTimes(r: Pick<AttendanceRecord, 'clockInAt' | 'clockOutAt'> | null, first: TimeForm, v: TimeForm): { clockInAt: string; clockOutAt: string | null } {
  if (!r) {
    // Aynı dakika 24 saat sayılmaz: sunucu "çıkış girişten sonra olmalı" der.
    const out = v.outTime ? combine(v.day, v.outTime) : null;
    return { clockInAt: combine(v.day, v.inTime).toISOString(), clockOutAt: (out && v.outTime < v.inTime ? addDays(out, 1) : out)?.toISOString() ?? null };
  }
  const oldIn = new Date(r.clockInAt);
  const move = Math.round((combine(v.day, '12:00').getTime() - combine(first.day, '12:00').getTime()) / 86_400_000);
  const start = v.inTime === first.inTime ? addDays(oldIn, move) : combine(v.day, v.inTime);
  let end: Date | null = null;
  if (v.outTime && v.outTime === first.outTime && r.clockOutAt) {
    const oldOut = new Date(r.clockOutAt);
    end = addDays(oldOut, move);
    // Gece vardiyasında giriş gece yarısından sonraya alınırsa çıkış da aynı güne gelir (24 saati aşan kayıt oluşmaz).
    if (oldOut.getTime() < addDays(oldIn, 1).getTime() && end >= addDays(start, 1)) end = addDays(end, -1);
  } else if (v.outTime) {
    end = combine(v.day, v.outTime);
    if (v.outTime < v.inTime) end = addDays(end, 1);
  }
  return { clockInAt: start.toISOString(), clockOutAt: end?.toISOString() ?? null };
}

/** Kayıt ekleme penceresinin dolu gelen alanları. */
type Prefill = Pick<AttendanceGap, 'branchId' | 'membershipId' | 'at' | 'suggest'> & {
  /** Dokunulan vardiya: aynı gün iki vardiyası olanda saatler bu satırdan gelir. */
  missed?: Pick<MissedShift, 'startsAt' | 'endsAt' | 'state'>;
};

function RecordDialog(props: {
  record: AttendanceRecord | null;
  defaultDay: string;
  defaultBranchId: string;
  branches: Parameters<typeof BranchSelect>[0]['branches'];
  businesses: Parameters<typeof BranchSelect>[0]['businesses'];
  prefill: Prefill | null;
  mayWrite(membershipId: string): boolean;
  onClose(): void;
}) {
  const r = props.record;
  const gap = props.prefill;
  const [branchId, setBranchId] = useState(r?.branchId ?? gap?.branchId ?? props.defaultBranchId);
  const [membershipId, setMember] = useState(r?.membershipId ?? gap?.membershipId ?? '');
  const [day, setDay] = useState(gap?.suggest ? dayKey(new Date(gap.suggest.clockInAt)) : r ? dayKey(new Date(r.clockInAt)) : gap ? dayKey(new Date(gap.at)) : props.defaultDay);
  const [typedIn, setIn] = useState<string | null>(gap?.suggest ? timeOf(gap.suggest.clockInAt) : r ? timeOf(r.clockInAt) : null);
  // Girişi olmayan vardiya: saatler elle yazılmadıysa vardiyadan gelir; süren vardiyada çıkış boş kalır.
  const dayRange = { from: day && combine(day, '00:00').toISOString(), to: day && addDays(combine(day, '00:00'), 1).toISOString(), branchId };
  const tapped = gap?.missed && gap.membershipId === membershipId && gap.branchId === branchId && dayKey(new Date(gap.missed.startsAt)) === day ? gap.missed : undefined;
  const askPlan = !r && !gap?.suggest && !tapped && !!day && !!branchId && !!membershipId;
  const plan = useMissedShifts(dayRange, askPlan);
  const planned = tapped ?? (askPlan ? plan.data?.find((m) => m.membershipId === membershipId && m.branchId === branchId && dayKey(new Date(m.startsAt)) === day) : undefined);
  const inTime = typedIn ?? (planned ? timeOf(planned.startsAt) : '09:00');
  // Çıkışı eksik kayıtta çıkış anı giriş anına eşittir; o saat önerilmez, yönetici girer.
  const missing = !!r?.missingClockOut;
  const [typedOut, setOut] = useState<string | null>(gap?.suggest ? timeOf(gap.suggest.clockOutAt) : r?.clockOutAt && !missing ? timeOf(r.clockOutAt) : r ? '' : null);
  const outTime = typedOut ?? (planned ? (planned.state === 'ABSENT' ? timeOf(planned.endsAt) : '') : '17:00');
  // Vardiya gelmeden kaydedilirse varsayılan 09:00–17:00 yazılırdı.
  const waitingPlan = askPlan && plan.isLoading && (typedIn === null || typedOut === null);
  const [note, setNote] = useState(r?.note ?? '');
  const [reason, setReason] = useState('');
  const staff = useBranchStaff(r ? undefined : branchId || undefined);
  const [departmentId, setDepartment] = useState(r?.departmentId ?? '');
  const departments = useDepartments(props.branches.find((b) => b.id === branchId)?.businessId);
  // Kaydın bölümü arşivlenmiş olabilir; listede yoksa kendi adıyla durur.
  const choices = [...(departments.data ?? []), ...(r?.departmentId && !departments.data?.some((d) => d.id === r.departmentId) ? [{ id: r.departmentId, name: r.departmentName ?? '' }] : [])];
  // Önerilen çıkış kayıtta yoktur: dokunulmasa da değişiklik sayılır.
  const first = useRef(gap && r ? { day: dayKey(new Date(r.clockInAt)), inTime: timeOf(r.clockInAt), outTime: '' } : { day, inTime, outTime });
  // Eski sunucuda (bölüm alanı yok) ve çıkışı eksik kayıtta iki saat birlikte gider; yoksa yalnız değişen.
  const whole = !r || r.departmentId === undefined || missing;
  const times = day && inTime ? editedTimes(r, first.current, { day, inTime, outTime }) : null;
  const inChanged = whole || !times || times.clockInAt !== new Date(r.clockInAt).toISOString();
  const outChanged = whole || !times || times.clockOutAt !== (r.clockOutAt ? new Date(r.clockOutAt).toISOString() : null);
  const timesChanged = inChanged || outChanged;
  const save = useAccountMutation(
    (api, body: object) => (r ? api.patch(`/attendance/${r.id}`, body) : api.post('/attendance', body)),
    ['attendance', 'attendance-me', 'attendance-corrections'],
  );

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!r && (!membershipId || !props.branches.some(b => b.id === branchId))) return;
    if (!times || waitingPlan) return;
    const body = {
      ...(inChanged ? { clockInAt: times.clockInAt } : {}),
      ...(outChanged ? { clockOutAt: times.clockOutAt ?? (r ? null : undefined) } : {}),
      ...(departmentId !== (r?.departmentId ?? '') ? { departmentId: departmentId || null } : {}),
      // Değişmeyen not gönderilmez: pencere açıkken başkasının yazdığı not silinmesin. Silinen not null gider.
      ...(note.trim() !== (r?.note ?? '').trim() ? { note: note.trim() || null } : {}),
      // 41. aşama: düzeltme nedeni geçmişe yazılır (saat değişiyorsa zorunlu).
      reason: reason.trim() || undefined,
    };
    save.mutate(r ? body : { ...body, branchId, membershipId }, { onSuccess: props.onClose });
  }

  return (
    <Dialog open onClose={save.isPending ? undefined : props.onClose} maxWidth="xs" fullWidth>
      <form onSubmit={submit} noValidate>
        <DialogTitle>{r ? translate('{personName} · kaydı düzelt', { personName: r.personName }) : translate('Giriş-çıkış kaydı ekle')}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={save.error ?? staff.error} />
          {missing && (
            <Alert severity="warning" sx={{ mb: 1 }}>
              {translate('Bu kaydın çıkışı yapılmamış; süresi puantaja girmiyor. Çıkış saatini girip kaydedin.')}
            </Alert>
          )}
          <Stack spacing={2} sx={{ mt: 1 }}>
            {!r && (
              <>
                <BranchSelect branches={props.branches} businesses={props.businesses} value={branchId} onChange={(v) => { setBranchId(v); setMember(''); setDepartment(''); }} fullWidth required />
                <TextField select label={translate('Kişi')} disabled={!branchId || staff.isPending} value={membershipId} onChange={(e) => setMember(e.target.value)} required>
                  {(staff.data ?? []).filter((p) => props.mayWrite(p.membershipId)).map((p) => (
                    <MenuItem key={p.membershipId} value={p.membershipId}>
                      {p.fullName}
                    </MenuItem>
                  ))}
                </TextField>
              </>
            )}
            <TextField type="date" label={translate('Gün')} value={day} onChange={(e) => setDay(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
            <Stack direction="row" spacing={2}>
              <TextField fullWidth type="time" label={translate('Giriş|mesai')} value={inTime} onChange={(e) => setIn(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
              <TextField
                fullWidth
                type="time"
                label={translate('Çıkış|mesai')}
                value={outTime}
                onChange={(e) => setOut(e.target.value)}
                required={missing}
                helperText={!outTime ? (missing ? translate('Çıkış saatini girin.') : translate('Boşsa içeride sayılır.')) : outTime <= inTime ? translate('Ertesi gün biter.') : ' '}
                slotProps={{ inputLabel: { shrink: true } }}
              />
            </Stack>
            {planned && (typedIn === null || typedOut === null) && (
              <Typography variant="body2" color="text.secondary" role="status">
                {translate('Saatler vardiyadan geldi ({saat}); farklıysa değiştirin.', { saat: `${timeOf(planned.startsAt)}–${timeOf(planned.endsAt)}` })}
              </Typography>
            )}
            {choices.length > 0 && (
              <TextField select label={translate('Çalışma bölümü')} value={choices.some((d) => d.id === departmentId) ? departmentId : ''} onChange={(e) => setDepartment(e.target.value)} slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
                <MenuItem value="">{translate('Bölümsüz|çalışma')}</MenuItem>
                {choices.map((d) => (
                  <MenuItem key={d.id} value={d.id}>
                    {d.name}
                  </MenuItem>
                ))}
              </TextField>
            )}
            <TextField label={translate('Not')} value={note} onChange={(e) => setNote(e.target.value)} placeholder={translate('Örn. giriş yapmayı unutmuş')} />
            {r && (
              <TextField
                label={translate('Düzeltme nedeni')}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                required={timesChanged}
                placeholder={translate('Örn. çıkışı unutmuş, kamera kaydına göre düzeltildi')}
                helperText={translate('Eski ve yeni saatlerle birlikte düzeltme geçmişine yazılır.')}
                slotProps={{ htmlInput: { maxLength: 300 } }}
              />
            )}
            {r && <CorrectionHistory recordId={r.id} />}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={props.onClose} disabled={save.isPending}>{translate('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={save.isPending || waitingPlan || (!r && (!branchId || !membershipId)) || !day || !inTime || (missing && !outTime) || (!!r && timesChanged && reason.trim().length < 3)}>
            {translate('Kaydet')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
