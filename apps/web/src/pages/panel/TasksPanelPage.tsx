import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import EditIcon from '@mui/icons-material/EditOutlined';
import SearchIcon from '@mui/icons-material/Search';
import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Grid,
  IconButton,
  InputAdornment,
  MenuItem,
  Stack,
  Switch,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import { FormEvent, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import type { ChecklistItem, Task, TaskRecurrence } from '../../api/types';
import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { Meter, SectionCard, StatTile, StatusBadge } from '../../components/ui';
import { useDs } from '../../design/ds';
import { can } from '../../lib/permissions';
import { useAccountMutation, useBranches, useBranchStaff, useBusinesses, useTasks } from '../../lib/queries';
import { useSharedBranch } from '../../lib/sharedBranch';
import { useAccess } from '../../lib/session';
import { TaskCard } from '../staff/MyTasksPage';
import { BranchSelect } from './BranchFilter';
import { Row, SimpleTable } from './SalesInsights';
import {
  assigneesOf,
  checklistProgress,
  doneLine,
  filterTasks,
  groupDone,
  groupOpen,
  isLateDone,
  isOverdue,
  spanText,
  type TaskFilter,
  taskStats,
  workload,
  type WorkloadRow,
} from './taskInsights';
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
  const navigate = useNavigate();
  const branches = useBranches();
  const businesses = useBusinesses(can(access, 'BUSINESS_VIEW'));
  const [status, setStatus] = useState<'OPEN' | 'DONE' | 'RECURRING'>('OPEN');
  const [editingRule, setEditingRule] = useState<TaskRecurrence | 'new' | null>(null);
  const [branchId, setBranchId] = useSharedBranch(branches.data);
  const [editing, setEditing] = useState<Task | 'new' | null>(null);
  const [deleting, setDeleting] = useState<Task | null>(null);
  const [filter, setFilter] = useState<TaskFilter>({ q: '', assignee: '' });
  const recurring = status === 'RECURRING';
  const branch = branchId || undefined;
  // Açıklar + son 7 günde biten: kutucuklar ve açık sekmesi bundan beslenir.
  const live = useTasks({ branchId: branch });
  // Tamamlanan sekmesi daha eski kayıtları da gösterir.
  const doneAll = useTasks({ status: 'DONE', branchId: branch }, status === 'DONE');
  const remove = useAccountMutation((api, id: string) => api.delete(`/tasks/${id}`), ['tasks']);
  const canCreate = can(access, 'TASK_MANAGE');
  const now = new Date();

  const liveList = live.data ?? [];
  const stats = useMemo(() => taskStats(liveList), [liveList]);
  const people = useMemo(() => assigneesOf([...liveList, ...(doneAll.data ?? [])]), [liveList, doneAll.data]);
  const openGroups = useMemo(() => groupOpen(filterTasks(liveList, filter)), [liveList, filter]);
  const load = useMemo(() => workload(liveList), [liveList]);
  const doneList = filterTasks(doneAll.data ?? [], filter);
  const openPerson = can(access, 'MEMBER_VIEW') ? (id: string) => navigate(`/panel/kisiler/${id}`) : undefined;

  const actions = (t: Task) =>
    t.canManage && (
      <>
        <IconButton size="small" aria-label={`${t.title} düzenle`} onClick={() => setEditing(t)}>
          <EditIcon fontSize="small" />
        </IconButton>
        <IconButton size="small" aria-label={`${t.title} sil`} onClick={() => setDeleting(t)}>
          <DeleteIcon fontSize="small" />
        </IconButton>
      </>
    );
  const filtered = !!(filter.q.trim() || filter.assignee);

  return (
    <>
      <PageHeader
        title="Görevler"
        subtitle="Şubeye ya da bir kişiye iş verin. Personel telefonundan işaretler, fotoğrafla kanıtlar."
        action={
          canCreate && (
            <Button variant="contained" startIcon={<AddIcon />} onClick={() => (recurring ? setEditingRule('new') : setEditing('new'))}>
              {recurring ? 'Tekrarlı görev ekle' : 'Görev ekle'}
            </Button>
          )
        }
      />
      {!recurring && !live.isPending && !live.error && (
        <Grid container spacing={1.5} sx={{ mb: 2 }}>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label="Açık görev" value={String(stats.open)} note={stats.noDue ? `${stats.noDue} tanesinin son zamanı yok` : 'hepsinin son zamanı var'} />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile
              label="Süresi geçen"
              value={String(stats.overdue)}
              trend={stats.overdue ? 'bad' : 'neutral'}
              change={stats.oldestOverdueHours !== null ? `en eskisi ${spanText(stats.oldestOverdueHours)} gecikti` : undefined}
              note={stats.overdue ? undefined : 'geciken görev yok'}
            />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label="Bugün bitmesi gereken" value={String(stats.dueToday)} note={`bugün ${stats.doneToday} görev tamamlandı`} />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile
              label="Son 7 günde biten"
              value={String(stats.done7)}
              trend={stats.onTimeRate7 === null ? 'neutral' : stats.onTimeRate7 >= 90 ? 'good' : stats.onTimeRate7 < 70 ? 'bad' : 'neutral'}
              change={stats.onTimeRate7 !== null ? `%${stats.onTimeRate7} zamanında` : undefined}
              note={stats.lateDone7 ? `${stats.lateDone7} tanesi geç bitti` : stats.onTimeRate7 === null ? 'son zamanlı görev bitmedi' : 'hepsi zamanında'}
            />
          </Grid>
        </Grid>
      )}
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} sx={{ mb: 2 }} alignItems={{ md: 'center' }} useFlexGap flexWrap="wrap">
        <ToggleButtonGroup exclusive size="small" value={status} onChange={(_, v) => v && setStatus(v)} aria-label="Durum">
          <ToggleButton value="OPEN">Açık{live.data ? ` (${stats.open})` : ''}</ToggleButton>
          <ToggleButton value="DONE">Tamamlanan</ToggleButton>
          {canCreate && <ToggleButton value="RECURRING">Tekrarlı</ToggleButton>}
        </ToggleButtonGroup>
        {(branches.data?.length ?? 0) > 1 && (
          <BranchSelect branches={branches.data!} businesses={businesses.data ?? []} value={branchId} onChange={setBranchId} allLabel="Bütün şubeler" />
        )}
        {!recurring && (
          <>
            <TextField select size="small" label="Kime" value={filter.assignee} onChange={(e) => setFilter({ ...filter, assignee: e.target.value })} sx={{ minWidth: 180 }}>
              <MenuItem value="">Herkes</MenuItem>
              <MenuItem value="TEAM">Şubedeki herkese verilen</MenuItem>
              {people.map((p) => (
                <MenuItem key={p.id} value={p.id}>
                  {p.name}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              size="small"
              placeholder="Görev ara"
              value={filter.q}
              onChange={(e) => setFilter({ ...filter, q: e.target.value })}
              slotProps={{
                htmlInput: { 'aria-label': 'Görev ara' },
                input: {
                  startAdornment: (
                    <InputAdornment position="start">
                      <SearchIcon fontSize="small" />
                    </InputAdornment>
                  ),
                },
              }}
            />
          </>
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
      ) : status === 'OPEN' ? (
        <>
          <ErrorAlert error={live.error ?? remove.error} />
          {live.isPending ? (
            <Loading />
          ) : stats.open === 0 && !filtered ? (
            <EmptyState
              title="Açık görev yok"
              text={canCreate ? 'Örneğin açılış ve kapanış kontrol listeleri ekleyebilirsiniz. Her gün yinelenenler için Tekrarlı sekmesini kullanın.' : undefined}
            />
          ) : (
            <Grid container spacing={2}>
              <Grid size={{ xs: 12, md: 8 }}>
                {openGroups.length === 0 ? (
                  <EmptyState title="Bu süzgece uyan açık görev yok" />
                ) : (
                  <Stack spacing={3}>
                    {openGroups.map((g) => (
                      <Box component="section" aria-label={`${g.label} (${g.tasks.length})`} key={g.key}>
                        <GroupHeader label={g.label} count={g.tasks.length} status={g.key === 'overdue' ? 'critical' : g.key === 'today' ? 'behind' : undefined} />
                        <Grid container spacing={1.5}>
                          {g.tasks.map((t) => (
                            <Grid key={t.id} size={{ xs: 12, lg: 6 }}>
                              <TaskCard task={t} actions={actions(t)} />
                              <TaskMeta task={t} now={now} />
                            </Grid>
                          ))}
                        </Grid>
                      </Box>
                    ))}
                  </Stack>
                )}
              </Grid>
              <Grid size={{ xs: 12, md: 4 }}>
                <WorkloadCard rows={load} onOpen={openPerson} />
              </Grid>
            </Grid>
          )}
        </>
      ) : (
        <>
          <ErrorAlert error={doneAll.error ?? remove.error} />
          {doneAll.isPending ? (
            <Loading />
          ) : doneList.length === 0 ? (
            <EmptyState title={filtered ? 'Bu süzgece uyan tamamlanan görev yok' : 'Tamamlanan görev yok'} />
          ) : (
            <Stack spacing={3}>
              {groupDone(doneList).map((g) => (
                <Box component="section" aria-label={`${g.label} tamamlanan (${g.tasks.length})`} key={g.day}>
                  <GroupHeader label={g.label} count={g.tasks.length} note={lateNote(g.tasks)} />
                  <Grid container spacing={1.5}>
                    {g.tasks.map((t) => (
                      <Grid key={t.id} size={{ xs: 12, md: 6 }}>
                        <TaskCard task={t} actions={actions(t)} />
                        <TaskMeta task={t} now={now} />
                      </Grid>
                    ))}
                  </Grid>
                </Box>
              ))}
            </Stack>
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

function lateNote(tasks: Task[]): string | undefined {
  const late = tasks.filter(isLateDone).length;
  return late ? `${late} tanesi geç bitti` : undefined;
}

function GroupHeader({ label, count, status, note }: { label: string; count: number; status?: 'critical' | 'behind'; note?: string }) {
  return (
    <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
      <Typography variant="subtitle1" fontWeight={700} component="h2">
        {label}
      </Typography>
      {status ? <StatusBadge status={status} label={String(count)} /> : <Typography color="text.secondary">{count}</Typography>}
      {note && (
        <Typography variant="body2" color="text.secondary">
          · {note}
        </Typography>
      )}
    </Stack>
  );
}

/** Kartın altındaki ince satır: kontrol listesi ilerlemesi, gecikme, kimin tamamladığı. */
function TaskMeta({ task, now }: { task: Task; now: Date }) {
  const ds = useDs();
  const progress = checklistProgress(task);
  const overdueHours = isOverdue(task, now) ? Math.floor((now.getTime() - Date.parse(task.dueAt!)) / 3_600_000) : null;
  const done = task.status === 'DONE' ? doneLine(task) : '';
  if (!progress && overdueHours === null && !done) return null;
  return (
    <Stack direction="row" spacing={1.5} alignItems="center" sx={{ px: 1, pt: 0.75 }} data-testid={`gorev-ozet-${task.id}`}>
      {progress && task.status === 'OPEN' && (
        <Stack direction="row" spacing={1} alignItems="center" sx={{ flex: 1, minWidth: 0 }}>
          <Box sx={{ flex: 1, maxWidth: 140 }}>
            <Meter value={progress.done} max={progress.total} label={`${task.title} kontrol listesi`} height={6} />
          </Box>
          <Typography variant="caption" color="text.secondary">
            {progress.done}/{progress.total} madde
          </Typography>
        </Stack>
      )}
      {overdueHours !== null && (
        <Typography variant="caption" sx={{ color: ds.crit, fontWeight: 600 }}>
          {spanText(overdueHours)} gecikti
        </Typography>
      )}
      {done && (
        <Typography variant="caption" sx={{ color: isLateDone(task) ? ds.warn : 'text.secondary' }}>
          {done}
        </Typography>
      )}
    </Stack>
  );
}

function WorkloadCard({ rows, onOpen }: { rows: WorkloadRow[]; onOpen?: (id: string) => void }) {
  return (
    <SectionCard title="Kimde ne var" subtitle="Açık görevler ve son 7 günde bitenler">
      {rows.length === 0 ? (
        <Typography color="text.secondary">Görev yok.</Typography>
      ) : (
        <SimpleTable label="Kişiye göre görevler" head={['Kişi', 'Açık', 'Geciken', '7 günde biten']} empty={false} emptyText="">
          {rows.map((r) => (
            <Row
              key={r.id ?? 'TEAM'}
              onClick={r.id && onOpen ? () => onOpen(r.id!) : undefined}
              cells={[
                r.name,
                r.open,
                r.overdue ? <StatusBadge key="o" status="critical" label={String(r.overdue)} /> : '0',
                r.lateDone7 ? `${r.done7} (${r.lateDone7} geç)` : r.done7,
              ]}
            />
          ))}
        </SimpleTable>
      )}
    </SectionCard>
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
