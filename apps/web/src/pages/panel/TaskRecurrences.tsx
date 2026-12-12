import DeleteIcon from '@mui/icons-material/DeleteOutline';
import EditIcon from '@mui/icons-material/EditOutlined';
import PauseIcon from '@mui/icons-material/PauseCircleOutline';
import PlayIcon from '@mui/icons-material/PlayCircleOutline';
import {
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
  MenuItem,
  Stack,
  Switch,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from '@mui/material';
import { FormEvent, useState } from 'react';

import type { RecurrenceFrequency, TaskRecurrence } from '../../api/types';
import { ConfirmDialog, EmptyState, ErrorAlert, Loading } from '../../components/common';
import { useAccountMutation, useBranchStaff, useTaskRecurrences } from '../../lib/queries';
import { BranchSelect } from './BranchFilter';

const DAYS = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];

/** "YYYY-MM-DD" → "12 Ara Cum" */
function fmtDay(day: string) {
  const [y, m, d] = day.split('-').map(Number);
  return new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'short', weekday: 'short' }).format(new Date(y, m - 1, d));
}

type BranchProps = {
  branches: Parameters<typeof BranchSelect>[0]['branches'];
  businesses: Parameters<typeof BranchSelect>[0]['businesses'];
};

/** Tekrarlı görev kuralları: liste, ekle, düzenle, durdur, sil. */
export function TaskRecurrencesSection(props: BranchProps & { branchId: string; editing: TaskRecurrence | 'new' | null; setEditing(v: TaskRecurrence | 'new' | null): void }) {
  const rules = useTaskRecurrences({ branchId: props.branchId || undefined });
  const [deleting, setDeleting] = useState<TaskRecurrence | null>(null);
  const toggle = useAccountMutation((api, v: { id: string; paused: boolean }) => api.patch(`/task-recurrences/${v.id}`, { paused: v.paused }), ['task-recurrences', 'tasks']);
  const remove = useAccountMutation((api, id: string) => api.delete(`/task-recurrences/${id}`), ['task-recurrences', 'tasks']);

  return (
    <>
      <ErrorAlert error={rules.error ?? toggle.error} />
      {rules.isPending ? (
        <Loading />
      ) : (rules.data ?? []).length === 0 ? (
        <EmptyState
          title="Tekrarlı görev yok"
          text="Açılış kontrolü, kapanış temizliği gibi her gün ya da belirli günlerde yapılan işleri bir kez tanımlayın; görev o günler kendiliğinden açılır."
        />
      ) : (
        <Grid container spacing={2}>
          {rules.data!.map((r) => (
            <Grid key={r.id} size={{ xs: 12, md: 6 }}>
              <Card component="section" aria-label={r.title} sx={{ opacity: r.paused ? 0.65 : 1 }}>
                <CardContent>
                  <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                    <Typography fontWeight={700} sx={{ flex: 1 }}>
                      {r.title}
                    </Typography>
                    {r.paused && <Chip size="small" label="Durduruldu" />}
                    {r.photoRequired && <Chip size="small" variant="outlined" label="Fotoğraf ister" />}
                    {r.canManage && (
                      <>
                        <Tooltip title={r.paused ? 'Devam ettir' : 'Durdur'}>
                          <IconButton
                            size="small"
                            aria-label={`${r.title} ${r.paused ? 'devam ettir' : 'durdur'}`}
                            disabled={toggle.isPending}
                            onClick={() => toggle.mutate({ id: r.id, paused: !r.paused })}
                          >
                            {r.paused ? <PlayIcon fontSize="small" /> : <PauseIcon fontSize="small" />}
                          </IconButton>
                        </Tooltip>
                        <IconButton size="small" aria-label={`${r.title} düzenle`} onClick={() => props.setEditing(r)}>
                          <EditIcon fontSize="small" />
                        </IconButton>
                        <IconButton size="small" aria-label={`${r.title} sil`} onClick={() => setDeleting(r)}>
                          <DeleteIcon fontSize="small" />
                        </IconButton>
                      </>
                    )}
                  </Stack>
                  <Typography variant="body2" color="text.secondary">
                    {r.label} · {r.branchName} · {r.assigneeName ?? 'şubedeki herkes'}
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    {r.paused ? 'Yeni görev açılmıyor.' : r.nextOn ? `Sıradaki: ${r.nextOn === r.today ? 'bugün' : fmtDay(r.nextOn)}` : 'Önümüzdeki iki haftada görev yok.'}
                    {r.endsOn && ` · bitiş: ${fmtDay(r.endsOn)}`}
                  </Typography>
                  {r.checklist.length > 0 && (
                    <Typography variant="body2" sx={{ mt: 1 }}>
                      {r.checklist.length} maddelik kontrol listesi
                    </Typography>
                  )}
                </CardContent>
              </Card>
            </Grid>
          ))}
        </Grid>
      )}
      {props.editing && (
        <RecurrenceDialog
          rule={props.editing === 'new' ? null : props.editing}
          defaultBranchId={props.branchId || props.branches[0]?.id || ''}
          branches={props.branches}
          businesses={props.businesses}
          onClose={() => props.setEditing(null)}
        />
      )}
      <ConfirmDialog
        open={!!deleting}
        title="Tekrarlı görevi sil"
        text={deleting ? `"${deleting.title}" kuralı silinsin mi? Bundan sonra yeni görev açılmaz; daha önce açılmış görevler kalır.` : ''}
        confirmLabel="Sil"
        danger
        busy={remove.isPending}
        error={remove.error}
        onClose={() => setDeleting(null)}
        onConfirm={() => deleting && remove.mutate(deleting.id, { onSuccess: () => setDeleting(null) })}
      />
    </>
  );
}

function RecurrenceDialog(props: BranchProps & { rule: TaskRecurrence | null; defaultBranchId: string; onClose(): void }) {
  const r = props.rule;
  const [branchId, setBranchId] = useState(r?.branchId ?? props.defaultBranchId);
  const [title, setTitle] = useState(r?.title ?? '');
  const [description, setDescription] = useState(r?.description ?? '');
  const [assigneeId, setAssignee] = useState(r?.assigneeId ?? '');
  const [frequency, setFrequency] = useState<RecurrenceFrequency>(r?.frequency ?? 'DAILY');
  const [weekdays, setWeekdays] = useState<number[]>(r?.weekdays.length ? r.weekdays : [1]);
  const [dueTime, setDueTime] = useState(r?.dueTime ?? '');
  const [endsOn, setEndsOn] = useState(r?.endsOn ?? '');
  const [checklist, setChecklist] = useState((r?.checklist ?? []).join('\n'));
  const [photoRequired, setPhotoRequired] = useState(r?.photoRequired ?? false);
  const staff = useBranchStaff(branchId || undefined);
  const save = useAccountMutation((api, body: object) => (r ? api.patch(`/task-recurrences/${r.id}`, body) : api.post('/task-recurrences', body)), [
    'task-recurrences',
    'tasks',
  ]);

  const days = frequency === 'DAILY' ? [] : frequency === 'WEEKLY' ? weekdays.slice(0, 1) : weekdays;
  const invalid = title.trim().length < 2 || !branchId || (frequency !== 'DAILY' && days.length === 0);

  function submit(e: FormEvent) {
    e.preventDefault();
    const items = checklist
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    const common = { title: title.trim(), checklist: items, photoRequired, frequency, weekdays: days };
    if (r) {
      save.mutate(
        { ...common, description: description.trim() || null, assigneeId: assigneeId || null, dueTime: dueTime || null, endsOn: endsOn || null },
        { onSuccess: props.onClose },
      );
    } else {
      save.mutate(
        {
          ...common,
          branchId,
          description: description.trim() || undefined,
          assigneeId: assigneeId || undefined,
          dueTime: dueTime || undefined,
          endsOn: endsOn || undefined,
        },
        { onSuccess: props.onClose },
      );
    }
  }

  return (
    <Dialog open onClose={props.onClose} maxWidth="sm" fullWidth>
      <form onSubmit={submit} noValidate>
        <DialogTitle>{r ? 'Tekrarlı görevi düzenle' : 'Tekrarlı görev ekle'}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={save.error} />
          <Stack spacing={2} sx={{ mt: 1 }}>
            {!r && (
              <BranchSelect
                branches={props.branches}
                businesses={props.businesses}
                value={branchId}
                onChange={(v) => {
                  setBranchId(v);
                  setAssignee('');
                }}
                fullWidth
                required
              />
            )}
            <TextField label="Başlık" value={title} onChange={(e) => setTitle(e.target.value)} required autoFocus placeholder="ör. Açılış kontrolü" />
            <div>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 0.5 }}>
                Ne sıklıkla?
              </Typography>
              <ToggleButtonGroup exclusive size="small" value={frequency} onChange={(_, v) => v && setFrequency(v)} aria-label="Tekrar">
                <ToggleButton value="DAILY">Her gün</ToggleButton>
                <ToggleButton value="WEEKDAYS">Seçilen günler</ToggleButton>
                <ToggleButton value="WEEKLY">Haftada bir</ToggleButton>
              </ToggleButtonGroup>
            </div>
            {frequency !== 'DAILY' && (
              <ToggleButtonGroup
                size="small"
                exclusive={frequency === 'WEEKLY'}
                value={frequency === 'WEEKLY' ? days[0] ?? null : days}
                onChange={(_, v) => setWeekdays(Array.isArray(v) ? [...v].sort() : v ? [v] : [])}
                aria-label="Günler"
              >
                {DAYS.map((d, i) => (
                  <ToggleButton key={d} value={i + 1} aria-label={d}>
                    {d}
                  </ToggleButton>
                ))}
              </ToggleButtonGroup>
            )}
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField
                type="time"
                label="Son saat"
                value={dueTime}
                onChange={(e) => setDueTime(e.target.value)}
                helperText="Boşsa saat yok. Şubenin saatiyle."
                slotProps={{ inputLabel: { shrink: true } }}
                sx={{ flex: 1 }}
              />
              <TextField
                type="date"
                label="Bitiş günü"
                value={endsOn}
                onChange={(e) => setEndsOn(e.target.value)}
                helperText="Boşsa süresiz."
                slotProps={{ inputLabel: { shrink: true } }}
                sx={{ flex: 1 }}
              />
            </Stack>
            <TextField select label="Kime" value={assigneeId} onChange={(e) => setAssignee(e.target.value)}>
              <MenuItem value="">Şubedeki herkes</MenuItem>
              {(staff.data ?? []).map((p) => (
                <MenuItem key={p.membershipId} value={p.membershipId}>
                  {p.fullName}
                </MenuItem>
              ))}
            </TextField>
            <TextField label="Açıklama" value={description} onChange={(e) => setDescription(e.target.value)} multiline minRows={2} />
            <TextField label="Kontrol listesi" value={checklist} onChange={(e) => setChecklist(e.target.value)} multiline minRows={3} helperText="Her satır bir madde." />
            <FormControlLabel
              control={<Switch checked={photoRequired} onChange={(e) => setPhotoRequired(e.target.checked)} />}
              label="Tamamlarken fotoğraf iste"
            />
            {r && (
              <Typography variant="caption" color="text.secondary">
                Değişiklikler sonraki günlerin görevlerine uygulanır; bugün açılmış görev olduğu gibi kalır.
              </Typography>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={props.onClose}>Vazgeç</Button>
          <Button type="submit" variant="contained" disabled={save.isPending || invalid}>
            Kaydet
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
