import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import EditIcon from '@mui/icons-material/EditOutlined';
import {
  Button,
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
} from '@mui/material';
import { FormEvent, useState } from 'react';

import type { ChecklistItem, Task, TaskRecurrence } from '../../api/types';
import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { can } from '../../lib/permissions';
import { useAccountMutation, useBranches, useBranchStaff, useBusinesses, useTasks } from '../../lib/queries';
import { useSharedBranch } from '../../lib/sharedBranch';
import { useAccess } from '../../lib/session';
import { TaskCard } from '../staff/MyTasksPage';
import { BranchSelect } from './BranchFilter';
import { TaskRecurrencesSection } from './TaskRecurrences';

const pad = (n: number) => String(n).padStart(2, '0');
/** ISO → datetime-local alanının yerel değeri. */
function toLocalInput(iso: string | null) {
  if (!iso) return '';
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Satır satır yazılan kontrol listesi; eski maddelerin işaretleri korunur. */
export function parseChecklist(text: string, previous: ChecklistItem[] = []): ChecklistItem[] {
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((t) => ({ text: t, done: previous.find((p) => p.text === t)?.done ?? false }));
}

export function TasksPanelPage() {
  const { data: access } = useAccess();
  const branches = useBranches();
  const businesses = useBusinesses(can(access, 'BUSINESS_VIEW'));
  const [status, setStatus] = useState<'OPEN' | 'DONE' | 'RECURRING'>('OPEN');
  const [editingRule, setEditingRule] = useState<TaskRecurrence | 'new' | null>(null);
  const [branchId, setBranchId] = useSharedBranch(branches.data);
  const [editing, setEditing] = useState<Task | 'new' | null>(null);
  const [deleting, setDeleting] = useState<Task | null>(null);
  const recurring = status === 'RECURRING';
  const tasks = useTasks({ status: recurring ? 'OPEN' : status, branchId: branchId || undefined }, !recurring);
  const remove = useAccountMutation((api, id: string) => api.delete(`/tasks/${id}`), ['tasks']);
  const canCreate = can(access, 'TASK_MANAGE');

  return (
    <>
      <PageHeader
        title="Görevler"
        subtitle="Şubeye ya da bir kişiye iş verin. Personel telefonundan işaretler."
        action={
          canCreate && (
            <Button variant="contained" startIcon={<AddIcon />} onClick={() => (recurring ? setEditingRule('new') : setEditing('new'))}>
              {recurring ? 'Tekrarlı görev ekle' : 'Görev ekle'}
            </Button>
          )
        }
      />
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ mb: 2 }} alignItems={{ sm: 'center' }}>
        <ToggleButtonGroup exclusive size="small" value={status} onChange={(_, v) => v && setStatus(v)} aria-label="Durum">
          <ToggleButton value="OPEN">Açık</ToggleButton>
          <ToggleButton value="DONE">Tamamlanan</ToggleButton>
          {canCreate && <ToggleButton value="RECURRING">Tekrarlı</ToggleButton>}
        </ToggleButtonGroup>
        {(branches.data?.length ?? 0) > 1 && (
          <BranchSelect branches={branches.data!} businesses={businesses.data ?? []} value={branchId} onChange={setBranchId} allLabel="Bütün şubeler" />
        )}
      </Stack>
      {recurring ? (
        <TaskRecurrencesSection
          branchId={branchId}
          branches={branches.data ?? []}
          businesses={businesses.data ?? []}
          editing={editingRule}
          setEditing={setEditingRule}
        />
      ) : (
        <>
      <ErrorAlert error={tasks.error ?? remove.error} />
      {tasks.isPending ? (
        <Loading />
      ) : (tasks.data ?? []).length === 0 ? (
        <EmptyState title={status === 'OPEN' ? 'Açık görev yok' : 'Tamamlanan görev yok'} text={canCreate && status === 'OPEN' ? 'Örneğin açılış ve kapanış kontrol listeleri ekleyebilirsiniz.' : undefined} />
      ) : (
        <Grid container spacing={2}>
          {tasks.data!.map((t) => (
            <Grid key={t.id} size={{ xs: 12, md: 6 }}>
              <TaskCard
                task={t}
                actions={
                  t.canManage && (
                    <>
                      <IconButton size="small" aria-label={`${t.title} düzenle`} onClick={() => setEditing(t)}>
                        <EditIcon fontSize="small" />
                      </IconButton>
                      <IconButton size="small" aria-label={`${t.title} sil`} onClick={() => setDeleting(t)}>
                        <DeleteIcon fontSize="small" />
                      </IconButton>
                    </>
                  )
                }
              />
            </Grid>
          ))}
        </Grid>
      )}
        </>
      )}
      {editing && (
        <TaskDialog
          task={editing === 'new' ? null : editing}
          defaultBranchId={branchId || branches.data?.[0]?.id || ''}
          branches={branches.data ?? []}
          businesses={businesses.data ?? []}
          onClose={() => setEditing(null)}
        />
      )}
      <ConfirmDialog
        open={!!deleting}
        title="Görevi sil"
        text={deleting ? `"${deleting.title}" silinsin mi?` : ''}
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

function TaskDialog(props: {
  task: Task | null;
  defaultBranchId: string;
  branches: Parameters<typeof BranchSelect>[0]['branches'];
  businesses: Parameters<typeof BranchSelect>[0]['businesses'];
  onClose(): void;
}) {
  const t = props.task;
  const [branchId, setBranchId] = useState(t?.branchId ?? props.defaultBranchId);
  const [title, setTitle] = useState(t?.title ?? '');
  const [description, setDescription] = useState(t?.description ?? '');
  const [assigneeId, setAssignee] = useState(t?.assigneeId ?? '');
  const [dueAt, setDueAt] = useState(toLocalInput(t?.dueAt ?? null));
  const [checklist, setChecklist] = useState((t?.checklist ?? []).map((i) => i.text).join('\n'));
  const [photoRequired, setPhotoRequired] = useState(t?.photoRequired ?? false);
  const staff = useBranchStaff(branchId || undefined);
  const save = useAccountMutation((api, body: object) => (t ? api.patch(`/tasks/${t.id}`, body) : api.post('/tasks', body)), ['tasks']);

  function submit(e: FormEvent) {
    e.preventDefault();
    const due = dueAt ? new Date(dueAt).toISOString() : null;
    if (t) {
      save.mutate(
        {
          title: title.trim(),
          description: description.trim() || null,
          assigneeId: assigneeId || null,
          dueAt: due,
          checklist: parseChecklist(checklist, t.checklist),
          photoRequired,
        },
        { onSuccess: props.onClose },
      );
    } else {
      save.mutate(
        {
          branchId,
          title: title.trim(),
          description: description.trim() || undefined,
          assigneeId: assigneeId || undefined,
          dueAt: due ?? undefined,
          checklist: parseChecklist(checklist).map((i) => i.text),
          photoRequired,
        },
        { onSuccess: props.onClose },
      );
    }
  }

  return (
    <Dialog open onClose={props.onClose} maxWidth="sm" fullWidth>
      <form onSubmit={submit} noValidate>
        <DialogTitle>{t ? 'Görevi düzenle' : 'Görev ekle'}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={save.error} />
          <Stack spacing={2} sx={{ mt: 1 }}>
            {!t && (
              <BranchSelect branches={props.branches} businesses={props.businesses} value={branchId} onChange={(v) => { setBranchId(v); setAssignee(''); }} fullWidth required />
            )}
            <TextField label="Başlık" value={title} onChange={(e) => setTitle(e.target.value)} required autoFocus />
            <TextField label="Açıklama" value={description} onChange={(e) => setDescription(e.target.value)} multiline minRows={2} />
            <TextField select label="Kime" value={assigneeId} onChange={(e) => setAssignee(e.target.value)}>
              <MenuItem value="">Şubedeki herkes</MenuItem>
              {(staff.data ?? []).map((p) => (
                <MenuItem key={p.membershipId} value={p.membershipId}>
                  {p.fullName}
                </MenuItem>
              ))}
            </TextField>
            <TextField type="datetime-local" label="Son zaman" value={dueAt} onChange={(e) => setDueAt(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
            <TextField
              label="Kontrol listesi"
              value={checklist}
              onChange={(e) => setChecklist(e.target.value)}
              multiline
              minRows={3}
              helperText="Her satır bir madde."
            />
            <FormControlLabel
              control={<Switch checked={photoRequired} onChange={(e) => setPhotoRequired(e.target.checked)} />}
              label="Tamamlarken fotoğraf iste"
            />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={props.onClose}>Vazgeç</Button>
          <Button type="submit" variant="contained" disabled={save.isPending || title.trim().length < 2 || !branchId}>
            Kaydet
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
