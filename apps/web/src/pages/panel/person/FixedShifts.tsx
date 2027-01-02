/**
 * Kişinin sabit haftalık mesaisi: haftanın hangi günü, hangi saatte, hangi
 * şubede çalıştığı ve programa bağlı görev. Sunucu her satır için bu haftaya ve
 * sonraki haftaya bir kez vardiya yazar; oluşanlar satırda görünür.
 * Sözleşme: docs/sozlesme/sabit-mesai-gorev-takvimi.md
 */
import AddIcon from '@mui/icons-material/Add';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  FormGroup,
  FormLabel,
  MenuItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import { useState } from 'react';

import { ErrorAlert, Loading, useSteadyClose } from '../../../components/common';
import { ResponsiveTable } from '../../../components/ResponsiveTable';
import { SectionCard, StatusBadge } from '../../../components/ui';
import { t } from '../../../i18n';
import {
  FIXED_SHIFT_INVALIDATE,
  type FixedShift,
  type FixedShiftCreated,
  type FixedShiftRemoved,
  type FixedShiftUpdated,
  fixedReasons,
  type FixedWeek,
  isCurrent,
  lostText,
  sortFixed,
  useFixedShifts,
  weeklyFixedMinutes,
} from '../../../lib/fixedShifts';
import { dayKey, fmtDate, fmtDuration, startOfWeek } from '../../../lib/format';
import { can } from '../../../lib/permissions';
import { WEEKDAYS } from '../../../lib/purchasing';
import { useAccountMutation } from '../../../lib/queries';
import { useAccess } from '../../../lib/session';
import { StationField } from '../ShiftPlanExtras';
import { FixedShiftDrift } from './FixedShiftDrift';

export interface FixedBranch {
  id: string;
  name: string;
  businessId?: string;
}

const weekdayName = (n: number) => t(WEEKDAYS.find((d) => d.n === n)?.label ?? '');
/** Saat kutusu 24:00 göstermez; gece yarısı 00:00'dır. */
const clock = (v: string) => (v === '24:00' ? '00:00' : v);

export function FixedShiftsCard({ membershipId, branches, canWrite }: { membershipId: string; branches: FixedBranch[]; canWrite: boolean }) {
  const { data: access } = useAccess();
  // Altı sütun, yan menüyle birlikte 1200 px altına sığmaz; orada kart olur.
  const cards = useMediaQuery(useTheme().breakpoints.down('lg'));
  const q = useFixedShifts(membershipId);
  const [editing, setEditing] = useState<FixedShift | 'new' | null>(null);
  const [removing, setRemoving] = useState<FixedShift | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const pause = useAccountMutation((api, r: FixedShift) => api.patch<FixedShiftUpdated>(`/fixed-shifts/${r.id}`, { paused: !r.paused }), FIXED_SHIFT_INVALIDATE);

  if (q.isPending) return canWrite ? <Loading rows={2} /> : null;
  if (q.error) return <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />;
  // Eski sunucu ya da düzenleyemeyen kişide boş liste: kart hiç çizilmez.
  if (!q.data || (!q.data.length && !canWrite)) return null;

  const rows = sortFixed(q.data);
  const today = dayKey(new Date());
  const minutes = weeklyFixedMinutes(rows, today);
  const manageable = rows.some((r) => r.canManage);

  const actions = (r: FixedShift) => {
    const name = `${weekdayName(r.weekday)} ${r.start}–${r.end}`;
    return (
      <Stack direction="row" spacing={0.5} useFlexGap flexWrap={{ xs: 'wrap', lg: 'nowrap' }} justifyContent={{ sm: 'flex-end' }}>
        <Button size="small" onClick={() => setEditing(r)} aria-label={t('{ad} sabit mesaisini düzenle', { ad: name })}>
          {t('Düzenle')}
        </Button>
        <Button
          size="small"
          disabled={pause.isPending}
          onClick={() => {
            setNotice(null);
            pause.mutate(r, { onSuccess: () => setNotice(r.paused ? t('Sabit mesai yeniden başladı.') : t('Sabit mesai durduruldu. Oluşmuş vardiyalar yerinde kaldı.')) });
          }}
          aria-label={r.paused ? t('{ad} sabit mesaisini sürdür', { ad: name }) : t('{ad} sabit mesaisini durdur', { ad: name })}
        >
          {r.paused ? t('Sürdür') : t('Durdur')}
        </Button>
        <Button size="small" color="error" onClick={() => setRemoving(r)} aria-label={t('{ad} sabit mesaisini sil', { ad: name })}>
          {t('Sil')}
        </Button>
      </Stack>
    );
  };

  return (
    <SectionCard
      title={t('Sabit mesai')}
      subtitle={rows.length ? t('Haftada {sure}. Vardiyalar bu hafta ve sonraki hafta için kendiliğinden yazılır.', { sure: fmtDuration(minutes) }) : t('Her hafta aynı gün ve saatte çalışan kişinin vardiyası kendiliğinden yazılır.')}
      action={
        canWrite && (
          <Button variant="outlined" startIcon={<AddIcon />} disabled={!branches.length} onClick={() => setEditing('new')}>
            {t('Sabit mesai ekle')}
          </Button>
        )
      }
    >
      <Stack spacing={1.5}>
        {notice && (
          <Alert severity="success" onClose={() => setNotice(null)}>
            {notice}
          </Alert>
        )}
        <ErrorAlert error={pause.error} />
        {canWrite && rows.length > 0 && can(access, 'ATTENDANCE_VIEW') && <FixedShiftDrift membershipId={membershipId} />}
        {rows.some((r) => !r.personActive) && <Alert severity="info">{t('Kişinin mesaisi kapalı olduğu için yeni vardiya yazılmıyor. Mesaisi açılınca program kaldığı yerden sürer.')}</Alert>}
        {rows.length > 0 && (
          <ResponsiveTable
            label={t('Sabit mesai')}
            narrow={cards}
            rows={rows}
            rowKey={(r) => r.id}
            card={(r) => ({
              label: `${weekdayName(r.weekday)} ${r.start}–${r.end}`,
              title: weekdayName(r.weekday),
              subtitle: r.branchName,
              amount: `${r.start}–${r.end}`,
              badge: <RowState row={r} today={today} />,
              fields: [
                !!(r.taskTitle || !r.createsShift) && { label: t('Görev'), value: r.taskTitle ?? '–' },
                !!r.note && { label: t('Not'), value: r.note },
                { label: t('Vardiyalar'), value: <Weeks row={r} /> },
              ],
              actions: r.canManage ? actions(r) : undefined,
            })}
          >
            <TableContainer>
              <Table size="small" aria-label={t('Sabit mesai')}>
                <TableHead>
                  <TableRow>
                    <TableCell>{t('Gün')}</TableCell>
                    <TableCell>{t('Saat')}</TableCell>
                    <TableCell>{t('Şube')}</TableCell>
                    <TableCell>{t('Görev ve not')}</TableCell>
                    <TableCell>{t('Vardiyalar')}</TableCell>
                    {manageable && <TableCell />}
                  </TableRow>
                </TableHead>
                <TableBody>
                  {rows.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell>
                        <Typography variant="body2" sx={{ fontWeight: 600 }}>
                          {weekdayName(r.weekday)}
                        </Typography>
                        <RowState row={r} today={today} />
                      </TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                        {r.start}–{r.end}
                        {r.overnight && (
                          <Typography variant="caption" color="text.secondary" display="block">
                            {t('ertesi gün biter')}
                          </Typography>
                        )}
                      </TableCell>
                      <TableCell>{r.branchName}</TableCell>
                      <TableCell sx={{ overflowWrap: 'anywhere' }}>
                        {r.taskTitle && <Typography variant="body2">{r.taskTitle}</Typography>}
                        {r.note && (
                          <Typography variant="body2" color="text.secondary">
                            {r.note}
                          </Typography>
                        )}
                      </TableCell>
                      <TableCell>
                        <Weeks row={r} />
                      </TableCell>
                      {manageable && <TableCell align="right">{r.canManage && actions(r)}</TableCell>}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          </ResponsiveTable>
        )}
      </Stack>
      {editing && (
        <FixedShiftDialog
          membershipId={membershipId}
          row={editing === 'new' ? null : editing}
          branches={branches}
          canTask={can(access, 'TASK_MANAGE')}
          onClose={() => setEditing(null)}
          onSaved={(text) => {
            setEditing(null);
            setNotice(text);
          }}
        />
      )}
      {removing && (
        <RemoveDialog
          row={removing}
          onClose={() => setRemoving(null)}
          onDone={(text) => {
            setRemoving(null);
            setNotice(text);
          }}
        />
      )}
    </SectionCard>
  );
}

function RowState({ row, today }: { row: FixedShift; today: string }) {
  if (row.paused) return <StatusBadge status="locked" label={t('Durduruldu')} />;
  if (row.endsOn && row.endsOn < today) return <StatusBadge status="locked" label={t('Bitti|program')} />;
  if (!isCurrent(row, today)) return <StatusBadge status="info" label={t('{tarih} başlar', { tarih: fmtDate(row.startsOn) })} />;
  if (row.endsOn) return <StatusBadge status="info" label={t('{tarih} son gün', { tarih: fmtDate(row.endsOn) })} />;
  return null;
}

function weekText(w: FixedWeek, row: FixedShift): string {
  const why = fixedReasons(w);
  if (w.status === 'SKIPPED') return why ? t('yazılmadı: {neden}', { neden: why }) : t('yazılmadı');
  if (w.status === 'REMOVED') return t('silindi');
  const made = w.shiftId ? (w.taskId ? t('vardiya ve görev hazır') : t('vardiya hazır')) : w.taskId ? (row.createsShift ? t('yalnız görev açıldı') : t('görev hazır')) : t('silindi');
  return why ? `${made} (${why})` : made;
}

function Weeks({ row }: { row: FixedShift }) {
  const thisWeek = dayKey(startOfWeek(new Date()));
  if (!row.weeks.length) return <>{t('Henüz oluşmadı')}</>;
  return (
    <>
      {row.weeks.map((w) => (
        <Typography key={w.weekStart} variant="body2" color={w.status === 'SKIPPED' ? 'text.primary' : 'text.secondary'}>
          {w.weekStart === thisWeek ? t('Bu hafta') : t('{tarih} haftası', { tarih: fmtDate(w.weekStart) })}: {weekText(w, row)}
        </Typography>
      ))}
    </>
  );
}

function createdText(c: { shifts: number; tasks: number }): string {
  return [c.shifts ? t('{n} vardiya yazıldı.', { n: c.shifts }) : '', c.tasks ? t('{n} görev açıldı.', { n: c.tasks }) : ''].filter(Boolean).join(' ');
}
const keptText = (n: number) => (n ? t('{n} hafta elle değiştirildiği ya da başladığı için olduğu gibi kaldı.', { n }) : '');

function FixedShiftDialog({
  membershipId,
  row,
  branches,
  canTask,
  onClose,
  onSaved,
}: {
  membershipId: string;
  row: FixedShift | null;
  branches: FixedBranch[];
  canTask: boolean;
  onClose(): void;
  onSaved(text: string): void;
}) {
  const today = dayKey(new Date());
  const [branchId, setBranchId] = useState(row?.branchId ?? (branches.length === 1 ? branches[0].id : ''));
  const [days, setDays] = useState<number[]>(row ? [row.weekday] : []);
  const [start, setStart] = useState(row?.start ?? '09:00');
  const [end, setEnd] = useState(clock(row?.end ?? '17:00'));
  const [stationId, setStationId] = useState(row?.stationId ?? '');
  const [note, setNote] = useState(row?.note ?? '');
  const [taskTitle, setTaskTitle] = useState(row?.taskTitle ?? '');
  const [taskDescription, setTaskDescription] = useState(row?.taskDescription ?? '');
  const [onlyTask, setOnlyTask] = useState(row ? !row.createsShift : false);
  const [startsOn, setStartsOn] = useState(row?.startsOn ?? today);
  const [endsOn, setEndsOn] = useState(row?.endsOn ?? '');
  const [apply, setApply] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);

  const create = useAccountMutation((api, body: object) => api.post<FixedShiftCreated>('/fixed-shifts', body), FIXED_SHIFT_INVALIDATE);
  const update = useAccountMutation((api, body: object) => api.patch<FixedShiftUpdated>(`/fixed-shifts/${row?.id}`, body), FIXED_SHIFT_INVALIDATE);
  const busy = create.isPending || update.isPending;
  const hasWeeks = !!row?.weeks.some((w) => w.status === 'CREATED');
  const businessId = branches.find((b) => b.id === branchId)?.businessId;
  const taskOnly = onlyTask && !!taskTitle.trim();

  const submit = () => {
    setFormError(null);
    if (!branchId) return setFormError(t('Şubeyi seçin.'));
    if (!days.length) return setFormError(t('En az bir gün seçin.'));
    if (!start || !end) return setFormError(t('Başlangıç ve bitiş saatini yazın.'));
    if (start === end) return setFormError(t('Başlangıç ve bitiş aynı olamaz.'));
    if (!startsOn) return setFormError(t('Programın başlayacağı günü seçin.'));
    if (endsOn && endsOn < startsOn) return setFormError(t('Son gün, başlangıçtan önce olamaz.'));
    const next = {
      start,
      end,
      note: note.trim() || null,
      stationId: stationId || null,
      startsOn,
      endsOn: endsOn || null,
      ...(canTask ? { createsShift: !taskOnly, taskTitle: taskTitle.trim() || null, taskDescription: (taskTitle.trim() && taskDescription.trim()) || null } : {}),
    };
    if (!row) {
      create.mutate({ branchId, membershipId, weekdays: [...days].sort(), ...next }, { onSuccess: (r) => onSaved(`${t('Sabit mesai eklendi.')} ${createdText(r.created)}`.trim()) });
      return;
    }
    const before: Record<string, unknown> = { ...row, end: clock(row.end), weekday: row.weekday };
    const body = Object.fromEntries(Object.entries({ ...next, weekday: days[0] }).filter(([k, v]) => (before[k] ?? null) !== v));
    if (!Object.keys(body).length) return onClose();
    update.mutate(
      { ...body, ...(hasWeeks && apply ? { applyToUpcoming: true } : {}) },
      { onSuccess: (r) => onSaved([t('Sabit mesai güncellendi.'), createdText(r.created), keptText(r.kept), lostText(r.lost)].filter(Boolean).join(' ')) },
    );
  };

  const steady = useSteadyClose(true, onClose);
  return (
    <Dialog open onClose={busy ? undefined : steady} maxWidth="sm" fullWidth aria-labelledby="sabit-mesai-baslik">
      <DialogTitle id="sabit-mesai-baslik">{row ? t('Sabit mesaiyi düzenle') : t('Sabit mesai ekle')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {row ? (
            <TextField select label={t('Gün')} value={days[0]} onChange={(e) => setDays([Number(e.target.value)])} helperText={row.branchName}>
              {WEEKDAYS.map((d) => (
                <MenuItem key={d.n} value={d.n}>
                  {t(d.label)}
                </MenuItem>
              ))}
            </TextField>
          ) : (
            <>
              {branches.length > 1 && (
                <TextField
                  select
                  label={t('Şube')}
                  value={branchId}
                  onChange={(e) => {
                    setBranchId(e.target.value);
                    setStationId('');
                  }}
                  required
                >
                  {branches.map((b) => (
                    <MenuItem key={b.id} value={b.id}>
                      {b.name}
                    </MenuItem>
                  ))}
                </TextField>
              )}
              <Box component="fieldset" sx={{ border: 0, p: 0, m: 0, minWidth: 0 }}>
                <FormLabel component="legend">{t('Günler')}</FormLabel>
                <FormGroup row>
                  {WEEKDAYS.map((d) => (
                    <FormControlLabel
                      key={d.n}
                      control={<Checkbox checked={days.includes(d.n)} onChange={(e) => setDays((all) => (e.target.checked ? [...all, d.n] : all.filter((x) => x !== d.n)))} />}
                      label={t(d.label)}
                    />
                  ))}
                </FormGroup>
              </Box>
            </>
          )}
          <Stack direction="row" spacing={2}>
            <TextField fullWidth type="time" label={t('Başlangıç')} value={start} onChange={(e) => setStart(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
            <TextField
              fullWidth
              type="time"
              label={t('Bitiş')}
              value={end}
              onChange={(e) => setEnd(e.target.value)}
              helperText={end && end < start ? t('Ertesi gün biter.') : ' '}
              slotProps={{ inputLabel: { shrink: true } }}
            />
          </Stack>
          <StationField businessId={businessId} value={stationId} onChange={setStationId} />
          <TextField label={t('Not')} value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('Örn. açılış, kasa')} slotProps={{ htmlInput: { maxLength: 200 } }} />
          {canTask && (
            <>
              <TextField
                label={t('Her hafta açılacak görev (isteğe bağlı)')}
                value={taskTitle}
                onChange={(e) => setTaskTitle(e.target.value)}
                placeholder={t('Örn. vitrin düzeni')}
                slotProps={{ htmlInput: { maxLength: 160 } }}
              />
              {!!taskTitle.trim() && (
                <>
                  <TextField label={t('Görev açıklaması')} value={taskDescription} onChange={(e) => setTaskDescription(e.target.value)} multiline minRows={2} slotProps={{ htmlInput: { maxLength: 2000 } }} />
                  <FormControlLabel control={<Checkbox checked={onlyTask} onChange={(e) => setOnlyTask(e.target.checked)} />} label={t('Yalnız görev aç, vardiya yazma')} />
                </>
              )}
            </>
          )}
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField
              fullWidth
              type="date"
              label={t('İlk gün')}
              value={startsOn}
              onChange={(e) => setStartsOn(e.target.value)}
              slotProps={{ inputLabel: { shrink: true }, htmlInput: { min: row && row.startsOn < today ? row.startsOn : today } }}
            />
            <TextField
              fullWidth
              type="date"
              label={t('Son gün')}
              value={endsOn}
              onChange={(e) => setEndsOn(e.target.value)}
              helperText={t('Boşsa süresiz sürer.')}
              slotProps={{ inputLabel: { shrink: true }, htmlInput: { min: startsOn } }}
            />
          </Stack>
          {hasWeeks && (
            <FormControlLabel
              control={<Checkbox checked={apply} onChange={(e) => setApply(e.target.checked)} />}
              label={t('Oluşmuş vardiyalara da uygula (başlayan ve elle değiştirilenlere dokunulmaz)')}
            />
          )}
          {formError && <Alert severity="warning">{formError}</Alert>}
          <ErrorAlert error={create.error ?? update.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>{t('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={busy}>
          {t('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function RemoveDialog({ row, onClose, onDone }: { row: FixedShift; onClose(): void; onDone(text: string): void }) {
  const [upcoming, setUpcoming] = useState(false);
  const remove = useAccountMutation((api, all: boolean) => api.delete<FixedShiftRemoved>(`/fixed-shifts/${row.id}${all ? '?removeUpcoming=true' : ''}`), FIXED_SHIFT_INVALIDATE);
  const hasWeeks = row.weeks.some((w) => w.status === 'CREATED');
  const steady = useSteadyClose(true, onClose);
  return (
    <Dialog open onClose={remove.isPending ? undefined : steady} maxWidth="xs" fullWidth aria-labelledby="sabit-mesai-sil">
      <DialogTitle id="sabit-mesai-sil">{t('Sabit mesaiyi sil')}</DialogTitle>
      <DialogContent>
        <Stack spacing={1.5}>
          <Typography>{t('{gun} {saat} programı silinir, yeni vardiya yazılmaz.', { gun: weekdayName(row.weekday), saat: `${row.start}–${row.end}` })}</Typography>
          {hasWeeks && (
            <FormControlLabel control={<Checkbox checked={upcoming} onChange={(e) => setUpcoming(e.target.checked)} />} label={t('Oluşmuş ve henüz başlamamış vardiya ve görevleri de kaldır')} />
          )}
          <ErrorAlert error={remove.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={remove.isPending}>{t('Vazgeç')}</Button>
        <Button
          variant="contained"
          color="error"
          disabled={remove.isPending}
          onClick={() =>
            remove.mutate(upcoming, {
              onSuccess: (r) => onDone([t('Sabit mesai silindi.'), r.removed ? t('{n} haftanın vardiyası kaldırıldı.', { n: r.removed }) : '', upcoming ? keptText(r.kept) : ''].filter(Boolean).join(' ')),
            })
          }
        >
          {t('Sil')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
