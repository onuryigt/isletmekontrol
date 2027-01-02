import AddIcon from '@mui/icons-material/Add';
import ArchiveIcon from '@mui/icons-material/ArchiveOutlined';
import CloseIcon from '@mui/icons-material/Close';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import EditIcon from '@mui/icons-material/EditOutlined';
import PauseIcon from '@mui/icons-material/PauseCircleOutline';
import PlayIcon from '@mui/icons-material/PlayCircleOutline';
import RestoreIcon from '@mui/icons-material/UnarchiveOutlined';
import {
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Grid,
  IconButton,
  Stack,
  Switch,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from '@mui/material';
import { FormEvent, memo, useCallback, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import type { RecurrenceFrequency, StaffPerson, TaskRecurrence, TaskRoleOption } from '../../api/types';
import { ConfirmDialog, EmptyState, ErrorAlert, Loading } from '../../components/common';
import { useAccountMutation, useBranchStaff, useTaskRecurrenceArchive, useTaskRecurrences, useTaskRoles } from '../../lib/queries';
import { BranchSelect, initialRecordBranch } from './BranchFilter';
import {
  ChecklistFields,
  checklistBody,
  checklistFrom,
  flagBody,
  FlagFields,
  targetBody,
  TargetFields,
  targetFrom,
  targetInvalid,
  type TemplateFill,
  TextInput,
} from './taskForm';
import { t as translate, tx, currentLocale } from '../../i18n';

const NO_STAFF: StaffPerson[] = [];
const NO_ROLES: TaskRoleOption[] = [];
const BranchField = memo(BranchSelect);
const ROLE_ONLY: ('TEAM' | 'PERSON' | 'ROLE')[] = ['ROLE'];
const TEAM_OR_PERSON: ('TEAM' | 'PERSON' | 'ROLE')[] = ['TEAM', 'PERSON'];

const DAYS = [tx('Pzt'), tx('Sal'), tx('Çar'), tx('Per'), tx('Cum'), tx('Cmt'), tx('Paz')];
const WEEKDAY_FULL = [tx('Pazartesi'), tx('Salı'), tx('Çarşamba'), tx('Perşembe'), tx('Cuma'), tx('Cumartesi'), tx('Pazar')];
export const MAX_DAILY_TIMES = 24;

/** "YYYY-MM-DD" → "12 Ara Cum" */
function fmtDay(day: string) {
  const [y, m, d] = day.split('-').map(Number);
  return new Intl.DateTimeFormat(currentLocale(), { day: 'numeric', month: 'short', weekday: 'short' }).format(new Date(y, m - 1, d));
}

/** Günde `count` kez, `first` ile `last` arasına eşit aralıkla dağıtılmış saatler. */
export function spreadTimes(count: number, first = '09:00', last = '21:00'): string[] {
  const n = Math.max(1, Math.min(MAX_DAILY_TIMES, Math.floor(count)));
  const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const a = toMin(first);
  const b = Math.max(a, toMin(last));
  const out = new Set<string>();
  for (let i = 0; i < n; i++) {
    // Yarım saatlere yuvarlanır; çakışan saat bir sonraki yarım saate kayar.
    let m = n === 1 ? a : Math.round((a + ((b - a) * i) / (n - 1)) / 30) * 30;
    while (out.has(fmt(m)) && m < 24 * 60 - 30) m += 30;
    out.add(fmt(m));
  }
  return [...out].sort();
  function fmt(m: number) {
    const c = Math.min(m, 23 * 60 + 30);
    return `${String(Math.floor(c / 60)).padStart(2, '0')}:${String(c % 60).padStart(2, '0')}`;
  }
}

/** Kuralın kime açıldığı: eski sunucu yanıtında hedef türü yoktur. */
export function ruleTargetText(r: TaskRecurrence): string {
  if (r.targetKind === 'ROLE') return r.roles?.length ? translate('rol: {ad}', { ad: r.roles.map((x) => x.name).join(', ') }) : translate('rol tabanlı');
  if (r.targetKind === 'PERSON' && r.assignees?.length) return r.assignees.length > 3 ? translate('{n} kişi', { n: r.assignees.length }) : r.assignees.map((a) => a.fullName).join(', ');
  return r.assigneeName ?? translate('şubedeki herkes');
}

type BranchProps = {
  branches: Parameters<typeof BranchSelect>[0]['branches'];
  businesses: Parameters<typeof BranchSelect>[0]['businesses'];
};

/** Tekrarlı görev kuralları: liste, ekle, düzenle, durdur, arşivle, geri al, kalıcı sil. */
export function TaskRecurrencesSection(props: BranchProps & { branchId: string; editing: TaskRecurrence | 'new' | null; setEditing(v: TaskRecurrence | 'new' | null): void }) {
  const [tab, setTab] = useState<'ACTIVE' | 'ARCHIVE'>('ACTIVE');
  const active = useTaskRecurrences({ branchId: props.branchId || undefined });
  const archive = useTaskRecurrenceArchive({ branchId: props.branchId || undefined }, tab === 'ARCHIVE');
  const rules = tab === 'ACTIVE' ? active : archive;
  const [archiving, setArchiving] = useState<TaskRecurrence | null>(null);
  const [deleting, setDeleting] = useState<TaskRecurrence | null>(null);
  const keys = ['task-recurrences', 'tasks'];
  const toggle = useAccountMutation((api, v: { id: string; paused: boolean }) => api.patch(`/task-recurrences/${v.id}`, { paused: v.paused }), keys);
  const setArchived = useAccountMutation((api, v: { id: string; archived: boolean }) => api.post(`/task-recurrences/${v.id}/${v.archived ? 'archive' : 'restore'}`, {}), keys);
  const remove = useAccountMutation((api, id: string) => api.delete(`/task-recurrences/${id}`), keys);

  return (
    <>
      <ToggleButtonGroup exclusive size="small" value={tab} onChange={(_, v) => v && setTab(v)} aria-label={translate('Tekrarlı görev listesi')} sx={{ mb: 2 }}>
        <ToggleButton value="ACTIVE">{active.data ? translate('Kullanımda ({n})', { n: active.data.length }) : translate('Kullanımda')}</ToggleButton>
        <ToggleButton value="ARCHIVE">{translate('Arşiv')}</ToggleButton>
      </ToggleButtonGroup>
      <ErrorAlert error={rules.error ?? toggle.error ?? (archiving ? null : setArchived.error)} />
      {rules.isPending ? (
        <Loading />
      ) : (rules.data ?? []).length === 0 ? (
        tab === 'ARCHIVE' ? (
          <EmptyState title={translate('Arşivde tekrarlı görev yok')} text={translate('Arşivlenen tekrarlı görevler burada durur; geri alınınca yeniden görev açmaya başlar.')} />
        ) : (
          <EmptyState
            title={translate('Tekrarlı görev yok')}
            text={translate('Açılış kontrolü, kapanış temizliği gibi her gün, belirli günlerde, ayın belirli günlerinde ya da günde birkaç kez yapılan işleri bir kez tanımlayın; görev o günler kendiliğinden açılır.')}
          />
        )
      ) : (
        <Grid container spacing={2}>
          {rules.data!.map((r) => (
            <Grid key={r.id} size={{ xs: 12, md: 6 }}>
              <Card component="section" aria-label={r.title} sx={{ opacity: r.paused || r.archived ? 0.65 : 1 }}>
                <CardContent>
                  <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                    <Typography fontWeight={700} sx={{ flex: 1 }}>
                      {r.title}
                    </Typography>
                    {r.archived && <Chip size="small" label={translate('Arşivde')} />}
                    {r.paused && !r.archived && <Chip size="small" label={translate('Durduruldu')} />}
                    {r.urgent && <Chip size="small" color="error" label={translate('Acil')} />}
                    {r.photoRequired && <Chip size="small" variant="outlined" label={translate('Fotoğraf ister')} />}
                    {r.noteRequired && <Chip size="small" variant="outlined" label={translate('Açıklama ister')} />}
                    {r.canManage &&
                      (r.archived ? (
                        <>
                          <Tooltip title={translate('Arşivden geri al')}>
                            <IconButton size="small" aria-label={translate('{title} arşivden geri al', { title: r.title })} disabled={setArchived.isPending} onClick={() => setArchived.mutate({ id: r.id, archived: false })}>
                              <RestoreIcon fontSize="small" />
                            </IconButton>
                          </Tooltip>
                          <Tooltip title={translate('Kalıcı olarak sil')}>
                            <IconButton size="small" aria-label={translate('{title} kalıcı sil', { title: r.title })} onClick={() => setDeleting(r)}>
                              <DeleteIcon fontSize="small" />
                            </IconButton>
                          </Tooltip>
                        </>
                      ) : (
                        <>
                          <Tooltip title={r.paused ? translate('Devam ettir') : translate('Durdur')}>
                            <IconButton
                              size="small"
                              aria-label={`${r.title} ${r.paused ? translate('devam ettir') : 'durdur'}`}
                              disabled={toggle.isPending}
                              onClick={() => toggle.mutate({ id: r.id, paused: !r.paused })}
                            >
                              {r.paused ? <PlayIcon fontSize="small" /> : <PauseIcon fontSize="small" />}
                            </IconButton>
                          </Tooltip>
                          <IconButton size="small" aria-label={translate('{title} düzenle', { title: r.title })} onClick={() => props.setEditing(r)}>
                            <EditIcon fontSize="small" />
                          </IconButton>
                          <Tooltip title={translate('Arşivle')}>
                            <IconButton size="small" aria-label={translate('{title} arşivle', { title: r.title })} onClick={() => setArchiving(r)}>
                              <ArchiveIcon fontSize="small" />
                            </IconButton>
                          </Tooltip>
                        </>
                      ))}
                  </Stack>
                  <Typography variant="body2" color="text.secondary">
                    {r.label} · {r.branchName} · {ruleTargetText(r)}
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    {r.archived
                      ? (r.archivedAt ? translate('Arşivlendi: {tarih}. Yeni görev açılmıyor.', { tarih: fmtDay(r.archivedAt.slice(0, 10)) }) : translate('Arşivlendi. Yeni görev açılmıyor.'))
                      : r.paused
                        ? translate('Yeni görev açılmıyor.')
                        : r.nextOn
                          ? translate('Sıradaki: {gun}', { gun: r.nextOn === r.today ? translate('bugün') : fmtDay(r.nextOn) })
                          : translate('Yakın zamanda açılacak görev yok.')}
                    {r.endsOn && translate(' · bitiş: {tarih}', { tarih: fmtDay(r.endsOn) })}
                  </Typography>
                  <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 1 }}>
                    <Typography variant="body2" sx={{ flex: 1 }}>
                      {r.checklist.length > 0 ? translate('{n} maddelik kontrol listesi', { n: r.checklist.length }) : ''}
                      {r.items?.some((i) => i.photoRequired) ? translate(' · {n} madde fotoğraf ister', { n: r.items.filter((i) => i.photoRequired).length }) : ''}
                    </Typography>
                    {r.reportKey && (
                      <Button component={RouterLink} to={`/panel/gorevler/rapor/gorev?key=${encodeURIComponent(r.reportKey)}`} size="small" aria-label={translate('{title} geçmişi', { title: r.title })}>
                        {translate('Geçmiş')}
                      </Button>
                    )}
                  </Stack>
                </CardContent>
              </Card>
            </Grid>
          ))}
        </Grid>
      )}
      {props.editing && (
        <RecurrenceDialog
          rule={props.editing === 'new' ? null : props.editing}
          defaultBranchId={initialRecordBranch(props.branches, props.branchId)}
          branches={props.branches}
          businesses={props.businesses}
          onClose={() => props.setEditing(null)}
        />
      )}
      <ConfirmDialog
        open={!!archiving}
        title={translate('Tekrarlı görevi arşivle')}
        text={archiving ? translate('"{title}" arşivlensin mi? Bundan sonra yeni görev açılmaz; açılmış görevler ve geçmiş kalır. Arşivden geri alabilirsiniz.', { title: archiving.title }) : ''}
        confirmLabel={translate('Arşivle')}
        busy={setArchived.isPending}
        error={setArchived.error}
        onClose={() => setArchiving(null)}
        onConfirm={() => archiving && setArchived.mutate({ id: archiving.id, archived: true }, { onSuccess: () => setArchiving(null) })}
      />
      <ConfirmDialog
        open={!!deleting}
        title={translate('Tekrarlı görevi kalıcı olarak sil')}
        text={deleting ? translate('"{title}" kuralı kalıcı olarak silinsin mi? Bu işlem geri alınamaz. Daha önce açılmış görevler kalır ama tek görev raporunda artık bir arada görünmez.', { title: deleting.title }) : ''}
        confirmLabel={translate('Kalıcı olarak sil')}
        danger
        busy={remove.isPending}
        error={remove.error}
        onClose={() => setDeleting(null)}
        onConfirm={() => deleting && remove.mutate(deleting.id, { onSuccess: () => setDeleting(null) })}
      />
    </>
  );
}

/** Seçili günlerin güne özel saatleri; boş ya da ortak saatle aynı olanlar gönderilmez. */
export function dayTimesFor(days: number[], value: Record<string, string>, fallback: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const d of days) {
    const t = value[String(d)];
    if (t && t !== fallback) out[String(d)] = t;
  }
  return out;
}

/** "Seçilen günler" tekrarında her güne ayrı son saat. */
function DayTimesFields(props: { days: number[]; on: boolean; onToggle(v: boolean): void; value: Record<string, string>; onChange(v: Record<string, string>): void; fallback: string }) {
  const { days, value, onChange } = props;
  return (
    <div>
      <FormControlLabel
        control={<Switch checked={props.on} onChange={(e) => props.onToggle(e.target.checked)} />}
        label={translate('Güne göre farklı saat')}
      />
      {props.on && (
        <>
          {days.length === 0 ? (
            <Typography variant="body2" color="text.secondary">
              {translate('Önce gün seçin.')}
            </Typography>
          ) : (
            <Box role="group" aria-label={translate('Güne göre saatler')} sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2, minmax(0, 1fr))', sm: 'repeat(4, minmax(0, 1fr))' }, gap: 1, mt: 0.5 }}>
              {days.map((d) => (
                <TextField
                  key={d}
                  type="time"
                  size="small"
                  label={translate(WEEKDAY_FULL[d - 1])}
                  value={value[String(d)] ?? ''}
                  onChange={(e) => onChange({ ...value, [String(d)]: e.target.value })}
                  slotProps={{ inputLabel: { shrink: true }, htmlInput: { 'aria-label': translate('{gun} saati', { gun: translate(WEEKDAY_FULL[d - 1]) }) } }}
                />
              ))}
            </Box>
          )}
          <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.5 }}>
            {props.fallback ? translate('Boş bıraktığınız gün ortak saati ({saat}) kullanır.', { saat: props.fallback }) : translate('Boş bıraktığınız gün saatsiz kullanır.')}
          </Typography>
        </>
      )}
    </div>
  );
}

function RecurrenceDialog(props: BranchProps & { rule: TaskRecurrence | null; defaultBranchId: string; onClose(): void }) {
  const r = props.rule;
  const [branchId, setBranchId] = useState(r?.branchId ?? props.defaultBranchId);
  const [title, setTitle] = useState(r?.title ?? '');
  const [description, setDescription] = useState(r?.description ?? '');
  const [target, setTarget] = useState(() => targetFrom(r ?? {}));
  const [frequency, setFrequency] = useState<RecurrenceFrequency>(r?.frequency ?? 'DAILY');
  const [weekdays, setWeekdays] = useState<number[]>(r?.weekdays.length ? r.weekdays : r?.frequency === 'MULTI_DAILY' ? [] : [1]);
  const [monthDays, setMonthDays] = useState<number[]>(r?.monthDays ?? []);
  const [times, setTimes] = useState<string[]>(r?.times?.length ? r.times : ['09:00', '13:00', '17:00']);
  const [dueTime, setDueTime] = useState(r?.dueTime ?? '');
  // Seçilen günlerde güne göre farklı saat (ör. hafta içi 08:00, cumartesi 10:30).
  const [dayTimes, setDayTimes] = useState<Record<string, string>>(r?.dayTimes ?? {});
  const [perDay, setPerDay] = useState(() => Object.keys(r?.dayTimes ?? {}).length > 0);
  const [endsOn, setEndsOn] = useState(r?.endsOn ?? '');
  const [checklist, setChecklist] = useState(checklistFrom(r?.items ?? (r?.checklist ?? []).map((text) => ({ text }))));
  const [flags, setFlags] = useState({ photoRequired: r?.photoRequired ?? false, noteRequired: r?.noteRequired ?? false, urgent: r?.urgent ?? false });
  const staff = useBranchStaff(branchId || undefined);
  const roles = useTaskRoles();
  const save = useAccountMutation((api, body: object) => (r ? api.patch(`/task-recurrences/${r.id}`, body) : api.post('/task-recurrences', body)), [
    'task-recurrences',
    'tasks',
  ]);

  const onBranch = useCallback((v: string) => {
    setBranchId(v);
    setTarget((cur) => ({ ...cur, people: {} }));
  }, []);
  const [templateId, setTemplateId] = useState<string | null>(null);
  const onTemplate = useCallback((tpl: TemplateFill) => {
    setTemplateId(tpl.id);
    setDescription((d) => (!d.trim() && tpl.description ? tpl.description : d));
    setFlags((f) => ({ ...f, photoRequired: f.photoRequired || tpl.photoRequired, noteRequired: f.noteRequired || tpl.noteRequired }));
  }, []);
  const multi = frequency === 'MULTI_DAILY';
  const days = frequency === 'DAILY' || frequency === 'MONTHLY' ? [] : frequency === 'WEEKLY' ? weekdays.slice(0, 1) : weekdays;
  const cleanTimes = [...new Set(times.filter(Boolean))].sort();
  const timesInvalid = multi && (cleanTimes.length === 0 || cleanTimes.length !== times.length);
  const usePerDay = frequency === 'WEEKDAYS' && perDay;
  const dayTimesBody = usePerDay ? dayTimesFor(days, dayTimes, dueTime) : {};
  const invalid =
    title.trim().length < 2 ||
    !branchId ||
    ((frequency === 'WEEKDAYS' || frequency === 'WEEKLY') && days.length === 0) ||
    (frequency === 'MONTHLY' && monthDays.length === 0) ||
    timesInvalid ||
    targetInvalid(target);

  function submit(e: FormEvent) {
    e.preventDefault();
    const common = {
      title: title.trim(),
      checklist: checklistBody(checklist),
      ...flagBody(flags, !!r && r.noteRequired !== undefined),
      frequency,
      weekdays: days,
      ...(frequency === 'MONTHLY' ? { monthDays: [...monthDays].sort((a, b) => a - b) } : {}),
      ...(multi ? { times: cleanTimes } : {}),
      // Düzenlemede boş nesne güne özel saatleri kaldırır; eklemede yalnız doluysa gider.
      ...(r ? (frequency === 'WEEKDAYS' ? { dayTimes: dayTimesBody } : {}) : Object.keys(dayTimesBody).length ? { dayTimes: dayTimesBody } : {}),
    };
    if (r) {
      const t = targetBody(target);
      save.mutate(
        {
          ...common,
          description: description.trim() || null,
          // Rol tabanlı kural rol tabanlı kalır; diğerlerinde kişi listesi boşsa ekip görevidir.
          ...(r.targetKind === 'ROLE' ? { roles: t.roles ?? [] } : r.targetKind === undefined ? { assigneeId: Object.keys(target.people)[0] ?? null } : { assignees: t.assignees ?? [] }),
          dueTime: multi ? null : dueTime || null,
          endsOn: endsOn || null,
        },
        { onSuccess: props.onClose },
      );
    } else {
      save.mutate(
        { ...common, branchId, description: description.trim() || undefined, ...targetBody(target), dueTime: multi ? undefined : dueTime || undefined, endsOn: endsOn || undefined, ...(templateId ? { templateId } : {}) },
        { onSuccess: props.onClose },
      );
    }
  }

  const quickDays = (list: number[]) => setWeekdays(list);

  return (
    <Dialog open onClose={save.isPending ? undefined : props.onClose} maxWidth="sm" fullWidth>
      <form onSubmit={submit} noValidate>
        <DialogTitle>{r ? translate('Tekrarlı görevi düzenle') : translate('Tekrarlı görev ekle')}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={save.error} />
          <Stack spacing={2} sx={{ mt: 1 }}>
            {!r && (
              <BranchField branches={props.branches} businesses={props.businesses} value={branchId} onChange={onBranch} fullWidth required />
            )}
            <TextInput label={translate('Başlık')} value={title} onValue={setTitle} required autoFocus placeholder={translate('ör. Açılış kontrolü')} />
            <div>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 0.5 }}>
                {translate('Ne sıklıkla?')}
              </Typography>
              <ToggleButtonGroup exclusive size="small" value={frequency} onChange={(_, v) => v && setFrequency(v)} aria-label={translate('Tekrar')} sx={{ flexWrap: 'wrap' }}>
                <ToggleButton value="DAILY">{translate('Her gün')}</ToggleButton>
                <ToggleButton value="WEEKDAYS">{translate('Seçilen günler')}</ToggleButton>
                <ToggleButton value="WEEKLY">{translate('Haftada bir')}</ToggleButton>
                <ToggleButton value="MONTHLY">{translate('Ayın günleri')}</ToggleButton>
                <ToggleButton value="MULTI_DAILY">{translate('Günde birkaç kez')}</ToggleButton>
              </ToggleButtonGroup>
            </div>
            {multi && (
              <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap alignItems="center">
                <Typography variant="body2" color="text.secondary">
                  {translate('Günler:')}
                </Typography>
                <Chip size="small" label={translate('Her gün')} variant={weekdays.length === 0 || weekdays.length === 7 ? 'filled' : 'outlined'} onClick={() => quickDays([])} />
                <Chip size="small" label={translate('Hafta içi')} variant={weekdays.join() === '1,2,3,4,5' ? 'filled' : 'outlined'} onClick={() => quickDays([1, 2, 3, 4, 5])} />
                <Chip size="small" label={translate('Hafta sonu')} variant={weekdays.join() === '6,7' ? 'filled' : 'outlined'} onClick={() => quickDays([6, 7])} />
              </Stack>
            )}
            {(frequency === 'WEEKDAYS' || frequency === 'WEEKLY' || multi) && (
              <ToggleButtonGroup
                size="small"
                exclusive={frequency === 'WEEKLY'}
                value={frequency === 'WEEKLY' ? days[0] ?? null : days}
                onChange={(_, v) => setWeekdays(Array.isArray(v) ? [...v].sort() : v ? [v] : [])}
                aria-label={translate('Günler')}
              >
                {DAYS.map((d, i) => (
                  <ToggleButton key={d} value={i + 1} aria-label={translate(d)}>
                    {translate(d)}
                  </ToggleButton>
                ))}
              </ToggleButtonGroup>
            )}
            {frequency === 'MONTHLY' && (
              <div>
                <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap alignItems="center" sx={{ mb: 0.75 }}>
                  <Typography variant="body2" color="text.secondary">
                    {translate('Ayın günleri ({n} seçili):', { n: monthDays.length })}
                  </Typography>
                  <Chip size="small" variant="outlined" label={translate('Ay başı')} onClick={() => setMonthDays([1])} />
                  <Chip size="small" variant="outlined" label={translate('1 ve 15')} onClick={() => setMonthDays([1, 15])} />
                  <Chip size="small" variant="outlined" label={translate('Ay sonu')} onClick={() => setMonthDays([31])} />
                  {monthDays.length > 0 && <Chip size="small" variant="outlined" label={translate('Temizle')} onClick={() => setMonthDays([])} />}
                </Stack>
                <Box role="group" aria-label={translate('Ayın günleri')} sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 0.5, maxWidth: 360 }}>
                  {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => {
                    const on = monthDays.includes(d);
                    return (
                      <Button
                        key={d}
                        size="small"
                        variant={on ? 'contained' : 'outlined'}
                        aria-pressed={on}
                        aria-label={translate('Ayın {d}. günü', { d })}
                        onClick={() => setMonthDays(on ? monthDays.filter((x) => x !== d) : [...monthDays, d])}
                        sx={{ minWidth: 0, px: 0 }}
                      >
                        {d}
                      </Button>
                    );
                  })}
                </Box>
                <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.5 }}>
                  {translate('29, 30 ya da 31 seçilirse daha kısa aylarda görev ayın son günü açılır.')}
                </Typography>
              </div>
            )}
            {multi && (
              <div>
                <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 1 }}>
                  <TextField
                    type="number"
                    size="small"
                    label={translate('Günde kaç kez')}
                    value={times.length}
                    onChange={(e) => {
                      const n = Math.max(1, Math.min(MAX_DAILY_TIMES, Number(e.target.value) || 1));
                      setTimes(spreadTimes(n, cleanTimes[0] ?? '09:00', cleanTimes[cleanTimes.length - 1] ?? '21:00'));
                    }}
                    slotProps={{ htmlInput: { min: 1, max: MAX_DAILY_TIMES } }}
                    sx={{ width: 140 }}
                  />
                  <Typography variant="caption" color="text.secondary" sx={{ flex: 1 }}>
                    {translate('Sayı değişince saatler ilk ve son saat arasına eşit dağıtılır; her saati ayrıca değiştirebilirsiniz. En fazla {n}.', { n: MAX_DAILY_TIMES })}
                  </Typography>
                </Stack>
                <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap role="group" aria-label={translate('Saatler')}>
                  {times.map((t, i) => (
                    <Stack key={i} direction="row" alignItems="center">
                      <TextField
                        type="time"
                        size="small"
                        value={t}
                        onChange={(e) => setTimes(times.map((x, j) => (j === i ? e.target.value : x)))}
                        slotProps={{ htmlInput: { 'aria-label': translate('{sira}. saat', { sira: i + 1 }) } }}
                        sx={{ width: 118 }}
                      />
                      {times.length > 1 && (
                        <IconButton size="small" aria-label={translate('{sira}. saati kaldır', { sira: i + 1 })} onClick={() => setTimes(times.filter((_, j) => j !== i))}>
                          <CloseIcon fontSize="small" />
                        </IconButton>
                      )}
                    </Stack>
                  ))}
                  {times.length < MAX_DAILY_TIMES && (
                    <Button size="small" startIcon={<AddIcon />} onClick={() => setTimes([...times, ''])}>
                      {translate('Saat ekle')}
                    </Button>
                  )}
                </Stack>
                {timesInvalid && (
                  <Typography variant="caption" color="error" component="p" sx={{ mt: 0.5 }}>
                    {translate('Her saat dolu ve birbirinden farklı olmalı.')}
                  </Typography>
                )}
              </div>
            )}
            {frequency === 'WEEKDAYS' && (
              <DayTimesFields days={days} on={perDay} onToggle={setPerDay} value={dayTimes} onChange={setDayTimes} fallback={dueTime} />
            )}
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              {!multi && (
                <TextInput
                  type="time"
                  label={usePerDay ? translate('Ortak son saat') : translate('Son saat')}
                  value={dueTime}
                  onValue={setDueTime}
                  helperText={usePerDay ? translate('Kendi saati yazılmayan günler bunu kullanır. Boşsa saat yok.') : translate('Boşsa saat yok. Şubenin saatiyle.')}
                  flex
                />
              )}
              <TextInput type="date" label={translate('Bitiş günü')} value={endsOn} onValue={setEndsOn} helperText={translate('Boşsa süresiz.')} flex />
            </Stack>
            <TargetFields
              value={target}
              onChange={setTarget}
              staff={staff.data ?? NO_STAFF}
              roles={roles.data ?? NO_ROLES}
              urgent={flags.urgent}
              kinds={!r ? undefined : r.targetKind === 'ROLE' ? ROLE_ONLY : TEAM_OR_PERSON}
            />
            <TextInput label={translate('Açıklama')} value={description} onValue={setDescription} multiline minRows={2} />
            <ChecklistFields value={checklist} onChange={setChecklist} library onTemplate={onTemplate} />
            <FlagFields value={flags} onChange={setFlags} />
            {r && (
              <Typography variant="caption" color="text.secondary">
                {translate('Değişiklikler sonraki günlerin görevlerine uygulanır; bugün açılmış görev olduğu gibi kalır.')}
              </Typography>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={props.onClose} disabled={save.isPending}>{translate('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={save.isPending || invalid}>
            {translate('Kaydet')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
